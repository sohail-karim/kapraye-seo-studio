// Which content task and field fixes each issue code, and the length limits for each.
import type { IssueCode } from "../seo/checks";
import type { ContentTask } from "../ai/types";
import type { Field } from "../shopify/fields.server";

export interface FixPlan {
  field: Field;
  task?: ContentTask; // undefined = rule-based fix with no text generation
  limits: { min: number; max: number };
}

export const FIX_PLANS: Record<IssueCode, FixPlan> = {
  META_MISSING: { field: "SEO_DESCRIPTION", task: "metaDescription", limits: { min: 70, max: 160 } },
  META_RUNTOGETHER: { field: "SEO_DESCRIPTION", task: "metaDescription", limits: { min: 70, max: 160 } },
  META_TOO_LONG: { field: "SEO_DESCRIPTION", task: "metaDescription", limits: { min: 70, max: 160 } },
  META_TOO_SHORT: { field: "SEO_DESCRIPTION", task: "metaDescription", limits: { min: 70, max: 160 } },
  META_DUPLICATE: { field: "SEO_DESCRIPTION", task: "metaDescription", limits: { min: 70, max: 160 } },
  TITLE_NOISY: { field: "SEO_TITLE", task: "seoTitle", limits: { min: 10, max: 70 } },
  TITLE_TOO_LONG: { field: "SEO_TITLE", task: "seoTitle", limits: { min: 10, max: 70 } },
  ALT_MISSING: { field: "IMAGE_ALT", task: "altText", limits: { min: 10, max: 125 } },
  COLLECTION_NO_INTRO: { field: "COLLECTION_INTRO", task: "collectionIntro", limits: { min: 120, max: 400 } },
  COLLECTION_EMPTY_INDEXED: { field: "SEO_HIDDEN", limits: { min: 1, max: 1 } },
  PAGE_INTERNAL_INDEXED: { field: "SEO_HIDDEN", limits: { min: 1, max: 1 } },
};
