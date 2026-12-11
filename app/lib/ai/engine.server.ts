// Builds provider chains from the database and records usage, quotas and paid spend.
import db from "../../db.server";
import { decrypt } from "../crypto.server";
import { getSettings, type Settings } from "../settings.server";
import { AnthropicAdapter } from "./anthropic";
import { OpenAICompatibleAdapter } from "./openai-compatible";
import { runChain, type ChainLink, type ChainOutcome } from "./chain";
import { TemplateProvider } from "./template";
import type { ContentProvider, ContentRequest, ContentTask } from "./types";
import type { AiProvider } from "@prisma/client";

export const today = () => new Date().toISOString().slice(0, 10);
const month = () => new Date().toISOString().slice(0, 7);
const nextUtcMidnight = () => {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d;
};

// Requests made in this process in the last minute, per provider (one worker runs at a time, see the job lock).
const recent = new Map<number, number[]>();
// Providers that answered 429, skipped until this time (ms).
const cooldowns = new Map<number, number>();

export function buildAdapter(p: Pick<AiProvider, "name" | "kind" | "preset" | "baseUrl" | "apiKeyEnc" | "model">): ContentProvider {
  const key = decrypt(p.apiKeyEnc);
  if (p.kind === "anthropic") return new AnthropicAdapter(p.name, key, p.model, p.baseUrl);
  if (!p.baseUrl) throw new Error(`${p.name}: base URL is missing`);
  return new OpenAICompatibleAdapter(p.name, key, p.model, p.baseUrl, p.preset);
}

export async function paidSpendThisMonthUsd(shop: string): Promise<number> {
  const rows = await db.providerUsageDaily.aggregate({
    _sum: { costMicros: true },
    where: { day: { startsWith: month() }, provider: { shop, isPaid: true } },
  });
  return (rows._sum.costMicros || 0) / 1_000_000;
}

function linkFor(p: AiProvider, shop: string, settings: Settings): ChainLink {
  const adapter = buildAdapter(p);
  return {
    provider: adapter,
    async availability() {
      if (!p.enabled) return { reason: "disabled" };
      const cool = cooldowns.get(p.id);
      if (cool && cool > Date.now()) return { reason: "rpm", retryAt: new Date(cool) };
      const u = await db.providerUsageDaily.findUnique({ where: { providerId_day: { providerId: p.id, day: today() } } });
      if (u && p.rpd > 0 && u.requests >= p.rpd) return { reason: "quota", retryAt: nextUtcMidnight() };
      if (u && p.tpd > 0 && u.inputTokens + u.outputTokens >= p.tpd) return { reason: "quota", retryAt: nextUtcMidnight() };
      if (p.isPaid && (await paidSpendThisMonthUsd(shop)) >= settings.monthlyBudgetUsd) return { reason: "budget" };
      const now = Date.now();
      const times = (recent.get(p.id) || []).filter((t) => now - t < 60_000);
      recent.set(p.id, times);
      if (p.rpm > 0 && times.length >= p.rpm) {
        // Wait in-process if the window frees up soon, otherwise hand over to the next provider.
        const waitMs = 60_000 - (now - times[0]) + 50;
        if (waitMs <= 8_000) await new Promise((r) => setTimeout(r, waitMs));
        else return { reason: "rpm", retryAt: new Date(now + waitMs) };
      }
      return null;
    },
    cooldown(retryAt) {
      cooldowns.set(p.id, retryAt.getTime());
    },
    async record(usage) {
      const arr = recent.get(p.id) || [];
      arr.push(Date.now());
      recent.set(p.id, arr);
      const cost = Math.round(usage.inputTokens * p.inputPricePerM + usage.outputTokens * p.outputPricePerM); // micros
      await db.providerUsageDaily.upsert({
        where: { providerId_day: { providerId: p.id, day: today() } },
        create: { providerId: p.id, day: today(), requests: 1, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costMicros: cost, failures: usage.ok ? 0 : 1 },
        update: {
          requests: { increment: 1 },
          inputTokens: { increment: usage.inputTokens },
          outputTokens: { increment: usage.outputTokens },
          costMicros: { increment: cost },
          failures: { increment: usage.ok ? 0 : 1 },
        },
      });
      await db.aiProvider.update({
        where: { id: p.id },
        data: usage.ok ? { lastOkAt: new Date(), lastError: null } : { lastError: usage.error?.slice(0, 1000) },
      });
    },
  };
}

export interface Engine {
  generate(req: Omit<ContentRequest, "store">): Promise<ChainOutcome>;
}

/** An engine for one store and one task, loaded once per job step. */
export async function loadEngine(shop: string, task: ContentTask): Promise<Engine> {
  const settings = await getSettings(shop);
  const ids = settings.routing[task] || [];
  const providers = ids.length ? await db.aiProvider.findMany({ where: { shop, id: { in: ids } } }) : [];
  const ordered = ids.map((id) => providers.find((p) => p.id === id)).filter((p): p is AiProvider => !!p);
  const links: ChainLink[] = [];
  for (const p of ordered) {
    try {
      links.push(linkFor(p, shop, settings));
    } catch (e) {
      await db.aiProvider.update({ where: { id: p.id }, data: { lastError: (e as Error).message } });
    }
  }
  const fallback = new TemplateProvider(settings.templates);
  const store = { name: settings.storeName, market: settings.market, extra: settings.storeNotes || undefined };
  return {
    generate: (req) => runChain(links, fallback, { ...req, store }, { quotaBehaviour: settings.quotaBehaviour }),
  };
}

/** Settings > Test: one tiny request to check the key and model. */
export async function testProvider(p: AiProvider): Promise<{ ok: boolean; message: string }> {
  try {
    const adapter = buildAdapter(p);
    const res = await adapter.generate({
      task: "seoTitle",
      resource: { type: "PRODUCT", title: "Embroidered Lawn 3 Piece Suit", vendor: "Test Brand", text: "Embroidered lawn shirt, chiffon dupatta, dyed trouser. 3 piece unstitched." },
      store: { name: "Test shop", market: "UK" },
      limits: { min: 10, max: 70 },
    });
    await db.aiProvider.update({ where: { id: p.id }, data: { lastOkAt: new Date(), lastError: null } });
    return { ok: true, message: `Works. Sample reply: "${res.text}"` };
  } catch (e) {
    const message = (e as Error).message.slice(0, 500);
    await db.aiProvider.update({ where: { id: p.id }, data: { lastError: message } });
    return { ok: false, message };
  }
}
