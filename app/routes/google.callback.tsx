// Google sends the browser here after the Search Console sign-in (opened in a new tab from the app).
// It is outside Shopify's frame, so it checks the one-time state value instead of a Shopify session.
import type { LoaderFunctionArgs } from "react-router";
import { finishSignIn, GoogleError } from "../lib/google/gsc.server";

function page(title: string, body: string, ok: boolean) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f1f1f1;margin:0;display:grid;place-items:center;min-height:100vh}
.card{background:#fff;border-radius:12px;padding:28px 32px;max-width:440px;box-shadow:0 1px 3px rgba(0,0,0,.15)}
h1{font-size:18px;margin:0 0 8px;color:${ok ? "#0c5132" : "#8e1f0b"}}p{margin:0;color:#303030;line-height:1.5}</style></head>
<body><div class="card"><h1>${title}</h1><p>${body}</p></div>
${ok ? "<script>setTimeout(function(){window.close()},2500)</script>" : ""}</body></html>`;
  return new Response(html, { status: ok ? 200 : 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const error = url.searchParams.get("error");
  if (error) {
    return page("Search Console was not connected", error === "access_denied" ? "You cancelled the Google sign-in. You can close this tab and try again from the app." : `Google said: ${esc(error)}`, false);
  }
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  if (!state || !code) return page("Search Console was not connected", "This page was opened without a Google sign-in. Start from the Search Console page in the app.", false);
  try {
    const { email } = await finishSignIn(state, code);
    return page(
      "Search Console connected",
      `${email ? `Signed in as <b>${esc(email)}</b>. ` : ""}This tab closes by itself. Go back to Kapraye SEO Studio in Shopify; the Search Console page updates in a few seconds.`,
      true,
    );
  } catch (err) {
    const msg = err instanceof GoogleError ? err.message : "Something went wrong while connecting. Try again from the app.";
    if (!(err instanceof GoogleError)) console.error("google callback", err);
    return page("Search Console was not connected", esc(msg), false);
  }
};
