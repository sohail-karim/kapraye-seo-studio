import db from "../../db.server";

export type JobType = "SCAN" | "GENERATE" | "APPLY" | "UNDO" | "SYNC_RESOURCE";
export const ACTIVE = ["QUEUED", "RUNNING", "WAITING"];

export async function enqueue(shop: string, type: JobType, label: string, payload: Record<string, unknown> = {}, total = 0) {
  return db.job.create({ data: { shop, type, label, payload: payload as any, total } });
}

/** One scan at a time: returns the running scan instead of starting another. */
export async function enqueueScan(shop: string) {
  const running = await db.job.findFirst({ where: { shop, type: "SCAN", status: { in: ACTIVE } } });
  return running || enqueue(shop, "SCAN", "Full store scan");
}

/** Webhook sync, de-duplicated so a burst of updates queues one job per resource. */
export async function enqueueSync(shop: string, gid: string, deleted = false) {
  const existing = await db.job.findFirst({
    where: { shop, type: "SYNC_RESOURCE", status: "QUEUED", label: gid },
  });
  if (existing) return existing;
  return db.job.create({ data: { shop, type: "SYNC_RESOURCE", label: gid, payload: { gid, deleted }, runAfter: new Date(Date.now() + 5_000) } });
}

export async function activeJobs(shop: string) {
  return db.job.findMany({
    where: { shop, status: { in: ACTIVE }, type: { not: "SYNC_RESOURCE" } },
    orderBy: { createdAt: "asc" },
    take: 10,
  });
}
