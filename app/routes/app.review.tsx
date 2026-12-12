// Review: before/after for each suggestion. Edit, approve, reject, then apply in one job.
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { enqueue } from "../lib/jobs/queue.server";
import { FIELD_LABEL, ProviderBadge, adminUrl } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

const PAGE = 25;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const field = url.searchParams.get("field") || "";
  const status = url.searchParams.get("status") || "PENDING";
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const where = { shop: session.shop, status, ...(field ? { field } : {}) };
  const [total, approved, failed, pending, byField, items] = await Promise.all([
    db.suggestion.count({ where }),
    db.suggestion.count({ where: { shop: session.shop, status: "APPROVED" } }),
    db.suggestion.count({ where: { shop: session.shop, status: "FAILED" } }),
    db.suggestion.count({ where: { shop: session.shop, status: "PENDING" } }),
    db.suggestion.groupBy({ by: ["field"], where: { shop: session.shop, status }, _count: { _all: true } }),
    db.suggestion.findMany({
      where,
      include: { resource: { select: { title: true, gid: true, type: true, handle: true } } },
      orderBy: { id: "asc" },
      skip: (page - 1) * PAGE,
      take: PAGE,
    }),
  ]);
  const fieldCounts = Object.fromEntries(byField.map((r) => [r.field, r._count._all])) as Record<string, number>;
  const fieldTotal = byField.reduce((a, r) => a + r._count._all, 0);
  return { total, approved, failed, pending, fieldCounts, fieldTotal, page, pages: Math.max(1, Math.ceil(total / PAGE)), field, status, items };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = String(form.get("intent"));
  const ids = String(form.get("ids") || "").split(",").map(Number).filter(Boolean);

  if (intent === "approve") {
    const id = Number(form.get("id"));
    const newValue = form.get("newValue");
    await db.suggestion.updateMany({
      where: { shop, id, status: { in: ["PENDING", "FAILED", "REJECTED"] } },
      data: { status: "APPROVED", ...(typeof newValue === "string" && newValue.trim() ? { newValue: newValue.trim(), provider: "edited" } : {}) },
    });
    return { ok: true, message: "Approved" };
  }
  if (intent === "reject") {
    await db.suggestion.updateMany({ where: { shop, id: Number(form.get("id")) }, data: { status: "REJECTED" } });
    return { ok: true, message: "Rejected" };
  }
  if (intent === "approvePage") {
    const r = await db.suggestion.updateMany({ where: { shop, id: { in: ids }, status: "PENDING" }, data: { status: "APPROVED" } });
    return { ok: true, message: `Approved ${r.count}` };
  }
  if (intent === "approveAll") {
    const field = String(form.get("field") || "");
    const r = await db.suggestion.updateMany({ where: { shop, status: "PENDING", ...(field ? { field } : {}) }, data: { status: "APPROVED" } });
    return { ok: true, message: `Approved ${r.count}. Press "Apply approved" to write them to the store.` };
  }
  if (intent === "retryFailed") {
    const r = await db.suggestion.updateMany({ where: { shop, status: "FAILED" }, data: { status: "APPROVED", error: null } });
    return { ok: true, message: `${r.count} moved back to approved.` };
  }
  if (intent === "apply") {
    const count = await db.suggestion.count({ where: { shop, status: "APPROVED" } });
    if (!count) return { ok: false, message: "Nothing approved yet." };
    await enqueue(shop, "APPLY", `Apply ${count} approved fixes`, {}, count);
    return { ok: true, message: `Applying ${count} changes to the store.` };
  }
  return { ok: false, message: "Unknown action" };
};

type Item = Awaited<ReturnType<typeof loader>>["items"][number];

