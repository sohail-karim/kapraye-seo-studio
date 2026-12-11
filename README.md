# Kapraye SEO Studio

A private Shopify app for kapraye.com. It scans every product, collection and page, lists SEO problems, writes fixes with any AI provider you add (or with templates when there is none), lets you review them, applies them to the store and can undo every change.

Built on Shopify's React Router app template (Node 22, TypeScript, Prisma). It is made to run on Namecheap shared hosting with cPanel's **Setup Node.js App**, MySQL, and a cron job every 5 minutes.

## What is in version 0.1

| Area | What it does |
|---|---|
| Scan | Reads products and collections with Shopify bulk exports and pages by paging. Saves a copy in MySQL. Products and collections are re-checked by webhook when you edit them. |
| Checks | Missing, spec-dump, duplicate, too long or too short meta descriptions; noisy (`||`, ALL CAPS) or long titles; images without alt text; empty collections open to Google; internal pages open to Google; collections without intro text. Health score 0 to 100. |
| Fixes | Meta descriptions, SEO titles, image alt text, collection intro text, and hiding empty collections or internal pages (`seo.hidden` metafield). |
| Fix engine | Bring your own key. Anthropic Claude, plus anything with an OpenAI-style API: Google Gemini, Groq, OpenRouter, xAI Grok, OpenAI, or a custom URL. Up to 3 providers per job in order, templates always last. Daily request and token limits per provider, a monthly budget for paid providers, and checks that reject invented facts (wrong fabric, piece count, "free delivery"), duplicates and bad wording. |
| Review | Before and after for every suggestion. Edit, approve, reject, approve all, then apply in one batch. |
| History | Every write is logged with the value before it. Undo one change or a whole batch. |
| Schema | Theme app embed that prints Product, Offer, BreadcrumbList, CollectionPage, Organization and WebSite JSON-LD, with the price in the visitor's market currency (GBP on the UK site) and https image links. |
| Background jobs | A job table in MySQL. Cron runs `build/worker.js` every 5 minutes for up to 4 minutes; while the app is open, the page also nudges jobs every 10 seconds. |

Phase 2 (redirects, broken links, sitemaps, reports) has its tables ready but no screens yet.

## Running under a sub-path

The app is built to live at `https://allcoursesfree.net/kapraye-seo-studio`. The sub-path is set at build time with `APP_BASE_PATH=/kapraye-seo-studio` (the GitHub workflow sets it). `SHOPIFY_APP_URL` in `.env` must include the same path. Leave `APP_BASE_PATH` empty to run at a domain root.

The step-by-step guide for GitHub and Namecheap is [DEPLOY.md](DEPLOY.md).

## Folder layout

```
app/
  routes/            Admin pages: app._index (Dashboard), app.issues, app.review, app.history, app.settings
                     app.api.tick (10-second page tick), webhooks.*
  lib/seo/           checks.ts (all SEO checks, health score), text.ts (spec parser, title cleaner)
  lib/ai/            chain.ts (fallback chain), anthropic.ts, openai-compatible.ts, template.ts,
                     prompts.ts, validate.ts, presets.ts, engine.server.ts (quotas, spend, usage)
  lib/jobs/          runner.server.ts (lock + loop), scan, generate, apply/undo, sync
  lib/shopify/       GraphQL helpers, resource queries, field read/write
  worker.ts          Cron entry point (built to build/worker.js)
extensions/seo-schema/  Theme app embed with the JSON-LD
prisma/              schema.prisma and the MySQL migration
server.cjs           Startup file for cPanel
tests/               Vitest unit tests
```

## Setup, step by step

You need: Node 22.12 or newer on your PC, the Shopify CLI (`npm install -g @shopify/cli`), your Namecheap cPanel, and admin access to kapraye.com.

### 1. Create the app in the Dev Dashboard

1. Go to the Shopify Dev Dashboard (dev.shopify.com), open **Apps** and choose **Create app**. Name it "Kapraye SEO Studio".
2. On your PC, in this folder, run `npm install`, then `npm run config:link` and pick the app you just made. This fills `client_id` in `shopify.app.toml`.
3. `shopify.app.toml` is set for `https://allcoursesfree.net/kapraye-seo-studio`. If you host it somewhere else, change every URL in it and set `APP_BASE_PATH` for the build (see below).
4. Run `npm run deploy`. This sends the scopes, webhooks and the theme app embed to Shopify.
5. In the Dev Dashboard, choose **custom distribution** for kapraye.com and open the install link later, after step 3.

