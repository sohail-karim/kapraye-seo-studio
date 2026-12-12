// Live preview of the templates on a real product, collection or page from the store.
// Templates render in the browser (the same code the app uses to write fixes), so the preview
// updates on every keystroke. "Preview with AI" asks the server to run the saved AI routing once.
import { useEffect, useMemo, useState } from "react";
import { useFetcher } from "react-router";
import { TemplateProvider, type TemplateSet } from "../lib/ai/template";
import { extractProductFacts } from "../lib/seo/text";
import type { ContentRequest, ContentTask } from "../lib/ai/types";

export interface Sample {
  id: number;
  type: "PRODUCT" | "COLLECTION" | "PAGE";
  title: string;
  handle: string;
  vendor: string | null;
  productType: string | null;
  tags: string | null;
  bodyText: string | null;
  productsCount: number | null;
  seoTitle: string | null;
  seoDescription: string | null;
}

// Same limits the app uses when it writes fixes (app/lib/jobs/fixmap.ts).
const LIMITS: Record<ContentTask, { min: number; max: number }> = {
  metaDescription: { min: 70, max: 160 },
  seoTitle: { min: 10, max: 70 },
  altText: { min: 10, max: 125 },
  collectionIntro: { min: 120, max: 400 },
};

interface Line {
  key: keyof TemplateSet;
  label: string;
  task: ContentTask;
  applies: Sample["type"][];
}

const LINES: Line[] = [
  { key: "productMeta", label: "Product meta description", task: "metaDescription", applies: ["PRODUCT"] },
  { key: "collectionMeta", label: "Collection meta description", task: "metaDescription", applies: ["COLLECTION"] },
  { key: "pageMeta", label: "Page meta description", task: "metaDescription", applies: ["PAGE"] },
  { key: "seoTitle", label: "SEO title", task: "seoTitle", applies: ["PRODUCT", "COLLECTION", "PAGE"] },
  { key: "altText", label: "Image alt text (first image)", task: "altText", applies: ["PRODUCT"] },
  { key: "collectionIntro", label: "Collection intro", task: "collectionIntro", applies: ["COLLECTION"] },
];

const TYPE_PATH = { PRODUCT: "products", COLLECTION: "collections", PAGE: "pages" } as const;

function request(s: Sample, task: ContentTask, storeName: string, market: string): ContentRequest {
  return {
    task,
    resource: {
      type: s.type,
      title: s.title,
      handle: s.handle,
      vendor: s.vendor,
      productType: s.productType,
      tags: s.tags,
      text: s.bodyText,
      productsCount: s.productsCount,
      imageIndex: 1,
      imageCount: 1,
    },
    store: { name: storeName, market },
    limits: LIMITS[task],
  };
}

