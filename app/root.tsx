import { Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import { BASE_PATH } from "./lib/paths";

// Shopify admin builds the app's address as application URL + the path it last saw in the frame. Because the app
// lives in a folder (/kapraye-seo-studio), that path already starts with the folder, so every full reload asked for
// /kapraye-seo-studio/kapraye-seo-studio/... and the admin URL grew by one more copy each time. server.cjs serves
// those addresses, and this script, which runs before App Bridge and React Router read the address, puts the
// frame's address back to a single /kapraye-seo-studio so the admin URL stays the same.
const FIX_DOUBLE_BASE = BASE_PATH
  ? `(function(){var b=${JSON.stringify(BASE_PATH)},p=location.pathname,c=p;` +
    `while(c===b+b||c.indexOf(b+b+"/")===0)c=c.slice(b.length);` +
    `if(c!==p)history.replaceState(history.state,"",c+location.search+location.hash);})();`
  : "";

export default function App() {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        {FIX_DOUBLE_BASE && <script dangerouslySetInnerHTML={{ __html: FIX_DOUBLE_BASE }} />}
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link
          rel="stylesheet"
          href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
        />
        <Meta />
        <Links />
      </head>
      <body>
        <Outlet />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}
