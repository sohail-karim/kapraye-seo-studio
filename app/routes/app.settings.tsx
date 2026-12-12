// Settings: AI providers (any provider, bring your own key), per-task routing, quotas, budget, templates.
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { encrypt, last4 } from "../lib/crypto.server";
import { getSettings, saveSettings, type Settings } from "../lib/settings.server";
import { PRESETS, getPreset } from "../lib/ai/presets";
import { TASKS, type ContentTask } from "../lib/ai/types";
import { paidSpendThisMonthUsd, testProvider, today } from "../lib/ai/engine.server";
import { DEFAULT_TEMPLATES, type TemplateSet } from "../lib/ai/template";
import { Muted, shortDate } from "../components/ui";
import { TemplatePreview, type Sample } from "../components/TemplatePreview";
import { previewSamples } from "../lib/preview.server";
import { mailConfigured, parseEmails } from "../lib/mail.server";
import { sendWeeklyReport } from "../lib/report/weekly.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [settings, providers, spend, samples] = await Promise.all([
    getSettings(shop),
    db.aiProvider.findMany({ where: { shop }, orderBy: { id: "asc" }, include: { usage: { where: { day: today() } } } }),
    paidSpendThisMonthUsd(shop),
    previewSamples(shop),
  ]);
  return {
    settings,
    spend,
    samples,
    mailReady: mailConfigured(),
    providers: providers.map(({ apiKeyEnc: _secret, usage, ...p }) => ({ ...p, today: usage[0] ?? null })),
  };
};

const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) && String(v) !== "" ? Number(v) : d);

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const body = await request.json();
  const intent = body.intent as string;

  if (intent === "saveProvider") {
    const preset = getPreset(String(body.preset));
    const baseUrl = String(body.baseUrl || preset.baseUrl).trim();
    if (preset.kind === "openai" && !/^https:\/\//.test(baseUrl)) return { ok: false, message: "Base URL must start with https://" };
    const model = String(body.model || "").trim();
    if (!model) return { ok: false, message: "Enter a model name." };
    const data = {
      name: String(body.name || preset.label).slice(0, 64),
      kind: preset.kind,
      preset: preset.id,
      baseUrl: baseUrl || null,
      model,
      rpm: num(body.rpm, preset.rpm),
      rpd: num(body.rpd, preset.rpd),
      tpd: num(body.tpd, preset.tpd),
      isPaid: !!body.isPaid,
      inputPricePerM: num(body.inputPricePerM),
      outputPricePerM: num(body.outputPricePerM),
    };
    const key = String(body.apiKey || "").trim();
    if (body.id) {
      await db.aiProvider.updateMany({
        where: { shop, id: Number(body.id) },
        data: { ...data, ...(key ? { apiKeyEnc: encrypt(key), apiKeyLast4: last4(key) } : {}) },
      });
      return { ok: true, message: `Saved ${data.name}` };
    }
    if (!key) return { ok: false, message: "Paste the API key." };
    const created = await db.aiProvider.create({ data: { shop, ...data, apiKeyEnc: encrypt(key), apiKeyLast4: last4(key) } });
    // A new provider goes to the front of every task that has no AI yet.
    const s = await getSettings(shop);
    const routing = { ...s.routing };
    for (const t of TASKS) if (!routing[t.id]?.length) routing[t.id] = [created.id];
    await saveSettings(shop, { routing });
    return { ok: true, message: `Added ${data.name}. Press Test to check the key.` };
  }
  if (intent === "deleteProvider") {
    const id = Number(body.id);
    await db.aiProvider.deleteMany({ where: { shop, id } });
    const s = await getSettings(shop);
    const routing = Object.fromEntries(Object.entries(s.routing).map(([k, v]) => [k, v.filter((x) => x !== id)])) as Settings["routing"];
    await saveSettings(shop, { routing });
    return { ok: true, message: "Provider removed" };
  }
  if (intent === "toggleProvider") {
    await db.aiProvider.updateMany({ where: { shop, id: Number(body.id) }, data: { enabled: !!body.enabled } });
    return { ok: true, message: body.enabled ? "Enabled" : "Paused" };
  }
  if (intent === "testProvider") {
    const p = await db.aiProvider.findFirst({ where: { shop, id: Number(body.id) } });
    if (!p) return { ok: false, message: "Provider not found" };
    return testProvider(p);
  }
  if (intent === "saveRouting") {
    const ids = new Set((await db.aiProvider.findMany({ where: { shop }, select: { id: true } })).map((p) => p.id));
    const routing = {} as Settings["routing"];
    for (const t of TASKS) routing[t.id] = ((body.routing?.[t.id] as number[]) || []).map(Number).filter((x) => ids.has(x));
    await saveSettings(shop, {
      routing,
      quotaBehaviour: ["next", "wait", "templates"].includes(body.quotaBehaviour) ? body.quotaBehaviour : "next",
      monthlyBudgetUsd: Math.max(0, num(body.monthlyBudgetUsd, 10)),
    });
    return { ok: true, message: "Routing saved" };
  }
  if (intent === "saveReport") {
    const emails = parseEmails(String(body.reportEmails || ""));
    if (body.weeklyReport && !emails.length) return { ok: false, message: "Enter at least one email address." };
    await saveSettings(shop, { weeklyReport: !!body.weeklyReport, reportEmails: emails.join(", ") });
    return { ok: true, message: body.weeklyReport ? `Weekly report on, to ${emails.join(", ")}` : "Weekly report off" };
  }
  if (intent === "sendReport") {
    try {
      const emails = parseEmails(String(body.reportEmails || ""));
      if (emails.length) await saveSettings(shop, { reportEmails: emails.join(", ") });
      const to = await sendWeeklyReport(shop);
      return { ok: true, message: `Report sent to ${to.join(", ")}` };
    } catch (e) {
      return { ok: false, message: (e as Error).message.slice(0, 300) };
    }
  }

  if (intent === "saveGeneral") {
    const t = (body.templates || {}) as Partial<TemplateSet>;
    await saveSettings(shop, {
      storeName: String(body.storeName || "Kapraye").slice(0, 80),
      market: String(body.market || "UK").slice(0, 40),
      storeNotes: String(body.storeNotes || "").slice(0, 500),
      autoApply: !!body.autoApply,
      templates: Object.fromEntries(Object.keys(DEFAULT_TEMPLATES).map((k) => [k, String((t as any)[k] || (DEFAULT_TEMPLATES as any)[k])])) as unknown as TemplateSet,
    });
    return { ok: true, message: "Settings saved" };
  }
  return { ok: false, message: "Unknown action" };
};

