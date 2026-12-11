// History: every change the app made, newest first, with undo for one change or a whole job.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { enqueue } from "../lib/jobs/queue.server";
import { FIELD_LABEL, ProviderBadge, adminUrl, shortDate } from "../components/ui";

const PAGE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const page = Math.max(1, Number(new URL(request.url).searchParams.get("page") || 1));
  const where = { shop: session.shop };
  const [total, changes, jobs] = await Promise.all([
    db.change.count({ where }),
    db.change.findMany({ where, orderBy: { id: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    db.change.groupBy({
      by: ["jobId"],
      where: { shop: session.shop, undoneAt: null, source: { not: "undo" }, jobId: { not: null } },
      _count: { _all: true },
      _max: { appliedAt: true },
      orderBy: { jobId: "desc" },
      take: 5,
    }),
  ]);
  return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), changes, jobs };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const shop = session.shop;
  let ids: number[] = [];
  if (form.get("intent") === "undoOne") ids = [Number(form.get("id"))];
  if (form.get("intent") === "undoJob") {
    const rows = await db.change.findMany({ where: { shop, jobId: Number(form.get("jobId")), undoneAt: null, source: { not: "undo" } }, select: { id: true } });
    ids = rows.map((r) => r.id);
  }
  if (!ids.length) return { ok: false, message: "Nothing to undo." };
  await enqueue(shop, "UNDO", `Undo ${ids.length} change${ids.length > 1 ? "s" : ""}`, { changeIds: ids }, ids.length);
  return { ok: true, message: `Undoing ${ids.length} change${ids.length > 1 ? "s" : ""}.` };
};

export default function History() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();

  return (
    <s-page heading="History" inlineSize="large">
      {fetcher.data?.message && <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>}

      {d.jobs.length > 0 && (
        <s-section heading="Recent batches">
          <s-stack gap="small">
            {d.jobs.map((j) => (
              <s-stack key={j.jobId ?? 0} direction="inline" gap="base" alignItems="center">
                <s-text>
                  Batch #{j.jobId} · {j._count._all} changes · {shortDate(j._max.appliedAt)}
                </s-text>
                <s-button onClick={() => fetcher.submit({ intent: "undoJob", jobId: String(j.jobId) }, { method: "POST" })}>Undo whole batch</s-button>
              </s-stack>
            ))}
          </s-stack>
        </s-section>
      )}

      <s-section padding="none">
        <s-table
          paginate
          hasPreviousPage={d.page > 1}
          hasNextPage={d.page < d.pages}
          onPreviousPage={() => navigate(`/app/history?page=${d.page - 1}`)}
          onNextPage={() => navigate(`/app/history?page=${d.page + 1}`)}
        >
          <s-table-header-row>
            <s-table-header listSlot="primary">Page</s-table-header>
            <s-table-header>Field</s-table-header>
            <s-table-header>Before</s-table-header>
            <s-table-header>After</s-table-header>
            <s-table-header>By</s-table-header>
            <s-table-header>When</s-table-header>
            <s-table-header></s-table-header>
          </s-table-header-row>
          <s-table-body>
            {d.changes.map((c) => (
              <s-table-row key={c.id}>
                <s-table-cell>
                  <s-link href={adminUrl(c.gid)} target="_blank">{c.label || c.gid}</s-link>
                </s-table-cell>
                <s-table-cell>{FIELD_LABEL[c.field] ?? c.field}</s-table-cell>
                <s-table-cell>
                  <s-text color="subdued">{(c.before || "(empty)").replace(/<[^>]+>/g, " ").slice(0, 160)}</s-text>
                </s-table-cell>
                <s-table-cell>{(c.after || "(empty)").replace(/<[^>]+>/g, " ").slice(0, 160)}</s-table-cell>
                <s-table-cell><ProviderBadge provider={c.source} /></s-table-cell>
                <s-table-cell>{shortDate(c.appliedAt)}</s-table-cell>
                <s-table-cell>
                  {c.source === "undo" ? null : c.undoneAt ? (
                    <s-badge>Undone</s-badge>
                  ) : (
                    <s-button variant="tertiary" onClick={() => fetcher.submit({ intent: "undoOne", id: String(c.id) }, { method: "POST" })}>Undo</s-button>
                  )}
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
      {d.total === 0 && <s-paragraph>No changes yet. Approved fixes appear here once they are applied.</s-paragraph>}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
