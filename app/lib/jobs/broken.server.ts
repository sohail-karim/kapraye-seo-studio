// Broken URL finder: URLs Google still shows or knows about that no longer exist in the store.
// Sources: Search Console pages (last 90 days) with no live product/collection/page, and index checks that
// returned 404 or soft 404. Each candidate is fetched once to confirm it is really gone and not redirected.
import db from "../../db.server";
import { searchAnalytics, siteOrigin } from "../google/gsc.server";
import { periods } from "../google/report";
import { allRedirectPaths } from "../shopify/redirects.server";
import { storePath, suggestTargets, type Target } from "../seo/redirects";
import type { JobHandler } from "./types";

interface Candidate {
  path: string;
  source: "search" | "index";
  clicks: number;
  impressions: number;
}

interface Cursor {
  phase: "gather" | "verify";
  queue?: Candidate[];
  total?: number;
  found?: number;
}

const MAX_CANDIDATES = 1500;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const TYPE_PATH: Record<string, string> = { PRODUCT: "products", COLLECTION: "collections", PAGE: "pages" };

export async function liveTargets(shop: string): Promise<Target[]> {
  const rows = await db.resource.findMany({
    where: { shop, seoHidden: false, OR: [{ status: null }, { status: "ACTIVE" }] },
    select: { type: true, handle: true, title: true },
  });
  return rows;
}

/** Fetches a URL without following redirects. Returns the HTTP status, or null when the site could not be reached. */
async function statusOf(url: string): Promise<number | null> {
  try {
    const res = await fetch(url, { method: "GET", redirect: "manual", headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(10_000) });
    return res.status;
  } catch {
    return null;
  }
}

export const brokenScanHandler: JobHandler = async (job, ctx) => {
  const c: Cursor = (job.cursor as any) || { phase: "gather" };
  const conn = await db.googleConnection.findUnique({ where: { shop: job.shop } });
  if (!conn?.siteUrl) return { done: true, message: "Connect Google Search Console first (Search Console page)." };
  const origin = siteOrigin(conn.siteUrl);

  if (c.phase === "gather") {
    const live = await liveTargets(job.shop);
    const livePaths = new Set(live.map((t) => `/${TYPE_PATH[t.type]}/${t.handle.toLowerCase()}`));
    const p = periods(90);
    const rows = await searchAnalytics(job.shop, conn.siteUrl, { ...p.current, dimensions: ["page"], rowLimit: 5000 });
    const byPath = new Map<string, Candidate>();
    for (const r of rows) {
      const path = storePath(r.keys?.[0] ?? "");
      if (!path || livePaths.has(path)) continue;
      const prev = byPath.get(path);
      byPath.set(path, { path, source: "search", clicks: (prev?.clicks ?? 0) + r.clicks, impressions: (prev?.impressions ?? 0) + r.impressions });
    }
    const gone = await db.indexStatus.findMany({
      where: { shop: job.shop, coverageState: { in: ["Not found (404)", "Soft 404"] } },
      select: { url: true },
    });
    for (const g of gone) {
      const path = storePath(g.url);
      if (path && !byPath.has(path)) byPath.set(path, { path, source: "index", clicks: 0, impressions: 0 });
    }
    // Skip URLs that already have a Shopify redirect or were dealt with before.
    const redirected = await allRedirectPaths(await ctx.admin(job.shop));
    const known = await db.brokenUrl.findMany({ where: { shop: job.shop, status: { in: ["FIXED", "IGNORED"] } }, select: { path: true } });
    const skip = new Set([...redirected, ...known.map((k) => k.path)]);
    const queue = [...byPath.values()]
      .filter((x) => !skip.has(x.path))
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, MAX_CANDIDATES);
    return {
      cursor: { phase: "verify", queue, total: queue.length, found: 0 },
      progress: 0,
      total: Math.max(queue.length, 1),
      message: `Found ${queue.length.toLocaleString("en-GB")} URLs in Google data that are not live products, collections or pages; checking each one`,
    };
  }

  // verify
  const queue = c.queue || [];
  const total = c.total ?? queue.length;
  let found = c.found ?? 0;
  if (!queue.length) {
    return { done: true, progress: total, total: Math.max(total, 1), message: `Done: ${found.toLocaleString("en-GB")} broken URLs need a redirect.` };
  }
  const live = await liveTargets(job.shop);
  while (queue.length && ctx.remainingMs() > 12_000) {
    const cand = queue.shift()!;
    const status = await statusOf(`${origin}${cand.path}`);
    // 2xx: the page works (maybe a product the scan has not seen yet); 3xx: already redirected by the theme or an app.
    if (status !== null && status < 400) continue;
    const suggestions = suggestTargets(cand.path, live);
    await db.brokenUrl.upsert({
      where: { shop_path: { shop: job.shop, path: cand.path } },
      create: { shop: job.shop, path: cand.path, source: cand.source, clicks: Math.round(cand.clicks), impressions: Math.round(cand.impressions), httpStatus: status, suggestions: suggestions as any },
      update: { clicks: Math.round(cand.clicks), impressions: Math.round(cand.impressions), httpStatus: status, suggestions: suggestions as any },
    });
    found++;
  }
  const done = total - queue.length;
  return {
    cursor: { phase: "verify", queue, total, found },
    progress: done,
    total: Math.max(total, 1),
    message: `Checked ${done.toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")} URLs; ${found.toLocaleString("en-GB")} are broken so far`,
  };
};
