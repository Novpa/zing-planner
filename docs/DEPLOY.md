# Deploying Zing Planner (Vercel + Railway)

Zing Planner has two halves that need different kinds of hosting:

| Part | Host | Why |
|---|---|---|
| **Website** (`apps/web`, Next.js) | **Vercel** | Made for Next.js. It also forwards every `/api/...` request to the API, so login cookies stay on one domain. |
| **API** (`apps/api`) + **PostgreSQL** + **Redis** + **recordings disk** | **Railway**, all in **one project** | The API keeps live connections open (chat, calls), runs background jobs (reminders, Google sync, call cleanup) and saves recordings to disk. Vercel's serverless functions can't do any of that. |
| **Email** | Your **Hostinger mailbox** (SMTP) | Invites, reminders, morning summary |

```
                ┌──────────────── Vercel ────────────────┐
 Browser ──────▶│  zingplanner.com (website)             │
   │            │  /api/*  ──forwards to──┐              │
   │            └─────────────────────────┼──────────────┘
   │                                      ▼
   │            ┌──────────── Railway project "orbit" ───────────┐
   └─websocket─▶│  @orbit/api (API) ──▶ Postgres                  │
                │        │         └──▶ Redis                     │
                │        └── Volume /data (call recordings)       │
                └─────────────────────────────────────────────────┘
```

**Costs (about 10 users):**
- **Railway:** Hobby plan, about $5–10/month.
- **Vercel:** Hobby is free, but Vercel's terms allow only non-commercial use on it. A company tool officially needs **Pro ($20/month)**.
- **8x8 JaaS:** free for 25 monthly active devices.
- **OpenAI (Ask Zing):** prepaid credits, pay per question; set a monthly budget under Settings → Limits on platform.openai.com.

**Time needed:** about 45–60 minutes the first time.

> **Never paste secrets into chat, issues or commits.** All secrets go into the Railway and Vercel
> dashboards only. Your local `apps/api/.env` and `apps/api/secrets/` are git-ignored and stay on your Mac.

---

## Before you start: checklist

- [ ] A GitHub account with access to `Novpa/zing-planner`
- [ ] The latest code committed and pushed. Run `git status` first and make sure `.env` and `secrets/` do **not** appear in it.
- [ ] Your Hostinger mailbox address + password (for sending email)
- [ ] Access to Google Cloud Console (the OAuth client you made for Calendar sync)
- [ ] Your local `apps/api/.env` open, so you can copy values from it
- [ ] Railway CLI installed: `brew install railway`

---

## Part 1: Railway (API, database, Redis)

### Step 1. Create the project from GitHub
1. Go to **railway.com** and sign in with GitHub.
2. Pick the **Hobby** plan (Account → Plans). The trial has limits that will get in the way.
3. Click **New Project → Deploy from GitHub repo**, authorize Railway for your GitHub account, and pick **zing-planner**.
4. A box (service) appears (rename it to **@orbit/api** under its Settings) on the canvas and starts building.
   **It will fail or crash at first. That's expected:** it has no settings yet. Continue.

### Step 2. Add PostgreSQL and Redis to the same project
Everything lives in **one project**, as separate boxes on the same canvas:

1. In the project, click **+ Create** (or **+ New**, top right) → **Database** → **PostgreSQL**.
2. Again: **+ Create** → **Database** → **Redis**.

You should now see three boxes: **@orbit/api**, **Postgres** and **Redis**. Note their exact names, because you'll refer to them by name in Step 5.

### Step 3. Pick the region close to your team
For each of the three boxes: click it → **Settings → Deploy → Region** → choose **Southeast Asia (Singapore)**,
or whichever is closest to your team. Put all three in the same region so they talk to each other quickly.

### Step 4. Configure the API service
Click the **@orbit/api** box → **Settings**:

