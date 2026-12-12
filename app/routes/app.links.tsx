// Internal links: collections missing from the store menus, and "Related collections" links between
// collections that share a brand, fabric or occasion. Links help shoppers and help Google find and rank pages.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ACTIVE, enqueue } from "../lib/jobs/queue.server";
import { LINK_SOURCE, liveCollections, menuHandles } from "../lib/jobs/links.server";
import { relatedCollections } from "../lib/seo/links";
import { Muted, adminUrl, shortDate } from "../components/ui";
import { SectionTabs } from "../components/SectionTabs";

const PAGE = 40;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const all = await liveCollections(shop);
  let inMenu: Set<string> | null = null;
  try {
    inMenu = await menuHandles(admin as any);
  } catch {
    inMenu = null;
  }
  const [changes, gids, running] = await Promise.all([
    db.change.findMany({ where: { shop, source: LINK_SOURCE, undoneAt: null }, orderBy: { id: "desc" }, select: { resourceId: true, appliedAt: true } }),
    db.resource.findMany({ where: { id: { in: all.map((c) => c.id) } }, select: { id: true, gid: true } }),
    db.job.findFirst({ where: { shop, type: "INTERNAL_LINKS", status: { in: ACTIVE } }, select: { id: true } }),
  ]);
  const added = new Map<number, string>();
  for (const c of changes) if (c.resourceId && !added.has(c.resourceId)) added.set(c.resourceId, c.appliedAt.toISOString());
  const gidOf = new Map(gids.map((g) => [g.id, g.gid]));

  const withProducts = all.filter((c) => (c.productsCount ?? 0) > 0);
  const rows = withProducts.map((c) => ({
    id: c.id,
    title: c.title,
    handle: c.handle,
    gid: gidOf.get(c.id) || "",
    productsCount: c.productsCount ?? 0,
    related: relatedCollections(c, all).map((r) => ({ handle: r.handle, title: r.title })),
    addedAt: added.get(c.id) ?? null,
    inMenu: inMenu ? inMenu.has(c.handle.toLowerCase()) : null,
  }));
  const linkable = rows.filter((r) => r.related.length);
  const notInMenu = inMenu ? rows.filter((r) => !r.inMenu).slice(0, 50) : [];
  return {
    menusRead: !!inMenu,
    totals: {
      collections: rows.length,
      inMenu: inMenu ? rows.filter((r) => r.inMenu).length : null,
      notInMenu: inMenu ? rows.filter((r) => !r.inMenu).length : null,
      withLinks: rows.filter((r) => r.addedAt).length,
      linkable: linkable.length,
    },
    notInMenu,
    page,
    pages: Math.max(1, Math.ceil(linkable.length / PAGE)),
    linkable: linkable.slice((page - 1) * PAGE, page * PAGE),
    pendingIds: linkable.filter((r) => !r.addedAt).map((r) => r.id),
    running: !!running,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const body = await request.json();
  const running = await db.job.findFirst({ where: { shop, type: "INTERNAL_LINKS", status: { in: ACTIVE } } });
  if (running) return { ok: true, message: "Already adding links; see the progress panel above." };
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((x: number) => Number.isInteger(x)).slice(0, 2000);
  if (!ids.length) return { ok: false, message: "Nothing to add." };
  await enqueue(shop, "INTERNAL_LINKS", ids.length === 1 ? "Related links (1 collection)" : `Related links (${ids.length} collections)`, { ids }, ids.length);
  return { ok: true, message: `Adding related links to ${ids.length} collection${ids.length === 1 ? "" : "s"}. Each change can be undone from History.` };
};

