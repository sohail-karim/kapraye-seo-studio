// One adapter for every OpenAI-style /chat/completions API: OpenAI, xAI Grok, Gemini, Groq, OpenRouter, custom.
import type { ContentProvider, ContentRequest, ContentResult } from "./types";
import { ProviderConfigError, RateLimitError } from "./types";
import { parseReply, systemPrompt, userPrompt } from "./prompts";

export class OpenAICompatibleAdapter implements ContentProvider {
  constructor(
    public readonly name: string,
    private apiKey: string,
    public readonly model: string,
    private baseUrl: string,
    private preset: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async generate(req: ContentRequest): Promise<ContentResult> {
    const url = `${this.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: "system", content: systemPrompt(req) },
        { role: "user", content: userPrompt(req) },
      ],
    };
    if (this.preset === "openai") {
      body.max_completion_tokens = 2000; // newer OpenAI models reject max_tokens and custom temperature
    } else {
      body.max_tokens = 1000;
      body.temperature = 0.4;
    }
    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${this.apiKey}`,
    };
    if (this.preset === "openrouter") {
      headers["x-title"] = "SEO Studio";
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60_000);
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    const raw = await res.text();
    if (res.status === 429) {
      const ra = Number(res.headers.get("retry-after"));
      const daily = /per\s*day|daily|RPD|quota/i.test(raw);
      throw new RateLimitError(`${this.name}: rate limited`, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined, daily);
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new ProviderConfigError(`${this.name}: HTTP ${res.status} ${raw.slice(0, 200)}`);
    }
    if (!res.ok) throw new Error(`${this.name}: HTTP ${res.status} ${raw.slice(0, 200)}`);
    let json: any;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new Error(`${this.name}: response was not JSON`);
    }
    const content = json?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((c: any) => c?.text || "").join("") : String(content ?? "");
    return {
      text: parseReply(text),
      inputTokens: Number(json?.usage?.prompt_tokens || 0),
      outputTokens: Number(json?.usage?.completion_tokens || 0),
    };
  }
}