| Setting | Value |
|---|---|
| **Source → Root Directory** | leave empty (the whole repo; the API needs the shared package too) |
| **Source → Branch** | `main` |
| **Deploy → Custom Start Command** | `npm run start:prod -w @orbit/api` |
| **Deploy → Healthcheck Path** | `/health` |
| **Deploy → Restart Policy** | On Failure |
| **Networking → Public Networking → Generate Domain** | Click it. You get a URL like `orbitapi-api.up.railway.app`. **Copy it**: this is your **API URL**. |

> `start:prod` applies any new database migrations, then starts the API. Every future deploy
> updates the database automatically.

### Step 5. Add a disk for call recordings
1. On the canvas: **+ Create → Volume** (or right-click the canvas → *Volume*).
2. Attach it to **@orbit/api**, **Mount path:** `/data`.
3. Size: start with the default. Browser recordings are about 0.7 GB per hour of call. You can grow the volume later.

### Step 6. Prepare the secrets (on your Mac)
Run these in your terminal. Each prints one random value; copy each into the matching variable in Step 7:

```bash
openssl rand -base64 48   # → JWT_ACCESS_SECRET
openssl rand -base64 48   # → JWT_REFRESH_SECRET  (run it again, it must be different)
openssl rand -base64 32   # → TOKEN_ENCRYPTION_KEY
```

The JaaS private key is several lines long. This copies it to your clipboard as **one line**, without showing it on screen:

```bash
awk '{ sub(/\r$/, ""); printf "%s\\n", $0 }' apps/api/secrets/jaas.pk | pbcopy
```

### Step 7. Add the API's settings (variables)
Click **@orbit/api** → **Variables** → **Raw Editor**, paste the block below, fill in every `<...>`, then click **Update Variables**.

```env
NODE_ENV=production

# Databases (references to the other two boxes; use their exact names from Step 2)
DATABASE_URL=${{Postgres.DATABASE_URL}}
REDIS_URL=${{Redis.REDIS_URL}}

# The website's address: a placeholder for now, fixed in Step 12
WEB_ORIGIN=https://placeholder.vercel.app

# Login security (from Step 6)
JWT_ACCESS_SECRET=<first openssl rand -base64 48>
JWT_REFRESH_SECRET=<second openssl rand -base64 48>
TOKEN_ENCRYPTION_KEY=<openssl rand -base64 32>

# AI assistant (copy from your local apps/api/.env)
OPENAI_API_KEY=<from local .env>
# Optional; these are the defaults. Don't set OPENAI_FALLBACK_MODELS=gpt-4.1-mini (it shuts down 14 Jan 2027).
# OPENAI_MODEL=gpt-5.4-mini
# OPENAI_FALLBACK_MODELS=gpt-5.4-nano
# OPENAI_DEEP_MODEL=gpt-5.4
# OPENAI_TRANSCRIBE_MODEL=gpt-transcribe

# Files in tables (Cloudflare R2: production bucket and its token)
R2_ACCOUNT_ID=<Cloudflare account id>
R2_ACCESS_KEY_ID=<R2 token access key id>
R2_SECRET_ACCESS_KEY=<R2 token secret>
R2_BUCKET=orbit-files

# Google Calendar (copy from your local apps/api/.env)
GOOGLE_CLIENT_ID=<from local .env>
GOOGLE_CLIENT_SECRET=<from local .env>

# Video calls (copy the first two from local .env; the key is on your clipboard from Step 6)
JAAS_APP_ID=<from local .env>
JAAS_API_KEY_ID=<from local .env>
JAAS_PRIVATE_KEY="<paste: the one-line key, starts with -----BEGIN PRIVATE KEY-----\n>"

# Recordings are saved on the volume from Step 5
RECORDINGS_DIR=/data/recordings

# Phone & laptop notifications (Web Push). Generate once on your Mac: npx web-push generate-vapid-keys
# Keep the same pair forever: changing it disconnects every device that turned notifications on.
VAPID_PUBLIC_KEY=<public key>
VAPID_PRIVATE_KEY=<private key>
VAPID_SUBJECT=mailto:dev@gaynav.com

# Email through your Hostinger mailbox. Write the @ in the address as %40.
# The address in MAIL_FROM must be one this mailbox may send as (normally the mailbox itself);
# the name in front is what people see. To send as @zingplanner.com, see "Email from zingplanner.com".
SMTP_URL=smtps://you%40yourdomain.com:<mailbox-password>@smtp.hostinger.com:465
MAIL_FROM="Zing Planner <you@yourdomain.com>"
```

