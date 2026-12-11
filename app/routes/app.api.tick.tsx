// Page tick: while the app is open the admin calls this every 10 seconds, so jobs move faster than the 5-minute cron.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { runJobs } from "../lib/jobs/runner.server";
import { activeJobs, lastCronRun, recentlyEndedJobs } from "../lib/jobs/queue.server";

// Long enough for a big step (saving ~4,000 products) to finish while the page is open.
const TICK_BUDGET_MS = 45_000;

function view(j: Awaited<ReturnType<typeof activeJobs>>[number]) {
  return {
    id: j.id,
    type: j.type,
    label: j.label,
    status: j.status,
    progress: j.progress,
    total: j.total,
    message: j.message,
    createdAt: j.createdAt.toISOString(),
    updatedAt: j.updatedAt.toISOString(),
    runAfter: j.runAfter.toISOString(),
    log: Array.isArray(j.log) ? j.log : [],
  };
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const before = await activeJobs(session.shop);
  let ran = 0;
  if (before.some((j) => j.runAfter <= new Date())) {
    const r = await runJobs({ budgetMs: TICK_BUDGET_MS, shop: session.shop, source: "page" });
    ran = r.steps;
  }
  const [jobs, ended, cron] = await Promise.all([activeJobs(session.shop), recentlyEndedJobs(session.shop), lastCronRun()]);
  return Response.json({
    ran,
    finished: before.length > jobs.length || (ran > 0 && jobs.length === 0),
    now: new Date().toISOString(),
    lastCronRun: cron?.toISOString() ?? null,
    jobs: jobs.map(view),
    ended: ended.map(view),
  });
};
