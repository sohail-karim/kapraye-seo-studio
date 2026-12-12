// Shopify URL redirects (Online Store > Navigation > URL redirects). Needs write_online_store_navigation.
import { assertNoUserErrors, gql, type AdminApi } from "./admin.server";

export async function allRedirectPaths(admin: AdminApi, maxPages = 40): Promise<Set<string>> {
  const paths = new Set<string>();
  let after: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const d: any = await gql(admin, `#graphql
      query R($after: String) { urlRedirects(first: 250, after: $after) { nodes { path } pageInfo { hasNextPage endCursor } } }`, { after });
    for (const n of d.urlRedirects.nodes) paths.add(String(n.path).toLowerCase());
    if (!d.urlRedirects.pageInfo.hasNextPage) break;
    after = d.urlRedirects.pageInfo.endCursor;
  }
  return paths;
}

export async function createRedirect(admin: AdminApi, path: string, target: string): Promise<{ id: string; path: string; target: string }> {
  const d = await gql(admin, `#graphql
    mutation C($r: UrlRedirectInput!) { urlRedirectCreate(urlRedirect: $r) { urlRedirect { id path target } userErrors { code field message } } }`, {
    r: { path, target },
  });
  assertNoUserErrors(d.urlRedirectCreate, "Redirect");
  return d.urlRedirectCreate.urlRedirect;
}

export async function deleteRedirect(admin: AdminApi, id: string): Promise<void> {
  const d = await gql(admin, `#graphql
    mutation D($id: ID!) { urlRedirectDelete(id: $id) { deletedUrlRedirectId userErrors { field message } } }`, { id });
  assertNoUserErrors(d.urlRedirectDelete, "Delete redirect");
}
