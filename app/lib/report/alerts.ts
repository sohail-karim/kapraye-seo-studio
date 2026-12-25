// Turns the latest numbers into the "Needs attention" list. Pure (unit tested); alerts.server.ts gathers the data.
import { change, type Totals } from "../google/report";

export interface Alert {
  id: string;
  tone: "critical" | "warning";
  title: string;
  detail: string;
  href: string;
}

export interface AlertInput {
  google: { now: Totals; before: Totals } | { error: string } | null; // null = not connected
  sitemaps: { path: string; errors: number }[] | null; // null = not known
  coverage: { state: string | null; count: number }[];
  keywords: { keyword: string; position: number | null; change: number | null; impressions: number; prevImpressions: number }[];
  failedChecks: { type: string; label: string; message: string | null }[];
  /** Minutes since the background worker last ran; null = it has never run. */
  workerMinutesAgo: number | null;
}

// Small numbers swing a lot from week to week, so a drop only counts above these.
const MIN_CLICKS = 20;
const MIN_IMPRESSIONS = 500;
const MIN_KEYWORD_IMPRESSIONS = 20;
const KEYWORD_DROP = 3;
const WORKER_LATE_MINUTES = 30;

const n = (v: number) => Math.round(v).toLocaleString("en-GB");
const pages = (v: number) => `${n(v)} page${v === 1 ? "" : "s"}`;

const COVERAGE_PROBLEMS: { id: string; match: RegExp; tone: Alert["tone"]; title: (c: number) => string; detail: string }[] = [
  { id: "blocked", match: /^Blocked/, tone: "critical", title: (c) => `Google is blocked from ${pages(c)}`, detail: "Google was refused when it tried to read them" },
  { id: "server", match: /5xx/, tone: "critical", title: (c) => `Google got a server error on ${pages(c)}`, detail: "Often temporary; recheck them in Index status" },
  { id: "notfound", match: /^Not found/, tone: "warning", title: (c) => `Google sees ${pages(c)} as missing (404)`, detail: "The store lists them as live, so check they open" },
  { id: "soft404", match: /^Soft 404/, tone: "warning", title: (c) => `Google sees ${pages(c)} as empty (soft 404)`, detail: "Usually sold-out or empty pages; add products or hide them" },
];

const TYPE_HREF: Record<string, string> = { SCAN: "/app", INDEX_CHECK: "/app/index-status", BROKEN_SCAN: "/app/redirects" };

export function buildAlerts(d: AlertInput): Alert[] {
  const out: Alert[] = [];

  if (d.workerMinutesAgo === null || d.workerMinutesAgo > WORKER_LATE_MINUTES) {
    out.push({
      id: "worker", tone: "critical", href: "/app/settings",
      title: "Automatic checks have stopped",
      detail: d.workerMinutesAgo === null ? "The background worker has never run; check the cron job in cPanel" : "The background worker has not run for over 30 minutes; check the cron job in cPanel",
    });
  }

  if (d.google && "error" in d.google) {
    out.push({ id: "google", tone: "critical", href: "/app/search-console", title: "Search Console could not be read", detail: d.google.error });
  } else if (d.google) {
    const { now, before } = d.google;
    const clicks = change(now.clicks, before.clicks);
    const views = change(now.impressions, before.impressions);
    if (clicks !== null && before.clicks >= MIN_CLICKS && clicks <= -0.3) {
      out.push({
        id: "clicks", tone: clicks <= -0.5 ? "critical" : "warning", href: "/app/search-console",
        title: `Google clicks fell ${Math.round(-clicks * 100)}% in a week`,
        detail: `${n(now.clicks)} clicks, down from ${n(before.clicks)} the week before`,
      });
    }
    if (views !== null && before.impressions >= MIN_IMPRESSIONS && views <= -0.4) {
      out.push({
        id: "impressions", tone: views <= -0.6 ? "critical" : "warning", href: "/app/search-console",
        title: `Google shows the store ${Math.round(-views * 100)}% less than a week ago`,
        detail: `Shown ${n(now.impressions)} times, down from ${n(before.impressions)} the week before`,
      });
    }
  }

  const badSitemaps = (d.sitemaps || []).filter((s) => s.errors > 0);
  if (badSitemaps.length) {
    out.push({
      id: "sitemap", tone: "critical", href: "/app/search-console",
      title: "Google found errors in your sitemap",
      detail: badSitemaps.map((s) => `${s.path}: ${n(s.errors)}`).join(", "),
    });
  }

  for (const p of COVERAGE_PROBLEMS) {
    const rows = d.coverage.filter((c) => c.state && p.match.test(c.state));
    const count = rows.reduce((a, c) => a + c.count, 0);
    if (!count) continue;
    const href = rows.length === 1 ? `/app/index-status?state=${encodeURIComponent(rows[0].state!)}` : "/app/index-status";
    out.push({ id: p.id, tone: p.tone, href, title: p.title(count), detail: p.detail });
  }

  const fell = d.keywords
    .filter((k) => k.change !== null && k.change <= -KEYWORD_DROP && k.impressions >= MIN_KEYWORD_IMPRESSIONS && k.prevImpressions >= MIN_KEYWORD_IMPRESSIONS)
    .sort((a, b) => a.change! - b.change!);
  if (fell.length) {
    out.push({
      id: "keywords", tone: "warning", href: "/app/keywords",
      title: `${n(fell.length)} tracked keyword${fell.length === 1 ? "" : "s"} dropped ${KEYWORD_DROP} or more places`,
      detail: fell.slice(0, 3).map((k) => `${k.keyword}: now ${k.position!.toFixed(1)}`).join(", ") + (fell.length > 3 ? ` and ${fell.length - 3} more` : ""),
    });
  }

  for (const f of d.failedChecks) {
    out.push({ id: `failed-${f.type}`, tone: "warning", href: TYPE_HREF[f.type] ?? "/app", title: `The last "${f.label}" failed`, detail: f.message || "Run it again to see why" });
  }

  return out.sort((a, b) => Number(b.tone === "critical") - Number(a.tone === "critical"));
}
