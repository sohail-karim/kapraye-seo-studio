// Dashboard: health score, issue groups with one-click fixes, AI status.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ISSUE_CODES, type IssueCode } from "../lib/seo/checks";
import { issueCounts } from "../lib/store.server";
import { enqueue, enqueueScan } from "../lib/jobs/queue.server";
import { countGeneratable } from "../lib/jobs/generate.server";
import { paidSpendThisMonthUsd } from "../lib/ai/engine.server";
import { getSettings } from "../lib/settings.server";
import { Muted, SeverityBadge, shortDate } from "../components/ui";
import { withBase } from "../lib/paths";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [shopRow, counts, byType, pending, providers, changes, lastScan, settings, spend] = await Promise.all([
    db.shop.findUnique({ where: { shop } }),
    issueCounts(shop),
    db.resource.groupBy({ by: ["type"], where: { shop }, _count: { _all: true } }),
    db.suggestion.count({ where: { shop, status: "PENDING" } }),
    db.aiProvider.findMany({ where: { shop, enabled: true }, select: { name: true, isPaid: true } }),
    db.change.count({ where: { shop, undoneAt: null, source: { not: "undo" } } }),
    db.scan.findFirst({ where: { shop }, orderBy: { startedAt: "desc" } }),
    getSettings(shop),
    paidSpendThisMonthUsd(shop),
  ]);
  return {
    score: shopRow?.healthScore ?? null,
    lastScanAt: shopRow?.lastScanAt ?? null,
    lastScanStatus: lastScan?.status ?? null,
    counts,
    byType: Object.fromEntries(byType.map((r) => [r.type, r._count._all])) as Record<string, number>,
    pending,
    providers,
    changes,
    budget: settings.monthlyBudgetUsd,
    spend,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "scan") {
    await enqueueScan(session.shop);
    return { ok: true, message: "Scan started" };
  }
  if (intent === "fix") {
    const codes = String(form.get("codes") || "").split(",").filter(Boolean);
    const total = await countGeneratable(session.shop, { codes });
    if (!total) return { ok: false, message: "Nothing left to fix for this issue (or fixes are already waiting for review)." };
    const label = codes.length === 1 ? `Write fixes: ${ISSUE_CODES[codes[0] as IssueCode]?.label}` : "Write fixes";
    await enqueue(session.shop, "GENERATE", label, { codes }, total);
    return { ok: true, message: `Writing ${total} fixes. They will appear on the Review page.` };
  }
  return { ok: false, message: "Unknown action" };
};

const GROUPS: { heading: string; codes: IssueCode[] }[] = [
  { heading: "Stop Google indexing empty or internal pages", codes: ["COLLECTION_EMPTY_INDEXED", "PAGE_INTERNAL_INDEXED"] },
  { heading: "Meta descriptions", codes: ["META_MISSING", "META_RUNTOGETHER", "META_DUPLICATE", "META_TOO_LONG", "META_TOO_SHORT"] },
  { heading: "Titles", codes: ["TITLE_NOISY", "TITLE_TOO_LONG"] },
  { heading: "Images and collection text", codes: ["ALT_MISSING", "COLLECTION_NO_INTRO"] },
];

