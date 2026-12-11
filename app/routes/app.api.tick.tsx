// Page tick: while the app is open the admin calls this every 10 seconds, so jobs move faster than the 5-minute cron.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { runJobs } from "../lib/jobs/runner.server";
import { activeJobs } from "../lib/jobs/queue.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const before = await activeJobs(session.shop);
  let ran = 0;
  if (before.some((j) => j.runAfter <= new Date())) {
    const r = await runJobs({ budgetMs: 20_000, shop: session.shop });
    ran = r.steps;
  }
  const jobs = await activeJobs(session.shop);
  return Response.json({
    ran,
    finished: before.length > jobs.length || (ran > 0 && jobs.length === 0),
    jobs: jobs.map((j) => ({ id: j.id, type: j.type, label: j.label, status: j.status, progress: j.progress, total: j.total, message: j.message })),
  });
};
