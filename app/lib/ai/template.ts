// The no-AI provider. Always last in every chain, so a fix is always possible.
import type { ContentProvider, ContentRequest, ContentResult } from "./types";
import { cleanTitle, extractProductFacts, trimTo } from "../seo/text";

export interface TemplateSet {
  productMeta: string;
  collectionMeta: string;
  pageMeta: string;
  seoTitle: string;
  altText: string;
  collectionIntro: string;
}

export const DEFAULT_TEMPLATES: TemplateSet = {
  productMeta: "{design} by {brand} – {fabric} {stitch} {pieces} suit. {collection}. UK & worldwide delivery from {store}.",
  collectionMeta: "Shop {title} at {store}: {count} Pakistani designer outfits{brandsText}. UK & worldwide delivery.",
  pageMeta: "{title} – {store}, Pakistani designer clothing with UK & worldwide delivery.",
  seoTitle: "{design} | {brand}",
  altText: "{design} by {brand}, {fabric} {stitch} suit – view {n}",
  collectionIntro: "Browse {title} at {store}: {count} Pakistani designer outfits{brandsText}, delivered across the UK and worldwide.",
};

/** Fill {placeholders}; empty values disappear along with doubled spaces and orphan punctuation. */
export function fill(template: string, values: Record<string, string | number | undefined>): string {
  return template
    .replace(/(\b(?:by|at|from|in)\s+)?\{(\w+)\}/g, (_, connector: string | undefined, k: string) => {
      const v = values[k];
      if (v === undefined || v === null || v === "") return ""; // drop "by" along with an empty {brand}
      return `${connector || ""}${v}`;
    })
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/\s*–\s*\./g, ".")
    .replace(/\.\s*\./g, ".")
    .replace(/,\s*\./g, ".")
    .replace(/\s{2,}/g, " ")
    .replace(/\s*[|–-]\s*$/, "")
    .replace(/^\s*[–\-,.|]\s*/, "")
    .trim();
}

export class TemplateProvider implements ContentProvider {
  readonly name = "template";
  constructor(private templates: TemplateSet = DEFAULT_TEMPLATES) {}

  async generate(req: ContentRequest): Promise<ContentResult> {
    return { text: this.render(req), inputTokens: 0, outputTokens: 0 };
  }

  render(req: ContentRequest): string {
    const r = req.resource;
    const t = this.templates;
    const facts = extractProductFacts({ title: r.title, vendor: r.vendor, productType: r.productType, tags: r.tags, text: r.text });
    const brands = (r.sampleProducts || []).length ? "" : "";
    const values = {
      design: facts.design,
      brand: facts.brand,
      fabric: facts.fabric?.toLowerCase(),
      stitch: facts.stitch?.toLowerCase(),
      pieces: facts.pieces,
      collection: facts.collection,
      colour: facts.colour?.toLowerCase(),
      store: req.store.name,
      title: cleanTitle(r.title),
      count: r.productsCount ?? undefined,
      brandsText: brands,
      n: r.imageIndex,
    };
    let text: string;
    switch (req.task) {
      case "metaDescription":
        text = fill(r.type === "PRODUCT" ? t.productMeta : r.type === "COLLECTION" ? t.collectionMeta : t.pageMeta, values);
        // "suit" with no descriptors before it reads oddly: "Design by Brand – suit." -> "Design by Brand."
        text = text.replace(/–\s*suit\./, ".").replace(/\s+suit\s+suit/, " suit");
        return trimTo(text, req.limits.max);
      case "seoTitle": {
        const s = fill(t.seoTitle, values);
        return s.length <= req.limits.max ? s : trimTo(facts.design, req.limits.max).replace(/\.$/, "");
      }
      case "altText":
        return trimTo(fill(t.altText, values).replace(/,\s*suit/, ", suit").replace(/\s+–\s*view/, " – view"), req.limits.max).replace(/\.$/, "");
      case "collectionIntro":
        return trimTo(fill(t.collectionIntro, values), req.limits.max);
    }
  }
}
