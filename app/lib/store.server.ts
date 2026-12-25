// Saving resources and issues to the database.
import db from "../db.server";
import { checkAll, checkResource, healthScore, type ResourceSnapshot } from "./seo/checks";
import type { ResourceRow } from "./shopify/resources";
import { createHash } from "node:crypto";

function hashRow(r: ResourceRow): string {
  return createHash("sha256")
    .update(JSON.stringify([r.title, r.seoTitle, r.seoDescription, r.bodyText, r.vendor, r.productType, r.tags, r.productsCount, r.seoHidden, r.images]))
    .digest("hex");
}

export async function upsertResources(shop: string, rows: ResourceRow[], scanId?: number) {
  const now = new Date();
  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    await db.$transaction(
      batch.map((r) => {
        const data = { ...r, images: (r.images ?? undefined) as any, contentHash: hashRow(r), scanId: scanId ?? null, syncedAt: now };
        return db.resource.upsert({ where: { shop_gid: { shop, gid: r.gid } }, create: { shop, ...data }, update: data });
      }),
    );
  }
}

/** After a full scan: remove rows that no longer exist in Shopify. */
export async function removeStale(shop: string, type: ResourceRow["type"], scanId: number) {
  await db.resource.deleteMany({ where: { shop, type, OR: [{ scanId: null }, { scanId: { not: scanId } }] } });
}

const snapshotSelect = {
  id: true, type: true, handle: true, title: true, status: true, seoTitle: true, seoDescription: true,
  bodyText: true, productsCount: true, seoHidden: true, imagesTotal: true, imagesNoAlt: true,
} as const;

/** Run checks and reconcile Issue rows. With resourceIds, only those resources (webhook sync). */
export async function reconcileIssues(shop: string, resourceIds?: number[]) {
  const resources = (await db.resource.findMany({
    where: { shop, ...(resourceIds ? { id: { in: resourceIds } } : {}) },
    select: snapshotSelect,
  })) as unknown as ResourceSnapshot[];
  const found = resourceIds ? resources.flatMap(checkResource) : checkAll(resources);
  const existing = await db.issue.findMany({
    where: { shop, ...(resourceIds ? { resourceId: { in: resourceIds } } : {}) },
    select: { id: true, resourceId: true, code: true, status: true, message: true },
  });
  // Duplicate checks need the whole store; a partial run leaves META_DUPLICATE alone.
  const scoped = resourceIds ? existing.filter((e) => e.code !== "META_DUPLICATE") : existing;
  const key = (r: number, c: string) => `${r}:${c}`;
  const byKey = new Map(scoped.map((e) => [key(e.resourceId, e.code), e]));
  const foundKeys = new Set(found.map((f) => key(f.resourceId, f.code)));

  const toCreate = found.filter((f) => !byKey.has(key(f.resourceId, f.code)));
  const toReopen = found
    .map((f) => ({ f, e: byKey.get(key(f.resourceId, f.code)) }))
    .filter((x) => x.e && x.e.status === "FIXED")
    .map((x) => x.e!.id);
  const toFix = scoped.filter((e) => e.status === "OPEN" && !foundKeys.has(key(e.resourceId, e.code))).map((e) => e.id);

  for (let i = 0; i < toCreate.length; i += 500) {
    await db.issue.createMany({ data: toCreate.slice(i, i + 500).map((f) => ({ shop, ...f })), skipDuplicates: true });
  }
  if (toReopen.length) await db.issue.updateMany({ where: { id: { in: toReopen } }, data: { status: "OPEN" } });
  if (toFix.length) await db.issue.updateMany({ where: { id: { in: toFix } }, data: { status: "FIXED" } });
  // Keep messages current (e.g. "3 of 5 images").
  for (const f of found) {
    const e = byKey.get(key(f.resourceId, f.code));
    if (e && e.message !== f.message) await db.issue.update({ where: { id: e.id }, data: { message: f.message } });
  }
  return { created: toCreate.length, reopened: toReopen.length, fixed: toFix.length };
}

export async function computeScore(shop: string) {
  const [count, open] = await Promise.all([
    db.resource.count({ where: { shop, OR: [{ status: null }, { status: "ACTIVE" }] } }),
    db.issue.findMany({ where: { shop, status: "OPEN" }, select: { resourceId: true, severity: true } }),
  ]);
  const score = healthScore(count, open as any);
  await db.shop.update({ where: { shop }, data: { healthScore: score } });
  return score;
}

export async function issueCounts(shop: string) {
  const rows = await db.issue.groupBy({ by: ["code"], where: { shop, status: "OPEN" }, _count: { _all: true } });
  return Object.fromEntries(rows.map((r) => [r.code, r._count._all])) as Record<string, number>;
}

/** Pages shoppers and Google can reach: not hidden, and active when they have a status. */
export async function liveResourceIds(shop: string): Promise<number[]> {
  const rows = await db.resource.findMany({
    where: { shop, seoHidden: false, OR: [{ status: null }, { status: "ACTIVE" }] },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Checked URLs per Google status, for live pages only. Results for hidden or removed pages are never refreshed, so they would skew it. */
export async function indexCoverage(shop: string, liveIds?: number[]): Promise<{ state: string | null; count: number }[]> {
  const groups = await db.indexStatus.groupBy({
    by: ["coverageState"],
    where: { shop, resourceId: { in: liveIds ?? (await liveResourceIds(shop)) } },
    _count: { _all: true },
  });
  return groups.map((g) => ({ state: g.coverageState, count: g._count._all }));
}
