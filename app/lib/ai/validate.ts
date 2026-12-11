// Checks every generated text must pass before it becomes a suggestion.
import type { ContentRequest } from "./types";
import { unsupportedFacts } from "../seo/text";

const BANNED = [
  /\bas an ai\b/i, /\blanguage model\b/i, /\bi cannot\b/i, /\bsorry\b/i, /\{|\}/, /\bbest in the world\b/i,
  /\bguaranteed?\b/i, /\bcheapest\b/i, /\b#1\b/, /!{1,}/, /\bclick here\b/i, /lorem ipsum/i,
];

export interface CheckResult {
  ok: boolean;
  problems: string[];
}

export function validateOutput(text: string, req: ContentRequest): CheckResult {
  const problems: string[] = [];
  const t = text.trim();
  if (!t) problems.push("empty");
  if (t.length > req.limits.max) problems.push(`too long (${t.length} > ${req.limits.max})`);
  if (t.length < req.limits.min) problems.push(`too short (${t.length} < ${req.limits.min})`);
  for (const b of BANNED) if (b.test(t)) problems.push(`banned wording (${b.source})`);
  if (req.task === "seoTitle" && (/\|\|/.test(t) || (t.replace(/[^A-Za-z]/g, "").length > 10 && t === t.toUpperCase())))
    problems.push("noisy title");
  const source = [req.resource.title, req.resource.vendor, req.resource.productType, req.resource.tags, req.resource.text, ...(req.resource.sampleProducts || [])]
    .filter(Boolean)
    .join(" ");
  const facts = unsupportedFacts(t, source);
  if (facts.length) problems.push(`facts not in product data: ${facts.join(", ")}`);
  const lower = t.toLowerCase();
  if (req.avoid?.some((a) => a.trim().toLowerCase() === lower)) problems.push("duplicate of an existing text");
  return { ok: problems.length === 0, problems };
}
