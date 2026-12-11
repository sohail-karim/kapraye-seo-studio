// SEO checks. Pure: they take resource snapshots and return issues (unit tested).
import { runTogetherCount } from "./text";

export type ResourceType = "PRODUCT" | "COLLECTION" | "PAGE";
export type Severity = "high" | "medium" | "low";

export interface ResourceSnapshot {
  id: number;
  type: ResourceType;
  handle: string;
  title: string;
  status?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  bodyText?: string | null;
  productsCount?: number | null;
  seoHidden?: boolean;
  imagesTotal?: number;
  imagesNoAlt?: number;
}

export interface FoundIssue {
  resourceId: number;
  code: IssueCode;
  severity: Severity;
  message: string;
}

export const ISSUE_CODES = {
  META_MISSING: { label: "Missing meta description", severity: "high", field: "SEO_DESCRIPTION" },
  META_RUNTOGETHER: { label: "Meta description is a spec dump", severity: "high", field: "SEO_DESCRIPTION" },
  META_TOO_LONG: { label: "Meta description too long", severity: "low", field: "SEO_DESCRIPTION" },
  META_TOO_SHORT: { label: "Meta description too short", severity: "low", field: "SEO_DESCRIPTION" },
  META_DUPLICATE: { label: "Duplicate meta description", severity: "medium", field: "SEO_DESCRIPTION" },
  TITLE_NOISY: { label: "Noisy title (|| or ALL CAPS)", severity: "medium", field: "SEO_TITLE" },
  TITLE_TOO_LONG: { label: "SEO title too long", severity: "low", field: "SEO_TITLE" },
  ALT_MISSING: { label: "Images without alt text", severity: "medium", field: "IMAGE_ALT" },
  COLLECTION_EMPTY_INDEXED: { label: "Empty collection open to Google", severity: "high", field: "SEO_HIDDEN" },
  COLLECTION_NO_INTRO: { label: "Collection has no intro text", severity: "low", field: "COLLECTION_INTRO" },
  PAGE_INTERNAL_INDEXED: { label: "Internal page open to Google", severity: "high", field: "SEO_HIDDEN" },
} as const satisfies Record<string, { label: string; severity: Severity; field: string }>;

export type IssueCode = keyof typeof ISSUE_CODES;

export const META_MIN = 70;
export const META_MAX = 160;
export const TITLE_MAX = 70;

const INTERNAL_PAGE = /do\s*not\s*delete|\btest\b|search[-\s]?result|\bdraft\b|\btemp\b|\bdummy\b|^untitled/i;

function issue(r: ResourceSnapshot, code: IssueCode, message: string): FoundIssue {
  return { resourceId: r.id, code, severity: ISSUE_CODES[code].severity, message };
}

/** Checks that need only one resource. */
export function checkResource(r: ResourceSnapshot): FoundIssue[] {
  const out: FoundIssue[] = [];
  const isLive = !r.status || r.status === "ACTIVE";
  if (!isLive) return out; // drafts, archived products and unpublished pages are not on the storefront

  // Hidden resources are not indexed, so only the "internal page" style checks make sense for them.
  if (r.seoHidden) return out;

  if (r.type === "COLLECTION" && (r.productsCount ?? 0) === 0) {
    out.push(issue(r, "COLLECTION_EMPTY_INDEXED", "Has 0 products but can still be found on Google."));
    return out; // no point fixing copy on a page that should be hidden
  }
  if (r.type === "PAGE" && (INTERNAL_PAGE.test(r.title) || INTERNAL_PAGE.test(r.handle))) {
    out.push(issue(r, "PAGE_INTERNAL_INDEXED", `"${r.title}" looks like an internal page.`));
    return out;
  }

  const desc = (r.seoDescription || "").trim();
  if (!desc) {
    out.push(issue(r, "META_MISSING", "No meta description, so Google picks its own text."));
  } else if (runTogetherCount(desc) >= 2 || /\b(?:shirt|dupatta|trouser)\s*:/i.test(desc) && desc.split(":").length > 3) {
    out.push(issue(r, "META_RUNTOGETHER", "Reads like pasted specifications, not a description."));
  } else if (desc.length > META_MAX) {
    out.push(issue(r, "META_TOO_LONG", `${desc.length} characters; Google cuts off after about ${META_MAX}.`));
  } else if (desc.length < META_MIN) {
    out.push(issue(r, "META_TOO_SHORT", `${desc.length} characters; aim for ${META_MIN}–${META_MAX}.`));
  }

  const shownTitle = (r.seoTitle || r.title || "").trim();
  const letters = shownTitle.replace(/[^A-Za-z]/g, "");
  if (/\|\|/.test(shownTitle) || (shownTitle.match(/\|/g) || []).length >= 2 || (letters.length > 12 && letters === letters.toUpperCase())) {
    out.push(issue(r, "TITLE_NOISY", "Title has separators or capitals that look spammy in results."));
  } else if (shownTitle.length > TITLE_MAX) {
    out.push(issue(r, "TITLE_TOO_LONG", `${shownTitle.length} characters; Google shows about ${TITLE_MAX}.`));
  }

  if (r.type === "PRODUCT" && (r.imagesNoAlt ?? 0) > 0) {
    out.push(issue(r, "ALT_MISSING", `${r.imagesNoAlt} of ${r.imagesTotal} images have no alt text.`));
  }

  if (r.type === "COLLECTION" && (r.bodyText || "").trim().length < 40) {
    out.push(issue(r, "COLLECTION_NO_INTRO", "No intro text for shoppers or Google."));
  }
  return out;
}

/** Checks across the whole store (duplicates). */
export function checkDuplicates(resources: ResourceSnapshot[]): FoundIssue[] {
  const byDesc = new Map<string, ResourceSnapshot[]>();
  for (const r of resources) {
    if (r.seoHidden) continue;
    if (r.status && r.status !== "ACTIVE") continue;
    const d = (r.seoDescription || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (d.length < 20) continue;
    const list = byDesc.get(d) || [];
    list.push(r);
    byDesc.set(d, list);
  }
  const out: FoundIssue[] = [];
  for (const list of byDesc.values()) {
    if (list.length < 2) continue;
    for (const r of list) out.push(issue(r, "META_DUPLICATE", `Same meta description as ${list.length - 1} other page(s).`));
  }
  return out;
}

export function checkAll(resources: ResourceSnapshot[]): FoundIssue[] {
  const single = resources.flatMap(checkResource);
  const seen = new Set(single.map((i) => `${i.resourceId}:${i.code}`));
  const flagged = new Set(single.filter((i) => ISSUE_CODES[i.code].field === "SEO_DESCRIPTION").map((i) => i.resourceId));
  // A resource whose description is already flagged gets one description issue, not two.
  const dups = checkDuplicates(resources).filter((i) => !flagged.has(i.resourceId) && !seen.has(`${i.resourceId}:${i.code}`));
  return [...single, ...dups];
}

const WEIGHT: Record<Severity, number> = { high: 3, medium: 2, low: 1 };

/** Health score 0–100: share of the maximum penalty the store avoids. Each resource counts at most 3 points. */
export function healthScore(resourceCount: number, issues: Pick<FoundIssue, "resourceId" | "severity">[]): number {
  if (resourceCount === 0) return 100;
  const per = new Map<number, number>();
  for (const i of issues) per.set(i.resourceId, Math.min(3, (per.get(i.resourceId) || 0) + WEIGHT[i.severity]));
  let penalty = 0;
  for (const v of per.values()) penalty += v;
  return Math.max(0, Math.round(100 * (1 - penalty / (resourceCount * 3))));
}