type LoaderData = Awaited<ReturnType<typeof loader>>;
type ProviderRow = LoaderData["providers"][number];

function ProviderForm({ editing, onDone }: { editing: ProviderRow | null; onDone: () => void }) {
  const fetcher = useFetcher<typeof action>();
  const start = editing ? getPreset(editing.preset) : PRESETS[0];
  const [f, setF] = useState({
    id: editing?.id ?? 0,
    preset: start.id,
    name: editing?.name ?? start.label,
    baseUrl: editing?.baseUrl ?? start.baseUrl,
    model: editing?.model ?? start.defaultModel,
    apiKey: "",
    rpm: String(editing?.rpm ?? start.rpm),
    rpd: String(editing?.rpd ?? start.rpd),
    tpd: String(editing?.tpd ?? start.tpd),
    isPaid: editing?.isPaid ?? start.isPaid,
    inputPricePerM: String(editing?.inputPricePerM ?? start.inputPricePerM),
    outputPricePerM: String(editing?.outputPricePerM ?? start.outputPricePerM),
  });
  const preset = getPreset(f.preset);
  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.currentTarget as HTMLInputElement).value });
  const choosePreset = (id: string) => {
    const p = getPreset(id);
    setF({ ...f, preset: id, name: p.label, baseUrl: p.baseUrl, model: p.defaultModel, rpm: String(p.rpm), rpd: String(p.rpd), tpd: String(p.tpd), isPaid: p.isPaid, inputPricePerM: String(p.inputPricePerM), outputPricePerM: String(p.outputPricePerM) });
  };
  if (fetcher.data?.ok && fetcher.state === "idle") setTimeout(onDone, 0);

  return (
    <s-section heading={editing ? `Edit ${editing.name}` : "Add an AI provider"}>
      <s-stack gap="base">
        {fetcher.data && !fetcher.data.ok && <s-banner tone="critical">{fetcher.data.message}</s-banner>}
        <s-select label="Provider" value={f.preset} disabled={!!editing} onChange={(e) => choosePreset(e.currentTarget.value)}>
          {PRESETS.map((p) => (
            <s-option key={p.id} value={p.id}>{p.label}{p.isPaid ? " (paid)" : " (free tier)"}</s-option>
          ))}
        </s-select>
        <Muted>{preset.note}</Muted>
        {preset.keyUrl && <s-link href={preset.keyUrl} target="_blank">Get an API key</s-link>}
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-text-field label="Name" value={f.name} onInput={set("name")} />
          <s-text-field label="Model" value={f.model} details={preset.models.length ? `For example: ${preset.models.join(", ")}` : undefined} onInput={set("model")} />
        </s-grid>
        {(preset.kind === "openai" || preset.id === "custom") && (
          <s-url-field label="Base URL" value={f.baseUrl} details="The address before /chat/completions" onInput={set("baseUrl")} />
        )}
        <s-password-field
          label="API key"
          value={f.apiKey}
          details={editing ? `Saved key ends in ${editing.apiKeyLast4}. Leave empty to keep it.` : "Stored encrypted. It is never shown again."}
          onInput={set("apiKey")}
        />
        <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="base">
          <s-number-field label="Requests per minute" value={f.rpm} min={0} onInput={set("rpm")} />
          <s-number-field label="Requests per day" value={f.rpd} min={0} onInput={set("rpd")} />
          <s-number-field label="Tokens per day (0 = no limit)" value={f.tpd} min={0} onInput={set("tpd")} />
        </s-grid>
        <s-checkbox label="This is a paid provider (counts against the monthly budget)" checked={f.isPaid} onChange={(e) => setF({ ...f, isPaid: e.currentTarget.checked })} />
        {f.isPaid && (
          <s-grid gridTemplateColumns="1fr 1fr" gap="base">
            <s-number-field label="Input price, USD per million tokens" value={f.inputPricePerM} min={0} step={0.01} onInput={set("inputPricePerM")} />
            <s-number-field label="Output price, USD per million tokens" value={f.outputPricePerM} min={0} step={0.01} onInput={set("outputPricePerM")} />
          </s-grid>
        )}
        <s-stack direction="inline" gap="small">
          <s-button
            variant="primary"
            loading={fetcher.state !== "idle"}
            onClick={() => fetcher.submit({ intent: "saveProvider", ...f, id: f.id || null }, { method: "POST", encType: "application/json" })}
          >
            {editing ? "Save" : "Add provider"}
          </s-button>
          <s-button onClick={onDone}>Cancel</s-button>
        </s-stack>
      </s-stack>
    </s-section>
  );
}