Notes:
- **Don't set `PORT`.** Railway sets it.
- If your mailbox password contains special characters (`@ : / ? # %`), encode them in `SMTP_URL`. For example `@` becomes `%40` and `#` becomes `%23`.
- Use **new** JWT secrets, not the ones in your local `.env`.

Railway redeploys after you save. Open **Deployments → View logs**. You want to see:

```
All migrations have been successfully applied.
Zing Planner API listening on http://localhost:<port>
[jobs] background workers started
```

Check it from your Mac (use your own API URL). It should print `{"ok":true}`:

```bash
curl https://orbitapi-api.up.railway.app/health
```

---

## Part 2: Vercel (website)

### Step 8. Import the project
1. Go to **vercel.com**, sign in with GitHub, and click **Add New… → Project**.
2. Import **Novpa/zing-planner**. If it isn't listed, use *Adjust GitHub App Permissions* to give Vercel access to the repository.

### Step 9. Configure the build
On the "Configure Project" screen:

| Setting | Value |
|---|---|
| **Framework Preset** | Next.js (auto-detected) |
| **Root Directory** | click **Edit** → choose `apps/web` |
| Build / Install / Output | leave the defaults |

Leave **"Include files outside the root directory"** on, which is the default. The website needs `packages/shared`.

### Step 10. Website settings (environment variables)
Still on that screen, open **Environment Variables** and add both, using your **API URL** from Step 4:

| Name | Value |
|---|---|
| `API_URL` | `https://orbitapi-api.up.railway.app` |
| `NEXT_PUBLIC_SOCKET_URL` | `https://orbitapi-api.up.railway.app` |

No trailing slash. Click **Deploy**.

### Step 11. Get the website address
When the build finishes, Vercel shows your site, e.g. **`https://zingplanner.com`**.
Copy it: this is your **Web URL**. (Use the main production domain, not the long preview URL with random letters.)

---

## Part 2b: Deploy the website from GitHub Actions (no extra Vercel seats)

Vercel's own Git integration requires every **commit author** to be a member of the Vercel team, and
Pro charges per member. Deploying from GitHub Actions with the Vercel CLI and a token avoids that:
the CLI never looks at who made the commit. The workflow is in `.github/workflows/deploy.yml`:
every push runs typecheck, lint and all tests; pushes to `main` that pass are then built and
deployed to production.

**One-time setup (about 5 minutes):**

1. **Stop Vercel deploying on its own.** Vercel → project → **Settings → Git → Disconnect** (otherwise
   both would deploy, and the Git one fails for non-member authors).
2. **Get the three values** the workflow needs:
   - **Token:** Vercel → avatar (top right) → **Account Settings → Tokens → Create**. Name it
     `github-actions`, scope: your team, expiry: no expiry (or a year). Copy it once; it isn't shown again.
   - **Team (org) ID:** Vercel → team **Settings → General → Team ID**.
   - **Project ID:** Vercel → project → **Settings → General → Project ID**.
3. **Add them to GitHub:** repo → **Settings → Secrets and variables → Actions → New repository secret**, three times:

   | Name | Value |
   |---|---|
   | `VERCEL_TOKEN` | the token |
   | `VERCEL_ORG_ID` | the Team ID (starts with `team_`) |
   | `VERCEL_PROJECT_ID` | the Project ID (starts with `prj_`) |

