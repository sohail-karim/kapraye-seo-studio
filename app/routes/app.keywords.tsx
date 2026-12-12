// Keyword tracker: the store's position in Google for chosen phrases, day by day, from Search Console.
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ACTIVE, enqueue } from "../lib/jobs/queue.server";
import { normaliseKeyword } from "../lib/jobs/keywords.server";
import { searchAnalytics } from "../lib/google/gsc.server";
import { periods } from "../lib/google/report";
import { Muted, shortDate } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

const MAX_KEYWORDS = 200;

function weighted(rows: { position: number; impressions: number }[]) {
  const imp = rows.reduce((a, r) => a + r.impressions, 0);
  if (!imp) return null;
  return rows.reduce((a, r) => a + r.position * r.impressions, 0) / imp;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const conn = await db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } });
  const since = new Date(Date.now() - 91 * 86_400_000);
  const [kws, running] = await Promise.all([
    db.trackedKeyword.findMany({
      where: { shop },
      orderBy: { createdAt: "asc" },
      include: { ranks: { where: { date: { gte: since } }, orderBy: { date: "asc" } } },
    }),
    db.job.findFirst({ where: { shop, type: "KEYWORD_SYNC", status: { in: ACTIVE } }, select: { id: true } }),
  ]);

  const day = (n: number) => new Date(Date.now() - n * 86_400_000);
  const rows = kws.map((k) => {
    const last7 = k.ranks.filter((r) => r.date >= day(8));
    const prev7 = k.ranks.filter((r) => r.date < day(8) && r.date >= day(15));
    const last28 = k.ranks.filter((r) => r.date >= day(29));
    const now = weighted(last7);
    const before = weighted(prev7);
    return {
      id: k.id,
      keyword: k.keyword,
      country: k.country,
      topPage: k.topPage,
      syncedAt: k.syncedAt?.toISOString() ?? null,
      position: now,
      change: now !== null && before !== null ? before - now : null, // positive = moved up
      clicks: last28.reduce((a, r) => a + r.clicks, 0),
      impressions: last28.reduce((a, r) => a + r.impressions, 0),
      series: k.ranks.map((r) => ({ d: r.date.toISOString().slice(0, 10), p: r.position })),
    };
  });

  // Ideas: the store's top searches that are not tracked yet.
  let ideas: { keyword: string; impressions: number; position: number }[] = [];
  if (conn?.siteUrl) {
    try {
      const p = periods(28);
      const top = await searchAnalytics(shop, conn.siteUrl, { ...p.current, dimensions: ["query"], rowLimit: 60 });
      const tracked = new Set(kws.map((k) => k.keyword));
      ideas = top
        .map((r) => ({ keyword: normaliseKeyword(String(r.keys?.[0] ?? "")), impressions: r.impressions, position: r.position }))
        .filter((r) => r.keyword && !tracked.has(r.keyword))
        .slice(0, 15);
    } catch {
      ideas = [];
    }
  }
  return { connected: !!conn?.siteUrl, rows, ideas, running: !!running, max: MAX_KEYWORDS };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const body = await request.json();

  if (body.intent === "add") {
    const country = body.country === "gbr" ? "gbr" : "";
    const words = [...new Set(String(body.keywords || "").split(/[\n,]/).map(normaliseKeyword).filter((w) => w.length >= 2))];
    const have = await db.trackedKeyword.count({ where: { shop } });
    const room = Math.max(0, MAX_KEYWORDS - have);
    const ids: number[] = [];
    for (const keyword of words.slice(0, room)) {
      const k = await db.trackedKeyword.upsert({ where: { shop_keyword_country: { shop, keyword, country } }, create: { shop, keyword, country }, update: {} });
      ids.push(k.id);
    }
    if (ids.length) await enqueue(shop, "KEYWORD_SYNC", `Keyword history (${ids.length})`, { ids }, 1);
    const skipped = words.length - ids.length;
    return { ok: true, message: `Tracking ${ids.length} keyword${ids.length === 1 ? "" : "s"}; loading 90 days of history now.${skipped ? ` ${skipped} skipped (limit ${MAX_KEYWORDS}).` : ""}` };
  }
  if (body.intent === "remove") {
    await db.trackedKeyword.deleteMany({ where: { shop, id: Number(body.id) } });
    return { ok: true };
  }
  if (body.intent === "sync") {
    const running = await db.job.findFirst({ where: { shop, type: "KEYWORD_SYNC", status: { in: ACTIVE } } });
    if (!running) await enqueue(shop, "KEYWORD_SYNC", "Keyword positions", {}, 1);
    return { ok: true, message: "Updating positions from Search Console." };
  }
  return { ok: false, message: "Unknown request" };
};