function ProviderRowView({ p, onEdit }: { p: ProviderRow; onEdit: () => void }) {
  const fetcher = useFetcher<typeof action>();
  const post = (data: Record<string, unknown>) => fetcher.submit({ ...data, id: p.id } as any, { method: "POST", encType: "application/json" });
  const used = p.today?.requests ?? 0;
  return (
    <s-table-row>
      <s-table-cell>
        <s-stack gap="small-300">
          <s-text type="strong">{p.name}</s-text>
          <s-text color="subdued">{p.model} · key ••••{p.apiKeyLast4}</s-text>
        </s-stack>
      </s-table-cell>
      <s-table-cell>{p.isPaid ? <s-badge tone="warning">Paid</s-badge> : <s-badge tone="success">Free tier</s-badge>}</s-table-cell>
      <s-table-cell>
        {used} / {p.rpd || "∞"} today
        {p.tpd ? ` · ${(((p.today?.inputTokens ?? 0) + (p.today?.outputTokens ?? 0)) / 1000).toFixed(0)}k / ${(p.tpd / 1000).toFixed(0)}k tokens` : ""}
      </s-table-cell>
      <s-table-cell>
        {!p.enabled ? (
          <s-badge>Paused</s-badge>
        ) : p.lastError ? (
          <s-stack gap="small-300">
            <s-badge tone="critical">Last call failed</s-badge>
            <s-text color="subdued">{p.lastError.slice(0, 140)}</s-text>
          </s-stack>
        ) : (
          <s-badge tone={p.lastOkAt ? "success" : "neutral"}>{p.lastOkAt ? `OK ${shortDate(p.lastOkAt)}` : "Not tested"}</s-badge>
        )}
      </s-table-cell>
      <s-table-cell>
        <s-stack direction="inline" gap="small-200">
          <s-button loading={fetcher.state !== "idle" && (fetcher.json as any)?.intent === "testProvider"} onClick={() => post({ intent: "testProvider" })}>Test</s-button>
          <s-button variant="tertiary" onClick={onEdit}>Edit</s-button>
          <s-button variant="tertiary" onClick={() => post({ intent: "toggleProvider", enabled: !p.enabled })}>{p.enabled ? "Pause" : "Enable"}</s-button>
          <s-button variant="tertiary" tone="critical" onClick={() => post({ intent: "deleteProvider" })}>Remove</s-button>
        </s-stack>
        {fetcher.data?.message && fetcher.state === "idle" && (
          <s-text tone={fetcher.data.ok ? "success" : "critical"}>{fetcher.data.message}</s-text>
        )}
      </s-table-cell>
    </s-table-row>
  );
}

