# Deploy Kapraye SEO Studio: GitHub → Namecheap (automatic)

- **Code:** https://github.com/sohail-karim/kapraye-seo-studio (private, branch `main`)
- **Live app address:** https://seo.allcoursesfree.net (a subdomain on your Namecheap hosting; moved there from allcoursesfree.net/kapraye-seo-studio on 12 Dec 2026 so the admin URL has no doubled name)
- **App folder on the server:** `/home/CPANELUSER/kapraye-seo-studio` (outside `public_html`; cPanel adds a small `.htaccess` in the subdomain's folder `/home/CPANELUSER/seo.allcoursesfree.net` that points it at the app, leave it alone)

Replace `CPANELUSER` everywhere below with your cPanel user name (shown at the top right of cPanel).

After the one-time setup, every `git push` to `main` runs the tests on GitHub, builds the app, uploads it over SSH, installs packages, updates the database and restarts the app. It takes 3 to 5 minutes. If a test or the build fails, nothing is uploaded and the live app keeps the previous version.

The server's `.env`, the MySQL data and the cron job are never touched by a deploy.

---

## Step 1. Code on GitHub ✅ done

The code is pushed to `sohail-karim/kapraye-seo-studio`, including `.github/workflows/deploy.yml`. The first run in the Actions tab fails until Step 5 is done. That is expected.

## Step 2. https on seo.allcoursesfree.net

No subdomain is needed. Just make sure the domain has a valid certificate, because Shopify only accepts https:

cPanel → **Domains** → create `seo.allcoursesfree.net` if it is missing, then **SSL/TLS Status** → tick it → **Run AutoSSL** if it is not already green.

## Step 3. MySQL database (cPanel → MySQL Databases)

1. Create database: `kss` (cPanel saves it as `CPANELUSER_kss`).
2. Create user: `kss` (saved as `CPANELUSER_kss`) with a strong password. Avoid `@ # % / :` in the password, or URL-encode them later.
3. **Add User To Database** → tick **ALL PRIVILEGES**.

Your database address is:

```
mysql://CPANELUSER_kss:PASSWORD@localhost:3306/CPANELUSER_kss
```

## Step 4. Node.js app (cPanel → Setup Node.js App)

1. **Create Application**:
   - Node.js version: **22.x** (22.12 or newer)
   - Application mode: **Production**
   - Application root: `kapraye-seo-studio`
   - Application URL: pick `seo.allcoursesfree.net` and leave the path box empty
   - Application startup file: `server.cjs`
2. Click **Create**.
3. At the top of the app page, cPanel shows a command like:
   `source /home/CPANELUSER/nodevenv/kapraye-seo-studio/22/bin/activate && cd /home/CPANELUSER/kapraye-seo-studio`
   The part before `/bin/activate` is your **NODEVENV**: `/home/CPANELUSER/nodevenv/kapraye-seo-studio/22`.
4. cPanel → **File Manager** → open `kapraye-seo-studio` (enable "Show hidden files" in Settings) → **+ File** → `.env`, then edit it:

```
SHOPIFY_API_KEY=client-id-from-dev-dashboard
SHOPIFY_API_SECRET=client-secret-from-dev-dashboard
SHOPIFY_APP_URL=https://seo.allcoursesfree.net
SCOPES=read_products,write_products,read_content,write_content,read_online_store_navigation,write_online_store_navigation,read_themes,read_files,write_files,read_markets,read_locales,read_inventory
DATABASE_URL="mysql://CPANELUSER_kss:PASSWORD@localhost:3306/CPANELUSER_kss"
APP_ENCRYPTION_KEY=paste-64-characters-here
WORKER_BUDGET_SECONDS=240
```

   For `APP_ENCRYPTION_KEY`: cPanel → **Terminal** → run `openssl rand -hex 32` and paste the result. Keep a copy somewhere safe: without it, saved AI keys must be entered again.

   The Shopify client ID and secret come from Step 7. You can fill them in later and press **Restart** on the Node.js app.

## Step 5. Deploy key and GitHub secrets

**5a. Make a key on your PC (PowerShell):**

```powershell
ssh-keygen -t ed25519 -f "$HOME\.ssh\kapraye_deploy" -N '""' -C "github-deploy"
```

This creates `C:\Users\Sohail Karim\.ssh\kapraye_deploy` (private) and `kapraye_deploy.pub` (public).

**5b. Allow it in cPanel:** **SSH Access** → **Manage SSH Keys** → **Import Key** → name `github-deploy` → paste the contents of `kapraye_deploy.pub` into **Public Key** → Import → back → **Manage** next to the key → **Authorize**.

**5c. Optional test (PowerShell):**

```powershell
ssh -i "$HOME\.ssh\kapraye_deploy" -p 21098 CPANELUSER@allcoursesfree.net
```

It should log you in. Type `exit` to leave. If it times out, use the server name from your Namecheap hosting welcome email (for example `server123.web-hosting.com`) instead of `allcoursesfree.net`.

**5d. Add the secrets:** https://github.com/sohail-karim/kapraye-seo-studio/settings/secrets/actions → **New repository secret**, six times:

| Name | Value |
|---|---|
| `SSH_HOST` | `allcoursesfree.net` (or the server name that worked in 5c) |
| `SSH_PORT` | `21098` |
| `SSH_USER` | `CPANELUSER` |
| `SSH_PRIVATE_KEY` | everything in `kapraye_deploy` (no .pub), from `-----BEGIN` to `END...-----` |
| `APP_DIR` | `/home/CPANELUSER/kapraye-seo-studio` |
| `NODEVENV` | `/home/CPANELUSER/nodevenv/kapraye-seo-studio/22` |

## Step 6. First deploy

1. https://github.com/sohail-karim/kapraye-seo-studio/actions → **Deploy to Namecheap** → **Run workflow** → **Run workflow**.
2. Wait for the green tick (about 5 minutes).
3. Open https://seo.allcoursesfree.net/. It should show the "Kapraye SEO Studio" page with a shop domain box.

## Step 7. Shopify Dev Dashboard (from your PC, once)

`shopify.app.toml` already uses `https://seo.allcoursesfree.net` for the app URL, the sign-in callback and the webhooks. The GitHub build serves the app from the domain root (`APP_BASE_PATH=/`).

1. Install the Shopify CLI: `npm install -g @shopify/cli`
2. In the project folder:

```powershell
cd "C:\Users\Sohail Karim\Documents\Kapraye - SEO\kapraye-seo-studio"
npm install
npm run config:link     # pick or create the "Kapraye SEO Studio" app
npm run deploy          # sends URLs, scopes, webhooks and the schema embed to Shopify
git add shopify.app.toml
git commit -m "Link Shopify app"
git push
```

3. In the Dev Dashboard, copy the app's **Client ID** and **Client secret** into the server's `.env` (Step 4), then **Restart** the Node.js app.
4. Choose **custom distribution** for `kapraye.myshopify.com` and open the install link. Approve the permissions.

## Step 8. Cron job (cPanel → Cron Jobs)

- Common settings: **Once Per Five Minutes** (`*/5 * * * *`)
- Command:

```
cd /home/CPANELUSER/kapraye-seo-studio && /home/CPANELUSER/nodevenv/kapraye-seo-studio/22/bin/node build/worker.js >> worker.log 2>&1
```

## Step 9. Switch on the schema

Shopify admin → **Online Store → Themes → Customize → App embeds** → turn on **SEO Studio schema** → Save.

---

## Step 10. Google Search Console (optional, once)

The **Search Console** page shows clicks, impressions, CTR, position, top searches, top pages and quick wins.
It needs a Google OAuth client:

1. [Google Cloud Console](https://console.cloud.google.com/) → create a project, e.g. "Kapraye SEO Studio".
2. **APIs & Services → Library** → **Google Search Console API** → **Enable**.
3. **OAuth consent screen** (Google Auth Platform): User type **External**; app name; your email.
   Add the scope `https://www.googleapis.com/auth/webmasters.readonly`. Then **Publish app**
   (in "Testing" Google signs you out every 7 days). Google shows an "unverified app" screen
   when you connect; for your own account click **Advanced → Go to …**.
4. **Credentials → Create credentials → OAuth client ID** → **Web application**.
   Authorized redirect URI: `https://seo.allcoursesfree.net/google/callback`
5. Add to the server `.env`, then **Restart** in Setup Node.js App:
   ```
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```
6. In the app: **Search Console → Connect Google Search Console**, sign in with the account that owns kapraye.com.
   The refresh token is stored encrypted with `APP_ENCRYPTION_KEY`. **Disconnect** revokes it.
7. Optional, for **Page speed**: in the same project enable **PageSpeed Insights API**, then
   **Credentials → Create credentials → API key** (restrict it to that API) and add `PAGESPEED_API_KEY=...` to `.env`.
   Without it Google allows only a few tests at a time.

## Step 11. Weekly email report (optional)

1. cPanel → **Email Accounts** → create e.g. `seo@allcoursesfree.net`.
2. Add to `.env`, then **Restart**:
   ```
   SMTP_HOST=mail.allcoursesfree.net
   SMTP_PORT=465
   SMTP_USER=seo@allcoursesfree.net
   SMTP_PASS=the mailbox password
   REPORT_FROM=Kapraye SEO Studio <seo@allcoursesfree.net>
   ```
3. In the app: **Settings → Weekly email report**, tick the box, enter your address, **Send a report now** to test.
   The cron worker sends it once a week after that.

## Every update after this

```powershell
cd "C:\Users\Sohail Karim\Documents\Kapraye - SEO\kapraye-seo-studio"
git add .
git commit -m "What changed"
git push
```

The app updates itself in 3 to 5 minutes. Check progress at https://github.com/sohail-karim/kapraye-seo-studio/actions.

If the change touches `shopify.app.toml` (scopes, webhooks) or `extensions/` (the schema embed), also run `npm run deploy` from your PC.

## If something goes wrong

| What you see | What to do |
|---|---|
| `Permission denied (publickey)` in Actions | The key is not authorised in cPanel (5b), or `SSH_PRIVATE_KEY` is missing a line. |
| `Connection timed out` | Check `SSH_HOST` and port `21098`. Try the server name from the welcome email. Ask Namecheap support to enable SSH if needed. |
| `Missing .env` | Create `.env` in `/home/CPANELUSER/kapraye-seo-studio` (Step 4). |
| `P1000` / `Authentication failed against database` | Wrong user, password or database name in `DATABASE_URL`. URL-encode symbols in the password. |
| Site shows an error | cPanel → Setup Node.js App → the app → Restart. The error log path is shown on that page. |
| seo.allcoursesfree.net shows a blank or default page | The Node.js app's URL is not set to the subdomain (Step 4), or its `.htaccess` was deleted. Edit the app in Setup Node.js App and save it again to recreate it. |
| Page loads without styling, or links point to a folder path | The build used the wrong base path. Re-run the workflow; the build step must show `APP_BASE_PATH: /`. |
| Jobs never finish | Check the cron command (Step 8) and `worker.log` in the app folder. |
