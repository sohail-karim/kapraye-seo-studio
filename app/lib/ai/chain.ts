// Runs one request down a fallback chain of providers. Pure logic: storage is injected (unit tested).
import type { ContentProvider, ContentRequest } from "./types";
import { ProviderConfigError, RateLimitError } from "./types";
import { validateOutput } from "./validate";

export type QuotaBehaviour = "next" | "wait" | "templates";

export interface ChainLink {
  provider: ContentProvider;
  /** Returns null when the provider may be used now, or why not. */
  availability(): Promise<null | { reason: "quota" | "budget" | "rpm" | "disabled"; retryAt?: Date }>;
  record(usage: { inputTokens: number; outputTokens: number; ok: boolean; error?: string }): Promise<void>;
  /** Called after a 429 so the provider is skipped until retryAt. */
  cooldown?(retryAt: Date): void;
}

export interface ChainOutcome {
  text: string;
  provider: string;
  model?: string;
  notes: string[];
}

/** Thrown when the user chose "wait for the quota to reset". The job sleeps until retryAt. */
export class WaitForQuotaError extends Error {
  constructor(public retryAt: Date) {
    super(`Waiting for AI quota until ${retryAt.toISOString()}`);
    this.name = "WaitForQuotaError";
  }
}

export async function runChain(
  links: ChainLink[],
  fallback: ContentProvider,
  req: ContentRequest,
  opts: { quotaBehaviour: QuotaBehaviour; retriesPerProvider?: number },
): Promise<ChainOutcome> {
  const notes: string[] = [];
  let earliestRetry: Date | undefined;

  for (const link of links) {
    const p = link.provider;
    const blocked = await link.availability();
    if (blocked) {
      notes.push(`${p.name}: skipped (${blocked.reason})`);
      if (blocked.retryAt && (!earliestRetry || blocked.retryAt < earliestRetry)) earliestRetry = blocked.retryAt;
      if (opts.quotaBehaviour === "templates" && (blocked.reason === "quota" || blocked.reason === "rpm")) break;
      continue;
    }
    const tries = 1 + (opts.retriesPerProvider ?? 1);
    for (let attempt = 1; attempt <= tries; attempt++) {
      try {
        const res = await p.generate(req);
        const check = validateOutput(res.text, req);
        await link.record({ inputTokens: res.inputTokens, outputTokens: res.outputTokens, ok: check.ok, error: check.ok ? undefined : check.problems.join("; ") });
        if (check.ok) return { text: res.text.trim(), provider: p.name, model: p.model, notes };
        notes.push(`${p.name}: failed checks (${check.problems.join("; ")})`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await link.record({ inputTokens: 0, outputTokens: 0, ok: false, error: msg });
        notes.push(`${p.name}: ${msg}`);
        if (err instanceof RateLimitError) {
          const retryAt = new Date(Date.now() + (err.retryAfterMs ?? (err.daily ? 60 * 60_000 : 60_000)));
          if (!earliestRetry || retryAt < earliestRetry) earliestRetry = retryAt;
          link.cooldown?.(retryAt);
          break; // next provider
        }
        if (err instanceof ProviderConfigError) break;
      }
    }
    if (opts.quotaBehaviour === "templates" && notes.some((n) => n.includes("rate limited") || n.includes("rate limit"))) break;
  }

  if (opts.quotaBehaviour === "wait" && links.length > 0 && earliestRetry) {
    throw new WaitForQuotaError(earliestRetry);
  }

  const res = await fallback.generate(req);
  notes.push(links.length ? "used templates" : "no AI provider set for this task");
  return { text: res.text.trim(), provider: fallback.name, model: undefined, notes };
}
