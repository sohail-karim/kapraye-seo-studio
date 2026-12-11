import type { Job } from "@prisma/client";
import type { AdminApi } from "../shopify/admin.server";

export interface StepResult {
  done?: boolean;
  cursor?: unknown;
  progress?: number;
  total?: number;
  /** Sleep this long before the next step (waiting for Shopify or an AI quota). */
  waitMs?: number;
  message?: string;
  /** The step needs more time than this run has left; leave it for the cron worker. */
  needsMoreTime?: boolean;
}

export interface JobContext {
  remainingMs(): number;
  admin(shop: string): Promise<AdminApi>;
  log(msg: string): void;
}

export type JobHandler = (job: Job, ctx: JobContext) => Promise<StepResult>;
