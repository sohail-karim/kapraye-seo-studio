// Gathers what the "Needs attention" list looks at: Search Console, sitemaps, index status, keywords and the app's own jobs.
import db from "../../db.server";
import { keywordsToWatch } from "../dashboard.server";
import { GoogleError, googleConfigured, listSitemaps, searchAnalytics } from "../google/gsc.server";
import { periods, totals } from "../google/report";
import { lastCronRun } from "../jobs/queue.server";
import { AUTO_CHECKS } from "../jobs/schedule";
import { indexCoverage } from "../store.server";
import { buildAlerts, type Alert, type AlertInput } from "./alerts";

const CACHE_MS = 10 * 60_000;
type GooglePart = Pick<AlertInput, "google" | "sitemaps">;
const cache = new Map<string, { at: number; data: GooglePart }>();

async function googlePart(shop: string): Promise<GooglePart> {
  const off: GooglePart = { google: null, sitemaps: null };
  if (!googleConfigured()) return off;
  const conn = await db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } });
  if (!conn?.siteUrl) return off;
  const key = `${shop}|${conn.siteUrl}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    // Google needs 2 to 3 days to finish counting, and half-counted days would look like a drop.
    const p = periods(7, new Date(Date.now() - 2 * 86_400_000));
    const [now, before, sitemaps] = await Promise.all([
      searchAnalytics(shop, conn.siteUrl, p.current),
      searchAnalytics(shop, conn.siteUrl, p.previous),
      listSitemaps(shop, conn.siteUrl).catch(() => null), // the click numbers still matter without it
    ]);
    const data: GooglePart = { google: { now: totals(now), before: totals(before) }, sitemaps };
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    // Not cached, so a reconnect or a passing Google error clears on the next load.
    return { google: { error: err instanceof GoogleError ? err.message : "Could not load Search Console data." }, sitemaps: null };
  }
}

export async function getAlerts(shop: string): Promise<Alert[]> {
  const [google, coverage, keywords, cron, latest] = await Promise.all([
    googlePart(shop),
    indexCoverage(shop),
    keywordsToWatch(shop, Infinity),
    lastCronRun(),
    Promise.all(
      AUTO_CHECKS.map((c) =>
        db.job.findFirst({
          where: { shop, type: c.type, label: c.label, status: { in: ["DONE", "FAILED"] } },
          orderBy: { id: "desc" },
          select: { type: true, label: true, status: true, message: true },
        }),
      ),
    ),
  ]);
  return buildAlerts({
    ...google,
    coverage,
    keywords,
    failedChecks: latest.flatMap((j) => (j?.status === "FAILED" ? [{ type: j.type, label: j.label || j.type, message: j.message }] : [])),
    workerMinutesAgo: cron ? (Date.now() - cron.getTime()) / 60_000 : null,
  });
}
