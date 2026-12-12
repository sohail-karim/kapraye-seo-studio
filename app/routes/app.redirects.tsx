// Redirects: broken URLs that Google still shows (or deleted products), with suggested targets and
// one-click Shopify redirects; plus the redirects the app made, which can be removed again.
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ACTIVE, enqueue } from "../lib/jobs/queue.server";
import { createRedirect, deleteRedirect } from "../lib/shopify/redirects.server";
import type { Suggestion } from "../lib/seo/redirects";
import { Muted, shortDate } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

const PAGE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const status = ["OPEN", "FIXED", "IGNORED"].includes(url.searchParams.get("status") || "") ? url.searchParams.get("status")! : "OPEN";
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const [conn, counts, total, rows, made, running] = await Promise.all([
    db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } }),
    db.brokenUrl.groupBy({ by: ["status"], where: { shop }, _count: { _all: true } }),
    db.brokenUrl.count({ where: { shop, status } }),
    db.brokenUrl.findMany({ where: { shop, status }, orderBy: [{ impressions: "desc" }, { foundAt: "desc" }], skip: (page - 1) * PAGE, take: PAGE }),
    db.redirect.findMany({ where: { shop }, orderBy: { id: "desc" }, take: 50 }),
    db.job.findFirst({ where: { shop, type: "BROKEN_SCAN", status: { in: ACTIVE } }, select: { id: true } }),
  ]);
  const count = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
  return {
    connected: !!conn?.siteUrl,
    status,
    page,
    pages: Math.max(1, Math.ceil(total / PAGE)),
    total,
    counts: { OPEN: count("OPEN"), FIXED: count("FIXED"), IGNORED: count("IGNORED") },
    running: !!running,
    rows: rows.map((r) => ({
      id: r.id,
      path: r.path,
      source: r.source,
      title: r.title,
      clicks: r.clicks,
      impressions: r.impressions,
      httpStatus: r.httpStatus,
      target: r.target,
      suggestions: (Array.isArray(r.suggestions) ? r.suggestions : []) as unknown as Suggestion[],
      foundAt: r.foundAt.toISOString(),
    })),
    made: made.map((m) => ({ id: m.id, path: m.path, target: m.target, shopifyId: m.shopifyId, createdAt: m.createdAt.toISOString() })),
  };
};

