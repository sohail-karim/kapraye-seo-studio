// Cron entry point. cPanel runs this every 5 minutes:
//   cd ~/kapraye-seo-studio && ~/nodevenv/kapraye-seo-studio/22/bin/node build/worker.js
// It works for up to WORKER_BUDGET_SECONDS (default 240 = 4 minutes) so runs never overlap.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const envFile = resolve(process.cwd(), ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { runJobs } = await import("./lib/jobs/runner.server");
const { default: db } = await import("./db.server");
const { recordCronHeartbeat } = await import("./lib/jobs/queue.server");

const budget = Number(process.env.WORKER_BUDGET_SECONDS || 240) * 1000;
const started = new Date();
const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);

try {
  await recordCronHeartbeat();
  const { enqueueDailyKeywordSyncs } = await import("./lib/jobs/keywords.server");
  await enqueueDailyKeywordSyncs();
  const { enqueueAutomaticChecks } = await import("./lib/jobs/schedule.server");
  await enqueueAutomaticChecks(log);
  const { sendDueWeeklyReports } = await import("./lib/report/weekly.server");
  await sendDueWeeklyReports(log);
  const r = await runJobs({ budgetMs: budget, log, source: "cron" });
  if (r.locked) log("another runner holds the lock; exiting");
  else log(`ran ${r.steps} steps on jobs ${r.jobsTouched.join(", ") || "(none)"} in ${Math.round((Date.now() - started.getTime()) / 1000)}s`);
  // Housekeeping: forget finished jobs after 30 days.
  await db.job.deleteMany({ where: { status: { in: ["DONE", "CANCELLED"] }, updatedAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
} catch (err) {
  log(`worker error: ${(err as Error).stack || err}`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
