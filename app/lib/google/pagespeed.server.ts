// Google PageSpeed Insights API: Lighthouse lab scores plus real-user Core Web Vitals (Chrome UX Report).
// Works without a key at low volume; set PAGESPEED_API_KEY (Google Cloud, "PageSpeed Insights API") for 25,000 tests a day.
const API = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

export interface SpeedResult {
  score: number | null;
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
  fcpMs: number | null;
  fieldCategory: string | null;
  fieldLcpMs: number | null;
  fieldInpMs: number | null;
  fieldCls: number | null;
  opportunities: { title: string; savingsMs: number }[];
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parsePageSpeed(d: any): SpeedResult {
  const lh = d?.lighthouseResult || {};
  const audits = lh.audits || {};
  const field = d?.loadingExperience?.metrics ? d.loadingExperience : d?.originLoadingExperience;
  const m = field?.metrics || {};
  const opportunities = Object.values(audits)
    .filter((a: any) => a?.details?.type === "opportunity" && (a.details.overallSavingsMs || 0) >= 100)
    .map((a: any) => ({ title: String(a.title), savingsMs: Math.round(a.details.overallSavingsMs) }))
    .sort((a, b) => b.savingsMs - a.savingsMs)
    .slice(0, 5);
  const score = num(lh.categories?.performance?.score);
  return {
    score: score === null ? null : Math.round(score * 100),
    lcpMs: num(audits["largest-contentful-paint"]?.numericValue) !== null ? Math.round(audits["largest-contentful-paint"].numericValue) : null,
    cls: num(audits["cumulative-layout-shift"]?.numericValue),
    tbtMs: num(audits["total-blocking-time"]?.numericValue) !== null ? Math.round(audits["total-blocking-time"].numericValue) : null,
    fcpMs: num(audits["first-contentful-paint"]?.numericValue) !== null ? Math.round(audits["first-contentful-paint"].numericValue) : null,
    fieldCategory: field?.overall_category ?? null,
    fieldLcpMs: num(m.LARGEST_CONTENTFUL_PAINT_MS?.percentile),
    fieldInpMs: num(m.INTERACTION_TO_NEXT_PAINT?.percentile),
    fieldCls: num(m.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile) !== null ? m.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : null,
    opportunities,
  };
}

export async function runPageSpeed(url: string, strategy: "mobile" | "desktop"): Promise<SpeedResult> {
  const q = new URLSearchParams({ url, strategy, category: "performance" });
  if (process.env.PAGESPEED_API_KEY) q.set("key", process.env.PAGESPEED_API_KEY);
  const res = await fetch(`${API}?${q}`, { signal: AbortSignal.timeout(90_000) });
  const d = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    const msg = d?.error?.message || `HTTP ${res.status}`;
    throw new Error(res.status === 429 ? `Google's free PageSpeed limit was reached. Add PAGESPEED_API_KEY to .env for more tests. (${msg})` : `PageSpeed: ${msg}`);
  }
  return parsePageSpeed(d);
}