4. **Push to `main`.** GitHub → **Actions** shows "CI & deploy". The deploy step prints the production URL.

Notes:
- The website's environment variables (`API_URL`, `NEXT_PUBLIC_SOCKET_URL`) still live in Vercel's
  project settings; the workflow pulls them with `vercel pull`.
- Pull requests run the checks only. To also get preview URLs for PRs, add a second deploy job
  without `--prod` guarded by `github.event_name == 'pull_request'`.
- The same workflow deploys the API to Railway (job "Deploy API to Railway") with the Railway CLI and
  a **project token**, after the checks pass. Railway's own GitHub connection isn't used, so the repo
  can belong to a different GitHub account than the one signed in to Railway. Setup: Railway →
  project → **Project Settings → Tokens** → create a token for `production` → add it in GitHub as the
  repository secret `RAILWAY_TOKEN`. In the service's **Settings → Source**, no repo is connected.

## Part 3: Connect everything

### Step 12. Tell the API where the website is
Railway → **@orbit/api → Variables** → change `WEB_ORIGIN` to your **Web URL**, with no trailing slash:

```env
WEB_ORIGIN=https://zingplanner.com
GOOGLE_WEBHOOK_BASE_URL=https://zingplanner.com
```

`GOOGLE_WEBHOOK_BASE_URL` makes Google send calendar changes instantly instead of every 2 minutes.
Save; Railway redeploys (about 1 minute).

### Step 13. Create your admin account
The production database starts **empty**. The demo accounts (`admin@zingplanner.local`) exist only on your Mac.
Don't run the demo seed in production, because it creates accounts with the password `password123`.

**13a. One-time setup on your Mac**

```bash
brew install railway                 # the Railway command-line tool
cd ~/Documents/gaynav/orbit
railway login                        # approve in the browser window that opens
railway link                         # workspace → your project → production → the API service (not Postgres/Redis)
railway status                       # should show your project and the production environment
```

**13b. Create the admin on the server** (one command; use your own email and name):

```bash
railway ssh -s "@orbit/api" -- npm run create-admin -w @orbit/api -- dev@gaynav.com "'Novpa Rodriguez'"
```

- `railway ssh -s "@orbit/api"` connects to the API service. If your service has a different name on the Railway
  canvas, use that name instead.
- Everything after the first `--` runs **on the Railway server**, not on your Mac.
- The name has double *and* single quotes so it arrives on the server as one name.

**13c. Check where it ran.** The printed link tells you:

| Link starts with | Meaning |
|---|---|
| `https://zingplanner.com/invite/…` | ✅ Production. Open it **within 48 hours**, set your password, done. |
| `http://localhost:3100/invite/…` | ❌ It ran on your Mac (local database). Run the 13b command again, the whole line exactly as written. |

> **Common mistake:** running `npm run create-admin …` on its own after `railway link`. `railway link` only selects
> the project; it doesn't move your terminal to the server. Without `railway ssh … --` in front, the command uses
> your local `.env` and local database, and prints a `localhost` link. That's harmless, but production is unchanged.

**13d. Log in** at **https://zingplanner.com/login** with that email and the password you set.

If something goes wrong:
- *"already exists and has a password"*: the account is already set up. Just log in.
- **Forgot the password** (or the link expired): get a new set-password link for any existing account. This also signs that account out everywhere:
  ```bash
  railway ssh -s "@orbit/api" -- npm run create-admin -w @orbit/api -- dev@gaynav.com --reset
  ```
- `railway ssh` errors like "service not found": run `railway link` again and choose the API service.

### Step 14. Google Calendar sign-in
Google Cloud Console → **APIs & Services → Credentials** → your OAuth client → add (keep the localhost entries for development):

- **Authorized JavaScript origins:** `https://zingplanner.com`
- **Authorized redirect URIs:** `https://zingplanner.com/api/v1/integrations/google/callback`

Save. Changes can take a few minutes to apply.

