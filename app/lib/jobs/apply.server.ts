// Apply approved suggestions to Shopify, and undo earlier changes. Every write is logged in Change.
import db from "../../db.server";
import { readField, valueToWrite, writeField, type Field, type RType } from "../shopify/fields.server";
import { reconcileIssues, computeScore } from "../store.server";
import type { AdminApi } from "../shopify/admin.server";
import type { JobHandler } from "./types";

const BATCH = 10;

/** Keep the local copy in step with what was written, so checks see the new value without a rescan. */
async function updateLocal(resourceId: number, field: Field, target: string | null | undefined, value: string | null) {
  const r = await db.resource.findUnique({ where: { id: resourceId } });
  if (!r) return;
  const data: Record<string, unknown> = {};
  if (field === "SEO_DESCRIPTION") data.seoDescription = value;
  if (field === "SEO_TITLE") data.seoTitle = value;
  if (field === "SEO_HIDDEN") data.seoHidden = !!value && value !== "0";
  if (field === "COLLECTION_INTRO") data.bodyText = (value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (field === "IMAGE_ALT") {
    const images = ((r.images as any[]) || []).map((i) => (i.id === target ? { ...i, alt: value } : i));
    data.images = images;
    data.imagesNoAlt = images.filter((i) => !i.alt || !String(i.alt).trim()).length;
  }
  await db.resource.update({ where: { id: resourceId }, data });
}

export async function applyOne(admin: AdminApi, shop: string, suggestionId: number, jobId?: number) {
  const s = await db.suggestion.findUnique({ where: { id: suggestionId }, include: { resource: true } });
  if (!s || s.status !== "APPROVED") return;
  const field = s.field as Field;
  const type = s.resource.type as RType;
  try {
    const before = await readField(admin, type, s.resource.gid, field, s.target);
    const after = valueToWrite(field, s.newValue, before);
    await writeField(admin, type, s.resource.gid, field, s.target, after);
    await db.$transaction([
      db.change.create({
        data: { shop, resourceId: s.resourceId, gid: s.resource.gid, target: s.target, field, label: s.resource.title.slice(0, 500), before, after, source: s.provider, jobId },
      }),
      db.suggestion.update({ where: { id: s.id }, data: { status: "APPLIED", error: null } }),
    ]);
    await updateLocal(s.resourceId, field, s.target, field === "COLLECTION_INTRO" ? after : s.newValue);
  } catch (err) {
    await db.suggestion.update({ where: { id: s.id }, data: { status: "FAILED", error: (err as Error).message.slice(0, 2000) } });
  }
  return s.resourceId;
}

export const applyHandler: JobHandler = async (job, ctx) => {
  const payload = (job.payload as { suggestionIds?: number[] }) || {};
  const c = (job.cursor as { lastId: number; applied: number }) || { lastId: 0, applied: 0 };
  const admin = await ctx.admin(job.shop);
  const list = await db.suggestion.findMany({
    where: { shop: job.shop, status: "APPROVED", id: { gt: c.lastId, ...(payload.suggestionIds ? { in: payload.suggestionIds } : {}) } },
    orderBy: { id: "asc" },
    take: BATCH,
    select: { id: true },
  });
  if (!list.length) {
    await computeScore(job.shop);
    return { done: true, cursor: c, progress: job.total || c.applied, message: `Applied ${c.applied} changes. You can undo any of them on the History page.` };
  }
  const touched = new Set<number>();
  for (const { id } of list) {
    if (ctx.remainingMs() < 5_000) break;
    const rid = await applyOne(admin, job.shop, id, job.id);
    if (rid) touched.add(rid);
    c.lastId = id;
    c.applied++;
  }
  if (touched.size) await reconcileIssues(job.shop, [...touched]);
  return { cursor: c, progress: c.applied, message: `Applying changes: ${c.applied} done` };
};

export const undoHandler: JobHandler = async (job, ctx) => {
  const payload = (job.payload as { changeIds: number[] }) || { changeIds: [] };
  const c = (job.cursor as { done: number }) || { done: 0 };
  const admin = await ctx.admin(job.shop);
  const changes = await db.change.findMany({
    where: { shop: job.shop, id: { in: payload.changeIds }, undoneAt: null },
    orderBy: { id: "desc" }, // newest first, so stacked changes unwind in order
    take: BATCH,
  });
  if (!changes.length) {
    await computeScore(job.shop);
    return { done: true, cursor: c, progress: c.done, message: `Undid ${c.done} changes.` };
  }
  const touched = new Set<number>();
  for (const ch of changes) {
    if (ctx.remainingMs() < 5_000) break;
    const r = ch.resourceId ? await db.resource.findUnique({ where: { id: ch.resourceId } }) : null;
    const type = (r?.type || (ch.gid.includes("/Product/") ? "PRODUCT" : ch.gid.includes("/Collection/") ? "COLLECTION" : "PAGE")) as RType;
    await writeField(admin, type, ch.gid, ch.field as Field, ch.target, ch.before);
    await db.change.update({ where: { id: ch.id }, data: { undoneAt: new Date() } });
    // Log the undo itself as a change too, so History shows it.
    await db.change.create({
      data: { shop: job.shop, resourceId: ch.resourceId, gid: ch.gid, target: ch.target, field: ch.field, label: `Undo: ${ch.label ?? ""}`.slice(0, 500), before: ch.after, after: ch.before, source: "undo", jobId: job.id, undoneAt: new Date() },
    });
    if (ch.resourceId) {
      await updateLocal(ch.resourceId, ch.field as Field, ch.target, ch.before);
      touched.add(ch.resourceId);
    }
    c.done++;
  }
  if (touched.size) await reconcileIssues(job.shop, [...touched]);
  return { cursor: c, progress: c.done, message: `Undoing: ${c.done} done` };
};