export function TemplatePreview({
  templates,
  storeName,
  market,
  samples,
}: {
  templates: TemplateSet;
  storeName: string;
  market: string;
  samples: Sample[];
}) {
  const search = useFetcher<{ results: Sample[] }>();
  const ai = useFetcher<{ ok: boolean; message?: string; results?: { task: string; text: string; provider: string; model?: string | null }[] }>();
  const [picked, setPicked] = useState<Sample | null>(samples.find((s) => s.type === "PRODUCT") ?? samples[0] ?? null);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => search.submit({ intent: "findSample", q } as any, { method: "POST", encType: "application/json", action: "/app/api/preview" }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const options = useMemo(() => {
    const extra = (q.trim().length >= 2 && search.data?.results) || [];
    const all = [...extra, ...samples];
    const seen = new Set<number>();
    return all.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
  }, [samples, search.data, q]);

  if (!picked) {
    return <s-text color="subdued">Run a store scan first. The preview uses real products, collections and pages from the scan.</s-text>;
  }

  const provider = new TemplateProvider(templates);
  const facts = extractProductFacts({ title: picked.title, vendor: picked.vendor, productType: picked.productType, tags: picked.tags, text: picked.bodyText });
  const out = (task: ContentTask, t: TemplateSet = templates) => new TemplateProvider(t).render(request(picked, task, storeName, market));
  const metaKey = picked.type === "PRODUCT" ? "productMeta" : picked.type === "COLLECTION" ? "collectionMeta" : "pageMeta";
  const meta = provider.render(request(picked, "metaDescription", storeName, market));
  const title = out("seoTitle");
  const factList: [string, string | number | undefined | null][] = [
    ["design", facts.design],
    ["brand", facts.brand],
    ["fabric", facts.fabric?.toLowerCase()],
    ["stitch", facts.stitch?.toLowerCase()],
    ["pieces", facts.pieces],
    ["collection", facts.collection],
    ["colour", facts.colour?.toLowerCase()],
    ["store", storeName],
    ["count", picked.productsCount],
  ];

  return (
    <s-box padding="base" border="base" borderRadius="base" background="subdued">
      <s-stack gap="base">
        <s-heading>Preview on a real {picked.type.toLowerCase()}</s-heading>
        <s-grid gridTemplateColumns="2fr 1fr" gap="base">
          <s-select
            label="Preview with"
            value={String(picked.id)}
            onChange={(e) => {
              const s = options.find((o) => String(o.id) === e.currentTarget.value);
              if (s) setPicked(s);
            }}
          >
            {(["PRODUCT", "COLLECTION", "PAGE"] as const).map((type) => {
              const group = options.filter((o) => o.type === type);
              return group.length ? (
                <s-option-group key={type} label={type === "PRODUCT" ? "Products" : type === "COLLECTION" ? "Collections" : "Pages"}>
                  {group.map((o) => (
                    <s-option key={o.id} value={String(o.id)}>{o.title}</s-option>
                  ))}
                </s-option-group>
              ) : null;
            })}
          </s-select>
          <s-search-field label="Find another" placeholder="Type a product name" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        </s-grid>
        {q.trim().length >= 2 && search.state === "idle" && search.data && (
          <s-text color="subdued">
            {search.data.results.length ? `${search.data.results.length} matches added to the list above.` : "No matches."}
          </s-text>
        )}

        <s-stack gap="small-300">
          <s-text color="subdued">What the placeholders become for this {picked.type.toLowerCase()}:</s-text>
          <s-stack direction="inline" gap="small-200">
            {factList.map(([k, v]) => (
              <s-badge key={k} tone={v === undefined || v === null || v === "" ? "warning" : "neutral"}>
                {`{${k}}`} = {v === undefined || v === null || v === "" ? "empty (removed)" : String(v)}
              </s-badge>
            ))}
          </s-stack>
        </s-stack>

        <s-stack gap="small-300">
          <s-text color="subdued">How it could look on Google:</s-text>
          <div style={{ background: "#fff", borderRadius: 8, padding: "12px 14px", fontFamily: "Arial, sans-serif", maxWidth: 620 }}>
            <div style={{ fontSize: 12, color: "#202124" }}>
              {storeName} <span style={{ color: "#4d5156" }}>› {TYPE_PATH[picked.type]} › {picked.handle}</span>
            </div>
            <div style={{ fontSize: 19, color: "#1a0dab", lineHeight: 1.3, margin: "3px 0" }}>{title}</div>
            <div style={{ fontSize: 14, color: "#4d5156", lineHeight: 1.5 }}>{meta}</div>
          </div>
        </s-stack>

        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Template</s-table-header>
            <s-table-header>Output for this {picked.type.toLowerCase()}</s-table-header>
            <s-table-header format="numeric">Length</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {LINES.map((l) => {
              const applies = l.applies.includes(picked.type);
              const text = applies ? out(l.task) : "";
              const lim = LIMITS[l.task];
              const len = text.length;
              const ok = len >= lim.min && len <= lim.max;
              return (
                <s-table-row key={l.key}>
                  <s-table-cell>
                    <s-text type={l.key === metaKey || l.key === "seoTitle" ? "strong" : undefined}>{l.label}</s-text>
                  </s-table-cell>
                  <s-table-cell>
                    {applies ? text || <s-text tone="critical">Empty: every placeholder in this template is empty for this item</s-text> : (
                      <s-text color="subdued">Used for {l.applies.map((a) => TYPE_PATH[a]).join(", ")}; pick one to preview</s-text>
                    )}
                  </s-table-cell>
                  <s-table-cell>
                    {applies ? (
                      <s-badge tone={ok ? "success" : "warning"}>{`${len} / ${lim.min}–${lim.max}`}</s-badge>
                    ) : null}
                  </s-table-cell>
                </s-table-row>
              );
            })}
          </s-table-body>
        </s-table>
        {(picked.seoTitle || picked.seoDescription) && (
          <s-text color="subdued">
            Current on the store: {picked.seoTitle ? `title "${picked.seoTitle}"` : "no SEO title"}
            {" · "}
            {picked.seoDescription ? `description "${picked.seoDescription.slice(0, 160)}"` : "no meta description"}
          </s-text>
        )}

        <s-stack gap="small">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-button
              loading={ai.state !== "idle"}
              onClick={() => ai.submit({ intent: "previewAi", id: picked.id } as any, { method: "POST", encType: "application/json", action: "/app/api/preview" })}
            >
              Preview with AI
            </s-button>
            <s-text color="subdued">Writes this item's meta description and SEO title with your saved AI routing. Uses one or two AI requests; nothing is saved to the store.</s-text>
          </s-stack>
          {ai.data && ai.state === "idle" && (
            ai.data.ok ? (
              <s-stack gap="small-200">
                {ai.data.results?.map((r) => (
                  <s-text key={r.task}>
                    <s-text type="strong">{r.task === "seoTitle" ? "SEO title" : "Meta description"}</s-text> ({r.provider}
                    {r.model ? ` · ${r.model}` : ""}, {r.text.length} chars): {r.text}
                  </s-text>
                ))}
              </s-stack>
            ) : (
              <s-text tone="critical">{ai.data.message}</s-text>
            )
          )}
        </s-stack>
      </s-stack>
    </s-box>
  );
}
