// Search Console: connect a Google account, then see clicks, impressions, CTR and position for the store,
// the top searches and pages, and quick wins (searches where the store is close to the top but rarely clicked).
import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useRevalidator } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import {
  GoogleError, bestSite, disconnect, googleConfigured, listSites, redirectUri, searchAnalytics, startSignIn, type Row, type Site,
} from "../lib/google/gsc.server";
import { RANGES, change, dailySeries, opportunities, periods, resourceFromUrl, shortPath, totals } from "../lib/google/report";
import { Muted, shortDate } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

// Search Console data changes slowly; keep a report for 10 minutes so moving around the app stays fast.
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; data: Report }>();

type Report = Awaited<ReturnType<typeof buildReport>>;

async function storeDomain(admin: { graphql: (q: string) => Promise<Response> }): Promise<string> {
  try {
    const res = await admin.graphql(`#graphql
      query { shop { primaryDomain { host } } }`);
    const d = (await res.json()) as any;
    return d?.data?.shop?.primaryDomain?.host || "";
  } catch {
    return "";
  }
}

async function buildReport(shop: string, siteUrl: string, days: number, country: string) {
  const p = periods(days);
  const c = country || undefined;
  const [now, before, daily, queries, pages] = await Promise.all([
    searchAnalytics(shop, siteUrl, { ...p.current, country: c }),
    searchAnalytics(shop, siteUrl, { ...p.previous, country: c }),
    searchAnalytics(shop, siteUrl, { ...p.current, dimensions: ["date"], country: c }),
    searchAnalytics(shop, siteUrl, { ...p.current, dimensions: ["query"], rowLimit: 500, country: c }),
    searchAnalytics(shop, siteUrl, { ...p.current, dimensions: ["page"], rowLimit: 100, country: c }),
  ]);

  // Link top pages to the store's own products, collections and pages, with their open SEO issues.
  const topPages = pages.slice(0, 25);
  const wanted = topPages.map((r) => resourceFromUrl(r.keys?.[0] ?? "")).filter(Boolean) as { type: string; handle: string }[];
  const resources = wanted.length
    ? await db.resource.findMany({
        where: { shop, OR: wanted.map((w) => ({ type: w.type, handle: w.handle })) },
        select: { type: true, handle: true, title: true, _count: { select: { issues: { where: { status: "OPEN" } } } } },
      })
    : [];
  const byKey = new Map(resources.map((r) => [`${r.type}:${r.handle}`, r]));

  const t = totals(now);
  const prev = totals(before);
  return {
    period: p.current,
    generatedAt: new Date().toISOString(),
    totals: t,
    changes: {
      clicks: change(t.clicks, prev.clicks),
      impressions: change(t.impressions, prev.impressions),
      ctr: change(t.ctr, prev.ctr),
      position: change(t.position, prev.position),
    },
    daily: dailySeries(daily, p.current.startDate, p.current.endDate),
    queries: queries.slice(0, 25).map(row),
    opportunities: opportunities(queries),
    pages: topPages.map((r) => {
      const url = r.keys?.[0] ?? "";
      const ref = resourceFromUrl(url);
      const res = ref ? byKey.get(`${ref.type}:${ref.handle}`) : undefined;
      return { ...row(r), url, path: shortPath(url), title: res?.title ?? null, openIssues: res?._count.issues ?? null };
    }),
  };
}