The client ID and secret are under the app's settings in the Dev Dashboard. You need them for `.env`.

### 2. MySQL on Namecheap

1. cPanel, **MySQL Databases**: create a database (for example `cpaneluser_kss`) and a user, and add the user to the database with **All privileges**.
2. Your `DATABASE_URL` is `mysql://USER:PASSWORD@localhost:3306/DATABASE`. If the password has symbols, URL-encode them (`@` becomes `%40`).

### 3. Upload and start the Node app

Build on your PC, because building on shared hosting can run out of memory:

```bash
npm install
npm run build        # builds the app and build/worker.js
```

Upload to the server (for example `~/kapraye-seo-studio`): `build/`, `prisma/`, `public/`, `server.cjs`, `package.json`, `package-lock.json`, `shopify.app.toml`. Do not upload `node_modules` or `.env` from your PC.

In cPanel, **Setup Node.js App**, **Create Application**:

- Node.js version: 22 (the newest 22.x offered; it must be 22.12 or newer)
- Application mode: Production
- Application root: `kapraye-seo-studio`
- Application URL: `allcoursesfree.net` with the path `kapraye-seo-studio`
- Application startup file: `server.cjs`

Then:

1. Create `.env` in the application root from `.env.example` and fill every value. Generate the encryption key with `openssl rand -hex 32` (cPanel Terminal) and keep a copy somewhere safe.
2. In the Node.js app screen, click **Run NPM Install**.
3. Open cPanel **Terminal**, enter the app's virtual environment (the Node.js app screen shows the `source ...activate` command to copy), then run:

   ```bash
   cd ~/kapraye-seo-studio
   npx prisma generate
   npx prisma migrate deploy
   ```

4. Click **Restart** on the Node.js app. Opening the app URL should show the Kapraye SEO Studio page.

### 4. Cron job (every 5 minutes)

cPanel, **Cron Jobs**, Common settings "Once per five minutes" (`*/5 * * * *`), command (adjust the user name and the Node path shown in your Node.js app screen):

```
cd /home/CPANELUSER/kapraye-seo-studio && /home/CPANELUSER/nodevenv/kapraye-seo-studio/22/bin/node build/worker.js >> worker.log 2>&1
```

Each run works for up to 4 minutes (`WORKER_BUDGET_SECONDS`) so runs never overlap. A database lock stops two runners working at once.

### 5. Install on the store and switch on the schema

1. Open the install link from step 1 and approve the permissions.
2. Open the app in Shopify admin and press **Run first scan**.
3. Online Store, Themes, **Customize**, **App embeds**: switch on **SEO Studio schema** and save. If the theme already prints its own Product JSON-LD (search the theme code for `application/ld+json`), remove the theme's copy so Google sees one version.

### 6. Add a free AI provider (optional)

Settings, **Add AI provider**. Good free choices:

- Google Gemini: key from aistudio.google.com. Free tier; Google may use free-tier prompts to improve its products.
- Groq: key from console.groq.com. Free tier with daily request and token limits.
- OpenRouter `:free` models: 50 requests a day, or 1,000 a day after a one-off $10 credit purchase.

Press **Test** after adding. Under "Which AI does each job", set the 1st, 2nd and 3rd choice per job. Grok, OpenAI and Claude are paid and stop at the monthly budget (default $10).

Free limits change; every limit on a provider can be edited.

## Updating the app later

Automatic: push to GitHub and the included workflow builds and deploys to Namecheap. One-time setup is in [DEPLOY.md](DEPLOY.md).

By hand: build on your PC, upload the new `build/` (and `prisma/` if the schema changed), run `npx prisma migrate deploy` if there is a new migration, and press **Restart** in the Node.js app screen. Theme embed or config changes: `npm run deploy` from your PC.

## Development

```bash
npm install
npm test            # unit tests (Vitest)
npm run typecheck
npm run dev         # Shopify CLI dev server with a tunnel (needs a dev store or the real store)
```

Local development needs a MySQL database in `DATABASE_URL`. To create the SQL for a fresh database without running Prisma: `npm run db:migration`.

## Safety notes

- AI keys are stored encrypted (AES-256-GCM) with `APP_ENCRYPTION_KEY` and only the last 4 characters are ever shown.
- Nothing is written to the store until you approve it, unless you turn on "Apply fixes without review" in Settings.
- Every write records the old value first, so it can be undone from History.
- The app never deletes products, collections or pages. "Hide" sets the `seo.hidden` metafield, which removes the page from Google and the store's search but keeps it working.
