// Dashboard: health score with a breakdown, the next best actions, Google results, keywords and recent changes.
import type { ReactNode } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ISSUE_CODES, type IssueCode } from "../lib/seo/checks";
import { getAlerts } from "../lib/report/alerts.server";
import { indexCoverage, issueCounts } from "../lib/store.server";
import { enqueue, enqueueScan } from "../lib/jobs/queue.server";
import { countGeneratable } from "../lib/jobs/generate.server";
import { breakdown, googleSummary, keywordsToWatch, nextActions, scoreWeekAgo } from "../lib/dashboard.server";
import { FIELD_LABEL } from "../components/ui";

const INDEXED = /^(Submitted and indexed|Indexed, not submitted)/;
const PROBLEM = /404|Duplicate|Blocked|5xx/;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const live = { shop, OR: [{ status: null }, { status: "ACTIVE" }] };
  const [shopRow, counts, byTypeRows, pending, approved, broken, lastScan, weekAgo, google, keywords, changes, index, alerts] = await Promise.all([
    db.shop.findUnique({ where: { shop } }),
    issueCounts(shop),
    db.resource.groupBy({ by: ["type"], where: live, _count: { _all: true } }),
    db.suggestion.count({ where: { shop, status: "PENDING" } }),
    db.suggestion.count({ where: { shop, status: "APPROVED" } }),
    db.brokenUrl.aggregate({ where: { shop, status: "OPEN" }, _count: { _all: true }, _sum: { clicks: true } }),
    db.scan.findFirst({ where: { shop }, orderBy: { startedAt: "desc" } }),
    scoreWeekAgo(shop),
    googleSummary(shop),
    keywordsToWatch(shop),
    db.change.findMany({
      where: { shop, undoneAt: null, source: { not: "undo" } },
      orderBy: { appliedAt: "desc" },
      take: 5,
      select: { id: true, label: true, field: true, appliedAt: true, gid: true },
    }),
    indexCoverage(shop),
    getAlerts(shop),
  ]);
  const byType = Object.fromEntries(byTypeRows.map((r) => [r.type, r._count._all])) as Record<string, number>;
  let indexed = 0, notIndexed = 0, problems = 0;
  for (const g of index) {
    const s = g.state || "";
    if (INDEXED.test(s)) indexed += g.count;
    else if (PROBLEM.test(s)) problems += g.count;
    else if (/not indexed|unknown/i.test(s)) notIndexed += g.count;
  }
  return {
    score: shopRow?.healthScore ?? null,
    weekAgo,
    lastScanAt: shopRow?.lastScanAt?.toISOString() ?? null,
    scanning: lastScan?.status === "RUNNING",
    byType,
    totalIssues: Object.values(counts).reduce((a, b) => a + b, 0),
    parts: breakdown(counts, byType),
    actions: nextActions(counts, { pending, approved, brokenOpen: broken._count._all, brokenClicks: broken._sum.clicks ?? 0 }).slice(0, 4),
    google,
    keywords,
    changes: changes.map((c) => ({ ...c, appliedAt: c.appliedAt.toISOString() })),
    index: { indexed, notIndexed, problems, checked: index.reduce((a, g) => a + g.count, 0) },
    alerts,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "scan") {
    await enqueueScan(session.shop);
    return { ok: true, message: "Scan started. Progress shows at the top of the page." };
  }
  if (intent === "fix") {
    const codes = String(form.get("codes") || "").split(",").filter(Boolean);
    const total = await countGeneratable(session.shop, { codes });
    if (!total) return { ok: false, message: "Nothing left to fix for this (or the fixes are already waiting for review)." };
    const label = codes.length === 1 ? `Write fixes: ${ISSUE_CODES[codes[0] as IssueCode]?.label}` : "Write fixes";
    await enqueue(session.shop, "GENERATE", label, { codes }, total);
    return { ok: true, message: `Writing ${total.toLocaleString("en-GB")} fixes. They will appear under Fixes → Ready to review.` };
  }
  return { ok: false, message: "Unknown action" };
};

// ---------- small presentational pieces ----------

const CARD = { background: "#fff", borderRadius: 12, boxShadow: "0 1px 0 rgba(0,0,0,.07), 0 0 0 1px rgba(0,0,0,.04)" } as const;
const MUTED = "#616161";
const GREEN = "#29845a";
const AMBER = "#e5a00d";
const RED = "#c70a24";
const BLUE = "#005bd3";

function Card({ children, pad = 20, style }: { children: ReactNode; pad?: number; style?: React.CSSProperties }) {
  return <div style={{ ...CARD, padding: pad, boxSizing: "border-box", minWidth: 0, ...style }}>{children}</div>;
}

function H2({ children }: { children: ReactNode }) {
  return <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "#303030" }}>{children}</h2>;
}