function row(r: Row) {
  return { key: r.keys?.[0] ?? "", clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const days = RANGES.includes(Number(url.searchParams.get("days")) as any) ? Number(url.searchParams.get("days")) : 28;
  const country = url.searchParams.get("country") === "gbr" ? "gbr" : "";

  if (!googleConfigured()) {
    return { state: "setup" as const, redirectUri: redirectUri() };
  }
  const conn = await db.googleConnection.findUnique({ where: { shop } });
  if (!conn) {
    return { state: "connect" as const, authUrl: await startSignIn(shop) };
  }

  const base = { email: conn.email, connectedAt: conn.connectedAt.toISOString(), days, country };
  let sites: Site[] = [];
  try {
    sites = await listSites(shop);
  } catch (err) {
    if (err instanceof GoogleError) {
      return { state: "error" as const, ...base, message: err.message, reconnect: err.reconnect, authUrl: err.reconnect ? await startSignIn(shop) : null };
    }
    throw err;
  }
  if (!sites.length) {
    return { state: "nosites" as const, ...base, authUrl: await startSignIn(shop) };
  }
  let siteUrl = conn.siteUrl && sites.some((s) => s.siteUrl === conn.siteUrl) ? conn.siteUrl : null;
  if (!siteUrl) {
    siteUrl = bestSite(sites, await storeDomain(admin));
    await db.googleConnection.update({ where: { shop }, data: { siteUrl } });
  }

  const key = `${shop}|${siteUrl}|${days}|${country}`;
  let report = cache.get(key);
  if (!report || Date.now() - report.at > CACHE_MS) {
    try {
      report = { at: Date.now(), data: await buildReport(shop, siteUrl!, days, country) };
      cache.set(key, report);
    } catch (err) {
      if (err instanceof GoogleError) {
        return { state: "error" as const, ...base, message: err.message, reconnect: err.reconnect, authUrl: err.reconnect ? await startSignIn(shop) : null };
      }
      throw err;
    }
  }
  return { state: "ready" as const, ...base, siteUrl: siteUrl!, sites: sites.map((s) => s.siteUrl), report: report.data };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "site") {
    await db.googleConnection.update({ where: { shop }, data: { siteUrl: String(form.get("siteUrl") || "") || null } });
    return { ok: true };
  }
  if (intent === "refresh") {
    for (const k of cache.keys()) if (k.startsWith(`${shop}|`)) cache.delete(k);
    return { ok: true };
  }
  if (intent === "disconnect") {
    await disconnect(shop);
    for (const k of cache.keys()) if (k.startsWith(`${shop}|`)) cache.delete(k);
    return { ok: true };
  }
  return { ok: false };
};

const n = (v: number) => Math.round(v).toLocaleString("en-GB");
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const pos = (v: number) => v.toFixed(1);