function RoutingSection({ settings, providers, spend }: { settings: Settings; providers: ProviderRow[]; spend: number }) {
  const fetcher = useFetcher<typeof action>();
  const [routing, setRouting] = useState(settings.routing);
  const [quota, setQuota] = useState(settings.quotaBehaviour);
  const [budget, setBudget] = useState(String(settings.monthlyBudgetUsd));
  const setSlot = (task: ContentTask, i: number, v: string) => {
    const list = [...(routing[task] || [])];
    list[i] = Number(v);
    setRouting({ ...routing, [task]: list.filter((x, idx) => x && list.indexOf(x) === idx) });
  };
  return (
    <s-section heading="Which AI does each job">
      <s-stack gap="base">
        <Muted>The app tries the 1st choice, then the 2nd and 3rd when one is out of quota or its text fails the checks. Templates are always the last resort, so fixes never stop.</Muted>
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Job</s-table-header>
            <s-table-header>1st choice</s-table-header>
            <s-table-header>2nd choice</s-table-header>
            <s-table-header>3rd choice</s-table-header>
            <s-table-header>Last resort</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {TASKS.map((t) => (
              <s-table-row key={t.id}>
                <s-table-cell>{t.label}</s-table-cell>
                {[0, 1, 2].map((i) => (
                  <s-table-cell key={i}>
                    <s-select label={`${t.label} choice ${i + 1}`} labelAccessibilityVisibility="exclusive" value={String(routing[t.id]?.[i] ?? "")} onChange={(e) => setSlot(t.id, i, e.currentTarget.value)}>
                      <s-option value="">None</s-option>
                      {providers.map((p) => (
                        <s-option key={p.id} value={String(p.id)}>{p.name}</s-option>
                      ))}
                    </s-select>
                  </s-table-cell>
                ))}
                <s-table-cell><s-badge>Templates</s-badge></s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-select label="When a free daily quota runs out" value={quota} onChange={(e) => setQuota(e.currentTarget.value as Settings["quotaBehaviour"])}>
            <s-option value="next">Use the next provider in the list</s-option>
            <s-option value="wait">Pause and continue when the quota resets</s-option>
            <s-option value="templates">Finish with templates</s-option>
          </s-select>
          <s-number-field label="Monthly budget for paid providers (USD)" value={budget} min={0} step={1} details={`Spent this month: $${spend.toFixed(2)}. Paid providers stop at this amount.`} onInput={(e) => setBudget(e.currentTarget.value)} />
        </s-grid>
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-button variant="primary" loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "saveRouting", routing, quotaBehaviour: quota, monthlyBudgetUsd: budget } as any, { method: "POST", encType: "application/json" })}>
            Save routing
          </s-button>
          {fetcher.data?.message && fetcher.state === "idle" && <s-text tone={fetcher.data.ok ? "success" : "critical"}>{fetcher.data.message}</s-text>}
        </s-stack>
      </s-stack>
    </s-section>
  );
}

function GeneralSection({ settings, samples }: { settings: Settings; samples: Sample[] }) {
  const fetcher = useFetcher<typeof action>();
  const [g, setG] = useState({ storeName: settings.storeName, market: settings.market, storeNotes: settings.storeNotes, autoApply: settings.autoApply });
  const [t, setT] = useState<TemplateSet>(settings.templates);
  const tpl = (k: keyof TemplateSet, label: string) => (
    <s-text-field label={label} value={t[k]} onInput={(e) => setT({ ...t, [k]: e.currentTarget.value })} />
  );
  return (
    <s-section heading="Store details and templates">
      <s-stack gap="base">
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-text-field label="Store name used in copy" value={g.storeName} onInput={(e) => setG({ ...g, storeName: e.currentTarget.value })} />
          <s-text-field label="Main market" value={g.market} onInput={(e) => setG({ ...g, market: e.currentTarget.value })} />
        </s-grid>
        <s-text-area label="Notes for the AI (tone, words to use or avoid)" rows={2} value={g.storeNotes} onInput={(e) => setG({ ...g, storeNotes: e.currentTarget.value })} />
        <s-checkbox
          label="Apply fixes without review"
          details="Off is safer: fixes wait on the Review page until you approve them."
          checked={g.autoApply}
          onChange={(e) => setG({ ...g, autoApply: e.currentTarget.checked })}
        />
        <s-heading>Templates (used when no AI is set or available)</s-heading>
        <Muted>Placeholders: {"{design} {brand} {fabric} {stitch} {pieces} {collection} {colour} {store} {title} {count} {n}"}. Empty placeholders are removed.</Muted>
        {tpl("productMeta", "Product meta description")}
        {tpl("collectionMeta", "Collection meta description")}
        {tpl("pageMeta", "Page meta description")}
        {tpl("seoTitle", "SEO title")}
        {tpl("altText", "Image alt text")}
        {tpl("collectionIntro", "Collection intro")}
        <TemplatePreview templates={t} storeName={g.storeName} market={g.market} samples={samples} />
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-button variant="primary" loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "saveGeneral", ...g, templates: t } as any, { method: "POST", encType: "application/json" })}>
            Save
          </s-button>
          <s-button variant="tertiary" onClick={() => setT(DEFAULT_TEMPLATES)}>Reset templates</s-button>
          {fetcher.data?.message && fetcher.state === "idle" && <s-text tone={fetcher.data.ok ? "success" : "critical"}>{fetcher.data.message}</s-text>}
        </s-stack>
      </s-stack>
    </s-section>
  );
}

