import { describe, expect, it, vi } from "vitest";
import { OpenAICompatibleAdapter } from "../app/lib/ai/openai-compatible";
import { runChain, WaitForQuotaError, type ChainLink } from "../app/lib/ai/chain";
import { TemplateProvider } from "../app/lib/ai/template";
import { parseReply } from "../app/lib/ai/prompts";
import { validateOutput } from "../app/lib/ai/validate";
import { RateLimitError, type ContentProvider, type ContentRequest } from "../app/lib/ai/types";

const req: ContentRequest = {
  task: "metaDescription",
  resource: { type: "PRODUCT", title: "Embroidered Lawn 3 Piece Suit", vendor: "Ayzel", text: "Embroidered lawn shirt, chiffon dupatta. 3 piece unstitched." },
  store: { name: "Kapraye", market: "UK" },
  limits: { min: 70, max: 160 },
};
const GOOD = "Embroidered lawn 3-piece suit by Ayzel with a chiffon dupatta, unstitched. Shop Pakistani designer wear at Kapraye.";

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers })) as unknown as typeof fetch;
}

describe("parseReply", () => {
  it("reads JSON, fenced JSON and plain text", () => {
    expect(parseReply('{"text": "Hello"}')).toBe("Hello");
    expect(parseReply('```json\n{"text":"Hi there"}\n```')).toBe("Hi there");
    expect(parseReply('"Just text"')).toBe("Just text");
  });
});

describe("validateOutput", () => {
  it("accepts good copy and rejects invented facts", () => {
    expect(validateOutput(GOOD, req).ok).toBe(true);
    const bad = validateOutput("Luxurious silk 2-piece suit by Ayzel with free delivery across the UK, shop now at Kapraye online!", req);
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(" ")).toMatch(/silk/);
  });
});

describe("OpenAICompatibleAdapter", () => {
  it("calls /chat/completions and parses the answer", async () => {
    const f = fakeFetch(200, { choices: [{ message: { content: JSON.stringify({ text: GOOD }) } }], usage: { prompt_tokens: 120, completion_tokens: 40 } });
    const a = new OpenAICompatibleAdapter("Groq", "key", "llama", "https://api.groq.com/openai/v1/", "groq", f);
    const out = await a.generate(req);
    expect(out).toEqual({ text: GOOD, inputTokens: 120, outputTokens: 40 });
    const [url, init] = (f as any).mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.headers.authorization).toBe("Bearer key");
    expect(JSON.parse(init.body).max_tokens).toBe(1000);
  });
  it("uses max_completion_tokens for OpenAI", async () => {
    const f = fakeFetch(200, { choices: [{ message: { content: GOOD } }] });
    await new OpenAICompatibleAdapter("OpenAI", "k", "gpt-5-mini", "https://api.openai.com/v1", "openai", f).generate(req);
    const body = JSON.parse((f as any).mock.calls[0][1].body);
    expect(body.max_completion_tokens).toBe(2000);
    expect(body.temperature).toBeUndefined();
  });
  it("turns 429 into RateLimitError with retry-after", async () => {
    const a = new OpenAICompatibleAdapter("Gemini", "k", "m", "https://x", "gemini", fakeFetch(429, "quota exceeded per day", { "retry-after": "30" }));
    await expect(a.generate(req)).rejects.toMatchObject({ name: "RateLimitError", retryAfterMs: 30_000, daily: true });
  });
});

function link(provider: ContentProvider, blocked: null | { reason: "quota" | "budget" | "rpm" | "disabled"; retryAt?: Date } = null): ChainLink & { records: any[] } {
  const records: any[] = [];
  return { provider, records, availability: async () => blocked, record: async (u) => void records.push(u) };
}
const ok = (name: string, text = GOOD): ContentProvider => ({ name, model: "m", generate: async () => ({ text, inputTokens: 10, outputTokens: 5 }) });
const limited = (name: string): ContentProvider => ({ name, generate: async () => { throw new RateLimitError(`${name}: rate limited`, 60_000, true); } });

describe("runChain", () => {
  it("uses the first provider that works", async () => {
    const out = await runChain([link(ok("Gemini")), link(ok("Groq"))], new TemplateProvider(), req, { quotaBehaviour: "next" });
    expect(out.provider).toBe("Gemini");
  });
  it("falls through rate limits and failed checks to the next provider", async () => {
    const out = await runChain([link(limited("Gemini")), link(ok("Bad", "too short")), link(ok("Groq"))], new TemplateProvider(), req, { quotaBehaviour: "next", retriesPerProvider: 0 });
    expect(out.provider).toBe("Groq");
    expect(out.notes.join(" | ")).toMatch(/Gemini.*rate limited.*Bad: failed checks/);
  });
  it("skips providers out of quota and ends with templates", async () => {
    const out = await runChain([link(ok("Gemini"), { reason: "quota" })], new TemplateProvider(), req, { quotaBehaviour: "next" });
    expect(out.provider).toBe("template");
  });
  it("waits for quota reset when asked to", async () => {
    const at = new Date(Date.now() + 3_600_000);
    await expect(runChain([link(ok("Gemini"), { reason: "quota", retryAt: at })], new TemplateProvider(), req, { quotaBehaviour: "wait" })).rejects.toBeInstanceOf(WaitForQuotaError);
  });
  it("uses templates when no AI is set", async () => {
    const out = await runChain([], new TemplateProvider(), req, { quotaBehaviour: "wait" });
    expect(out.provider).toBe("template");
    expect(out.text.length).toBeGreaterThan(20);
  });
});
