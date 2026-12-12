// Pure helpers that turn Search Console rows into the numbers the Search Console page shows.
import type { Row } from "./gsc.server";

export const RANGES = [7, 28, 90] as const;
export type RangeDays = (typeof RANGES)[number];

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** This period ends yesterday (Search Console has little data for today); the previous period is the one before it. */
export function periods(days: number, now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  const prevEnd = new Date(start.getTime() - 86_400_000);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86_400_000);
  return {
    current: { startDate: iso(start), endDate: iso(end) },
    previous: { startDate: iso(prevStart), endDate: iso(prevEnd) },
  };
}

export interface Totals {
  clicks: number;
  impressions: number;
  ctr: number; // 0..1
  position: number; // impression-weighted average
}

export function totals(rows: Row[]): Totals {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    weighted += r.position * r.impressions;
  }
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: impressions ? weighted / impressions : 0 };
}

/** Change from the previous period as a fraction (0.12 = +12%), or null when there is nothing to compare with. */
export function change(now: number, before: number): number | null {
  if (!before) return null;
  return (now - before) / before;
}

/** Every day in the period, with zeros for days Search Console left out. */
export function dailySeries(rows: Row[], startDate: string, endDate: string) {
  const byDay = new Map(rows.map((r) => [r.keys?.[0] ?? "", r]));
  const out: { date: string; clicks: number; impressions: number }[] = [];
  for (let t = Date.parse(`${startDate}T00:00:00Z`); t <= Date.parse(`${endDate}T00:00:00Z`); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const r = byDay.get(date);
    out.push({ date, clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0 });
  }
  return out;
}

export interface Opportunity {
  query: string;
  impressions: number;
  clicks: number;
  ctr: number;
  position: number;
  reason: string;
}

/**
 * Quick wins: searches where the store already appears near the top but few people click.
 * Position 4–20 with real impressions, ranked by the clicks being missed.
 */
export function opportunities(queryRows: Row[], limit = 15, minImpressions = 20): Opportunity[] {
  return queryRows
    .filter((r) => r.position >= 4 && r.position <= 20 && r.impressions >= minImpressions)
    .map((r) => ({
      query: r.keys?.[0] ?? "",
      impressions: r.impressions,
      clicks: r.clicks,
      ctr: r.ctr,
      position: r.position,
      reason: r.position <= 10 ? "Bottom of page 1: a better title and description can lift clicks" : "Page 2: a little more relevance can reach page 1",
      score: r.impressions * (1 - r.ctr) * (r.position <= 10 ? 1.5 : 1),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _s, ...o }) => o);
}

/** Maps a store URL to the kind of page and its handle, e.g. /en-us/products/red-dress → PRODUCT red-dress. */
export function resourceFromUrl(url: string): { type: "PRODUCT" | "COLLECTION" | "PAGE"; handle: string } | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const m = path.match(/\/(products|collections|pages)\/([^/?#]+)\/?$/);
  if (!m) return null;
  const type = m[1] === "products" ? "PRODUCT" : m[1] === "collections" ? "COLLECTION" : "PAGE";
  return { type, handle: decodeURIComponent(m[2]) };
}

export function shortPath(url: string): string {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname) || "/";
  } catch {
    return url;
  }
}
