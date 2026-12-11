// Prompts used by every AI provider. Output is a JSON object {"text": "..."}.
import type { ContentRequest } from "./types";
import { splitRunTogether, cleanTitle } from "../seo/text";

export function systemPrompt(req: ContentRequest): string {
  return [
    `You write search-engine copy for ${req.store.name}, an online shop selling Pakistani designer clothing to customers in the ${req.store.market}.`,
    "Use British English. Write naturally for shoppers; no keyword stuffing, no exclamation marks, no emojis, no quotation marks around the answer.",
    "Only state facts that appear in the product information you are given. Never invent fabric, piece count, colours, prices, discounts or delivery promises.",
    req.store.extra ? `Store notes: ${req.store.extra}` : "",
    'Reply with only a JSON object of the form {"text": "..."} and nothing else.',
  ].filter(Boolean).join("\n");
}

const TASK_TEXT: Record<ContentRequest["task"], (r: ContentRequest) => string> = {
  metaDescription: (r) =>
    `Write a meta description for this ${r.resource.type.toLowerCase()} page, ${r.limits.min}–${r.limits.max} characters including spaces. Mention what it is and who makes it, and end with a short reason to visit the shop.`,
  seoTitle: (r) =>
    `Write an SEO page title, at most ${r.limits.max} characters. Put the design or collection name first, then the brand. Do not use "||" or ALL CAPS. Do not add the shop name.`,
  altText: (r) =>
    `Write alt text for product image ${r.resource.imageIndex} of ${r.resource.imageCount}, at most ${r.limits.max} characters. Describe the outfit as a shopper would see it in a photo. Do not start with "Image of".`,
  collectionIntro: (r) =>
    `Write a short intro paragraph for the top of this collection page, ${r.limits.min}–${r.limits.max} characters. Say what shoppers will find and why it is worth browsing. Plain text, one paragraph.`,
};

export function userPrompt(req: ContentRequest): string {
  const r = req.resource;
  const facts: Record<string, unknown> = {
    type: r.type,
    title: cleanTitle(r.title),
  };
  if (r.vendor) facts.brand = r.vendor;
  if (r.productType) facts.category = r.productType;
  if (r.tags) facts.tags = r.tags.slice(0, 300);
  if (r.text) facts.details = splitRunTogether(r.text).slice(0, 1500);
  if (r.productsCount != null) facts.productsCount = r.productsCount;
  if (r.sampleProducts?.length) facts.exampleProducts = r.sampleProducts.slice(0, 8);
  const avoid = req.avoid?.length ? `\nDo not repeat any of these existing texts:\n- ${req.avoid.slice(0, 5).join("\n- ")}` : "";
  return `${TASK_TEXT[req.task](req)}\n\nInformation:\n${JSON.stringify(facts, null, 2)}${avoid}`;
}

/** Pull the text out of a model reply: JSON {"text"}, a fenced block, or the raw reply. */
export function parseReply(raw: string): string {
  let s = raw.trim();
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const m = s.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const obj = JSON.parse(m[0]);
      if (typeof obj.text === "string") return obj.text.trim();
    } catch {
      /* fall through */
    }
  }
  return s.replace(/^["'“]+|["'”]+$/g, "").trim();
}
