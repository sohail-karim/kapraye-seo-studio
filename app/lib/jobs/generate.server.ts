// Turns open issues into suggestions, using the AI chain for each task (templates as the last resort).
import db from "../../db.server";
import { loadEngine, type Engine } from "../ai/engine.server";
import { WaitForQuotaError } from "../ai/chain";
import { gql } from "../shopify/admin.server";
import { getSettings } from "../settings.server";
import type { ContentTask } from "../ai/types";
import type { IssueCode } from "../seo/checks";
import { FIX_PLANS } from "./fixmap";
import { enqueue } from "./queue.server";
import type { JobHandler } from "./types";

interface GenPayload {
  codes?: string[];
  issueIds?: number[];
}
interface GenCursor {
  lastIssueId: number;
  made: number;
  ai: number;
  templates: number;
}

const BATCH = 10;

export async function countGeneratable(shop: string, payload: GenPayload) {
  return db.issue.count({ where: issueWhere(shop, payload, 0) });
}

function issueWhere(shop: string, p: GenPayload, afterId: number) {
  return {
    shop,
    status: "OPEN",
    id: { gt: afterId, ...(p.issueIds ? { in: p.issueIds } : {}) },
    ...(p.codes ? { code: { in: p.codes } } : {}),
    // Skip issues that already have a suggestion waiting for review.
    suggestions: { none: { status: { in: ["PENDING", "APPROVED"] } } },
  };
}

export const generateHandler: JobHandler = async (job, ctx) => {
  const payload = (job.payload as GenPayload) || {};
  const c: GenCursor = (job.cursor as any) || { lastIssueId: 0, made: 0, ai: 0, templates: 0 };
  const settings = await getSettings(job.shop);
  const engines = new Map<ContentTask, Engine>();
  const engineFor = async (t: ContentTask) => {
    if (!engines.has(t)) engines.set(t, await loadEngine(job.shop, t));
    return engines.get(t)!;
  };
  const recentTexts: string[] = [];
  const status = settings.autoApply ? "APPROVED" : "PENDING";

  const issues = await db.issue.findMany({
    where: issueWhere(job.shop, payload, c.lastIssueId),
    include: { resource: true },
    orderBy: { id: "asc" },
    take: BATCH,
  });

  if (!issues.length) {
    if (settings.autoApply && c.made > 0) await enqueue(job.shop, "APPLY", "Apply approved fixes (auto)", {});
    return {
      done: true,
      progress: job.total,
      cursor: c,
      message: `Made ${c.made} suggestions (${c.ai} by AI, ${c.templates} from templates). Review them on the Review page.`,
    };
  }

  let processed = 0;
  for (const issue of issues) {
    if (ctx.remainingMs() < 15_000) break;
    const plan = FIX_PLANS[issue.code as IssueCode];
    const r = issue.resource;
    try {
      if (!plan) {
        // unknown code, nothing to do
      } else if (!plan.task) {
        await db.suggestion.create({
          data: { shop: job.shop, resourceId: r.id, issueId: issue.id, field: plan.field, oldValue: r.seoHidden ? "1" : null, newValue: "1", provider: "rule", status, notes: ["Hide from search engines and the store's own search (seo.hidden = 1)"] as any },
        });
        c.made++;
        c.templates++;
      } else {
        const engine = await engineFor(plan.task);
        const base = {
          task: plan.task,
          resource: {
            type: r.type as "PRODUCT" | "COLLECTION" | "PAGE",
            title: r.title,
            handle: r.handle,
            vendor: r.vendor,
            productType: r.productType,
            tags: r.tags,
            text: r.bodyText,
            productsCount: r.productsCount,
          } as any,
          limits: plan.limits,
          avoid: recentTexts.slice(-5),
        };
        if (plan.task === "collectionIntro" || (plan.task === "metaDescription" && r.type === "COLLECTION")) {
          const d = await gql(await ctx.admin(job.shop), `#graphql
            query S($id: ID!) { collection(id: $id) { products(first: 8) { nodes { title vendor } } } }`, { id: r.gid });
          base.resource.sampleProducts = (d.collection?.products?.nodes || []).map((p: any) => `${p.title}${p.vendor ? ` (${p.vendor})` : ""}`);
        }
        if (plan.task === "altText") {
          const images = ((r.images as any[]) || []).filter((i) => !i.alt || !String(i.alt).trim());
          const all = (r.images as any[]) || [];
          for (const img of images) {
            const out = await engine.generate({ ...base, resource: { ...base.resource, imageIndex: all.findIndex((a) => a.id === img.id) + 1, imageCount: all.length } });
            await db.suggestion.create({
              data: { shop: job.shop, resourceId: r.id, issueId: issue.id, field: plan.field, target: img.id, oldValue: img.alt || null, newValue: out.text, provider: out.provider, model: out.model, status, notes: out.notes as any },
            });
            out.provider === "template" ? c.templates++ : c.ai++;
            c.made++;
          }
        } else {
          const out = await engine.generate(base);
          const old = plan.field === "SEO_TITLE" ? r.seoTitle : plan.field === "COLLECTION_INTRO" ? r.bodyText : r.seoDescription;
          await db.suggestion.create({
            data: { shop: job.shop, resourceId: r.id, issueId: issue.id, field: plan.field, oldValue: old, newValue: out.text, provider: out.provider, model: out.model, status, notes: out.notes as any },
          });
          recentTexts.push(out.text);
          out.provider === "template" ? c.templates++ : c.ai++;
          c.made++;
        }
      }
    } catch (err) {
      if (err instanceof WaitForQuotaError) {
        return {
          cursor: c,
          progress: job.progress + processed,
          waitMs: Math.max(60_000, err.retryAt.getTime() - Date.now()),
          message: `Free AI quota used up; continuing at ${err.retryAt.toISOString().slice(11, 16)} UTC. ${c.made} suggestions so far.`,
        };
      }
      throw err;
    }
    c.lastIssueId = issue.id;
    processed++;
  }
  return {
    cursor: c,
    progress: Math.min(job.total || 0, job.progress + processed) || job.progress + processed,
    message: `Writing fixes: ${c.made} so far (${c.ai} AI, ${c.templates} templates)`,
  };
};
