// When the automatic checks are due. Pure (unit tested); schedule.server.ts reads the database and queues them.
const HOUR = 3_600_000;

/** Labels double as the way to tell a full check from a one-URL recheck of the same job type. */
export const AUTO_CHECKS = [
  { type: "SCAN", label: "Full store scan", everyMs: 7 * 24 * HOUR, needsGoogle: false, total: 100 },
  { type: "INDEX_CHECK", label: "Index status check", everyMs: 20 * HOUR, needsGoogle: true, total: 0 },
  { type: "BROKEN_SCAN", label: "Find broken URLs", everyMs: 7 * 24 * HOUR, needsGoogle: true, total: 0 },
] as const;

export type AutoCheckType = (typeof AUTO_CHECKS)[number]["type"];

/**
 * Due when it is not already queued or running and was last started longer ago than its interval.
 * Failed runs count as started, so a check that keeps failing is not queued again every 5 minutes.
 */
export function isDue(everyMs: number, last: { createdAt: Date; active: boolean } | null, now = Date.now()): boolean {
  if (!last) return true;
  return !last.active && now - last.createdAt.getTime() >= everyMs;
}
