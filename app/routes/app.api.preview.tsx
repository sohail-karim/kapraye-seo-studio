// Template preview helpers for Settings: find a real item by name, and try the saved AI routing on one item.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { loadEngine } from "../lib/ai/engine.server";
import { SAMPLE_SELECT, trimSample } from "../lib/preview.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const body = await request.json();

  if (body.intent === "findSample") {
    const q = String(body.q || "").trim().slice(0, 100);
    if (q.length < 2) return { results: [] };
    const results = await db.resource.findMany({ where: { shop, title: { contains: q } }, select: SAMPLE_SELECT, orderBy: { type: "desc" }, take: 10 });
    return { results: results.map(trimSample) };
  }

  if (body.intent === "previewAi") {
    const r = await db.resource.findFirst({ where: { shop, id: Number(body.id) } });
    if (!r) return { ok: false, message: "That item is no longer in the app. Pick another." };
    try {
      const resource = {
        type: r.type as "PRODUCT" | "COLLECTION" | "PAGE",
        title: r.title, handle: r.handle, vendor: r.vendor, productType: r.productType, tags: r.tags,
        text: r.bodyText, productsCount: r.productsCount,
      };
      const results = [];
      for (const [task, limits] of [["metaDescription", { min: 70, max: 160 }], ["seoTitle", { min: 10, max: 70 }]] as const) {
        const engine = await loadEngine(shop, task);
        const out = await engine.generate({ task, resource, limits });
        results.push({ task, text: out.text, provider: out.provider, model: out.model ?? null });
      }
      return { ok: true, results };
    } catch (e) {
      return { ok: false, message: (e as Error).message.slice(0, 300) };
    }
  }
  return { ok: false, message: "Unknown request" };
};