export default function Keywords() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [text, setText] = useState("");
  const [country, setCountry] = useState("gbr");
  const post = (data: Record<string, unknown>) => fetcher.submit(data as any, { method: "POST", encType: "application/json" });

  if (!d.connected) {
    return (
      <s-page heading="Keywords">
        <SectionTabs />
        <s-section>
          <s-stack gap="base">
            <s-paragraph>The keyword tracker reads positions from Google Search Console. Connect it first.</s-paragraph>
            <s-link href="/app/search-console">Go to Search Console</s-link>
          </s-stack>
        </s-section>
      </s-page>
    );
  }

  return (
    <s-page heading="Keywords">
      <SectionTabs />
      <s-button slot="secondary-actions" disabled={d.running || !d.rows.length} onClick={() => post({ intent: "sync" })}>
        {d.running ? "Updating…" : "Update now"}
      </s-button>
      {fetcher.data?.message && fetcher.state === "idle" && <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>}

      <s-section heading="Track keywords">
        <s-stack gap="base">
          <Muted>
            One phrase per line, as shoppers type it, for example "maria b lawn" or "pakistani wedding dresses uk". Positions come
            from Google Search Console and update every day; Google only reports a position on days the store appeared for that search.
          </Muted>
          <s-grid gridTemplateColumns="3fr 1fr" gap="base">
            <s-text-area label="Keywords" rows={3} value={text} onInput={(e) => setText(e.currentTarget.value)} />
            <s-stack gap="small">
              <s-select label="Country" value={country} onChange={(e) => setCountry(e.currentTarget.value)}>
                <s-option value="gbr">United Kingdom</s-option>
                <s-option value="">All countries</s-option>
              </s-select>
              <s-button variant="primary" disabled={!text.trim()} loading={fetcher.state !== "idle"} onClick={() => { post({ intent: "add", keywords: text, country }); setText(""); }}>
                Track
              </s-button>
            </s-stack>
          </s-grid>
          {d.ideas.length > 0 && (
            <s-stack gap="small-200">
              <Muted>Your top searches on Google (last 28 days). Click to add:</Muted>
              <s-stack direction="inline" gap="small-200">
                {d.ideas.map((i) => (
                  <s-clickable-chip key={i.keyword} onClick={() => setText((t) => (t.trim() ? `${t.trim()}\n${i.keyword}` : i.keyword))}>
                    {`${i.keyword} · #${i.position.toFixed(0)}`}
                  </s-clickable-chip>
                ))}
              </s-stack>
            </s-stack>
          )}
        </s-stack>
      </s-section>

      <s-section heading={`Tracked keywords (${d.rows.length} of ${d.max})`} padding="none">
        {d.rows.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Keyword</s-table-header>
              <s-table-header format="numeric">Position (7 days)</s-table-header>
              <s-table-header>Last 90 days</s-table-header>
              <s-table-header format="numeric">Clicks (28 days)</s-table-header>
              <s-table-header format="numeric">Views (28 days)</s-table-header>
              <s-table-header>Action</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.rows.map((r) => (
                <s-table-row key={r.id}>
                  <s-table-cell>
                    <s-stack gap="small-300">
                      <s-text type="strong">{r.keyword}</s-text>
                      <Muted>
                        {r.country === "gbr" ? "UK" : "All countries"}
                        {r.topPage ? ` · ${r.topPage.replace(/^https?:\/\/[^/]+/, "")}` : ""}
                        {r.syncedAt ? "" : " · loading…"}
                      </Muted>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    {r.position === null ? (
                      <Muted>Not seen</Muted>
                    ) : (
                      <s-stack gap="small-300">
                        <s-text type="strong">{r.position.toFixed(1)}</s-text>
                        {r.change !== null && Math.abs(r.change) >= 0.1 && (
                          <s-text tone={r.change > 0 ? "success" : "critical"}>
                            {r.change > 0 ? `▲ ${r.change.toFixed(1)}` : `▼ ${Math.abs(r.change).toFixed(1)}`}
                          </s-text>
                        )}
                      </s-stack>
                    )}
                  </s-table-cell>
                  <s-table-cell><Spark series={r.series} /></s-table-cell>
                  <s-table-cell>{r.clicks.toLocaleString("en-GB")}</s-table-cell>
                  <s-table-cell>{r.impressions.toLocaleString("en-GB")}</s-table-cell>
                  <s-table-cell>
                    <s-button variant="tertiary" onClick={() => post({ intent: "remove", id: r.id })}>Remove</s-button>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-box padding="base"><Muted>No keywords yet. Add a few above.</Muted></s-box>
        )}
      </s-section>
      {d.rows.some((r) => r.syncedAt) && (
        <Muted>Last updated {shortDate(d.rows.map((r) => r.syncedAt).filter(Boolean).sort().pop() as string)}. Updates daily through the background worker.</Muted>
      )}
    </s-page>
  );
}

/** Position over time; higher on the chart = better (position 1 at the top). */
function Spark({ series }: { series: { d: string; p: number }[] }) {
  if (series.length < 2) return <Muted>{series.length ? `#${series[0].p.toFixed(0)} on ${series[0].d}` : "No data yet"}</Muted>;
  const W = 140;
  const H = 34;
  const t0 = Date.parse(series[0].d);
  const t1 = Date.parse(series[series.length - 1].d) || t0 + 1;
  const worst = Math.max(...series.map((s) => s.p));
  const best = Math.min(...series.map((s) => s.p));
  const span = Math.max(worst - best, 1);
  const pts = series.map((s) => {
    const x = ((Date.parse(s.d) - t0) / Math.max(t1 - t0, 1)) * (W - 4) + 2;
    const y = ((s.p - best) / span) * (H - 6) + 3;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={W} height={H} role="img" aria-label={`Position from ${series[0].p.toFixed(0)} to ${series[series.length - 1].p.toFixed(0)}`}>
      <title>{`Best ${best.toFixed(1)}, worst ${worst.toFixed(1)}`}</title>
      <polyline points={pts.join(" ")} fill="none" stroke="#2c6ecb" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