Then **APIs & Services → OAuth consent screen (Audience)** → **Publish app**.
While the app is in *Testing*, Google disconnects everyone's calendar **every 7 days**, and only listed test users can connect.
After publishing, people see a "Google hasn't verified this app" screen once. They click **Advanced → Go to Zing Planner**.
That's fine for a 10-person internal tool.

### Step 15. Invite the team
Log in as the admin → **Team** → **Invite** each person. They get an email (from your Hostinger mailbox)
with a link to set their password. If an email doesn't arrive, the Team page also shows the invite link to copy.

---

## Part 4: Check that everything works

Do these with two people (or two browsers, e.g. Chrome + a private window):

- [ ] **Login** works and stays signed in after a page refresh
- [ ] **Chat:** a message appears for the other person **instantly** (this checks the live connection)
- [ ] **Tasks / Calendar:** create a task, drag it onto the calendar
- [ ] **Email:** invite someone → the email arrives (check spam the first time)
- [ ] **Ask Zing** (⌘J) answers
- [ ] **Google Calendar:** Settings → Connect → an event made in Google shows up in Zing Planner
- [ ] **Video call:** start a call in a DM → the other person gets the incoming-call card → both join
- [ ] **Recording:** in desktop Chrome, Record → share *this tab* with tab audio → talk 30 seconds → Stop → open **Calls** → **Play** works, and **Download** works

> The one thing that hasn't been tested yet is recording uploads and playback through Vercel's `/api` forwarding.
> If recording or playback fails, note the error and it can be adjusted.

---

## Day-to-day

**Shipping changes:** push to `main`. Railway redeploys the API (and applies database migrations), and Vercel redeploys the website. Both take about 1–3 minutes.

**Logs:**
- API: Railway → @orbit/api → **Deployments → View logs**
- Website: Vercel → project → **Logs**

**Backups** (do this; recordings are meant to be kept forever):
- **Database:** check Railway → Postgres → **Backups** and turn on scheduled backups if your plan offers it. Also export a copy now and then from your Mac. This needs `pg_dump`: run `brew install libpq` once.
  ```bash
  railway link   # pick the Postgres service
  railway run -- sh -c 'pg_dump "$DATABASE_PUBLIC_URL" > orbit-$(date +%F).sql'
  ```
- **Recordings:** the `/data` volume lives on one Railway machine. For "forever", copy it regularly to cheap
  object storage (Backblaze B2 ≈ $7/TB/month). This can be automated later.

