// Keyword tracker: daily Search Console position, clicks and impressions for the phrases the store tracks.
// Pulls the last 10 days on every run (Google revises recent days) and 90 days for newly added keywords.
import db from "../../db.server";
import { searchAnalytics } from "../google/gsc.server";
import type { JobHandler } from "./types";

const BATCH = 20; // keywords per Search Console request (one regex filter)
const iso = (d: Date) => d.toISOString().slice(0, 10);
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function normaliseKeyword(k: string): string {
  return k.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 191);
}

async function queryRows(shop: string, siteUrl: string, words: string[], country: string, startDate: string, endDate: string, dims: ("query" | "date" | "page")[]) {
  const body: any = {
    startDate,
    endDate,
    dimensions: dims,
    rowLimit: 25000,
  };
  const filters: any[] = [{ dimension: "query", operator: "includingRegex", expression: `^(${words.map(reEscape).join("|")})$` }];
  if (country) filters.push({ dimension: "country", operator: "equals", expression: country });
  return searchAnalytics(shop, siteUrl, { ...body, filters } as any);
}

export async function syncKeywords(shop: string, onlyIds?: number[]): Promise<number> {
  const conn = await db.googleConnection.findUnique({ where: { shop } });
  if (!conn?.siteUrl) return 0;
  const kws = await db.trackedKeyword.findMany({ where: { shop, ...(onlyIds?.length ? { id: { in: onlyIds } } : {}) } });
  if (!kws.length) return 0;
  const end = new Date(Date.now() - 86_400_000);
  let saved = 0;
  // Group by country and by whether we need full history.
  const groups = new Map<string, typeof kws>();
  for (const k of kws) {
    const key = `${k.country}|${k.syncedAt ? "recent" : "full"}`;
    groups.set(key, [...(groups.get(key) || []), k]);
  }
  for (const [key, list] of groups) {
    const [country, mode] = key.split("|");
    const start = new Date(end.getTime() - (mode === "full" ? 89 : 9) * 86_400_000);
    for (let i = 0; i < list.length; i += BATCH) {
      const batch = list.slice(i, i + BATCH);
      const byWord = new Map(batch.map((k) => [k.keyword, k]));
      const daily = await queryRows(shop, conn.siteUrl, [...byWord.keys()], country, iso(start), iso(end), ["query", "date"]);
      for (const r of daily) {
        const k = byWord.get(String(r.keys?.[0]).toLowerCase());
        if (!k) continue;
        const date = new Date(`${r.keys?.[1]}T00:00:00Z`);
        const data = { position: r.position, clicks: Math.round(r.clicks), impressions: Math.round(r.impressions) };
        await db.keywordRank.upsert({ where: { keywordId_date: { keywordId: k.id, date } }, create: { keywordId: k.id, date, ...data }, update: data });
        saved++;
      }
      // The page Google shows most for each keyword over the last 28 days.
      const pages = await queryRows(shop, conn.siteUrl, [...byWord.keys()], country, iso(new Date(end.getTime() - 27 * 86_400_000)), iso(end), ["query", "page"]);
      const best = new Map<string, { page: string; impressions: number }>();
      for (const r of pages) {
        const w = String(r.keys?.[0]).toLowerCase();
        if (!best.has(w) || best.get(w)!.impressions < r.impressions) best.set(w, { page: String(r.keys?.[1]), impressions: r.impressions });
      }
      for (const k of batch) {
        await db.trackedKeyword.update({ where: { id: k.id }, data: { syncedAt: new Date(), topPage: best.get(k.keyword)?.page?.slice(0, 512) ?? k.topPage } });
      }
    }
  }
  return saved;
}

export const keywordSyncHandler: JobHandler = async (job) => {
  const ids = ((job.payload as any)?.ids as number[] | undefined) || undefined;
  const saved = await syncKeywords(job.shop, ids);
  return { done: true, progress: 1, total: 1, message: `Keyword positions updated (${saved.toLocaleString("en-GB")} daily rows).` };
};

/** Called by the cron worker: one keyword sync a day for each store that tracks keywords. */
export async function enqueueDailyKeywordSyncs() {
  const shops = await db.trackedKeyword.groupBy({ by: ["shop"], _min: { syncedAt: true } });
  const dayAgo = new Date(Date.now() - 20 * 3_600_000);
  for (const s of shops) {
    if (s._min.syncedAt && s._min.syncedAt > dayAgo) continue;
    const running = await db.job.findFirst({ where: { shop: s.shop, type: "KEYWORD_SYNC", status: { in: ["QUEUED", "RUNNING", "WAITING"] } } });
    if (!running) await db.job.create({ data: { shop: s.shop, type: "KEYWORD_SYNC", label: "Keyword positions", total: 1 } });
  }
}
