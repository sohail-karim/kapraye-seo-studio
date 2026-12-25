// Queues the store scan, Google index check and broken URL search on a schedule, so nobody has to press the buttons.
import db from "../../db.server";
import { siteOrigin } from "../google/gsc.server";
import { dueUrls } from "./index-check.server";
import { ACTIVE, enqueue } from "./queue.server";
import { AUTO_CHECKS, isDue } from "./schedule";

/** Called by the cron worker on every run. */
export async function enqueueAutomaticChecks(log: (m: string) => void) {
  // The first scan stays a button press; a store without a session has uninstalled the app.
  const shops = await db.shop.findMany({ where: { lastScanAt: { not: null } }, select: { shop: true } });
  for (const { shop } of shops) {
    if (!(await db.session.findFirst({ where: { shop }, select: { id: true } }))) continue;
    const conn = await db.googleConnection.findUnique({ where: { shop }, select: { siteUrl: true } });
    for (const check of AUTO_CHECKS) {
      if (check.needsGoogle && !conn?.siteUrl) continue;
      const [active, last] = await Promise.all([
        db.job.findFirst({ where: { shop, type: check.type, status: { in: ACTIVE } }, select: { createdAt: true } }),
        db.job.findFirst({ where: { shop, type: check.type, label: check.label }, orderBy: { id: "desc" }, select: { createdAt: true } }),
      ]);
      const latest = active ? { createdAt: active.createdAt, active: true } : last ? { createdAt: last.createdAt, active: false } : null;
      if (!isDue(check.everyMs, latest)) continue;
      if (check.type === "INDEX_CHECK" && !(await dueUrls(shop, siteOrigin(conn!.siteUrl!))).length) continue;
      await enqueue(shop, check.type, check.label, {}, check.total);
      log(`queued "${check.label}" for ${shop}`);
    }
  }
}