function SuggestionRow({ s }: { s: Item }) {
  const fetcher = useFetcher<typeof action>();
  const [text, setText] = useState(s.newValue);
  const [editing, setEditing] = useState(false);
  const hidden = s.field === "SEO_HIDDEN";
  const done = fetcher.data?.ok && fetcher.state === "idle";
  const maxLen = s.field === "SEO_TITLE" ? 70 : s.field === "SEO_DESCRIPTION" ? 160 : s.field === "IMAGE_ALT" ? 125 : 400;
  const notes = Array.isArray(s.notes) ? (s.notes as string[]) : [];

  return (
    <s-box padding="base" borderWidth="base" borderRadius="base" background={done ? "subdued" : "base"}>
      <s-stack gap="small">
        <s-stack direction="inline" gap="small" alignItems="center" justifyContent="space-between">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-link href={adminUrl(s.resource.gid)} target="_blank">{s.resource.title}</s-link>
            <s-badge>{FIELD_LABEL[s.field] ?? s.field}</s-badge>
            <ProviderBadge provider={s.provider} />
          </s-stack>
          <s-text color="subdued">{s.resource.type.toLowerCase()} · /{s.resource.handle}</s-text>
        </s-stack>

        {hidden ? (
          <s-paragraph>
            Hide this {s.resource.type.toLowerCase()} from Google and from the store's search (sets the <s-text type="strong">seo.hidden</s-text> metafield). The page still works for anyone with the link, and you can undo this from History.
          </s-paragraph>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
            <div style={{ background: "#fff4f4", borderRadius: 8, padding: "10px 12px" }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: "#8e0b21", marginBottom: 4, letterSpacing: ".02em" }}>NOW · {(s.oldValue || "").trim().length} characters</div>
              <div style={{ fontSize: 13, lineHeight: 1.5, color: "#4a4a4a", wordBreak: "break-word" }}>{s.oldValue?.trim() ? s.oldValue.slice(0, 600) : "(empty)"}</div>
            </div>
            <div style={{ background: "#f0faf4", borderRadius: 8, padding: "10px 12px" }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: "#0c5132", marginBottom: 4, letterSpacing: ".02em" }}>NEW · {text.length} characters</div>
              {editing ? (
                <s-text-area label="Suggested text" labelAccessibilityVisibility="exclusive" value={text} rows={3} maxLength={maxLen} onInput={(e) => setText(e.currentTarget.value)} />
              ) : (
                <div style={{ fontSize: 13, lineHeight: 1.5, color: "#303030", wordBreak: "break-word" }}>{text}</div>
              )}
            </div>
          </div>
        )}

        {s.error && <s-banner tone="critical">{s.error}</s-banner>}
        {notes.length > 0 && <s-text color="subdued">{notes.join(" · ")}</s-text>}

        {done ? (
          <s-text color="subdued">{fetcher.data?.message}</s-text>
        ) : (
          <s-stack direction="inline" gap="small">
            {(s.status === "PENDING" || s.status === "FAILED" || s.status === "REJECTED") && (
              <s-button variant="primary" loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "approve", id: String(s.id), newValue: text !== s.newValue ? text : "" }, { method: "POST" })}>
                Approve
              </s-button>
            )}
            {!hidden && s.status !== "APPLIED" && (
              <s-button onClick={() => setEditing(!editing)}>{editing ? "Done editing" : "Edit"}</s-button>
            )}
            {s.status !== "REJECTED" && s.status !== "APPLIED" && (
              <s-button variant="tertiary" tone="critical" onClick={() => fetcher.submit({ intent: "reject", id: String(s.id) }, { method: "POST" })}>
                Reject
              </s-button>
            )}
          </s-stack>
        )}
      </s-stack>
    </s-box>
  );
}

export default function Review() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    if (k !== "page") p.delete("page");
    navigate(`/app/review?${p.toString()}`);
  };
  const post = (data: Record<string, string>) => fetcher.submit(data, { method: "POST" });

  return (
    <s-page heading="Fixes" inlineSize="large">
      <SectionTabs counts={{ "Ready to review": d.pending, Approved: d.approved }} />
      <s-button slot="primary-action" variant="primary" disabled={!d.approved} onClick={() => post({ intent: "apply" })}>
        Apply approved ({d.approved.toLocaleString("en-GB")})
      </s-button>
      {d.status === "PENDING" && d.total > 0 && (
        <s-button slot="secondary-actions" onClick={() => post({ intent: "approveAll", field: d.field })}>
          Approve all {d.total.toLocaleString("en-GB")}
        </s-button>
      )}
      {fetcher.data?.message && <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>}
      {d.failed > 0 && (
        <s-banner tone="warning" heading={`${d.failed} changes failed to apply`}>
          <s-stack direction="inline" gap="small">
            <s-button onClick={() => setParam("status", "FAILED")}>See them</s-button>
            <s-button onClick={() => post({ intent: "retryFailed" })}>Try again</s-button>
          </s-stack>
        </s-banner>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 16 }}>
        {[["", "All"], ...Object.entries(FIELD_LABEL)].map(([k, v]) => {
          const n = k ? d.fieldCounts[k] ?? 0 : d.fieldTotal;
          if (k && !n && d.field !== k) return null;
          const on = d.field === k;
          return (
            <button
              key={k || "all"}
              type="button"
              aria-pressed={on}
              onClick={() => setParam("field", k)}
              style={{ font: "inherit", fontSize: 13, padding: "6px 12px", minHeight: 36, borderRadius: 18, cursor: "pointer", border: `1px solid ${on ? "#303030" : "#c9c9c9"}`, background: on ? "#303030" : "#fff", color: on ? "#fff" : "#303030" }}
            >
              {v} {n.toLocaleString("en-GB")}
            </button>
          );
        })}
        {d.status === "PENDING" && d.items.length > 0 && (
          <s-button onClick={() => post({ intent: "approvePage", ids: d.items.map((i) => i.id).join(",") })}>Approve this page ({d.items.length})</s-button>
        )}
      </div>

      {d.items.length === 0 ? (
        <s-section>
          <s-paragraph>Nothing here. Write fixes from the Dashboard or the Issues page.</s-paragraph>
        </s-section>
      ) : (
        <s-stack gap="base">
          {d.items.map((s) => (
            <SuggestionRow key={s.id} s={s} />
          ))}
        </s-stack>
      )}

      <s-box padding="base">
        <s-stack direction="inline" gap="base" alignItems="center">
          <s-button disabled={d.page <= 1} onClick={() => setParam("page", String(d.page - 1))}>Previous</s-button>
          <s-text color="subdued">Page {d.page} of {d.pages} · {d.total.toLocaleString("en-GB")} items</s-text>
          <s-button disabled={d.page >= d.pages} onClick={() => setParam("page", String(d.page + 1))}>Next</s-button>
        </s-stack>
      </s-box>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
