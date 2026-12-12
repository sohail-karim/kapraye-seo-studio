// Issues: every open issue, filterable by type, with "write fixes" for the filter or one row, and "ignore".
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ISSUE_CODES, type IssueCode } from "../lib/seo/checks";
import { enqueue } from "../lib/jobs/queue.server";
import { countGeneratable } from "../lib/jobs/generate.server";
import { SeverityBadge, adminUrl, issueLabel } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

const PAGE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const code = url.searchParams.get("code") || "";
  const type = url.searchParams.get("type") || "";
  const status = url.searchParams.get("status") || "OPEN";
  const q = url.searchParams.get("q") || "";
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const where = {
    shop: session.shop,
    status,
    ...(code ? { code } : {}),
    ...(type || q ? { resource: { ...(type ? { type } : {}), ...(q ? { title: { contains: q } } : {}) } } : {}),
  };
  const [total, issues] = await Promise.all([
    db.issue.count({ where }),
    db.issue.findMany({
      where,
      include: { resource: { select: { title: true, handle: true, type: true, gid: true } } },
      orderBy: [{ id: "asc" }],
      skip: (page - 1) * PAGE,
      take: PAGE,
    }),
  ]);
  return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), code, type, status, q, issues };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  const shop = session.shop;
  if (intent === "ignore" || intent === "reopen") {
    await db.issue.updateMany({ where: { shop, id: Number(form.get("id")) }, data: { status: intent === "ignore" ? "IGNORED" : "OPEN" } });
    return { ok: true, message: intent === "ignore" ? "Issue ignored" : "Issue reopened" };
  }
  if (intent === "fixOne") {
    const id = Number(form.get("id"));
    const total = await countGeneratable(shop, { issueIds: [id] });
    if (!total) return { ok: false, message: "A fix for this issue is already waiting for review." };
    await enqueue(shop, "GENERATE", "Write 1 fix", { issueIds: [id] }, 1);
    return { ok: true, message: "Writing the fix. It will appear on the Review page in a few seconds." };
  }
  if (intent === "fixFilter") {
    const code = String(form.get("code") || "");
    const codes = code ? [code] : Object.keys(ISSUE_CODES);
    const total = await countGeneratable(shop, { codes });
    if (!total) return { ok: false, message: "Nothing to write: fixes for these issues are already waiting for review." };
    await enqueue(shop, "GENERATE", code ? `Write fixes: ${issueLabel(code)}` : "Write fixes: all issues", { codes }, total);
    return { ok: true, message: `Writing ${total} fixes.` };
  }
  return { ok: false, message: "Unknown action" };
};

export default function Issues() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    if (k !== "page") p.delete("page");
    navigate(`/app/issues?${p.toString()}`);
  };

  return (
    <s-page heading="Fixes" inlineSize="large">
      <SectionTabs />
      {d.status === "OPEN" && d.total > 0 && (
        <s-button slot="primary-action" variant="primary" disabled={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "fixFilter", code: d.code }, { method: "POST" })}>
          {d.code ? `Write fixes for all ${d.total.toLocaleString("en-GB")}` : "Write fixes for everything"}
        </s-button>
      )}
      {fetcher.data?.message && <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>}

      <s-section>
        <s-stack direction="inline" gap="base" alignItems="end">
          <s-select label="Issue" value={d.code} onChange={(e) => setParam("code", e.currentTarget.value)}>
            <s-option value="">All issues</s-option>
            {Object.entries(ISSUE_CODES).map(([k, v]) => (
              <s-option key={k} value={k}>{v.label}</s-option>
            ))}
          </s-select>
          <s-select label="Type" value={d.type} onChange={(e) => setParam("type", e.currentTarget.value)}>
            <s-option value="">Everything</s-option>
            <s-option value="PRODUCT">Products</s-option>
            <s-option value="COLLECTION">Collections</s-option>
            <s-option value="PAGE">Pages</s-option>
          </s-select>
          <s-select label="Status" value={d.status} onChange={(e) => setParam("status", e.currentTarget.value)}>
            <s-option value="OPEN">Open</s-option>
            <s-option value="IGNORED">Ignored</s-option>
            <s-option value="FIXED">Fixed</s-option>
          </s-select>
          <s-search-field label="Search titles" value={d.q} onChange={(e) => setParam("q", e.currentTarget.value)} />
        </s-stack>
      </s-section>

      <s-section padding="none">
        <s-table
          paginate
          hasPreviousPage={d.page > 1}
          hasNextPage={d.page < d.pages}
          onPreviousPage={() => setParam("page", String(d.page - 1))}
          onNextPage={() => setParam("page", String(d.page + 1))}
        >
          <s-table-header-row>
            <s-table-header listSlot="primary">Page</s-table-header>
            <s-table-header>Issue</s-table-header>
            <s-table-header>Severity</s-table-header>
            <s-table-header>Details</s-table-header>
            <s-table-header>Action</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {d.issues.map((i) => (
              <s-table-row key={i.id}>
                <s-table-cell>
                  <s-stack gap="small-300">
                    <s-link href={adminUrl(i.resource.gid)} target="_blank">{i.resource.title}</s-link>
                    <s-text color="subdued">{i.resource.type.toLowerCase()} · /{i.resource.handle}</s-text>
                  </s-stack>
                </s-table-cell>
                <s-table-cell>{ISSUE_CODES[i.code as IssueCode]?.label ?? i.code}</s-table-cell>
                <s-table-cell><SeverityBadge severity={i.severity} /></s-table-cell>
                <s-table-cell>{i.message}</s-table-cell>
                <s-table-cell>
                  <s-button-group>
                    {i.status === "OPEN" && (
                      <s-button slot="secondary-actions" onClick={() => fetcher.submit({ intent: "fixOne", id: String(i.id) }, { method: "POST" })}>Write fix</s-button>
                    )}
                    {i.status === "OPEN" ? (
                      <s-button slot="secondary-actions" variant="tertiary" onClick={() => fetcher.submit({ intent: "ignore", id: String(i.id) }, { method: "POST" })}>Ignore</s-button>
                    ) : i.status === "IGNORED" ? (
                      <s-button slot="secondary-actions" variant="tertiary" onClick={() => fetcher.submit({ intent: "reopen", id: String(i.id) }, { method: "POST" })}>Reopen</s-button>
                    ) : null}
                  </s-button-group>
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
      <s-text color="subdued">
        {d.total.toLocaleString("en-GB")} issues · page {d.page} of {d.pages}
      </s-text>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