function ReportSection({ settings, mailReady }: { settings: Settings; mailReady: boolean }) {
  const fetcher = useFetcher<typeof action>();
  const [on, setOn] = useState(settings.weeklyReport);
  const [emails, setEmails] = useState(settings.reportEmails);
  const busy = fetcher.state !== "idle";
  return (
    <s-section heading="Weekly email report">
      <s-stack gap="base">
        <Muted>
          Every week: health score, open issues, fixes made, Google clicks and views, keyword movers, index status, broken URLs and
          home page speed.{settings.lastReportAt ? ` Last sent ${shortDate(settings.lastReportAt)}.` : ""}
        </Muted>
        {!mailReady && (
          <s-banner tone="warning">
            Email is not set up on the server yet. Add SMTP_HOST, SMTP_USER and SMTP_PASS (a cPanel mailbox works) to .env and Restart.
            See DEPLOY.md, Step 11.
          </s-banner>
        )}
        <s-checkbox label="Email me a weekly SEO report" checked={on} onChange={(e) => setOn(e.currentTarget.checked)} />
        <s-text-field label="Send to" placeholder="you@example.com, partner@example.com" value={emails} onInput={(e) => setEmails(e.currentTarget.value)} />
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-button variant="primary" loading={busy && (fetcher.json as any)?.intent === "saveReport"} onClick={() => fetcher.submit({ intent: "saveReport", weeklyReport: on, reportEmails: emails } as any, { method: "POST", encType: "application/json" })}>
            Save
          </s-button>
          <s-button disabled={!mailReady} loading={busy && (fetcher.json as any)?.intent === "sendReport"} onClick={() => fetcher.submit({ intent: "sendReport", reportEmails: emails } as any, { method: "POST", encType: "application/json" })}>
            Send a report now
          </s-button>
          {fetcher.data?.message && !busy && <s-text tone={fetcher.data.ok ? "success" : "critical"}>{fetcher.data.message}</s-text>}
        </s-stack>
      </s-stack>
    </s-section>
  );
}

export default function SettingsPage() {
  const d = useLoaderData<typeof loader>();
  const [form, setForm] = useState<null | "new" | ProviderRow>(null);

  return (
    <s-page heading="Settings" inlineSize="large">
      {!form && (
        <s-button slot="primary-action" variant="primary" onClick={() => setForm("new")}>
          Add AI provider
        </s-button>
      )}

      {form && <ProviderForm key={form === "new" ? "new" : form.id} editing={form === "new" ? null : form} onDone={() => setForm(null)} />}

      <s-section heading="AI providers" padding={d.providers.length ? "none" : "base"}>
        {d.providers.length === 0 ? (
          <s-stack gap="small">
            <s-paragraph>No AI provider yet, so fixes are written from templates. Add a free provider such as Google Gemini or Groq to get better copy.</s-paragraph>
            <s-button onClick={() => setForm("new")}>Add AI provider</s-button>
          </s-stack>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Provider</s-table-header>
              <s-table-header>Cost</s-table-header>
              <s-table-header>Used</s-table-header>
              <s-table-header>Status</s-table-header>
              <s-table-header>Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.providers.map((p) => (
                <ProviderRowView key={p.id} p={p} onEdit={() => setForm(p)} />
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <RoutingSection key={JSON.stringify(d.settings.routing)} settings={d.settings} providers={d.providers} spend={d.spend} />
      <GeneralSection settings={d.settings} samples={d.samples} />
      <ReportSection settings={d.settings} mailReady={d.mailReady} />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
