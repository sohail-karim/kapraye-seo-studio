// products/* and collections/* webhooks: queue a quick re-check of that one item.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { enqueueSync } from "../lib/jobs/queue.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const p = payload as { id?: number; admin_graphql_api_id?: string };
  const kind = String(topic).toLowerCase().startsWith("products") ? "Product" : "Collection";
  const gid = p.admin_graphql_api_id || (p.id ? `gid://shopify/${kind}/${p.id}` : null);
  if (gid) await enqueueSync(shop, gid, /delete/i.test(String(topic)));
  return new Response();
};
