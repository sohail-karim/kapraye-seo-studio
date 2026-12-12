// Page speed: Google PageSpeed Insights for the home page and main collections and products, mobile and desktop.
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ACTIVE, enqueue } from "../lib/jobs/queue.server";
import { Muted, shortDate } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [rows, running] = await Promise.all([
    db.pageSpeed.findMany({ where: { shop }, orderBy: [{ checkedAt: "desc" }] }),
    db.job.findFirst({ where: { shop, type: "PAGESPEED", status: { in: ACTIVE } }, select: { id: true } }),
  ]);
  const byUrl = new Map<string, { url: string; label: string; checkedAt: string; mobile?: (typeof rows)[number]; desktop?: (typeof rows)[number] }>();
  for (const r of rows) {
    const e = byUrl.get(r.url) || { url: r.url, label: r.label || r.url, checkedAt: r.checkedAt.toISOString() };
    if (r.strategy === "mobile") e.mobile = r;
    else e.desktop = r;
    byUrl.set(r.url, e);
  }
  const pages = [...byUrl.values()].map((p) => ({
    url: p.url,
    label: p.label,
    checkedAt: p.checkedAt,
    mobile: p.mobile ? view(p.mobile) : null,
    desktop: p.desktop ? view(p.desktop) : null,
  }));
  return { pages, running: !!running, hasKey: !!process.env.PAGESPEED_API_KEY };
};

function view(r: any) {
  return {
    score: r.score as number | null,
    prevScore: r.prevScore as number | null,
    lcpMs: r.lcpMs as number | null,
    cls: r.cls as number | null,
    tbtMs: r.tbtMs as number | null,
    fieldCategory: r.fieldCategory as string | null,
    fieldLcpMs: r.fieldLcpMs as number | null,
    fieldInpMs: r.fieldInpMs as number | null,
    fieldCls: r.fieldCls as number | null,
    opportunities: (Array.isArray(r.opportunities) ? r.opportunities : []) as { title: string; savingsMs: number }[],
    error: r.error as string | null,
  };
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const body = await request.json();
  const running = await db.job.findFirst({ where: { shop, type: "PAGESPEED", status: { in: ACTIVE } } });
  if (running) return { ok: true, message: "A speed test is already running; see the progress panel above." };
  if (body.intent === "testUrl") {
    let url: URL;
    try {
      url = new URL(String(body.url || "").trim());
      if (!/^https?:$/.test(url.protocol)) throw new Error();
    } catch {
      return { ok: false, message: "Enter a full address starting with https://" };
    }
    await enqueue(shop, "PAGESPEED", "Speed test (1 page)", { url: url.toString(), label: url.pathname }, 2);
    return { ok: true, message: "Testing that page on mobile and desktop. Each test takes up to a minute." };
  }
  await enqueue(shop, "PAGESPEED", "Speed test", {}, 0);
  return { ok: true, message: "Speed test started: home page, top collections and products, mobile and desktop. About a minute per test." };
};

const sec = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const scoreTone = (s: number | null) => (s === null ? "neutral" : s >= 90 ? "success" : s >= 50 ? "warning" : "critical");
// Google's Core Web Vitals thresholds (good / needs improvement / poor).
const lcpTone = (ms: number | null) => (ms === null ? "neutral" : ms <= 2500 ? "success" : ms <= 4000 ? "warning" : "critical");
const inpTone = (ms: number | null) => (ms === null ? "neutral" : ms <= 200 ? "success" : ms <= 500 ? "warning" : "critical");
const clsTone = (v: number | null) => (v === null ? "neutral" : v <= 0.1 ? "success" : v <= 0.25 ? "warning" : "critical");
const FIELD: Record<string, string> = { FAST: "Good", AVERAGE: "Needs improvement", SLOW: "Poor" };

