// Claude adapter, using the official Anthropic SDK.
import Anthropic from "@anthropic-ai/sdk";
import type { ContentProvider, ContentRequest, ContentResult } from "./types";
import { ProviderConfigError, RateLimitError } from "./types";
import { parseReply, systemPrompt, userPrompt } from "./prompts";

// Claude 5-generation models accept output_config.effort; older ones (e.g. Haiku 4.5) reject it.
const SUPPORTS_EFFORT = /^claude-(?:(?:opus|sonnet|haiku)-5|fable|opus-4-[5-9])/;

export class AnthropicAdapter implements ContentProvider {
  private client: Anthropic;
  constructor(public readonly name: string, apiKey: string, public readonly model: string, baseURL?: string | null) {
    this.client = new Anthropic({ apiKey, baseURL: baseURL || undefined, maxRetries: 1, timeout: 60_000 });
  }

  async generate(req: ContentRequest): Promise<ContentResult> {
    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 2000,
        system: systemPrompt(req),
        messages: [{ role: "user", content: userPrompt(req) }],
        // Short copy: keep thinking light to save tokens.
        ...(SUPPORTS_EFFORT.test(this.model) ? { output_config: { effort: "low" as const } } : {}),
      });
      if (msg.stop_reason === "refusal") throw new Error("Claude declined this request");
      const text = msg.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      return { text: parseReply(text), inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens };
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) {
        const ra = Number(err.headers?.get?.("retry-after"));
        throw new RateLimitError("Claude rate limit", Number.isFinite(ra) ? ra * 1000 : undefined);
      }
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.NotFoundError)
        throw new ProviderConfigError(`Claude: ${err.message}`);
      throw err;
    }
  }
}
