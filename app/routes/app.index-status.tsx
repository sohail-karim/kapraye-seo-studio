// Index status: which store URLs Google has indexed, and why the others are not, from the URL Inspection API.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ACTIVE, enqueue } from "../lib/jobs/queue.server";
import { DAILY_CAP, RECHECK_DAYS, checksInLast24h } from "../lib/jobs/index-check.server";
import { indexCoverage, liveResourceIds } from "../lib/store.server";
import { Muted, adminUrl, shortDate } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

const PAGE = 50;

// Plain-English meaning and the usual fix for Google's coverage states.
const EXPLAIN: Record<string, { tone: "success" | "warning" | "critical" | "neutral"; why: string }> = {
  "Submitted and indexed": { tone: "success", why: "In Google and listed in your sitemap." },
  "Indexed, not submitted in sitemap": { tone: "success", why: "In Google, but not in your sitemap. Fine for most pages." },
  "Crawled - currently not indexed": { tone: "warning", why: "Google read the page but chose not to list it, usually thin or near-duplicate content. Improve the description, title and unique text." },
  "Discovered - currently not indexed": { tone: "warning", why: "Google knows the URL but has not crawled it yet. Link to it from collections and keep the sitemap clean." },
  "URL is unknown to Google": { tone: "warning", why: "Google has never seen this URL. Make sure it is linked from a collection and in the sitemap." },
  "Excluded by ‘noindex’ tag": { tone: "neutral", why: "Hidden on purpose with noindex (for example an empty collection the app hid)." },
  "Alternate page with proper canonical tag": { tone: "neutral", why: "A duplicate URL that points to the main one. Usually fine." },
  "Duplicate, Google chose different canonical than user": { tone: "critical", why: "Google treats this as a copy of another page. Make titles and descriptions unique." },
  "Duplicate without user-selected canonical": { tone: "critical", why: "Google sees duplicates with no canonical. Check theme canonical tags." },
  "Not found (404)": { tone: "critical", why: "The page is gone. Add a redirect to a similar product or collection." },
  "Soft 404": { tone: "critical", why: "The page looks empty to Google, often a sold-out or empty collection. Add products or hide it." },
  "Blocked by robots.txt": { tone: "critical", why: "robots.txt stops Google from crawling this URL." },
  "Page with redirect": { tone: "neutral", why: "This URL redirects elsewhere. Fine if intended." },
  "Server error (5xx)": { tone: "critical", why: "Google got a server error. Usually temporary; check again later." },
};

