// Full store scan: products and collections through Shopify bulk operations, pages by paging, then checks.
import db from "../../db.server";
import { assertNoUserErrors, gql, type AdminApi } from "../shopify/admin.server";
import {
  BULK_COLLECTIONS, BULK_PRODUCTS, PAGES_QUERY, normalisePage, parseCollectionsJsonl, parseProductsJsonl,
} from "../shopify/resources";
import { computeScore, issueCounts, reconcileIssues, removeStale, upsertResources } from "../store.server";
import type { JobHandler, StepResult } from "./types";

interface ScanCursor {
  phase: "start" | "products" | "collections" | "pages" | "checks";
  scanId?: number;
  bulkId?: string;
  pagesAfter?: string | null;
  counts?: Record<string, number>;
}

const RUN_BULK = `#graphql
  mutation Bulk($q: String!) { bulkOperationRunQuery(query: $q) { bulkOperation { id status } userErrors { field message } } }`;
const POLL_BULK = `#graphql
  query Poll($id: ID!) { node(id: $id) { ... on BulkOperation { id status errorCode objectCount url } } }`;

async function startBulk(admin: AdminApi, query: string): Promise<string | null> {
  const d = await gql(admin, RUN_BULK, { q: query });
  const errs = d.bulkOperationRunQuery?.userErrors || [];
  if (errs.some((e: any) => /in progress|already/i.test(e.message))) return null; // try again shortly
  assertNoUserErrors(d.bulkOperationRunQuery, "bulkOperationRunQuery");
  return d.bulkOperationRunQuery.bulkOperation.id;
}

async function download(url: string): Promise<string[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Bulk download failed: HTTP ${res.status}`);
  return (await res.text()).split("\n");
}

export const scanHandler: JobHandler = async (job, ctx) => {
  const c: ScanCursor = (job.cursor as any) || { phase: "start" };
  const admin = await ctx.admin(job.shop);
  const counts = c.counts || {};

  if (c.phase === "start") {
    const scan = c.scanId ? { id: c.scanId } : await db.scan.create({ data: { shop: job.shop } });
    const bulkId = await startBulk(admin, BULK_PRODUCTS);
    if (!bulkId) return { cursor: { ...c, scanId: scan.id }, waitMs: 30_000, message: "Waiting for another Shopify export to finish" };
    return { cursor: { phase: "products", scanId: scan.id, bulkId, counts }, waitMs: 5_000, progress: 5, total: 100, message: "Asked Shopify to export all products" };
  }

  if (c.phase === "products" || c.phase === "collections") {
    const d = await gql(admin, POLL_BULK, { id: c.bulkId });
    const op = d.node;
    if (!op) throw new Error("Bulk operation not found");
    if (op.status === "CREATED" || op.status === "RUNNING") {
      // Shopify does not say how far along an export is, so creep the bar forward inside this phase's range.
      const cap = c.phase === "products" ? 40 : 68;
      return {
        waitMs: 10_000,
        progress: Math.min(cap, Math.max(job.progress, c.phase === "products" ? 5 : 45) + 1),
        message: `Shopify is exporting ${c.phase} (${Number(op.objectCount ?? 0).toLocaleString("en-GB")} rows so far)`,
      };
    }
    if (op.status !== "COMPLETED") throw new Error(`Bulk export ${op.status} ${op.errorCode || ""}`.trim());
    if (ctx.remainingMs() < 35_000) return { needsMoreTime: true };

    const lines = op.url ? await download(op.url) : [];
    if (c.phase === "products") {
      const rows = parseProductsJsonl(lines);
      await upsertResources(job.shop, rows, c.scanId);
      await removeStale(job.shop, "PRODUCT", c.scanId!);
      counts.products = rows.length;
      const bulkId = await startBulk(admin, BULK_COLLECTIONS);
      if (!bulkId) throw new Error("Could not start the collections export");
      return { cursor: { ...c, phase: "collections", bulkId, counts }, waitMs: 5_000, progress: 45, message: `Saved ${rows.length.toLocaleString("en-GB")} products; asked Shopify to export collections` };
    }
    const rows = parseCollectionsJsonl(lines);
    await upsertResources(job.shop, rows, c.scanId);
    await removeStale(job.shop, "COLLECTION", c.scanId!);
    counts.collections = rows.length;
    return { cursor: { ...c, phase: "pages", bulkId: undefined, pagesAfter: null, counts }, progress: 70, message: `Saved ${rows.length} collections; reading pages` };
  }

  if (c.phase === "pages") {
    let after = c.pagesAfter ?? null;
    let n = counts.pages || 0;
    while (ctx.remainingMs() > 10_000) {
      const d = await gql(admin, PAGES_QUERY, { after });
      const rows = d.pages.nodes.map(normalisePage);
      await upsertResources(job.shop, rows, c.scanId);
      n += rows.length;
      if (!d.pages.pageInfo.hasNextPage) {
        await removeStale(job.shop, "PAGE", c.scanId!);
        return { cursor: { ...c, phase: "checks", counts: { ...counts, pages: n } }, progress: 85, message: `Saved ${n} pages; running checks` };
      }
      after = d.pages.pageInfo.endCursor;
    }
    return { cursor: { ...c, pagesAfter: after, counts: { ...counts, pages: n } }, message: `Reading pages (${n})` };
  }

  // checks
  if (ctx.remainingMs() < 25_000) return { needsMoreTime: true };
  const result = await reconcileIssues(job.shop);
  const score = await computeScore(job.shop);
  const byCode = await issueCounts(job.shop);
  await db.scan.update({ where: { id: c.scanId! }, data: { status: "DONE", score, counts: { ...counts, ...byCode } as any, finishedAt: new Date() } });
  await db.shop.update({ where: { shop: job.shop }, data: { lastScanAt: new Date() } });
  const r: StepResult = {
    done: true,
    progress: 100,
    total: 100,
    message: `Done: ${counts.products ?? 0} products, ${counts.collections ?? 0} collections, ${counts.pages ?? 0} pages. ${result.created} new issues, ${result.fixed} fixed. Score ${score}.`,
  };
  return r;
};
