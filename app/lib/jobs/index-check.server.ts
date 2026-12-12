// Index status check: asks Google's URL Inspection API about every live product, collection and page.
// Google allows 2,000 inspections a day per property, so a large store is checked over a few days;
// URLs never checked go first, then the ones checked longest ago.
import db from "../../db.server";
import { GoogleError, inspectUrl, siteOrigin } from "../google/gsc.server";
import type { JobHandler } from "./types";

export const DAILY_CAP = 1900; // stay under Google's 2,000 a day
export const RECHECK_DAYS = 14;
const TYPE_PATH: Record<string, string> = { COLLECTION: "collections", PRODUCT: "products", PAGE: "pages" };
const TYPE_ORDER: Record<string, number> = { COLLECTION: 0, PRODUCT: 1, PAGE: 2 };

interface Cursor {
  checked?: number;
  total?: number;
}

export async function checksInLast24h(shop: string) {
  return db.indexStatus.count({ where: { shop, checkedAt: { gte: new Date(Date.now() - 86_400_000) } } });
}

/** Live store URLs that are due a check, best first. */
export async function dueUrls(shop: string, origin: string, onlyUrls?: string[], since?: Date) {
  const resources = await db.resource.findMany({
    where: { shop, seoHidden: false, OR: [{ status: null }, { status: "ACTIVE" }], type: { in: Object.keys(TYPE_PATH) } },
    select: { id: true, type: true, handle: true },
  });
  const all = resources.map((r) => ({ resourceId: r.id, type: r.type, url: `${origin}/${TYPE_PATH[r.type]}/${r.handle}` }));
  if (onlyUrls?.length) {
    // A "check these now" job: each URL once, after the job was queued.
    const done = await db.indexStatus.findMany({ where: { shop, url: { in: onlyUrls }, checkedAt: { gte: since ?? new Date(0) } }, select: { url: true } });
    const skip = new Set(done.map((d) => d.url));
    const want = new Set(onlyUrls);
    return all.filter((u) => want.has(u.url) && !skip.has(u.url));
  }
  const seen = await db.indexStatus.findMany({ where: { shop }, select: { url: true, checkedAt: true } });
  const last = new Map(seen.map((s) => [s.url, s.checkedAt.getTime()]));
  const cutoff = Date.now() - RECHECK_DAYS * 86_400_000;
  return all
    .filter((u) => (last.get(u.url) ?? 0) < cutoff)
    .sort((a, b) => (last.get(a.url) ?? 0) - (last.get(b.url) ?? 0) || TYPE_ORDER[a.type] - TYPE_ORDER[b.type]);
}

export const indexCheckHandler: JobHandler = async (job, ctx) => {
  const c: Cursor = (job.cursor as any) || {};
  const payload = (job.payload as any) || {};
  const conn = await db.googleConnection.findUnique({ where: { shop: job.shop } });
  if (!conn?.siteUrl) {
    return { done: true, message: "Connect Google Search Console first (Search Console page)." };
  }
  const origin = siteOrigin(conn.siteUrl);
  const due = await dueUrls(job.shop, origin, payload.urls, job.createdAt);
  const total = c.total ?? due.length;
  let checked = c.checked ?? 0;
  if (!due.length) {
    return { done: true, progress: total, total: Math.max(total, 1), message: `Done: ${checked.toLocaleString("en-GB")} URLs checked.` };
  }

  let used = await checksInLast24h(job.shop);
  if (used >= DAILY_CAP) {
    return {
      cursor: { checked, total },
      waitMs: 60 * 60_000,
      progress: checked,
      total,
      message: `Google's daily limit reached (${used.toLocaleString("en-GB")} checks in 24 hours). ${due.length.toLocaleString("en-GB")} URLs left; continuing in an hour.`,
    };
  }

  for (const u of due) {
    if (ctx.remainingMs() < 6_000 || used >= DAILY_CAP) break;
    let data: Record<string, any>;
    try {
      const r = await inspectUrl(job.shop, conn.siteUrl, u.url);
      data = {
        verdict: r.verdict ?? null,
        coverageState: r.coverageState?.slice(0, 191) ?? null,
        indexingState: r.indexingState ?? null,
        pageFetchState: r.pageFetchState ?? null,
        robotsTxtState: r.robotsTxtState ?? null,
        googleCanonical: r.googleCanonical?.slice(0, 512) ?? null,
        userCanonical: r.userCanonical?.slice(0, 512) ?? null,
        lastCrawlTime: r.lastCrawlTime ? new Date(r.lastCrawlTime) : null,
        error: null,
      };
    } catch (err) {
      if (err instanceof GoogleError && /quota|rate|429/i.test(err.message)) {
        return { cursor: { checked, total }, waitMs: 2 * 60_000, progress: checked, total, message: "Google asked us to slow down; continuing in 2 minutes." };
      }
      if (err instanceof GoogleError && err.reconnect) throw err;
      data = { error: (err as Error).message.slice(0, 500) };
    }
    await db.indexStatus.upsert({
      where: { shop_url: { shop: job.shop, url: u.url } },
      create: { shop: job.shop, url: u.url, resourceId: u.resourceId, ...data, checkedAt: new Date() },
      update: { resourceId: u.resourceId, ...data, checkedAt: new Date() },
    });
    checked++;
    used++;
  }
  const left = Math.max(0, total - checked);
  return {
    cursor: { checked, total },
    progress: checked,
    total,
    message: `Checked ${checked.toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")} URLs with Google${left ? `; ${left.toLocaleString("en-GB")} to go` : ""}.`,
  };
};