export default function Speed() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [url, setUrl] = useState("");
  const post = (data: Record<string, unknown>) => fetcher.submit(data as any, { method: "POST", encType: "application/json" });

  return (
    <s-page heading="Page speed">
      <SectionTabs />
      <s-button slot="primary-action" variant="primary" disabled={d.running} onClick={() => post({ intent: "testAll" })}>
        {d.running ? "Testing…" : d.pages.length ? "Test again" : "Test main pages"}
      </s-button>
      {fetcher.data?.message && fetcher.state === "idle" && <s-banner tone={fetcher.data.ok ? "info" : "warning"}>{fetcher.data.message}</s-banner>}

      <s-section>
        <s-stack gap="base">
          <s-paragraph>
            Google uses page speed (Core Web Vitals) as a ranking signal, and slow mobile pages lose shoppers. This runs Google
            PageSpeed Insights on your home page, biggest collections and newest products. "Real shoppers" shows how fast the page
            was for actual Chrome visitors over the last 28 days, which is what Google ranks on; the score is a lab test.
          </s-paragraph>
          <s-stack direction="inline" gap="base" alignItems="end">
            <s-text-field label="Test another page" placeholder="https://kapraye.com/collections/new-arrivals" value={url} onInput={(e) => setUrl(e.currentTarget.value)} />
            <s-button disabled={!url.trim() || d.running} onClick={() => post({ intent: "testUrl", url })}>Test</s-button>
          </s-stack>
          {!d.hasKey && <Muted>Tip: without a PAGESPEED_API_KEY Google allows only a few tests at a time. See DEPLOY.md to add a free key.</Muted>}
        </s-stack>
      </s-section>

      {d.pages.length === 0 ? (
        <s-section><Muted>No tests yet. Click Test main pages.</Muted></s-section>
      ) : (
        d.pages.map((p) => (
          <s-section key={p.url} heading={p.label}>
            <s-stack gap="base">
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-link href={p.url} target="_blank">{p.url.replace(/^https?:\/\//, "")}</s-link>
                <Muted>tested {shortDate(p.checkedAt)}</Muted>
              </s-stack>
              <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                {(["mobile", "desktop"] as const).map((dev) => {
                  const r = p[dev];
                  return (
                    <s-box key={dev} padding="base" border="base" borderRadius="base">
                      <s-stack gap="small">
                        <s-stack direction="inline" gap="small" alignItems="center">
                          <s-text type="strong">{dev === "mobile" ? "Mobile" : "Desktop"}</s-text>
                          {r?.score !== null && r?.score !== undefined && <s-badge tone={scoreTone(r.score)}>{`Score ${r.score}`}</s-badge>}
                          {r?.prevScore !== null && r?.prevScore !== undefined && r.score !== null && r.score !== r.prevScore && (
                            <s-text tone={r.score > r.prevScore ? "success" : "critical"}>{r.score > r.prevScore ? "▲" : "▼"} from {r.prevScore}</s-text>
                          )}
                        </s-stack>
                        {!r ? (
                          <Muted>Not tested yet</Muted>
                        ) : r.error ? (
                          <s-text tone="critical">{r.error}</s-text>
                        ) : (
                          <>
                            <s-stack gap="small-300">
                              <Muted>Real shoppers (28 days): {r.fieldCategory ? FIELD[r.fieldCategory] || r.fieldCategory : "not enough Chrome data"}</Muted>
                              {r.fieldCategory && (
                                <s-stack direction="inline" gap="small-200">
                                  <s-badge tone={lcpTone(r.fieldLcpMs)}>{`LCP ${sec(r.fieldLcpMs)}`}</s-badge>
                                  <s-badge tone={inpTone(r.fieldInpMs)}>{`INP ${r.fieldInpMs ?? "–"} ms`}</s-badge>
                                  <s-badge tone={clsTone(r.fieldCls)}>{`CLS ${r.fieldCls?.toFixed(2) ?? "–"}`}</s-badge>
                                </s-stack>
                              )}
                            </s-stack>
                            <Muted>
                              Lab test: largest content {sec(r.lcpMs)} · blocking {r.tbtMs ?? "–"} ms · layout shift {r.cls?.toFixed(2) ?? "–"}
                            </Muted>
                            {r.opportunities.length > 0 && (
                              <s-stack gap="small-300">
                                <s-text type="strong">Biggest savings</s-text>
                                {r.opportunities.slice(0, 3).map((o) => (
                                  <s-text key={o.title}>• {o.title} (about {sec(o.savingsMs)})</s-text>
                                ))}
                              </s-stack>
                            )}
                          </>
                        )}
                      </s-stack>
                    </s-box>
                  );
                })}
              </s-grid>
            </s-stack>
          </s-section>
        ))
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
