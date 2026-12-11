// Startup file for cPanel "Setup Node.js App" (Phusion Passenger).
// Loads .env, then starts React Router's production server on the port Passenger gives it.
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const envFile = path.join(__dirname, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
process.env.NODE_ENV = process.env.NODE_ENV || "production";

const buildFile = path.join(__dirname, "build/server/index.js");

(async () => {
  // The build knows its sub-path (APP_BASE_PATH at build time), e.g. "/kapraye-seo-studio".
  const build = await import(pathToFileURL(buildFile).href);
  const base = String(build.basename || "/").replace(/\/+$/, "");

  if (base) {
    // Passenger may or may not strip the sub-path before the request reaches Node.
    // Put it back when it is missing, so the app sees the same URL either way.
    const createServer = http.createServer;
    http.createServer = function (...args) {
      const server = createServer.apply(this, args);
      const listeners = server.listeners("request");
      server.removeAllListeners("request");
      server.on("request", (req, res) => {
        let u = req.url || "/";
        // Shopify admin appends the iframe's path (which already has the base) to the app URL
        // (which also has it) when the page is reloaded, giving /base/base/... Collapse repeats.
        while (u === `${base}${base}` || u.startsWith(`${base}${base}/`) || u.startsWith(`${base}${base}?`)) {
          u = u.slice(base.length);
        }
        req.url = u;
        if (u !== base && !u.startsWith(`${base}/`) && !u.startsWith(`${base}?`)) {
          req.url = u === "/" ? `${base}/` : `${base}${u}`;
        }
        for (const l of listeners) l.call(server, req, res);
      });
      return server;
    };
  }

  process.argv = [process.argv[0], "react-router-serve", buildFile];
  require(path.join(__dirname, "node_modules/@react-router/serve/bin.js"));
})();
