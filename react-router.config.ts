import type { Config } from "@react-router/dev/config";

// APP_BASE_PATH (e.g. "/kapraye-seo-studio") is read at build time. Empty = app at the domain root.
const base = (process.env.APP_BASE_PATH || "").trim().replace(/\/+$/, "");

export default {
  ssr: true,
  basename: base ? (base.startsWith("/") ? base : `/${base}`) : "/",
} satisfies Config;
