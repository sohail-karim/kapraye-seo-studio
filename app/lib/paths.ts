// The app can live under a sub-path, e.g. https://allcoursesfree.net/kapraye-seo-studio.
// The path is set at build time with APP_BASE_PATH (see vite.config.ts and react-router.config.ts).
// React Router adds it automatically to <Link>, <Form>, navigate() and to redirects returned by loaders and
// actions (so never wrap those). <s-link href> inside the app is also routed through navigate() by
// AppProvider (shopify:navigate event), so give it the plain path ("/app/issues"), never withBase().
// Only URLs the router never sees, such as fetch(), need withBase().

function normalise(p: string | undefined | null): string {
  const s = (p || "").trim().replace(/\/+$/, "");
  if (!s || s === "/") return "";
  return s.startsWith("/") ? s : `/${s}`;
}

export const BASE_PATH = normalise((import.meta as any).env?.BASE_URL);

export function withBase(path: string): string {
  return `${BASE_PATH}${path.startsWith("/") ? path : `/${path}`}`;
}

export { normalise as normaliseBasePath };