export default function SearchConsole() {
  const d = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const fetcher = useFetcher();
  const revalidator = useRevalidator();
  const [waiting, setWaiting] = useState(false);

  // After "Connect" opens Google in a new tab, check every 4 s (for up to 5 minutes) whether it finished.
  useEffect(() => {
    if (!waiting || d.state === "ready") return;
    const started = Date.now();
    const t = setInterval(() => {
      if (Date.now() - started > 5 * 60_000) return setWaiting(false);
      if (revalidator.state === "idle") revalidator.revalidate();
    }, 4000);
    return () => clearInterval(t);
  }, [waiting, d.state, revalidator]);

  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(window.location.search);
    if (v) p.set(k, v);
    else p.delete(k);
    navigate(`/app/search-console?${p.toString()}`);
  };

  const connectButton = (label: string, authUrl: string | null | undefined) =>
    authUrl ? (
      <s-button variant="primary" href={authUrl} target="_blank" onClick={() => setWaiting(true)}>
        {label}
      </s-button>
    ) : null;

  if (d.state === "setup") {
    return (
      <s-page heading="Search Console">
        <SectionTabs />
        <s-section heading="Set up the Google connection first">
          <s-stack gap="base">
            <s-paragraph>
              To connect Google Search Console, the server needs a Google OAuth client. In Google Cloud Console: enable the
              Google Search Console API, set up the OAuth consent screen (External, then Publish), and create an OAuth
              client ID of type Web application with this redirect URI:
            </s-paragraph>
            <s-text type="strong">{d.redirectUri}</s-text>
            <s-paragraph>
              Then add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the server .env file and press Restart in Setup Node.js App.
              The full steps are in DEPLOY.md.
            </s-paragraph>
          </s-stack>
        </s-section>
      </s-page>
    );
  }

  if (d.state === "connect") {
    return (
      <s-page heading="Search Console">
        <SectionTabs />
        <s-section heading="Connect Google Search Console">
          <s-stack gap="base">
            <s-paragraph>
              See how kapraye.com does in Google search: clicks, impressions, click-through rate and average position, your
              top searches and pages, and quick wins. The app only reads Search Console data; it never changes anything in Google.
            </s-paragraph>
            <s-paragraph>
              Google opens in a new tab. Sign in with the Google account that owns the kapraye.com property and allow access.
            </s-paragraph>
            <s-stack direction="inline" gap="base" alignItems="center">
              {connectButton("Connect Google Search Console", d.authUrl)}
              {waiting && <Muted>Waiting for Google… this page updates by itself when you finish.</Muted>}
            </s-stack>
          </s-stack>
        </s-section>
      </s-page>
    );
  }

  const header = (
    <s-stack direction="inline" gap="base" alignItems="center">
      <Muted>
        Connected{d.email ? ` as ${d.email}` : ""} since {shortDate(d.connectedAt)}
      </Muted>
      <s-button variant="tertiary" onClick={() => fetcher.submit({ intent: "disconnect" }, { method: "POST" })}>
        Disconnect
      </s-button>
    </s-stack>
  );

  if (d.state === "error" || d.state === "nosites") {
    return (
      <s-page heading="Search Console">
        <SectionTabs />
        <s-section>
          <s-stack gap="base">
            {header}
            <s-banner tone="warning" heading={d.state === "nosites" ? "No Search Console properties found" : "Search Console could not be read"}>
              {d.state === "nosites"
                ? "This Google account has no verified Search Console properties. Connect the account that owns kapraye.com."
                : d.message}
            </s-banner>
            {connectButton("Connect a different Google account", d.authUrl)}
          </s-stack>
        </s-section>
      </s-page>
    );
  }

  const r = d.report;
  return (
    <s-page heading="Search Console">
      <SectionTabs />
      <s-button slot="secondary-actions" onClick={() => fetcher.submit({ intent: "refresh" }, { method: "POST" })}>
        Refresh
      </s-button>

      <s-section>
        <s-stack gap="base">
          {header}
          <s-stack direction="inline" gap="base" alignItems="end">
            {d.sites.length > 1 && (
              <s-select label="Property" value={d.siteUrl} onChange={(e) => fetcher.submit({ intent: "site", siteUrl: e.currentTarget.value }, { method: "POST" })}>
                {d.sites.map((s) => (
                  <s-option key={s} value={s}>{s}</s-option>
                ))}
              </s-select>
            )}
            <s-select label="Period" value={String(d.days)} onChange={(e) => setParam("days", e.currentTarget.value)}>
              {RANGES.map((x) => (
                <s-option key={x} value={String(x)}>Last {x} days</s-option>
              ))}
            </s-select>
            <s-select label="Country" value={d.country} onChange={(e) => setParam("country", e.currentTarget.value)}>
              <s-option value="">All countries</s-option>
              <s-option value="gbr">United Kingdom</s-option>
            </s-select>
          </s-stack>
          <Muted>
            {d.siteUrl} · {r.period.startDate} to {r.period.endDate}, compared with the {d.days} days before · updated {shortDate(r.generatedAt)}
          </Muted>
        </s-stack>
      </s-section>

      <s-section>
        <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
          <Stat label="Clicks" value={n(r.totals.clicks)} delta={r.changes.clicks} />
          <Stat label="Impressions" value={n(r.totals.impressions)} delta={r.changes.impressions} />
          <Stat label="Click-through rate" value={pct(r.totals.ctr)} delta={r.changes.ctr} />
          <Stat label="Average position" value={pos(r.totals.position)} delta={r.changes.position} lowerIsBetter />
        </s-grid>
      </s-section>

      <s-section heading="Clicks per day">
        <DailyChart days={r.daily} />
      </s-section>

      <s-section heading="Quick wins">
        <s-stack gap="small">
          <Muted>
            Searches where kapraye.com already shows in positions 4 to 20 but few people click. Better titles and descriptions on
            the matching pages usually lift these first.
          </Muted>
          {r.opportunities.length ? (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Search</s-table-header>
                <s-table-header format="numeric">Impressions</s-table-header>
                <s-table-header format="numeric">Clicks</s-table-header>
                <s-table-header format="numeric">CTR</s-table-header>
                <s-table-header format="numeric">Position</s-table-header>
                <s-table-header>Why</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {r.opportunities.map((o) => (
                  <s-table-row key={o.query}>
                    <s-table-cell>{o.query}</s-table-cell>
                    <s-table-cell>{n(o.impressions)}</s-table-cell>
                    <s-table-cell>{n(o.clicks)}</s-table-cell>
                    <s-table-cell>{pct(o.ctr)}</s-table-cell>
                    <s-table-cell>{pos(o.position)}</s-table-cell>
                    <s-table-cell>{o.reason}</s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          ) : (
            <Muted>No quick wins in this period.</Muted>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Top searches">
        <MetricTable rows={r.queries.map((q) => ({ id: q.key, label: <>{q.key}</>, ...q }))} first="Search" />
      </s-section>

      <s-section heading="Top pages">
        <MetricTable
          first="Page"
          rows={r.pages.map((p) => ({
            id: p.url,
            label: (
              <s-stack gap="small-300">
                <s-link href={p.url} target="_blank">{p.title || p.path}</s-link>
                {p.title && <Muted>{p.path}</Muted>}
                {p.openIssues ? (
                  <s-link href={`/app/issues?q=${encodeURIComponent(p.title || "")}`}>
                    {p.openIssues} open SEO {p.openIssues === 1 ? "issue" : "issues"}
                  </s-link>
                ) : null}
              </s-stack>
            ),
            ...p,
          }))}
        />
      </s-section>
    </s-page>
  );
}

function Stat({ label, value, delta, lowerIsBetter = false }: { label: string; value: string; delta: number | null; lowerIsBetter?: boolean }) {
  const good = delta === null ? null : lowerIsBetter ? delta < 0 : delta > 0;
  return (
    <s-box padding="base" border="base" borderRadius="base">
      <s-stack gap="small-300">
        <Muted>{label}</Muted>
        <s-heading>{value}</s-heading>
        {delta === null ? (
          <Muted>No earlier data</Muted>
        ) : (
          <s-text tone={Math.abs(delta) < 0.005 ? "neutral" : good ? "success" : "critical"}>
            {delta > 0 ? "▲" : delta < 0 ? "▼" : "•"} {Math.abs(delta * 100).toFixed(1)}% vs previous
          </s-text>
        )}
      </s-stack>
    </s-box>
  );
}

function DailyChart({ days }: { days: { date: string; clicks: number; impressions: number }[] }) {
  const max = Math.max(1, ...days.map((x) => x.clicks));
  const w = 100 / days.length;
  return (
    <s-stack gap="small-200">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" style={{ width: "100%", height: 160, display: "block" }} role="img" aria-label="Clicks per day">
        {days.map((x, i) => {
          const h = (x.clicks / max) * 38;
          return (
            <rect key={x.date} x={i * w + w * 0.15} y={40 - h} width={w * 0.7} height={Math.max(h, 0.3)} fill="#2c6ecb" rx="0.4">
              <title>{`${x.date}: ${x.clicks.toLocaleString("en-GB")} clicks, ${x.impressions.toLocaleString("en-GB")} impressions`}</title>
            </rect>
          );
        })}
      </svg>
      <s-stack direction="inline" justifyContent="space-between">
        <Muted>{days[0]?.date}</Muted>
        <Muted>Highest day: {max.toLocaleString("en-GB")} clicks · hover a bar for details</Muted>
        <Muted>{days[days.length - 1]?.date}</Muted>
      </s-stack>
    </s-stack>
  );
}

function MetricTable({
  rows,
  first,
}: {
  first: string;
  rows: { id: string; label: React.ReactNode; clicks: number; impressions: number; ctr: number; position: number }[];
}) {
  if (!rows.length) return <Muted>No data for this period.</Muted>;
  return (
    <s-table>
      <s-table-header-row>
        <s-table-header listSlot="primary">{first}</s-table-header>
        <s-table-header format="numeric">Clicks</s-table-header>
        <s-table-header format="numeric">Impressions</s-table-header>
        <s-table-header format="numeric">CTR</s-table-header>
        <s-table-header format="numeric">Position</s-table-header>
      </s-table-header-row>
      <s-table-body>
        {rows.map((x) => (
          <s-table-row key={x.id}>
            <s-table-cell>{x.label}</s-table-cell>
            <s-table-cell>{n(x.clicks)}</s-table-cell>
            <s-table-cell>{n(x.impressions)}</s-table-cell>
            <s-table-cell>{pct(x.ctr)}</s-table-cell>
            <s-table-cell>{pos(x.position)}</s-table-cell>
          </s-table-row>
        ))}
      </s-table-body>
    </s-table>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
