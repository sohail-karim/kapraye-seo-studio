// Admin GraphQL access for request handlers and for the cron worker.
import { unauthenticated } from "../../shopify.server";

export interface AdminApi {
  graphql(query: string, options?: { variables?: Record<string, unknown> }): Promise<Response>;
}

export class ShopifyGraphQLError extends Error {
  constructor(message: string, public throttled = false) {
    super(message);
    this.name = "ShopifyGraphQLError";
  }
}

/** Run a GraphQL operation and return `data`, throwing on GraphQL errors. */
export async function gql<T = any>(admin: AdminApi, query: string, variables?: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await admin.graphql(query, variables ? { variables } : undefined);
  } catch (err: any) {
    // The Shopify library throws on GraphQL errors with the body attached.
    const body = err?.body ?? err?.response;
    const msg = JSON.stringify(body?.errors ?? err?.message ?? err).slice(0, 800);
    throw new ShopifyGraphQLError(msg, /THROTTLED/i.test(msg));
  }
  const json: any = await res.json();
  if (json.errors?.length) {
    const msg = JSON.stringify(json.errors).slice(0, 800);
    throw new ShopifyGraphQLError(msg, /THROTTLED/i.test(msg));
  }
  return json.data as T;
}

/** For the worker: an Admin client from the stored offline session (the library refreshes expiring tokens). */
export async function adminForShop(shop: string): Promise<AdminApi> {
  const { admin } = await unauthenticated.admin(shop);
  return admin as unknown as AdminApi;
}

/** Throws if any mutation payload has userErrors. */
export function assertNoUserErrors(payload: { userErrors?: { field?: string[] | null; message: string }[] } | null | undefined, what: string) {
  const errs = payload?.userErrors || [];
  if (errs.length) throw new Error(`${what}: ${errs.map((e) => `${(e.field || []).join(".")} ${e.message}`.trim()).join("; ")}`);
}
