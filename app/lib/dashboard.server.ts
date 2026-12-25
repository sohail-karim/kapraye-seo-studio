// Data for the dashboard: score breakdown, the next best actions, a Google summary, keywords and recent changes.
import db from "../db.server";
import { ISSUE_CODES, type IssueCode } from "./seo/checks";
import { GoogleError, googleConfigured, searchAnalytics } from "./google/gsc.server";
import { change, dailySeries, periods, totals } from "./google/report";

export const CATEGORIES: { key: string; label: string; codes: IssueCode[]; of: ("PRODUCT" | "COLLECTION" | "PAGE")[] }[] = [
  { key: "descriptions", label: "Descriptions", codes: ["META_MISSING", "META_RUNTOGETHER", "META_DUPLICATE", "META_TOO_LONG", "META_TOO_SHORT"], of: ["PRODUCT", "COLLECTION", "PAGE"] },
  { key: "titles", label: "Titles", codes: ["TITLE_NOISY", "TITLE_TOO_LONG"], of: ["PRODUCT", "COLLECTION", "PAGE"] },
  { key: "images", label: "Images", codes: ["ALT_MISSING"], of: ["PRODUCT"] },
  { key: "collections", label: "Collection text", codes: ["COLLECTION_NO_INTRO"], of: ["COLLECTION"] },
  { key: "indexing", label: "Indexing", codes: ["COLLECTION_EMPTY_INDEXED", "PAGE_INTERNAL_INDEXED"], of: ["COLLECTION", "PAGE"] },
];

/** 0–100 per category: the share of the relevant live pages with no issue of that kind. */
export function breakdown(counts: Record<string, number>, byType: Record<string, number>) {
  return CATEGORIES.map((c) => {
    const total = c.of.reduce((a, t) => a + (byType[t] ?? 0), 0);
    const affected = c.codes.reduce((a, code) => a + (counts[code] ?? 0), 0);
    const score = total ? Math.max(0, Math.min(100, Math.round(100 * (1 - affected / total)))) : 100;
    return { key: c.key, label: c.label, score, affected };
  });
}

export type NextAction = {
  id: string;
  title: string;
  detail: string;
  tone: "critical" | "warning" | "info";
  button: string;
  kind: "fix" | "link";
  codes?: string;
  href?: string;
  weight: number;
};

const SEVERITY_WEIGHT = { high: 3, medium: 2, low: 1 } as const;

/** Quick, high-impact steps first (hide empty pages, apply, review, broken URLs that still get clicks), then copy fixes by severity × pages. */
export function nextActions(
  counts: Record<string, number>,
  extra: { pending: number; approved: number; brokenOpen: number; brokenClicks: number },
): NextAction[] {
  const out: NextAction[] = [];
  const hide = (counts.COLLECTION_EMPTY_INDEXED ?? 0) + (counts.PAGE_INTERNAL_INDEXED ?? 0);
  if (hide) {
    out.push({
      id: "hide", kind: "fix", codes: "COLLECTION_EMPTY_INDEXED,PAGE_INTERNAL_INDEXED", tone: "critical", button: "Prepare",
      title: `Hide ${hide.toLocaleString("en-GB")} empty or internal page${hide === 1 ? "" : "s"} from Google`,
      detail: "Empty pages drag down how Google sees the whole store", weight: 4e6 + hide,
    });
  }
  if (extra.approved) {
    out.push({
      id: "apply", kind: "link", href: "/app/review?status=APPROVED", tone: "warning", button: "Apply",
      title: `Apply ${extra.approved.toLocaleString("en-GB")} approved fix${extra.approved === 1 ? "" : "es"}`,
      detail: "Approved but not written to the store yet", weight: 3e6 + extra.approved,
    });
  }
  if (extra.pending) {
    out.push({
      id: "review", kind: "link", href: "/app/review", tone: "warning", button: "Review",
      title: `Review ${extra.pending.toLocaleString("en-GB")} written fix${extra.pending === 1 ? "" : "es"}`,
      detail: "Ready to check and apply", weight: 2e6 + extra.pending,
    });
  }
  if (extra.brokenOpen) {
    out.push({
      id: "broken", kind: "link", href: "/app/redirects", tone: extra.brokenClicks ? "warning" : "info", button: "Fix",
      title: `Redirect ${extra.brokenOpen.toLocaleString("en-GB")} broken URL${extra.brokenOpen === 1 ? "" : "s"}`,
      detail: extra.brokenClicks ? `${extra.brokenClicks.toLocaleString("en-GB")} clicks from Google landed on them` : "Old links that now show a 404 page",
      weight: (extra.brokenClicks ? 1e6 : 0) + extra.brokenClicks,
    });
  }
  for (const c of CATEGORIES) {
    if (c.key === "indexing") continue;
    const codes = c.codes.filter((code) => (counts[code] ?? 0) > 0);
    if (!codes.length) continue;
    const n = codes.reduce((a, code) => a + counts[code], 0);
    const sev = Math.max(...codes.map((code) => SEVERITY_WEIGHT[ISSUE_CODES[code].severity]));
    const top = codes.sort((a, b) => counts[b] - counts[a])[0];
    out.push({
      id: c.key, kind: "fix", codes: codes.join(","), tone: sev >= 3 ? "critical" : sev === 2 ? "warning" : "info", button: "Write fixes",
      title: `${ISSUE_CODES[top].label}${codes.length > 1 ? ` and ${codes.length - 1} more` : ""}`,
      detail: `${n.toLocaleString("en-GB")} page${n === 1 ? "" : "s"} · ${c.label.toLowerCase()}`,
      weight: sev * n,
    });
  }
  return out.sort((a, b) => b.weight - a.weight);
}

