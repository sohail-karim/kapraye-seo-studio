// Per-store settings, kept as JSON on the Shop row.
import db from "../db.server";
import type { ContentTask } from "./ai/types";
import type { QuotaBehaviour } from "./ai/chain";
import { DEFAULT_TEMPLATES, type TemplateSet } from "./ai/template";

export interface Settings {
  storeName: string;
  market: string;
  storeNotes: string;
  routing: Record<ContentTask, number[]>; // provider ids in order; templates are always last
  quotaBehaviour: QuotaBehaviour;
  monthlyBudgetUsd: number; // paid providers only
  templates: TemplateSet;
  autoApply: boolean; // apply suggestions without review (off by default)
  weeklyReport: boolean; // email a weekly SEO report
  reportEmails: string; // comma-separated recipients
  lastReportAt: string | null; // ISO time of the last weekly report sent
}

export const DEFAULT_SETTINGS: Settings = {
  storeName: "Kapraye",
  market: "UK",
  storeNotes: "",
  routing: { metaDescription: [], seoTitle: [], altText: [], collectionIntro: [] },
  quotaBehaviour: "next",
  monthlyBudgetUsd: 10,
  templates: DEFAULT_TEMPLATES,
  autoApply: false,
  weeklyReport: false,
  reportEmails: "",
  lastReportAt: null,
};

export function mergeSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Settings>;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    routing: { ...DEFAULT_SETTINGS.routing, ...(s.routing || {}) },
    templates: { ...DEFAULT_TEMPLATES, ...(s.templates || {}) },
  };
}

export async function ensureShop(shop: string) {
  return db.shop.upsert({ where: { shop }, update: {}, create: { shop, settings: DEFAULT_SETTINGS as any } });
}

export async function getSettings(shop: string): Promise<Settings> {
  const row = await ensureShop(shop);
  return mergeSettings(row.settings);
}

export async function saveSettings(shop: string, patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings(shop);
  const next = mergeSettings({ ...current, ...patch });
  await db.shop.update({ where: { shop }, data: { settings: next as any } });
  return next;
}
