import db from "../db.server";
import type { Sample } from "../components/TemplatePreview";

// Real items for the template preview: recent products with a brand, collections with products, and pages.
export const SAMPLE_SELECT = {
  id: true, type: true, title: true, handle: true, vendor: true, productType: true, tags: true,
  bodyText: true, productsCount: true, seoTitle: true, seoDescription: true,
} as const;

export function trimSample<T extends { bodyText: string | null }>(r: T): T {
  return { ...r, bodyText: r.bodyText ? r.bodyText.slice(0, 1500) : null };
}

export async function previewSamples(shop: string): Promise<Sample[]> {
  const live = { OR: [{ status: null }, { status: "ACTIVE" }] };
  const [products, collections, pages] = await Promise.all([
    db.resource.findMany({ where: { shop, type: "PRODUCT", vendor: { not: null }, ...live }, select: SAMPLE_SELECT, orderBy: { id: "desc" }, take: 15 }),
    db.resource.findMany({ where: { shop, type: "COLLECTION", productsCount: { gt: 0 } }, select: SAMPLE_SELECT, orderBy: { productsCount: "desc" }, take: 6 }),
    db.resource.findMany({ where: { shop, type: "PAGE" }, select: SAMPLE_SELECT, orderBy: { id: "asc" }, take: 3 }),
  ]);
  return [...products, ...collections, ...pages].map(trimSample) as Sample[];
}