export default function Dashboard() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const totalIssues = Object.values(d.counts).reduce((a, b) => a + b, 0);
  const scoreTone = d.score == null ? "neutral" : d.score >= 80 ? "success" : d.score >= 60 ? "warning" : "critical";

  return (
    <s-page heading="Kapraye SEO Studio">
      <s-button slot="primary-action" variant="primary" loading={busy && fetcher.formData?.get("intent") === "scan"} onClick={() => fetcher.submit({ intent: "scan" }, { method: "POST" })}>
        Scan store
      </s-button>

      {fetcher.data?.message && (
        <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>
      )}

      {d.score == null && (
        <s-section heading="Start with a scan">
          <s-paragraph>
            The first scan reads every product, collection and page, then lists what to fix. It takes a few minutes for a store of about 3,600 products and keeps running if you close this page.
          </s-paragraph>
          <s-button variant="primary" onClick={() => fetcher.submit({ intent: "scan" }, { method: "POST" })}>
            Run first scan
          </s-button>
        </s-section>
      )}

      <s-grid gridTemplateColumns="repeat(auto-fit, minmax(200px, 1fr))" gap="base">
        <s-section>
          <s-stack gap="small-200">
            <Muted>SEO health score</Muted>
            <s-heading>{d.score ?? "–"}{d.score != null ? " / 100" : ""}</s-heading>
            <s-badge tone={scoreTone}>{d.score == null ? "Not scanned" : d.score >= 80 ? "Good" : d.score >= 60 ? "Needs work" : "Poor"}</s-badge>
          </s-stack>
        </s-section>
        <s-section>
          <s-stack gap="small-200">
            <Muted>Open issues</Muted>
            <s-heading>{totalIssues.toLocaleString("en-GB")}</s-heading>
            <Muted>
              {(d.byType.PRODUCT ?? 0).toLocaleString("en-GB")} products · {d.byType.COLLECTION ?? 0} collections · {d.byType.PAGE ?? 0} pages
            </Muted>
          </s-stack>
        </s-section>
        <s-section>
          <s-stack gap="small-200">
            <Muted>Waiting for review</Muted>
            <s-heading>{d.pending.toLocaleString("en-GB")}</s-heading>
            <s-link href={withBase("/app/review")}>Review fixes</s-link>
          </s-stack>
        </s-section>
        <s-section>
          <s-stack gap="small-200">
            <Muted>Fix engine</Muted>
            <s-heading>{d.providers.length ? `${d.providers.length} AI provider${d.providers.length > 1 ? "s" : ""}` : "Templates only"}</s-heading>
            <Muted>
              Paid AI this month: ${d.spend.toFixed(2)} of ${d.budget.toFixed(2)}
            </Muted>
          </s-stack>
        </s-section>
      </s-grid>

      {GROUPS.map((g) => {
        const rows = g.codes.filter((c) => (d.counts[c] ?? 0) > 0);
        if (!rows.length) return null;
        return (
          <s-section key={g.heading} heading={g.heading}>
            <s-table>
              <s-table-header-row>
                <s-table-header>Issue</s-table-header>
                <s-table-header>Severity</s-table-header>
                <s-table-header format="numeric">Pages</s-table-header>
                <s-table-header>Action</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {rows.map((code) => (
                  <s-table-row key={code}>
                    <s-table-cell>
                      <s-link href={withBase(`/app/issues?code=${code}`)}>{ISSUE_CODES[code].label}</s-link>
                    </s-table-cell>
                    <s-table-cell>
                      <SeverityBadge severity={ISSUE_CODES[code].severity} />
                    </s-table-cell>
                    <s-table-cell>{(d.counts[code] ?? 0).toLocaleString("en-GB")}</s-table-cell>
                    <s-table-cell>
                      <s-button
                        disabled={busy}
                        onClick={() => fetcher.submit({ intent: "fix", codes: code }, { method: "POST" })}
                      >
                        {ISSUE_CODES[code].field === "SEO_HIDDEN" ? "Prepare hide" : "Write fixes"}
                      </s-button>
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          </s-section>
        );
      })}

      <s-section slot="aside" heading="Last scan">
        <s-paragraph>
          {shortDate(d.lastScanAt)} {d.lastScanStatus === "RUNNING" ? "(running now)" : ""}
        </s-paragraph>
        <s-paragraph>
          <Muted>Products and collections are re-checked automatically when you edit them in Shopify.</Muted>
        </s-paragraph>
      </s-section>
      <s-section slot="aside" heading="Changes made">
        <s-paragraph>{d.changes.toLocaleString("en-GB")} changes, each one can be undone.</s-paragraph>
        <s-link href={withBase("/app/history")}>Open history</s-link>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