export type GoogleSummary =
  | { state: "off" }
  | { state: "error"; message: string }
  | {
      state: "ready";
      clicks: number; impressions: number; position: number;
      clicksChange: number | null; impressionsChange: number | null; positionChange: number | null;
      daily: { date: string; clicks: number; impressions: number }[];
    };

const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; data: GoogleSummary }>();

/** 28 days of Search Console totals, cached for 10 minutes. Never throws. */
export async function googleSummary(shop: string): Promise<GoogleSummary> {
  if (!googleConfigured()) return { state: "off" };
  const conn = await db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } });
  if (!conn?.siteUrl) return { state: "off" };
  const key = `${shop}|${conn.siteUrl}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    const p = periods(28);
    const [now, before, daily] = await Promise.all([
      searchAnalytics(shop, conn.siteUrl, p.current),
      searchAnalytics(shop, conn.siteUrl, p.previous),
      searchAnalytics(shop, conn.siteUrl, { ...p.current, dimensions: ["date"] }),
    ]);
    const t = totals(now);
    const prev = totals(before);
    const data: GoogleSummary = {
      state: "ready",
      clicks: t.clicks,
      impressions: t.impressions,
      position: t.position,
      clicksChange: change(t.clicks, prev.clicks),
      impressionsChange: change(t.impressions, prev.impressions),
      positionChange: prev.position && t.position ? prev.position - t.position : null, // positive = better
      daily: dailySeries(daily, p.current.startDate, p.current.endDate),
    };
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    return { state: "error", message: err instanceof GoogleError ? err.message : "Could not load Search Console data." };
  }
}

function weighted(rows: { position: number; impressions: number }[]) {
  const imp = rows.reduce((a, r) => a + r.impressions, 0);
  if (!imp) return null;
  return rows.reduce((a, r) => a + r.position * r.impressions, 0) / imp;
}

/** Tracked keywords with this week's position and the change from last week; biggest movers first. */
export async function keywordsToWatch(shop: string, limit = 5) {
  const since = new Date(Date.now() - 16 * 86_400_000);
  const day = (n: number) => new Date(Date.now() - n * 86_400_000);
  const kws = await db.trackedKeyword.findMany({
    where: { shop },
    include: { ranks: { where: { date: { gte: since } } } },
  });
  return kws
    .map((k) => {
      const now = weighted(k.ranks.filter((r) => r.date >= day(8)));
      const before = weighted(k.ranks.filter((r) => r.date < day(8)));
      return {
        id: k.id,
        keyword: k.keyword,
        position: now,
        change: now !== null && before !== null ? before - now : null,
        clicks: k.ranks.filter((r) => r.date >= day(8)).reduce((a, r) => a + r.clicks, 0),
        impressions: k.ranks.filter((r) => r.date >= day(8)).reduce((a, r) => a + r.impressions, 0),
        prevImpressions: k.ranks.filter((r) => r.date < day(8)).reduce((a, r) => a + r.impressions, 0),
      };
    })
    .sort((a, b) => (b.clicks - a.clicks) || (Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0)))
    .slice(0, limit);
}

/** Score from the most recent finished scan that is at least 6 days old, to show the weekly trend. */
export async function scoreWeekAgo(shop: string) {
  const old = await db.scan.findFirst({
    where: { shop, status: "DONE", score: { not: null }, startedAt: { lte: new Date(Date.now() - 6 * 86_400_000) } },
    orderBy: { startedAt: "desc" },
    select: { score: true },
  });
  return old?.score ?? null;
}
