// Adds a "Related collections" block to collection descriptions. Each write is logged in Change, so it can be
// undone from History like any other fix.
import db from "../../db.server";
import { readField, writeField } from "../shopify/fields.server";
import { gql, type AdminApi } from "../shopify/admin.server";
import { menuCollectionHandles, relatedCollections, withRelatedBlock, type Col } from "../seo/links";
import type { JobHandler } from "./types";

export const LINK_SOURCE = "internal-links";

export async function liveCollections(shop: string): Promise<Col[]> {
  return db.resource.findMany({
    where: { shop, type: "COLLECTION", seoHidden: false, OR: [{ status: null }, { status: "ACTIVE" }] },
    select: { id: true, handle: true, title: true, productsCount: true },
    orderBy: { productsCount: "desc" },
  });
}

export async function menuHandles(admin: AdminApi): Promise<Set<string>> {
  const d = await gql(admin, `#graphql
    query { menus(first: 25) { nodes { title items { url items { url items { url } } } } } }`);
  return menuCollectionHandles((d.menus?.nodes || []).flatMap((m: any) => m.items || []));
}

export const internalLinksHandler: JobHandler = async (job, ctx) => {
  const ids: number[] = ((job.payload as any)?.ids as number[]) || [];
  const c = (job.cursor as { done: number }) || { done: 0 };
  const admin = await ctx.admin(job.shop);
  const all = await liveCollections(job.shop);
  const byId = new Map(all.map((x) => [x.id, x]));
  let done = c.done;
  while (done < ids.length && ctx.remainingMs() > 8_000) {
    const col = byId.get(ids[done]);
    done++;
    if (!col) continue;
    const related = relatedCollections(col, all);
    if (!related.length) continue;
    const r = await db.resource.findUnique({ where: { id: col.id }, select: { gid: true, title: true } });
    if (!r) continue;
    const before = await readField(admin, "COLLECTION", r.gid, "COLLECTION_INTRO");
    const after = withRelatedBlock(before, related);
    if (after === (before || "")) continue;
    await writeField(admin, "COLLECTION", r.gid, "COLLECTION_INTRO", null, after);
    await db.change.create({
      data: { shop: job.shop, resourceId: col.id, gid: r.gid, field: "COLLECTION_INTRO", label: `${r.title.slice(0, 450)} (related links)`, before, after, source: LINK_SOURCE, jobId: job.id },
    });
  }
  const finished = done >= ids.length;
  return {
    done: finished,
    cursor: { done },
    progress: done,
    total: ids.length,
    message: finished ? `Related links added to ${ids.length} collection${ids.length === 1 ? "" : "s"}. Undo any of them from History.` : `Adding related links: ${done} of ${ids.length}`,
  };
};
