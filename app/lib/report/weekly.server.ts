// Weekly SEO report: health score, issues, fixes made, Google search results, keyword movers, index and speed.
import db from "../../db.server";
import { searchAnalytics } from "../google/gsc.server";
import { change, periods, totals } from "../google/report";
import { getSettings, saveSettings } from "../settings.server";
import { indexCoverage } from "../store.server";
import { getAlerts } from "./alerts.server";
import { mailConfigured, parseEmails, sendMail } from "../mail.server";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const n = (v: number) => Math.round(v).toLocaleString("en-GB");
const pctChange = (c: number | null, lowerIsBetter = false) => {
  if (c === null) return "";
  const good = lowerIsBetter ? c < 0 : c > 0;
  const color = Math.abs(c) < 0.005 ? "#616161" : good ? "#0c5132" : "#8e1f0b";
  return ` <span style="color:${color}">${c > 0 ? "▲" : c < 0 ? "▼" : "•"} ${Math.abs(c * 100).toFixed(0)}%</span>`;
};

export async function buildWeeklyReport(shop: string) {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const settings = await getSettings(shop);
  const [shopRow, scans, issues, fixes, conn, broken, idx, speed, kws, alerts] = await Promise.all([
    db.shop.findUnique({ where: { shop } }),
    db.scan.findMany({ where: { shop, status: "DONE" }, orderBy: { id: "desc" }, take: 2, select: { score: true, finishedAt: true } }),
    db.issue.groupBy({ by: ["severity"], where: { shop, status: "OPEN" }, _count: { _all: true } }),
    db.change.count({ where: { shop, appliedAt: { gte: weekAgo }, undoneAt: null, source: { not: "undo" } } }),
    db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } }),
    db.brokenUrl.count({ where: { shop, status: "OPEN" } }),
    indexCoverage(shop),
    db.pageSpeed.findFirst({ where: { shop, strategy: "mobile", url: { endsWith: "/" } }, orderBy: { checkedAt: "desc" }, select: { score: true, prevScore: true } }),
    db.trackedKeyword.findMany({ where: { shop }, include: { ranks: { where: { date: { gte: new Date(Date.now() - 15 * 86_400_000) } } } } }),
    getAlerts(shop),
  ]);

  const sev = (s: string) => issues.find((i) => i.severity === s)?._count._all ?? 0;
  const score = scans[0]?.score ?? shopRow?.healthScore ?? null;
  const prevScore = scans[1]?.score ?? null;

  let search: null | { clicks: number; impressions: number; position: number; c: number | null; i: number | null; p: number | null; top: { q: string; clicks: number }[] } = null;
  if (conn?.siteUrl) {
    try {
      const p = periods(7);
      const [now, before, top] = await Promise.all([
        searchAnalytics(shop, conn.siteUrl, p.current),
        searchAnalytics(shop, conn.siteUrl, p.previous),
        searchAnalytics(shop, conn.siteUrl, { ...p.current, dimensions: ["query"], rowLimit: 5 }),
      ]);
      const t = totals(now);
      const b = totals(before);
      search = {
        clicks: t.clicks, impressions: t.impressions, position: t.position,
        c: change(t.clicks, b.clicks), i: change(t.impressions, b.impressions), p: change(t.position, b.position),
        top: top.map((r) => ({ q: String(r.keys?.[0]), clicks: r.clicks })),
      };
    } catch {
      search = null;
    }
  }

  // Keyword movers: last 7 days vs the 7 before (impression-weighted position).
  const cut = Date.now() - 8 * 86_400_000;
  const w = (rows: { position: number; impressions: number }[]) => {
    const imp = rows.reduce((a, r) => a + r.impressions, 0);
    return imp ? rows.reduce((a, r) => a + r.position * r.impressions, 0) / imp : null;
  };
  const movers = kws
    .map((k) => {
      const now = w(k.ranks.filter((r) => r.date.getTime() >= cut));
      const before = w(k.ranks.filter((r) => r.date.getTime() < cut));
      return { keyword: k.keyword, now, delta: now !== null && before !== null ? before - now : null };
    })
    .filter((m) => m.delta !== null && Math.abs(m.delta) >= 0.5)
    .sort((a, b) => Math.abs(b.delta!) - Math.abs(a.delta!))
    .slice(0, 6);

  const checked = idx.reduce((a, g) => a + g.count, 0);
  const indexed = idx.filter((g) => /indexed/i.test(g.state || "") && !/not indexed/i.test(g.state || "")).reduce((a, g) => a + g.count, 0);
  const storeHandle = shop.replace(/\.myshopify\.com$/, "");
  const appUrl = `https://admin.shopify.com/store/${storeHandle}/apps/kapraye-seo-tools/app`;

  const rows: [string, string][] = [];
  rows.push(["SEO health score", score === null ? "Run a scan" : `${score}/100${prevScore !== null && prevScore !== score ? ` (was ${prevScore})` : ""}`]);
  rows.push(["Open issues", `${n(sev("high"))} high · ${n(sev("medium"))} medium · ${n(sev("low"))} low`]);
  rows.push(["Fixes applied this week", n(fixes)]);
  if (search) {
    rows.push(["Google clicks (7 days)", `${n(search.clicks)}${pctChange(search.c)}`]);
    rows.push(["Google views (7 days)", `${n(search.impressions)}${pctChange(search.i)}`]);
    rows.push(["Average position", `${search.position.toFixed(1)}${pctChange(search.p, true)}`]);
  }
  if (checked) rows.push(["Indexed by Google", `${n(indexed)} of ${n(checked)} checked URLs`]);
  if (broken) rows.push(["Broken URLs needing a redirect", n(broken)]);
  if (speed?.score !== null && speed?.score !== undefined) rows.push(["Home page speed (mobile)", `${speed.score}/100${speed.prevScore !== null && speed.prevScore !== speed.score ? ` (was ${speed.prevScore})` : ""}`]);

  const subject = `${settings.storeName} SEO weekly: score ${score ?? "–"}${search ? `, ${n(search.clicks)} Google clicks` : ""}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f1f1f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#303030">
<div style="max-width:600px;margin:0 auto;padding:24px">
<div style="background:#fff;border-radius:12px;padding:24px">
<h1 style="font-size:20px;margin:0 0 4px">${esc(settings.storeName)} SEO weekly report</h1>
<p style="margin:0 0 16px;color:#616161">Week to ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</p>
${alerts.length ? `<div style="background:#fff1e3;border-radius:8px;padding:12px 16px;margin:0 0 16px;font-size:14px"><h2 style="font-size:15px;margin:0 0 6px">Needs attention</h2><ul style="margin:0;padding-left:20px">${alerts.map((a) => `<li style="margin:4px 0"><strong>${esc(a.title)}</strong><br><span style="color:#616161">${esc(a.detail)}</span></li>`).join("")}</ul></div>` : ""}
<table style="width:100%;border-collapse:collapse;font-size:14px">
${rows.map(([k, v]) => `<tr><td style="padding:8px 0;border-bottom:1px solid #ebebeb;color:#616161">${esc(k)}</td><td style="padding:8px 0;border-bottom:1px solid #ebebeb;text-align:right;font-weight:600">${v}</td></tr>`).join("\n")}
</table>
${search?.top.length ? `<h2 style="font-size:15px;margin:20px 0 6px">Top searches</h2><ol style="margin:0;padding-left:20px;font-size:14px">${search.top.map((t) => `<li>${esc(t.q)} – ${n(t.clicks)} clicks</li>`).join("")}</ol>` : ""}
${movers.length ? `<h2 style="font-size:15px;margin:20px 0 6px">Keyword movers</h2><ul style="margin:0;padding-left:20px;font-size:14px">${movers.map((m) => `<li>${esc(m.keyword)}: now ${m.now!.toFixed(1)} <span style="color:${m.delta! > 0 ? "#0c5132" : "#8e1f0b"}">${m.delta! > 0 ? "▲" : "▼"} ${Math.abs(m.delta!).toFixed(1)}</span></li>`).join("")}</ul>` : ""}
<p style="margin:24px 0 0"><a href="${appUrl}" style="background:#303030;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">Open Kapraye SEO Studio</a></p>
</div>
<p style="font-size:12px;color:#8a8a8a;text-align:center">Turn this email off in Kapraye SEO Studio → Settings.</p>
</div></body></html>`;
  const text = [`${settings.storeName} SEO weekly report`, "", ...(alerts.length ? ["Needs attention:", ...alerts.map((a) => `- ${a.title}. ${a.detail}`), ""] : []), ...rows.map(([k, v]) => `${k}: ${v.replace(/<[^>]+>/g, "")}`), "", search?.top.length ? `Top searches: ${search.top.map((t) => t.q).join(", ")}` : "", "", appUrl].join("\n");
  return { subject, html, text };
}

export async function sendWeeklyReport(shop: string): Promise<string[]> {
  const settings = await getSettings(shop);
  const to = parseEmails(settings.reportEmails);
  if (!to.length) throw new Error("Add at least one email address for the weekly report in Settings.");
  const r = await buildWeeklyReport(shop);
  await sendMail(to, r.subject, r.html, r.text);
  await saveSettings(shop, { lastReportAt: new Date().toISOString() });
  return to;
}

/** Called by the cron worker: send each store's report once a week (after 07:00 UTC). */
export async function sendDueWeeklyReports(log: (m: string) => void) {
  if (!mailConfigured() || new Date().getUTCHours() < 7) return;
  const shops = await db.shop.findMany({ select: { shop: true } });
  for (const { shop } of shops) {
    const s = await getSettings(shop);
    if (!s.weeklyReport) continue;
    if (s.lastReportAt && Date.now() - Date.parse(s.lastReportAt) < 7 * 86_400_000 - 3_600_000) continue;
    try {
      const to = await sendWeeklyReport(shop);
      log(`weekly report sent for ${shop} to ${to.length} recipient(s)`);
    } catch (e) {
      log(`weekly report for ${shop} failed: ${(e as Error).message}`);
    }
  }
}
