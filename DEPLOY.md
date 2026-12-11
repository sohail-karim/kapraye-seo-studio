# Deploy with GitHub → Namecheap (automatic)

After this one-time setup, every `git push` to `main` builds the app on GitHub, uploads it to Namecheap over SSH, installs packages, runs database migrations and restarts the app. It takes about 3 to 5 minutes. Watch it in the repo's **Actions** tab.

What is never touched by a deploy: the server's `.env`, the MySQL data, and the cron job.

## 1. Put the code on GitHub

1. On github.com, **New repository**: name `kapraye-seo-studio`, choose **Private**, and do not add a README, .gitignore or licence.
2. Install Git for Windows if you do not have it (git-scm.com). Then in PowerShell:

   ```powershell
   cd "C:\Users\Sohail Karim\Documents\Kapraye - SEO\kapraye-seo-studio"
   git init -b main
   git add .
   git status          # check that .env and node_modules are NOT listed
   git commit -m "Kapraye SEO Studio v0.1"
   git remote add origin https://github.com/YOUR-USERNAME/kapraye-seo-studio.git
   git push -u origin main
   ```

   The first push will fail the deploy step because the secrets are not set yet. That is expected.

## 2. One-time setup on Namecheap (cPanel)

Same as the size chart app:

1. **Domains**: create the subdomain, for example `seo.kapraye.com`.
2. **MySQL Databases**: create a database and a user, give the user All privileges.
3. **Setup Node.js App → Create Application**: Node 22 (22.12 or newer), Production, application root `kapraye-seo-studio`, URL the subdomain, startup file `server.cjs`. Click Create. Leave it stopped or running, either is fine.
4. **File Manager**: in `/home/CPANELUSER/kapraye-seo-studio`, create `.env` from `.env.example` and fill every value (the encryption key: `openssl rand -hex 32` in cPanel Terminal; keep a copy).
5. Note two paths from the Setup Node.js App page:
   - Application root: `/home/CPANELUSER/kapraye-seo-studio`
   - Virtual environment: the page shows `source /home/CPANELUSER/nodevenv/kapraye-seo-studio/22/bin/activate`. The part before `/bin/activate` is your `NODEVENV`.

## 3. A deploy key so GitHub can log in to cPanel

1. On your PC (PowerShell):

   ```powershell
   ssh-keygen -t ed25519 -f "$HOME\.ssh\kapraye_deploy" -N '""' -C "github-deploy"
   ```

   This makes `kapraye_deploy` (private) and `kapraye_deploy.pub` (public) in `C:\Users\Sohail Karim\.ssh\`.
2. cPanel → **SSH Access** → **Manage SSH Keys** → **Import Key**. Name it `github-deploy`, paste the contents of `kapraye_deploy.pub` into the public key box, import, then click **Manage** → **Authorize**.
3. Your SSH details on Namecheap shared hosting: port `21098`, user = your cPanel user name, host = your server name from the Namecheap welcome email (for example `server123.web-hosting.com`) or your main domain.
4. Optional check from PowerShell: `ssh -i "$HOME\.ssh\kapraye_deploy" -p 21098 CPANELUSER@SERVER` should log you in.

## 4. Add the secrets in GitHub

Repo → **Settings → Secrets and variables → Actions → New repository secret**. Add six:

| Name | Value |
|---|---|
| `SSH_HOST` | server name, e.g. `server123.web-hosting.com` |
| `SSH_PORT` | `21098` |
| `SSH_USER` | cPanel user name |
| `SSH_PRIVATE_KEY` | the whole contents of `kapraye_deploy` (the file without .pub), including the BEGIN and END lines |
| `APP_DIR` | `/home/CPANELUSER/kapraye-seo-studio` |
| `NODEVENV` | `/home/CPANELUSER/nodevenv/kapraye-seo-studio/22` |

## 5. First deploy

Repo → **Actions** → **Deploy to Namecheap** → **Run workflow**. When it is green, open the app URL: it should show the Kapraye SEO Studio page. Then finish the README steps: cron job (step 4), Dev Dashboard URLs and `npm run deploy` (step 1), install on the store (step 5).

## Every update after that

```powershell
git add .
git commit -m "What changed"
git push
```

The app is live again a few minutes later. If a test or the build fails, nothing is uploaded and the live app keeps running the previous version; the Actions tab shows the error.

Changes to `shopify.app.toml` (scopes, webhooks) or to the theme embed in `extensions/` also need `npm run deploy` from your PC, because those live on Shopify, not on Namecheap.

## If something goes wrong

- **Permission denied (publickey)**: the key is not authorised in cPanel, or `SSH_PRIVATE_KEY` is missing a line.
- **Connection timed out**: check `SSH_HOST` and that the port is `21098`. If Namecheap has SSH switched off for your plan, ask their support to enable it.
- **Missing .env**: create it in the application root (step 2.4).
- **The site shows an error after deploy**: cPanel → Setup Node.js App → open the app → check the log file named there, or click Restart.
