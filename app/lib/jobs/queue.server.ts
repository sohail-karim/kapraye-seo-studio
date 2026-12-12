import db from "../../db.server";

export type JobType = "SCAN" | "GENERATE" | "APPLY" | "UNDO" | "SYNC_RESOURCE" | "INDEX_CHECK" | "BROKEN_SCAN" | "KEYWORD_SYNC" | "PAGESPEED" | "INTERNAL_LINKS";
export const ACTIVE = ["QUEUED", "RUNNING", "WAITING"];

export interface LogLine { at: string; m: string }
const LOG_KEEP = 40;

/** Adds a line to a job's activity log (kept to the last 40 lines; repeats of the last line are skipped). */
export function withLogLine(existing: unknown, message: string | null | undefined): LogLine[] | undefined {
  if (!message) return undefined;
  const log = Array.isArray(existing) ? (existing as LogLine[]) : [];
  if (log.length && log[log.length - 1].m === message) return undefined;
  return [...log, { at: new Date().toISOString(), m: message.slice(0, 300) }].slice(-LOG_KEEP);
}

export async function enqueue(shop: string, type: JobType, label: string, payload: Record<string, unknown> = {}, total = 0) {
  return db.job.create({
    data: { shop, type, label, payload: payload as any, total, log: withLogLine(null, "Queued") as any },
  });
}

/** One scan at a time: returns the running scan instead of starting another. */
export async function enqueueScan(shop: string) {
  const running = await db.job.findFirst({ where: { shop, type: "SCAN", status: { in: ACTIVE } } });
  return running || enqueue(shop, "SCAN", "Full store scan", {}, 100);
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

/** Jobs that finished or failed in the last 15 minutes, so the panel can say how they ended. */
export async function recentlyEndedJobs(shop: string) {
  return db.job.findMany({
    where: {
      shop,
      status: { in: ["DONE", "FAILED"] },
      type: { not: "SYNC_RESOURCE" },
      updatedAt: { gte: new Date(Date.now() - 15 * 60_000) },
    },
    orderBy: { updatedAt: "desc" },
    take: 3,
  });
}

// The cron worker records when it last ran, so the panel can warn when the cron job is missing.
const HEARTBEAT = "cron-heartbeat";

export async function recordCronHeartbeat() {
  const now = new Date();
  await db.jobLock.upsert({
    where: { name: HEARTBEAT },
    create: { name: HEARTBEAT, owner: "cron", lockedUntil: now },
    update: { lockedUntil: now },
  });
}

export async function lastCronRun(): Promise<Date | null> {
  const row = await db.jobLock.findUnique({ where: { name: HEARTBEAT } });
  return row?.lockedUntil ?? null;
}