const explain = (s: string | null) => (s && EXPLAIN[s]) || { tone: "neutral" as const, why: s ? "" : "Not checked yet or Google gave no state." };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const state = url.searchParams.get("state") || "";
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));

  const conn = await db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } });
  const liveIds = await liveResourceIds(shop); // hidden and removed pages keep old results that no longer count
  const where = { shop, resourceId: { in: liveIds }, ...(state === "__error" ? { error: { not: null } } : state ? { coverageState: state } : {}) };
  const [groups, eligible, total, rows, used, job, lastCheck] = await Promise.all([
    indexCoverage(shop, liveIds),
    db.resource.count({ where: { shop, seoHidden: false, OR: [{ status: null }, { status: "ACTIVE" }] } }),
    db.indexStatus.count({ where }),
    db.indexStatus.findMany({ where, orderBy: [{ checkedAt: "desc" }], skip: (page - 1) * PAGE, take: PAGE }),
    checksInLast24h(shop),
    db.job.findFirst({ where: { shop, type: "INDEX_CHECK", status: { in: ACTIVE } }, select: { id: true, message: true } }),
    db.indexStatus.findFirst({ where: { shop }, orderBy: { checkedAt: "desc" }, select: { checkedAt: true } }),
  ]);
  const resources = await db.resource.findMany({
    where: { id: { in: rows.map((r) => r.resourceId).filter((x): x is number => x !== null) } },
    select: { id: true, title: true, gid: true },
  });
  const byId = new Map(resources.map((r) => [r.id, r]));
  const checked = groups.reduce((a, g) => a + g.count, 0);
  const indexed = groups.filter((g) => explain(g.state).tone === "success").reduce((a, g) => a + g.count, 0);

  return {
    connected: !!conn?.siteUrl,
    siteUrl: conn?.siteUrl ?? null,
    state,
    page,
    pages: Math.max(1, Math.ceil(total / PAGE)),
    total,
    eligible,
    checked,
    indexed,
    used,
    cap: DAILY_CAP,
    recheckDays: RECHECK_DAYS,
    running: job,
    lastCheck: lastCheck?.checkedAt.toISOString() ?? null,
    groups: groups
      .map((g) => ({ state: g.state ?? "(no state)", raw: g.state, count: g.count, tone: explain(g.state).tone }))
      .sort((a, b) => b.count - a.count),
    rows: rows.map((r) => ({
      id: r.id,
      url: r.url,
      title: r.resourceId ? byId.get(r.resourceId)?.title ?? null : null,
      gid: r.resourceId ? byId.get(r.resourceId)?.gid ?? null : null,
      coverageState: r.coverageState,
      googleCanonical: r.googleCanonical,
      userCanonical: r.userCanonical,
      lastCrawlTime: r.lastCrawlTime?.toISOString() ?? null,
      checkedAt: r.checkedAt.toISOString(),
      error: r.error,
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const running = await db.job.findFirst({ where: { shop, type: "INDEX_CHECK", status: { in: ACTIVE } } });
  if (running) return { ok: true, message: "A check is already running; see the progress panel above." };
  if (form.get("intent") === "checkOne") {
    await enqueue(shop, "INDEX_CHECK", "Index check (1 URL)", { urls: [String(form.get("url"))] }, 1);
    return { ok: true, message: "Checking that URL with Google now." };
  }
  await enqueue(shop, "INDEX_CHECK", "Index status check", {}, 0);
  return { ok: true, message: "Index check started. Progress shows at the top of the page." };
};

export default function IndexStatus() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(window.location.search);
    if (v) p.set(k, v);
    else p.delete(k);
    if (k !== "page") p.delete("page");
    navigate(`/app/index-status?${p.toString()}`);
  };

  if (!d.connected) {
    return (
      <s-page heading="Index status">
        <SectionTabs />
        <s-section>
          <s-stack gap="base">
            <s-paragraph>Index status uses Google Search Console. Connect it first, then come back here.</s-paragraph>
            <s-link href="/app/search-console">Go to Search Console</s-link>
          </s-stack>
        </s-section>
      </s-page>
    );
  }

  return (
    <s-page heading="Index status">
      <SectionTabs />
      <s-button slot="primary-action" variant="primary" disabled={!!d.running} onClick={() => fetcher.submit({ intent: "checkAll" }, { method: "POST" })}>
        {d.running ? "Check running…" : d.checked ? "Check again" : "Check all URLs"}
      </s-button>
      {fetcher.data?.message && <s-banner tone="info">{fetcher.data.message}</s-banner>}

      <s-section>
        <s-stack gap="base">
          <s-paragraph>
            Asks Google, URL by URL, whether each live product, collection and page is in its index and, if not, why. Google allows
            about 2,000 checks a day, so a full store takes a few days; URLs are rechecked every {d.recheckDays} days, automatically. Hidden pages are left out.
          </s-paragraph>
          <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
            <Tile label="Checked" value={`${d.checked.toLocaleString("en-GB")} / ${d.eligible.toLocaleString("en-GB")}`} />
            <Tile label="Indexed" value={d.checked ? `${d.indexed.toLocaleString("en-GB")} (${Math.round((d.indexed / d.checked) * 100)}%)` : "–"} />
            <Tile label="Not indexed" value={(d.checked - d.indexed).toLocaleString("en-GB")} />
            <Tile label="Google checks used today" value={`${d.used.toLocaleString("en-GB")} / ${d.cap.toLocaleString("en-GB")}`} />
          </s-grid>
          <Muted>
            Property {d.siteUrl} · last check {shortDate(d.lastCheck)}
          </Muted>
        </s-stack>
      </s-section>

      {d.groups.length > 0 && (
        <s-section heading="By Google status">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Status</s-table-header>
              <s-table-header format="numeric">URLs</s-table-header>
              <s-table-header>What it means</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.groups.map((g) => (
                <s-table-row key={g.state}>
                  <s-table-cell>
                    <s-link onClick={() => setParam("state", g.raw ?? "")}>
                      <s-badge tone={g.tone}>{g.state}</s-badge>
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>{g.count.toLocaleString("en-GB")}</s-table-cell>
                  <s-table-cell>{explain(g.raw).why}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      )}

      <s-section heading={d.state ? `URLs: ${d.state === "__error" ? "check failed" : d.state}` : "All checked URLs"}>
        <s-stack gap="small">
          {d.state && (
            <s-link onClick={() => setParam("state", "")}>Show all</s-link>
          )}
          {d.rows.length ? (
            <s-table
              paginate
              hasPreviousPage={d.page > 1}
              hasNextPage={d.page < d.pages}
              onPreviousPage={() => setParam("page", String(d.page - 1))}
              onNextPage={() => setParam("page", String(d.page + 1))}
            >
              <s-table-header-row>
                <s-table-header listSlot="primary">Page</s-table-header>
                <s-table-header>Google status</s-table-header>
                <s-table-header>Last crawled</s-table-header>
                <s-table-header>Action</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {d.rows.map((r) => {
                  const e = explain(r.coverageState);
                  const otherCanonical = r.googleCanonical && r.userCanonical && r.googleCanonical !== r.userCanonical;
                  return (
                    <s-table-row key={r.id}>
                      <s-table-cell>
                        <s-stack gap="small-300">
                          {r.gid ? <s-link href={adminUrl(r.gid)} target="_blank">{r.title}</s-link> : <s-text>{r.title || r.url}</s-text>}
                          <s-link href={r.url} target="_blank">{r.url.replace(/^https?:\/\/[^/]+/, "")}</s-link>
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack gap="small-300">
                          {r.error ? <s-badge tone="critical">Check failed</s-badge> : <s-badge tone={e.tone}>{r.coverageState || "No state"}</s-badge>}
                          {r.error && <Muted>{r.error}</Muted>}
                          {otherCanonical && <Muted>Google prefers {r.googleCanonical}</Muted>}
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>{r.lastCrawlTime ? shortDate(r.lastCrawlTime) : "never"}</s-table-cell>
                      <s-table-cell>
                        <s-button variant="tertiary" disabled={!!d.running} onClick={() => fetcher.submit({ intent: "checkOne", url: r.url }, { method: "POST" })}>
                          Recheck
                        </s-button>
                      </s-table-cell>
                    </s-table-row>
                  );
                })}
              </s-table-body>
            </s-table>
          ) : (
            <Muted>{d.checked ? "No URLs with this status." : "No URLs checked yet. Click Check all URLs."}</Muted>
          )}
          {d.total > 0 && <Muted>{d.total.toLocaleString("en-GB")} URLs · page {d.page} of {d.pages}</Muted>}
        </s-stack>
      </s-section>
    </s-page>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <s-box padding="base" border="base" borderRadius="base">
      <s-stack gap="small-300">
        <Muted>{label}</Muted>
        <s-heading>{value}</s-heading>
      </s-stack>
    </s-box>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