export default function Links() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  const add = (ids: number[]) => fetcher.submit({ ids } as any, { method: "POST", encType: "application/json" });

  return (
    <s-page heading="Internal links">
      <SectionTabs />
      {fetcher.data?.message && fetcher.state === "idle" && <s-banner tone={fetcher.data.ok ? "success" : "warning"}>{fetcher.data.message}</s-banner>}
      <s-section>
        <s-stack gap="base">
          <s-paragraph>
            Google finds and ranks pages through links. Collections that no menu or other page links to are hard for shoppers and Google
            to reach. This page shows collections missing from your menus and can add a short "Related collections" line (for example
            Maria B Lawn → Maria B, Maria B Chiffon) to the bottom of each collection description.
          </s-paragraph>
          <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
            <Tile label="Collections with products" value={d.totals.collections} />
            <Tile label="In a menu" value={d.totals.inMenu} />
            <Tile label="Not in any menu" value={d.totals.notInMenu} />
            <Tile label="Have related links" value={d.totals.withLinks} />
          </s-grid>
          {!d.menusRead && <s-banner tone="warning">Could not read your store menus. Reopen the app to approve the navigation permission, then reload.</s-banner>}
        </s-stack>
      </s-section>

      <s-section heading="Related collection links">
        <s-stack gap="small">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-button variant="primary" disabled={d.running || !d.pendingIds.length} onClick={() => add(d.pendingIds)}>
              {d.running ? "Adding…" : `Add to all ${d.pendingIds.length} without links`}
            </s-button>
            <Muted>Adds one line at the end of each description; running it again updates the line instead of adding another.</Muted>
          </s-stack>
          {d.linkable.length ? (
            <s-table
              paginate
              hasPreviousPage={d.page > 1}
              hasNextPage={d.page < d.pages}
              onPreviousPage={() => navigate(`/app/links?page=${d.page - 1}`)}
              onNextPage={() => navigate(`/app/links?page=${d.page + 1}`)}
            >
              <s-table-header-row>
                <s-table-header listSlot="primary">Collection</s-table-header>
                <s-table-header>Will link to</s-table-header>
                <s-table-header>Status</s-table-header>
                <s-table-header>Action</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {d.linkable.map((r) => (
                  <s-table-row key={r.id}>
                    <s-table-cell>
                      <s-stack gap="small-300">
                        {r.gid ? <s-link href={adminUrl(r.gid)} target="_blank">{r.title}</s-link> : <s-text>{r.title}</s-text>}
                        <Muted>{r.productsCount.toLocaleString("en-GB")} products</Muted>
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>{r.related.map((x) => x.title).join(", ")}</s-table-cell>
                    <s-table-cell>{r.addedAt ? <s-badge tone="success">{`Added ${shortDate(r.addedAt)}`}</s-badge> : <s-badge>Not yet</s-badge>}</s-table-cell>
                    <s-table-cell>
                      <s-button variant="tertiary" disabled={d.running} onClick={() => add([r.id])}>{r.addedAt ? "Update" : "Add"}</s-button>
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          ) : (
            <Muted>No related collections found yet. Run a store scan first.</Muted>
          )}
        </s-stack>
      </s-section>

      {d.menusRead && (
        <s-section heading="Collections not in any menu">
          <s-stack gap="small">
            <Muted>
              The biggest collections no menu links to. Add the important ones to your main menu or footer in Shopify admin under
              Online Store › Navigation; related links above also help Google reach them.
            </Muted>
            {d.notInMenu.length ? (
              <s-table>
                <s-table-header-row>
                  <s-table-header listSlot="primary">Collection</s-table-header>
                  <s-table-header format="numeric">Products</s-table-header>
                  <s-table-header>Related links</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {d.notInMenu.map((r) => (
                    <s-table-row key={r.id}>
                      <s-table-cell>{r.gid ? <s-link href={adminUrl(r.gid)} target="_blank">{r.title}</s-link> : r.title}</s-table-cell>
                      <s-table-cell>{r.productsCount.toLocaleString("en-GB")}</s-table-cell>
                      <s-table-cell>{r.addedAt ? "Added" : r.related.length ? "Can add" : "No related collections"}</s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            ) : (
              <Muted>Every collection with products is in a menu.</Muted>
            )}
            <s-link href="shopify://admin/menus" target="_blank">Open Navigation in Shopify admin</s-link>
          </s-stack>
        </s-section>
      )}
    </s-page>
  );
}

function Tile({ label, value }: { label: string; value: number | null }) {
  return (
    <s-box padding="base" border="base" borderRadius="base">
      <s-stack gap="small-300">
        <Muted>{label}</Muted>
        <s-heading>{value === null ? "–" : value.toLocaleString("en-GB")}</s-heading>
      </s-stack>
    </s-box>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
