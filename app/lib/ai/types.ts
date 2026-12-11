// Shared types for the fix engine.

export type ContentTask = "metaDescription" | "seoTitle" | "altText" | "collectionIntro";

export const TASKS: { id: ContentTask; label: string }[] = [
  { id: "metaDescription", label: "Meta descriptions" },
  { id: "seoTitle", label: "SEO titles" },
  { id: "altText", label: "Image alt text" },
  { id: "collectionIntro", label: "Collection intro text" },
];

export interface ContentRequest {
  task: ContentTask;
  resource: {
    type: "PRODUCT" | "COLLECTION" | "PAGE";
    title: string;
    handle?: string;
    vendor?: string | null;
    productType?: string | null;
    tags?: string | null;
    text?: string | null; // body as plain text
    productsCount?: number | null;
    sampleProducts?: string[]; // collection: a few product titles
    imageIndex?: number; // alt text: 1-based image number
    imageCount?: number;
  };
  store: { name: string; market: string; extra?: string };
  limits: { min: number; max: number };
  avoid?: string[]; // texts already used (to avoid duplicates)
}

export interface ContentResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export interface ContentProvider {
  readonly name: string;
  readonly model?: string;
  generate(req: ContentRequest): Promise<ContentResult>;
}

/** The provider answered 429 / quota exceeded. retryAfterMs when the provider said. */
export class RateLimitError extends Error {
  constructor(message: string, public retryAfterMs?: number, public daily = false) {
    super(message);
    this.name = "RateLimitError";
  }
}

/** Bad key, unknown model and similar: retrying will not help. */
export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderConfigError";
  }
}
