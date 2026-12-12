// Page speed job: runs PageSpeed Insights on the home page and the store's most visited collections and products,
// on mobile and desktop. One test can take up to a minute, so each step runs one test and leaves the rest for later.
import db from "../../db.server";
import { gql } from "../shopify/admin.server";
import { siteOrigin } from "../google/gsc.server";
import { runPageSpeed } from "../google/pagespeed.server";
import type { JobHandler } from "./types";

interface Item {
  url: string;
  label: string;
  strategy: "mobile" | "desktop";
}

interface Cursor {
  queue?: Item[];
  total?: number;
}

async function storeOrigin(shop: string, admin: any): Promise<string> {
  const conn = await db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } });
  if (conn?.siteUrl) return siteOrigin(conn.siteUrl);
  const d = await gql(admin, `#graphql
    query { shop { primaryDomain { url } } }`);
  return String(d.shop.primaryDomain.url).replace(/\/+$/, "");
}

/** Home page, the 3 biggest collections and 3 recent products (pages people land on most). */
async function defaultPages(shop: string, origin: string): Promise<{ url: string; label: string }[]> {
  const [cols, prods] = await Promise.all([
    db.resource.findMany({ where: { shop, type: "COLLECTION", seoHidden: false, productsCount: { gt: 0 } }, orderBy: { productsCount: "desc" }, take: 3, select: { handle: true, title: true } }),
    db.resource.findMany({ where: { shop, type: "PRODUCT", OR: [{ status: null }, { status: "ACTIVE" }] }, orderBy: { id: "desc" }, take: 3, select: { handle: true, title: true } }),
  ]);
  return [
    { url: `${origin}/`, label: "Home page" },
    ...cols.map((c) => ({ url: `${origin}/collections/${c.handle}`, label: `Collection: ${c.title}` })),
    ...prods.map((p) => ({ url: `${origin}/products/${p.handle}`, label: `Product: ${p.title}` })),
  ];
}

export const pageSpeedHandler: JobHandler = async (job, ctx) => {
  const c: Cursor = (job.cursor as any) || {};
  const payload = (job.payload as any) || {};
  let queue = c.queue;
  if (!queue) {
    const origin = await storeOrigin(job.shop, await ctx.admin(job.shop));
    const pages: { url: string; label: string }[] = payload.url ? [{ url: payload.url, label: payload.label || payload.url }] : await defaultPages(job.shop, origin);
    queue = pages.flatMap((p) => (["mobile", "desktop"] as const).map((strategy) => ({ ...p, strategy })));
    return { cursor: { queue, total: queue.length }, progress: 0, total: queue.length, message: `Testing ${pages.length} page${pages.length === 1 ? "" : "s"} on mobile and desktop` };
  }
  const total = c.total ?? queue.length;
  if (!queue.length) return { done: true, progress: total, total, message: `Done: ${total} speed tests.` };
  if (ctx.remainingMs() < 40_000) return { needsMoreTime: true };

  const item = queue[0];
  const before = await db.pageSpeed.findUnique({ where: { shop_url_strategy: { shop: job.shop, url: item.url, strategy: item.strategy } } });
  let data: Record<string, any>;
  try {
    const r = await runPageSpeed(item.url, item.strategy);
    data = { ...r, opportunities: r.opportunities as any, error: null, prevScore: before?.score ?? null };
  } catch (e) {
    const msg = (e as Error).message;
    if (/limit/i.test(msg)) return { cursor: { queue, total }, waitMs: 10 * 60_000, progress: total - queue.length, total, message: msg.slice(0, 300) };
    data = { error: msg.slice(0, 500) };
  }
  await db.pageSpeed.upsert({
    where: { shop_url_strategy: { shop: job.shop, url: item.url, strategy: item.strategy } },
    create: { shop: job.shop, url: item.url, label: item.label.slice(0, 250), strategy: item.strategy, ...data, checkedAt: new Date() },
    update: { label: item.label.slice(0, 250), ...data, checkedAt: new Date() },
  });
  const rest = queue.slice(1);
  const done = total - rest.length;
  return {
    cursor: { queue: rest, total },
    progress: done,
    total,
    message: `Tested ${done} of ${total}: ${item.label} (${item.strategy})${data.score !== undefined && data.score !== null ? ` scored ${data.score}` : ""}`,
  };
};