const scoreColor = (n: number) => (n >= 80 ? GREEN : n >= 60 ? AMBER : RED);

function Ring({ score }: { score: number | null }) {
  const r = 56;
  const c = 2 * Math.PI * r;
  const v = score ?? 0;
  return (
    <svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label={score == null ? "Not scanned yet" : `SEO health score ${score} out of 100`} style={{ flex: "none" }}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="#ebebeb" strokeWidth="12" />
      {score != null && (
        <circle cx="66" cy="66" r={r} fill="none" stroke={scoreColor(v)} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 66 66)" />
      )}
      <text x="66" y="70" textAnchor="middle" fontSize="34" fontWeight="700" fill="#303030">{score ?? "–"}</text>
      <text x="66" y="92" textAnchor="middle" fontSize="12" fill={MUTED}>of 100</text>
    </svg>
  );
}

function Bar({ value, color }: { value: number; color: string }) {
  return (
    <div style={{ height: 6, background: "#ebebeb", borderRadius: 4, overflow: "hidden" }}>
      <div style={{ width: `${Math.max(2, value)}%`, height: "100%", background: color, borderRadius: 4 }} />
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * 200).toFixed(1)},${(32 - (v / max) * 28).toFixed(1)}`).join(" ");
  return (
    <svg width="100%" height="36" viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden="true" style={{ display: "block", marginTop: 8 }}>
      <polyline points={pts} fill="none" stroke={BLUE} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Delta({ value, suffix = "%", good = "up" }: { value: number | null; suffix?: string; good?: "up" }) {
  if (value == null || !isFinite(value)) return null;
  const shown = suffix === "%" ? Math.round(value * 100) : Math.round(value * 10) / 10;
  if (!shown) return <span style={{ fontSize: 12, color: MUTED }}>no change</span>;
  const up = shown > 0;
  void good;
  return (
    <span style={{ fontSize: 12, fontWeight: 600, color: up ? "#0c5132" : "#8e0b21" }}>
      {up ? "▲" : "▼"} {Math.abs(shown)}{suffix === "%" ? "%" : suffix}
    </span>
  );
}

function Stat({ label, value, delta, children }: { label: string; value: string; delta?: ReactNode; children?: ReactNode }) {
  return (
    <Card pad={16}>
      <div style={{ fontSize: 12, color: MUTED }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
        <span style={{ fontSize: 22, fontWeight: 700, color: "#303030" }}>{value}</span>
        {delta}
      </div>
      {children}
    </Card>
  );
}

function Btn({ children, primary, onClick, disabled, loading }: { children: ReactNode; primary?: boolean; onClick?: () => void; disabled?: boolean; loading?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      style={{
        font: "inherit", fontSize: 12, fontWeight: primary ? 600 : 500, padding: "6px 12px", minHeight: 32, borderRadius: 8, cursor: disabled ? "default" : "pointer",
        border: primary ? "none" : "1px solid #c9c9c9", background: primary ? "#303030" : "#fff", color: primary ? "#fff" : "#303030", opacity: disabled ? 0.5 : 1, whiteSpace: "nowrap",
      }}
    >
      {loading ? "Working…" : children}
    </button>
  );
}

const linkBtn = (primary?: boolean): React.CSSProperties => ({
  fontSize: 12, fontWeight: primary ? 600 : 500, padding: "6px 12px", minHeight: 32, boxSizing: "border-box", borderRadius: 8, display: "inline-flex", alignItems: "center",
  border: primary ? "none" : "1px solid #c9c9c9", background: primary ? "#303030" : "#fff", color: primary ? "#fff" : "#303030", textDecoration: "none", whiteSpace: "nowrap",
});

const fmt = (n: number) => n.toLocaleString("en-GB");
const compact = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : fmt(n));

function ago(iso: string | null) {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const TONE_DOT = { critical: RED, warning: AMBER, info: BLUE } as const;

// ---------- page ----------

export default function Dashboard() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busyCodes = fetcher.state !== "idle" ? String(fetcher.formData?.get("codes") || fetcher.formData?.get("intent") || "") : "";
  const trend = d.score != null && d.weekAgo != null ? d.score - d.weekAgo : null;
  const g = d.google;
  const ix = d.index;
  const ixTotal = ix.indexed + ix.notIndexed + ix.problems;

  return (
    <s-page heading="Dashboard" inlineSize="large">
      <s-button slot="primary-action" variant="primary" loading={busyCodes === "scan"} onClick={() => fetcher.submit({ intent: "scan" }, { method: "POST" })}>
        Scan store
      </s-button>

      <div style={{ display: "flex", flexDirection: "column", gap: 16, fontSize: 13, color: "#303030" }}>
        <div>
          <p style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{greeting()}</p>
          <p style={{ margin: "4px 0 0", color: MUTED }}>
            {d.scanning ? "Scan running now" : `Last scan ${ago(d.lastScanAt)}`} · {fmt(d.byType.PRODUCT ?? 0)} products · {fmt(d.byType.COLLECTION ?? 0)} collections · {fmt(d.byType.PAGE ?? 0)} pages
          </p>
        </div>

        {fetcher.data?.message && <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>}

        {d.alerts.length > 0 && (
          <Card>
            <H2>Needs attention</H2>
            {d.alerts.map((a, i) => (
              <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderTop: i ? "1px solid #ebebeb" : "none" }}>
                <span role="img" aria-label={a.tone === "critical" ? "Urgent" : "Warning"} style={{ width: 8, height: 8, borderRadius: 4, background: TONE_DOT[a.tone], flex: "none" }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{a.title}</div>
                  <div style={{ fontSize: 12, color: MUTED, overflowWrap: "anywhere" }}>{a.detail}</div>
                </div>
                {a.href !== "/app" && <Link to={a.href} style={linkBtn(false)}>Look</Link>}
              </div>
            ))}
          </Card>
        )}

        {d.score == null && (
          <Card>
            <H2>Start with a scan</H2>
            <p style={{ margin: "6px 0 12px", color: MUTED, lineHeight: 1.5 }}>
              The first scan reads every product, collection and page, then lists what to fix. It takes a few minutes and keeps running if you close this page.
            </p>
            <Btn primary loading={busyCodes === "scan"} onClick={() => fetcher.submit({ intent: "scan" }, { method: "POST" })}>Run first scan</Btn>
          </Card>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
          <Card style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "center" }}>
            <Ring score={d.score} />
            <div style={{ flex: "1 1 200px", display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <H2>SEO health</H2>
                <p style={{ margin: "2px 0 0", fontWeight: 500, color: trend == null ? MUTED : trend >= 0 ? "#0c5132" : "#8e0b21" }}>
                  {trend == null ? `${fmt(d.totalIssues)} open issues` : trend === 0 ? "Same as last week" : `${trend > 0 ? "Up" : "Down"} ${Math.abs(trend)} since last week`}
                </p>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "104px 1fr 28px", gap: "6px 10px", alignItems: "center", fontSize: 12, color: MUTED }}>
                {d.parts.map((p) => (
                  <div key={p.key} style={{ display: "contents" }} title={`${fmt(p.affected)} with issues`}>
                    <span>{p.label}</span>
                    <Bar value={p.score} color={scoreColor(p.score)} />
                    <span style={{ textAlign: "right" }}>{p.score}</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <Card style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4 }}>
              <H2>Do these next</H2>
              <span style={{ fontSize: 12, color: MUTED }}>Ranked by impact</span>
            </div>
            {d.actions.length === 0 ? (
              <p style={{ margin: "12px 0 0", color: MUTED }}>{d.score == null ? "Run a scan to see what to fix first." : "Nothing urgent. Nice work."}</p>
            ) : (
              d.actions.map((a) => (
                <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderTop: "1px solid #ebebeb" }}>
                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: TONE_DOT[a.tone], flex: "none" }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 500 }}>{a.title}</div>
                    <div style={{ fontSize: 12, color: MUTED }}>{a.detail}</div>
                  </div>
                  {a.kind === "fix" ? (
                    <Btn primary={a.tone === "critical"} loading={busyCodes === a.codes} disabled={fetcher.state !== "idle" && busyCodes !== a.codes} onClick={() => fetcher.submit({ intent: "fix", codes: a.codes! }, { method: "POST" })}>
                      {a.button}
                    </Btn>
                  ) : (
                    <Link to={a.href!} style={linkBtn(false)}>{a.button}</Link>
                  )}
                </div>
              ))
            )}
          </Card>
        </div>

        {g.state === "ready" ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16 }}>
            <Stat label="Google clicks · 28 days" value={fmt(g.clicks)} delta={<Delta value={g.clicksChange} />}>
              <Spark values={g.daily.map((x) => x.clicks)} />
            </Stat>
            <Stat label="Impressions" value={compact(g.impressions)} delta={<Delta value={g.impressionsChange} />}>
              <Spark values={g.daily.map((x) => x.impressions)} />
            </Stat>
            <Stat label="Average position" value={g.position ? g.position.toFixed(1) : "–"} delta={<Delta value={g.positionChange} suffix=" better" />}>
              <p style={{ margin: "14px 0 0", fontSize: 12, color: MUTED }}>Lower is better. Page 1 is positions 1 to 10.</p>
            </Stat>
            <Stat label="Pages indexed" value={ixTotal ? fmt(ix.indexed) : "–"} delta={ixTotal ? <span style={{ fontSize: 12, color: MUTED }}>of {fmt(ix.checked)} checked</span> : undefined}>
              {ixTotal ? (
                <>
                  <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", marginTop: 18 }}>
                    <div style={{ width: `${(ix.indexed / ixTotal) * 100}%`, background: GREEN }} />
                    <div style={{ width: `${(ix.notIndexed / ixTotal) * 100}%`, background: AMBER }} />
                    <div style={{ width: `${(ix.problems / ixTotal) * 100}%`, background: RED }} />
                  </div>
                  <div style={{ fontSize: 11, color: MUTED, marginTop: 6 }}>Indexed · Not indexed · Problems</div>
                </>
              ) : (
                <p style={{ margin: "14px 0 0", fontSize: 12 }}><Link to="/app/index-status" style={{ color: BLUE }}>Check your URLs</Link></p>
              )}
            </Stat>
          </div>
        ) : (
          <Card pad={16} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <H2>Google results</H2>
              <p style={{ margin: "2px 0 0", color: MUTED }}>
                {g.state === "error" ? g.message : "Connect Search Console to see clicks, impressions and positions here."}
              </p>
            </div>
            <Link to="/app/search-console" style={linkBtn(true)}>{g.state === "error" ? "Open Search Console" : "Connect"}</Link>
          </Card>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
          <Card pad={0} style={{ overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "16px 16px 12px" }}>
              <H2>Keywords to watch</H2>
              <Link to="/app/keywords" style={{ color: BLUE, textDecoration: "none" }}>All keywords</Link>
            </div>
            {d.keywords.length === 0 ? (
              <p style={{ margin: 0, padding: "0 16px 16px", color: MUTED }}>
                No keywords tracked yet. <Link to="/app/keywords" style={{ color: BLUE }}>Add the searches you want to rank for</Link>.
              </p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ background: "#f7f7f7", color: MUTED }}>
                    <th scope="col" style={th("left")}>Keyword</th>
                    <th scope="col" style={th("right")}>Position</th>
                    <th scope="col" style={th("right")}>Change</th>
                    <th scope="col" style={th("right")}>Clicks · 7 days</th>
                  </tr>
                </thead>
                <tbody>
                  {d.keywords.map((k) => (
                    <tr key={k.id}>
                      <th scope="row" style={{ ...td("left"), fontWeight: 500 }}>{k.keyword}</th>
                      <td style={td("right")}>{k.position == null ? "–" : k.position.toFixed(1)}</td>
                      <td style={{ ...td("right"), fontWeight: 600, color: k.change == null || Math.abs(k.change) < 0.05 ? MUTED : k.change > 0 ? "#0c5132" : "#8e0b21" }}>
                        {k.change == null ? "–" : Math.abs(k.change) < 0.05 ? "0.0" : `${k.change > 0 ? "▲" : "▼"} ${Math.abs(k.change).toFixed(1)}`}
                      </td>
                      <td style={td("right")}>{fmt(k.clicks)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card pad={0} style={{ overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "16px 16px 12px" }}>
              <H2>Recent changes</H2>
              <Link to="/app/history" style={{ color: BLUE, textDecoration: "none" }}>History</Link>
            </div>
            {d.changes.length === 0 ? (
              <p style={{ margin: 0, padding: "0 16px 16px", color: MUTED }}>No changes yet. Every change the app makes shows here and can be undone.</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ background: "#f7f7f7", color: MUTED }}>
                    <th scope="col" style={th("left")}>Page</th>
                    <th scope="col" style={th("left")}>Change</th>
                    <th scope="col" style={th("right")}>When</th>
                  </tr>
                </thead>
                <tbody>
                  {d.changes.map((c) => (
                    <tr key={c.id}>
                      <td style={{ ...td("left"), maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.label || c.gid.split("/").pop()}</td>
                      <td style={td("left")}>
                        <span style={{ background: c.field === "SEO_HIDDEN" ? "#fff1e3" : "#e0f0ff", color: c.field === "SEO_HIDDEN" ? "#5e4200" : "#00527c", borderRadius: 6, padding: "1px 6px", fontSize: 12, whiteSpace: "nowrap" }}>
                          {FIELD_LABEL[c.field] ?? c.field}
                        </span>
                      </td>
                      <td style={{ ...td("right"), color: MUTED, whiteSpace: "nowrap" }}>{ago(c.appliedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      </div>
    </s-page>
  );
}

function th(align: "left" | "right"): React.CSSProperties {
  return { textAlign: align, fontWeight: 500, padding: "8px 12px", borderBottom: "1px solid #e3e3e3", whiteSpace: "nowrap" };
}
function td(align: "left" | "right"): React.CSSProperties {
  return { textAlign: align, padding: "10px 12px", borderTop: "1px solid #ebebeb" };
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
