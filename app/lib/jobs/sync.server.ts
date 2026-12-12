// Webhook follow-up: re-read one product or collection and re-check it.
import db from "../../db.server";
import { gql } from "../shopify/admin.server";
import { COLLECTION_QUERY, PRODUCT_QUERY, mediaImages, normaliseCollection, normaliseProduct } from "../shopify/resources";
import { reconcileIssues, upsertResources } from "../store.server";
import type { JobHandler } from "./types";
import { liveTargets } from "./broken.server";
import { suggestTargets } from "../seo/redirects";

export const syncHandler: JobHandler = async (job, ctx) => {
  const { gid, deleted } = (job.payload as any) || {};
  if (deleted) {
    // Remember the URL of a deleted product or collection, so the Redirects page can offer a redirect for it.
    const gone = await db.resource.findUnique({ where: { shop_gid: { shop: job.shop, gid } } });
    if (gone && (gone.type === "PRODUCT" || gone.type === "COLLECTION")) {
      const path = `/${gone.type === "PRODUCT" ? "products" : "collections"}/${gone.handle.toLowerCase()}`;
      await db.resource.deleteMany({ where: { shop: job.shop, gid } });
      const live = await liveTargets(job.shop);
      await db.brokenUrl.upsert({
        where: { shop_path: { shop: job.shop, path } },
        create: { shop: job.shop, path, source: "deleted", title: gone.title.slice(0, 500), suggestions: suggestTargets(path, live) as any },
        update: { source: "deleted", title: gone.title.slice(0, 500) },
      });
      return { done: true, message: "Removed; its URL is listed on the Redirects page" };
    }
    await db.resource.deleteMany({ where: { shop: job.shop, gid } });
    return { done: true, message: "Removed" };
  }
  const admin = await ctx.admin(job.shop);
  let row;
  if (String(gid).includes("/Product/")) {
    const d = await gql(admin, PRODUCT_QUERY, { id: gid });
    if (!d.product) return { done: true, message: "Product not found" };
    row = normaliseProduct(d.product, mediaImages(d.product.media?.edges));
  } else if (String(gid).includes("/Collection/")) {
    const d = await gql(admin, COLLECTION_QUERY, { id: gid });
    if (!d.collection) return { done: true, message: "Collection not found" };
    row = normaliseCollection(d.collection);
  } else {
    return { done: true, message: "Unsupported resource" };
  }
  const existing = await db.resource.findUnique({ where: { shop_gid: { shop: job.shop, gid } } });
  await upsertResources(job.shop, [row], existing?.scanId ?? undefined);
  const r = await db.resource.findUnique({ where: { shop_gid: { shop: job.shop, gid } } });
  if (r) await reconcileIssues(job.shop, [r.id]);
  return { done: true, message: "Synced" };
};