**Email from zingplanner.com** (instead of a personal or company mailbox):
1. Sign up for a sending service, e.g. [Resend](https://resend.com) (free tier) or Brevo, and add the domain
   `zingplanner.com`.
2. It shows a few DNS records (SPF, DKIM, usually a DMARC one). Add them exactly at GoDaddy → domain → DNS, and
   wait until the service says **Verified**. Without them mail lands in spam or is refused.
3. Create SMTP credentials in the service, then on Railway set (password special characters encoded as above):
   ```
   SMTP_URL=smtps://<smtp-username>:<smtp-password>@<smtp-host>:465
   MAIL_FROM="Zing Planner <no-reply@zingplanner.com>"
   ```
4. Send yourself an invite or password reset and check it arrives from Zing Planner, not in spam.

**Custom domain (currently `zingplanner.com`, bought at GoDaddy):**
1. Vercel → project → **Settings → Domains → Add** → `zingplanner.com` (and `www.zingplanner.com`, redirecting to it).
2. At the domain's DNS (GoDaddy → My Products → domain → DNS): remove the default "Parked" `@` record and `www` CNAME,
   add exactly the records Vercel shows, and make sure GoDaddy **Forwarding** is off.
3. When Vercel says **Valid**, on Railway set `WEB_ORIGIN` to the new domain and put the old address in
   `EXTRA_WEB_ORIGINS` (comma-separated), so people still on it keep working; change `GOOGLE_WEBHOOK_BASE_URL` if set.
4. Add the new domain to: the two Google URLs (Step 14) and the OAuth consent screen's authorized domains,
   and the production R2 bucket's CORS `AllowedOrigins`.
5. People sign in again on the new address, re-add the app to their Home Screen and turn notifications back on.

---

## Troubleshooting

| Symptom | Likely cause → fix |
|---|---|
| GitHub Actions build: `destination … "[SENSITIVE]/api/:path*"` / `Invalid rewrite found` | `API_URL` / `NEXT_PUBLIC_SOCKET_URL` were created in Vercel with the **Sensitive** flag, which hides them from the CLI. Delete and re-add them without that flag, or set GitHub repository **variables** with the same names. |
| GitHub Actions: `Error: No existing credentials found` or `Project not found` | One of the three secrets is missing or wrong (Step 3 of Part 2b). The Team ID starts with `team_`, the Project ID with `prj_`. |
| GitHub Actions deploy step fails but `vercel build` passed | The token's scope must be the **team** that owns the project, not your personal account. Create a new token with the team selected. |
| Vercel: `npm error Tracker "idealTree" already exists` | Vercel ran its default monorepo install. `apps/web/vercel.json` sets the install to `cd ../.. && npm ci`; make sure it's pushed, and that no Install Command override in Vercel → Settings replaces it. |
| Railway log: `node: .env: not found` | Railway is using an old start command. Set **Custom Start Command** to `npm run start:prod -w @orbit/api` (Step 4) and keep **Root Directory** empty. |
| Railway log: `Missing env var JWT_ACCESS_SECRET` | Variables not saved, or saved on the wrong service. Add them to **@orbit/api** (Step 7). |
| Railway log: `Can't reach database server` | `DATABASE_URL` reference name doesn't match the Postgres box name, or they're in different projects. Use `${{<exact box name>.DATABASE_URL}}`. |
| Railway deploy fails the health check | Start command or health check path missing (Step 4). Read the log for the first error. |
| Website loads but every page sends you to /login | `API_URL` on Vercel is wrong or has a trailing slash. Fix it, then **Redeploy** on Vercel (environment variables only apply to new builds). |
| Chat messages only appear after a refresh | `NEXT_PUBLIC_SOCKET_URL` is wrong (redeploy Vercel after fixing it), or `WEB_ORIGIN` on Railway doesn't exactly match the website URL. |
| Google: `redirect_uri_mismatch` | The redirect URI in Google Console must be exactly `<Web URL>/api/v1/integrations/google/callback`. |
| Calls page says "Video calls aren't set up yet" | One of `JAAS_APP_ID`, `JAAS_API_KEY_ID`, `JAAS_PRIVATE_KEY` is missing. Recopy the key (Step 6). |
| Call opens but 8x8 shows an authentication error | `JAAS_API_KEY_ID` and `JAAS_PRIVATE_KEY` are from different key pairs. Use the ID of the key you downloaded. |
| No emails | Check `SMTP_URL` (the `@` in the username written as `%40`, port 465, `smtps://`). Railway logs show the mail error. |
| Recording "Upload failed" | Look at the Railway log at that time, and check that the volume is mounted at `/data`. |

## Settings reference

**Railway (@orbit/api):**
- **Required:** `NODE_ENV`, `DATABASE_URL`, `REDIS_URL`, `WEB_ORIGIN`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.
- **Required for Google Calendar:** `TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
- **Feature switches:** `OPENAI_API_KEY` turns on Ask Zing; `R2_*` turns on files in tables (the bucket's CORS rule must allow the Vercel address); `JAAS_*` turns on video calls.
- **Recommended:** `GOOGLE_WEBHOOK_BASE_URL`, `RECORDINGS_DIR`, `SMTP_URL`, `MAIL_FROM`.

**Vercel:** `API_URL` and `NEXT_PUBLIC_SOCKET_URL`, both set to the Railway API URL.
