// The job runner. Called by the cron worker (4-minute budget) and the page tick (20-second budget).
// A database lock makes sure only one runner works at a time.
import { randomUUID } from "node:crypto";
import db from "../../db.server";
import { adminForShop, ShopifyGraphQLError, type AdminApi } from "../shopify/admin.server";
import { WaitForQuotaError } from "../ai/chain";
import type { JobContext, JobHandler } from "./types";
import { ACTIVE } from "./queue.server";
import { scanHandler } from "./scan.server";
import { generateHandler } from "./generate.server";
import { applyHandler, undoHandler } from "./apply.server";
import { syncHandler } from "./sync.server";

const HANDLERS: Record<string, JobHandler> = {
  SCAN: scanHandler,
  GENERATE: generateHandler,
  APPLY: applyHandler,
  UNDO: undoHandler,
  SYNC_RESOURCE: syncHandler,
};

const LOCK = "jobs";
const MAX_ATTEMPTS = 5;

export async function acquireLock(owner: string, ttlMs: number): Promise<boolean> {
  const now = new Date();
  const until = new Date(now.getTime() + ttlMs);
  const r = await db.jobLock.updateMany({
    where: { name: LOCK, OR: [{ lockedUntil: { lt: now } }, { owner }] },
    data: { owner, lockedUntil: until },
  });
  if (r.count === 1) return true;
  try {
    await db.jobLock.create({ data: { name: LOCK, owner, lockedUntil: until } });
    return true;
  } catch {
    return false; // someone else holds it
  }
}

export async function releaseLock(owner: string) {
  await db.jobLock.updateMany({ where: { name: LOCK, owner }, data: { lockedUntil: new Date(0) } });
}

export interface RunSummary {
  locked: boolean;
  steps: number;
  jobsTouched: number[];
}

export async function runJobs(opts: { budgetMs: number; shop?: string; log?: (m: string) => void }): Promise<RunSummary> {
  const owner = randomUUID();
  const start = Date.now();
  const deadline = start + opts.budgetMs;
  const log = opts.log || (() => {});
  if (!(await acquireLock(owner, opts.budgetMs + 60_000))) return { locked: true, steps: 0, jobsTouched: [] };

  const admins = new Map<string, AdminApi>();
  const ctx: JobContext = {
    remainingMs: () => deadline - Date.now(),
    async admin(shop) {
      if (!admins.has(shop)) admins.set(shop, await adminForShop(shop));
      return admins.get(shop)!;
    },
    log,
  };

  const skip = new Set<number>();
  const touched = new Set<number>();
  let steps = 0;
  try {
    while (ctx.remainingMs() > 3_000) {
      const job = await db.job.findFirst({
        where: {
          status: { in: ACTIVE },
          runAfter: { lte: new Date() },
          ...(skip.size ? { id: { notIn: [...skip] } } : {}),
          ...(opts.shop ? { shop: opts.shop } : {}),
        },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }], // least recently worked first, so jobs take turns
      });
      if (!job) break;
      const handler = HANDLERS[job.type];
      touched.add(job.id);
      if (!handler) {
        await db.job.update({ where: { id: job.id }, data: { status: "FAILED", error: `Unknown job type ${job.type}` } });
        continue;
      }
      try {
        const r = await handler(job, ctx);
        if (r.needsMoreTime) {
          skip.add(job.id);
          continue;
        }
        steps++;
        await db.job.update({
          where: { id: job.id },
          data: {
            status: r.done ? "DONE" : r.waitMs ? "WAITING" : "RUNNING",
            cursor: r.cursor === undefined ? undefined : (r.cursor as any),
            progress: r.progress ?? undefined,
            total: r.total ?? undefined,
            message: r.message?.slice(0, 500) ?? undefined,
            runAfter: new Date(Date.now() + (r.waitMs || 0)),
            doneAt: r.done ? new Date() : undefined,
            attempts: 0,
            error: null,
          },
        });
        if (r.waitMs) skip.add(job.id);
      } catch (err) {
        const e = err as Error;
        log(`job ${job.id} (${job.type}) error: ${e.message}`);
        skip.add(job.id);
        if (err instanceof WaitForQuotaError) {
          await db.job.update({ where: { id: job.id }, data: { status: "WAITING", runAfter: err.retryAt, message: "Waiting for free AI quota to reset" } });
          continue;
        }
        if (err instanceof ShopifyGraphQLError && err.throttled) {
          await db.job.update({ where: { id: job.id }, data: { status: "WAITING", runAfter: new Date(Date.now() + 10_000), message: "Shopify asked us to slow down" } });
          continue;
        }
        const attempts = job.attempts + 1;
        await db.job.update({
          where: { id: job.id },
          data: {
            attempts,
            status: attempts >= MAX_ATTEMPTS ? "FAILED" : "WAITING",
            runAfter: new Date(Date.now() + 30_000 * attempts),
            error: e.stack?.slice(0, 4000) || e.message,
            message: attempts >= MAX_ATTEMPTS ? `Failed: ${e.message}`.slice(0, 500) : `Retrying after an error: ${e.message}`.slice(0, 500),
          },
        });
      }
      // Keep the lock alive for long runs.
      await acquireLock(owner, Math.max(ctx.remainingMs(), 0) + 60_000);
    }
  } finally {
    await releaseLock(owner);
  }
  return { locked: false, steps, jobsTouched: [...touched] };
}
