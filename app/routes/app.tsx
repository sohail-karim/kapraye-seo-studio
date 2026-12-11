import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { authenticate } from "../shopify.server";
import { ensureShop } from "../lib/settings.server";
import { JobTicker } from "../components/JobTicker";
import { withBase } from "../lib/paths";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await ensureShop(session.shop);
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();

  return (
    <AppProvider apiKey={apiKey}>
      <s-app-nav>
        <s-link href={withBase("/app")}>Dashboard</s-link>
        <s-link href={withBase("/app/issues")}>Issues</s-link>
        <s-link href={withBase("/app/review")}>Review fixes</s-link>
        <s-link href={withBase("/app/history")}>History</s-link>
        <s-link href={withBase("/app/settings")}>Settings</s-link>
      </s-app-nav>
      <JobTicker />
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