function cleanPath(p: string): string | null {
  let s = p.trim();
  if (!s) return null;
  try {
    if (/^https?:\/\//i.test(s)) s = new URL(s).pathname + new URL(s).search;
  } catch {
    return null;
  }
  if (!s.startsWith("/")) s = `/${s}`;
  return s.length > 1 ? s : null;
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const body = await request.json();

  if (body.intent === "scan") {
    const running = await db.job.findFirst({ where: { shop, type: "BROKEN_SCAN", status: { in: ACTIVE } } });
    if (!running) await enqueue(shop, "BROKEN_SCAN", "Find broken URLs", {}, 0);
    return { ok: true, message: "Looking for broken URLs. Progress shows at the top of the page." };
  }

  if (body.intent === "ignore" || body.intent === "reopen") {
    await db.brokenUrl.updateMany({ where: { shop, id: Number(body.id) }, data: { status: body.intent === "ignore" ? "IGNORED" : "OPEN" } });
    return { ok: true };
  }

  if (body.intent === "redirect" || body.intent === "redirectMany") {
    const items: { id?: number; path: string; target: string }[] =
      body.intent === "redirect" ? [{ id: body.id ? Number(body.id) : undefined, path: body.path, target: body.target }] : body.items || [];
    let made = 0;
    const errors: string[] = [];
    for (const it of items.slice(0, 250)) {
      const path = cleanPath(String(it.path || ""));
      const target = cleanPath(String(it.target || ""));
      if (!path || !target) {
        errors.push(`${it.path || "(empty)"}: enter both the old path and the new path`);
        continue;
      }
      if (path === target) {
        errors.push(`${path}: the old and new paths are the same`);
        continue;
      }
      try {
        const r = await createRedirect(admin as any, path, target);
        await db.redirect.create({ data: { shop, path: r.path, target: r.target, shopifyId: r.id } });
        await db.brokenUrl.updateMany({ where: { shop, OR: [{ id: it.id ?? -1 }, { path }] }, data: { status: "FIXED", target: r.target } });
        made++;
      } catch (e) {
        errors.push(`${path}: ${(e as Error).message}`);
      }
    }
    return {
      ok: errors.length === 0,
      message: `${made} redirect${made === 1 ? "" : "s"} created.${errors.length ? ` ${errors.length} failed: ${errors.slice(0, 3).join("; ")}` : ""}`,
    };
  }

  if (body.intent === "deleteRedirect") {
    const row = await db.redirect.findFirst({ where: { shop, id: Number(body.id) } });
    if (!row) return { ok: false, message: "Redirect not found." };
    try {
      if (row.shopifyId) await deleteRedirect(admin as any, row.shopifyId);
    } catch (e) {
      if (!/not exist|not found/i.test((e as Error).message)) return { ok: false, message: (e as Error).message };
    }
    await db.redirect.delete({ where: { id: row.id } });
    await db.brokenUrl.updateMany({ where: { shop, path: row.path, status: "FIXED" }, data: { status: "OPEN", target: null } });
    return { ok: true, message: `Removed the redirect from ${row.path}.` };
  }

  return { ok: false, message: "Unknown request" };
};

const SOURCE: Record<string, string> = { search: "Google search", index: "Index check", deleted: "Deleted" };

export default function Redirects() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  const [targets, setTargets] = useState<Record<number, string>>({});
  const [manual, setManual] = useState({ path: "", target: "" });
  const post = (data: Record<string, unknown>) => fetcher.submit(data as any, { method: "POST", encType: "application/json" });
  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(window.location.search);
    p.set(k, v);
    if (k !== "page") p.delete("page");
    navigate(`/app/redirects?${p.toString()}`);
  };
  const targetFor = (r: (typeof d.rows)[number]) => targets[r.id] ?? r.suggestions[0]?.path ?? "";
  const ready = d.rows.filter((r) => targetFor(r));

  return (
    <s-page heading="Redirects">
      <SectionTabs />
      <s-button slot="primary-action" variant="primary" disabled={d.running || !d.connected} onClick={() => post({ intent: "scan" })}>
        {d.running ? "Searching…" : "Find broken URLs"}
      </s-button>
      {fetcher.data?.message && fetcher.state === "idle" && <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>}

      <s-section>
        <s-stack gap="small">
          <s-paragraph>
            Finds URLs that Google still shows or knows about but no longer work, such as sold-out products that were deleted, and
            suggests where to send them. Redirecting them keeps the visitors and the ranking those pages built up.
            Deleted products and collections are added here automatically.
          </s-paragraph>
          {!d.connected && <s-banner tone="info">Connect Search Console to find broken URLs from Google data. Deleted products are still listed here.</s-banner>}
          <s-stack direction="inline" gap="base">
            {(["OPEN", "FIXED", "IGNORED"] as const).map((s) => (
              <s-button key={s} variant={d.status === s ? "primary" : "secondary"} onClick={() => setParam("status", s)}>
                {s === "OPEN" ? "Needs a redirect" : s === "FIXED" ? "Redirected" : "Ignored"} ({d.counts[s].toLocaleString("en-GB")})
              </s-button>
            ))}
          </s-stack>
        </s-stack>
      </s-section>

      <s-section padding="none">
        {d.rows.length ? (
          <s-table
            paginate
            hasPreviousPage={d.page > 1}
            hasNextPage={d.page < d.pages}
            onPreviousPage={() => setParam("page", String(d.page - 1))}
            onNextPage={() => setParam("page", String(d.page + 1))}
          >
            <s-table-header-row>
              <s-table-header listSlot="primary">Broken URL</s-table-header>
              <s-table-header>Found by</s-table-header>
              <s-table-header format="numeric">Google (90 days)</s-table-header>
              <s-table-header>{d.status === "FIXED" ? "Redirects to" : "Send visitors to"}</s-table-header>
              <s-table-header>Action</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.rows.map((r) => (
                <s-table-row key={r.id}>
                  <s-table-cell>
                    <s-stack gap="small-300">
                      <s-text type="strong">{r.path}</s-text>
                      {r.title && <Muted>{r.title}</Muted>}
                      <Muted>
                        {r.httpStatus ? `HTTP ${r.httpStatus}` : r.source === "deleted" ? "Deleted from Shopify" : "Not a live page"} · found {shortDate(r.foundAt)}
                      </Muted>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell><s-badge>{SOURCE[r.source] || r.source}</s-badge></s-table-cell>
                  <s-table-cell>
                    {r.impressions ? `${r.clicks.toLocaleString("en-GB")} clicks · ${r.impressions.toLocaleString("en-GB")} views` : "–"}
                  </s-table-cell>
                  <s-table-cell>
                    {d.status === "FIXED" ? (
                      <s-text>{r.target}</s-text>
                    ) : (
                      <s-stack gap="small-300">
                        {r.suggestions.length > 0 && (
                          <s-select label="Suggested" labelAccessibilityVisibility="exclusive" value={r.suggestions.some((s) => s.path === targetFor(r)) ? targetFor(r) : ""} onChange={(e) => setTargets({ ...targets, [r.id]: e.currentTarget.value })}>
                            {r.suggestions.map((s) => (
                              <s-option key={s.path} value={s.path}>{`${s.title} (${s.type === "COLLECTION" ? "collection" : s.type === "PRODUCT" ? "product" : "page"})`}</s-option>
                            ))}
                            <s-option value="">Other…</s-option>
                          </s-select>
                        )}
                        <s-text-field
                          label="New path"
                          labelAccessibilityVisibility="exclusive"
                          placeholder="/collections/new-arrivals"
                          value={targetFor(r)}
                          onInput={(e) => setTargets({ ...targets, [r.id]: e.currentTarget.value })}
                        />
                      </s-stack>
                    )}
                  </s-table-cell>
                  <s-table-cell>
                    <s-button-group>
                      {d.status === "OPEN" && (
                        <>
                          <s-button slot="secondary-actions" disabled={!targetFor(r)} onClick={() => post({ intent: "redirect", id: r.id, path: r.path, target: targetFor(r) })}>
                            Redirect
                          </s-button>
                          <s-button slot="secondary-actions" variant="tertiary" onClick={() => post({ intent: "ignore", id: r.id })}>Ignore</s-button>
                        </>
                      )}
                      {d.status === "IGNORED" && (
                        <s-button slot="secondary-actions" variant="tertiary" onClick={() => post({ intent: "reopen", id: r.id })}>Reopen</s-button>
                      )}
                    </s-button-group>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-box padding="base">
            <Muted>{d.status === "OPEN" ? "No broken URLs waiting. Click Find broken URLs to look again." : "Nothing here yet."}</Muted>
          </s-box>
        )}
      </s-section>
      {d.status === "OPEN" && ready.length > 1 && (
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-button
            loading={fetcher.state !== "idle"}
            onClick={() => post({ intent: "redirectMany", items: ready.map((r) => ({ id: r.id, path: r.path, target: targetFor(r) })) })}
          >
            {`Redirect all ${ready.length} on this page`}
          </s-button>
          <Muted>Uses the target shown in each row. Check them first; each redirect can be removed below.</Muted>
        </s-stack>
      )}

      <s-section heading="Add a redirect">
        <s-stack direction="inline" gap="base" alignItems="end">
          <s-text-field label="Old path" placeholder="/products/old-dress" value={manual.path} onInput={(e) => setManual({ ...manual, path: e.currentTarget.value })} />
          <s-text-field label="New path" placeholder="/collections/maria-b" value={manual.target} onInput={(e) => setManual({ ...manual, target: e.currentTarget.value })} />
          <s-button onClick={() => post({ intent: "redirect", path: manual.path, target: manual.target })}>Create redirect</s-button>
        </s-stack>
      </s-section>

      <s-section heading="Redirects made by this app">
        {d.made.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">From</s-table-header>
              <s-table-header>To</s-table-header>
              <s-table-header>Created</s-table-header>
              <s-table-header>Action</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.made.map((m) => (
                <s-table-row key={m.id}>
                  <s-table-cell>{m.path}</s-table-cell>
                  <s-table-cell>{m.target}</s-table-cell>
                  <s-table-cell>{shortDate(m.createdAt)}</s-table-cell>
                  <s-table-cell>
                    <s-button variant="tertiary" tone="critical" onClick={() => post({ intent: "deleteRedirect", id: m.id })}>Remove</s-button>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <Muted>None yet. All your store's redirects are in Shopify admin under Online Store › Navigation › URL redirects.</Muted>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
