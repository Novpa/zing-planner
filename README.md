# Zing Planner

Company planning app: tasks, calendar, reminders, time tracking, and reports.

- `apps/web` — Next.js 15 (App Router, Tailwind v4, TanStack Query) on **:3100**
- `apps/api` — Express 5 + Prisma + PostgreSQL on **:4100**
- `packages/shared` — Zod schemas & types shared by both

The web app proxies `/api/*` to the API, so auth cookies are first-party.

### Demo data for your own account

Fill any account with ~4 weeks of realistic tasks, time entries and calendar blocks (in that user's timezone),
handy for trying Reports, Time and Today:

```bash
npm run demo:user -w @orbit/api -- you@company.com          # add
npm run demo:user -w @orbit/api -- you@company.com --reset  # remove only the demo rows
```

## API architecture

`apps/api/src` is layered so each concern has one home:

| Layer | Does | Never |
| --- | --- | --- |
| `routes/` | Map paths → controllers, attach auth/role middleware | Contain logic |
| `controllers/` | Validate input (Zod), call a service, set status/cookies/JSON | Touch Prisma |
| `services/` | Business rules, permissions, database access; throw `HttpError` | Import Express |
| `mappers/` | Turn Prisma rows into API DTOs | — |
| `lib/` | env, prisma client, errors, tokens, cookies | — |

To debug a request, follow it down: `routes/x.routes.ts` → `controllers/x.controller.ts` → `services/x.service.ts`.
Unhandled errors are logged with their method and URL by the error handler in `lib/http.ts`.

## Getting started

```bash
npm install
cp apps/api/.env.example apps/api/.env   # first time only
npm run db:up        # Postgres :5440, Redis :6390, Mailpit (dev inbox) http://localhost:8030
npm run db:migrate   # apply migrations
npm run db:seed      # demo users
npm run dev          # web + api
```

Open http://localhost:3100 and sign in with a seeded user (password `password123`):
`admin@zingplanner.local`, `manager@zingplanner.local`, `member@zingplanner.local`.

## Navigation & accessibility

- **Phones/tablets (< 768px):** a top bar with a menu button opens the full navigation as a modal drawer
  (labelled dialog, focus trapped, Esc closes and returns focus, 44px touch targets, `aria-current` on the page).
- **⌘K / Ctrl+K:** command menu: pages, actions (new task, timer, Ask Zing), task search, channels and DMs.
- **Shortcuts:** `N` new task, `G` then a letter to jump (`G T` tasks, `G C` calendar…), `?` lists them all.
  Single-key shortcuts never fire while typing or when a dialog is open.
- A "Skip to content" link appears on first Tab.

## Background jobs & email

Reminders ("starts in 15 min"), the morning summary, and emails run on **BullMQ** (Redis).
By default the API process also runs the workers; in production you can run them separately:

```bash
DISABLE_WORKERS=1 npm start -w @orbit/api   # API only
npm run worker -w @orbit/api                 # workers only (any number of instances)
```

In development every email is caught by **Mailpit** at http://localhost:8030, so nothing reaches real inboxes.
Without `REDIS_URL` jobs fall back to in-process timers; without `SMTP_URL` emails are printed to the console.

## Realtime

The API serves Socket.IO on the same port (:4100). Browsers authenticate with the normal session cookie;
messages are *sent* through the REST API and the socket only pushes updates (new messages, typing, presence,
notifications, timer changes). With Redis configured, multiple API instances share rooms via the Redis adapter.
In development the web app connects to `http://localhost:4100`; in production serve `/socket.io` from the app's
domain or set `NEXT_PUBLIC_SOCKET_URL`.

## AI assistant (optional)

Set `OPENAI_API_KEY` in `apps/api/.env` (platform.openai.com → your project → API keys) and the **Ask Zing** panel appears (⌘J).
- It can *read* through the normal services with the signed-in user's permissions (tasks, calendar, free time,
  time summaries, projects, people, running timer).
- It never writes: changes come back as cards and only happen when the user clicks **Confirm**, through the
  regular API.
- Models are tried in order (`OPENAI_MODEL`, default `gpt-5.4-mini`, then `OPENAI_FALLBACK_MODELS`, default
  `gpt-5.4-nano`); a model that rate-limits, errors or
  stalls is skipped for a while. Per-user limit: 20 questions / 5 minutes.
- **Stronger model** (`OPENAI_DEEP_MODEL`, default `gpt-5.4`): takes over an answer once Zing reads tables, notes or
  files (reviews, strategy documents), or for every answer with **Think harder**. Not used from 80% of the
  company's budget.
- **Mic** (`OPENAI_TRANSCRIBE_MODEL`, default `gpt-transcribe`): speech to text into the message box.
  **Read aloud** uses the device's own voices (Web Speech API), so it costs nothing and sends nothing.
- **Budgets:** every question and recording is costed from the price table in `apps/api/src/lib/ai-prices.ts`
  (update it when OpenAI's prices change) and added up per company per month (`AiUsage`). The super admin sets a
  monthly limit per company in the Companies console; Zing pauses at 100% until the 1st.
- Workspace data in a conversation is sent to OpenAI. By default OpenAI doesn't train on API data. Also set an
  overall limit in the OpenAI dashboard (Settings → Limits) as a backstop.

## Google Calendar sync (optional)

Two-way: Zing Planner blocks are pushed to the user's primary Google calendar (and moves made in Google come back);
Google meetings are imported into Zing Planner (read-only there, since they belong to Google).

1. Google Cloud console → create a project → **APIs & Services → Library → enable "Google Calendar API"**.
2. **OAuth consent screen**: user type *Internal* if you use Google Workspace (no review needed), otherwise
   *External* in testing mode and add your teammates as test users. Scopes: `openid`, `email`,
   `.../auth/calendar.events`.
3. **Credentials → Create OAuth client ID → Web application**, authorized redirect URI:
   `http://localhost:3100/api/v1/integrations/google/callback` (in production: `https://<your-app>/api/v1/integrations/google/callback`).
4. Put the client ID and secret in `apps/api/.env` as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, plus a
   `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`). Restart the API. Users connect in **Settings → Integrations**.
5. Optional, production only: set `GOOGLE_WEBHOOK_BASE_URL` to the app's public HTTPS origin so Google pushes
   changes instantly. Without it Zing Planner polls every 2 minutes.

Tokens are encrypted at rest (AES-256-GCM); disconnecting revokes Zing Planner's access at Google.
Opening Calendar or Today (or returning to the tab) also triggers a sync, throttled to once every 20 seconds.
Block colors use Google Calendar's 11 event colors, so they match in both apps.

## Reminders on phones and laptops (optional)

Reminders (blocks starting, tasks due), @mentions, new assignments, the morning summary and incoming calls
are sent as **system notifications** through Web Push, so they appear even when Zing Planner is closed.
Each person turns it on per device in **Settings → Phone & laptop notifications**, with a **Send a test** button.
Reminder notifications have **Snooze 10 min** and **Mark done** buttons (desktop and Android).

- Laptops: Chrome, Edge, Firefox, Safari (the browser must be running).
- Android: Chrome. iPhone/iPad: add Zing Planner to the Home Screen first (Share → Add to Home Screen, iOS 16.4+).
- Server: set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (generate with `npx web-push generate-vapid-keys`) and
  `VAPID_SUBJECT=mailto:…`. Without them the feature is hidden.
- Zing Planner blocks copied to Google Calendar carry a Google reminder at the person's lead time, so the Google
  Calendar app on their phone alerts too.

## Spaces, folders & lists

Work is organised like a tidy file system, three levels deep and never deeper:
**Space** (an area of work, e.g. 📣 Marketing) › **Folder** (optional grouping) › **List** (holds tasks).
Lists are what the API calls `projects`. Existing projects were moved into a "General" space by the migration.

- The sidebar shows the whole tree with progress rings; drag the grip to reorder spaces, folders and lists,
  or to move a list into another folder/space. Drag a task row onto a list to move the task there.
- Every space, folder and list has an emoji and a color. Ticking a task gives a little pop; finishing a list
  rains confetti (both respect `prefers-reduced-motion`).
- **Private spaces** are visible only to their members and admins, including their lists, tasks and
  recordings of time. Team reports group their time under "🔒 Private lists" for managers who aren't members.
- Anyone can create and organise. Only admins/managers can delete a space, and only an empty one.
- Pages: `/spaces` (overview), `/spaces/:id` (space with list tiles), `/lists/:id` (cover header with
  progress, who's working on it, due-this-week, plus list/board views). `G P` opens Spaces; ⌘K finds lists.

## Video calls (optional)

Calls run on **8x8 Jitsi-as-a-Service (JaaS)**, embedded in Zing Planner. The free developer plan covers
25 monthly active users. 8x8 counts **devices**, so one person on a laptop and a phone counts twice.
Start a call from a chat conversation (camera icon, top right), from a calendar block ("Start video call"),
or from **Calls** (`G V`). The other person gets an incoming-call card, and the chat shows a live call card.

**Setup**: sign up at <https://jaas.8x8.vc> → *API Keys* → *Add API key* → *Generate API key pair*,
download the private key, then in `apps/api/.env`:

```
JAAS_APP_ID=vpaas-magic-cookie-…          # "AppID" at the top of the console
JAAS_API_KEY_ID=vpaas-magic-cookie-…/abc123   # the key's ID (with or without the AppID prefix)
JAAS_PRIVATE_KEY_FILE=/absolute/path/to/jaas-private-key.pk
```

**Recording is free and happens in the host's browser** (8x8's own recording is a paid add-on and is turned
off in the JWT). The host presses **Record** and shares *this tab* with *"Also share tab audio"* on. Zing Planner
mixes in their microphone and uploads a piece every 5 seconds to `RECORDINGS_DIR` (default
`apps/api/storage/recordings`, git-ignored), so a closed tab loses seconds, not the call. Everyone
in the call sees a red "recording" bar. Limits: desktop Chrome/Edge only, one recorder per call, and it
records what the host sees. Recordings (WebM) can be played, downloaded, or deleted from the call page and
**Calls**. To keep them forever, put `RECORDINGS_DIR` on a backed-up disk or sync it to Backblaze B2 /
Cloudflare R2.

## Deploying

Step-by-step guide for Vercel (website) + Railway (API, Postgres, Redis, recordings): [docs/DEPLOY.md](docs/DEPLOY.md).

## Tests

```bash
npm test   # API integration tests against the orbit_test database
```

## Roadmap

1. ✅ Monorepo, Prisma schema, auth (JWT cookies + rotating refresh) & roles, team management
2. ✅ Projects & tasks (list + board, detail drawer, subtasks, natural-language quick-add)
3. ✅ Calendar (day/week/month, team view) + drag tasks to schedule; Today view
4. ✅ Time tracking: timer, time entries + Time page, calendar → log suggestions
5. ✅ Reminders & notifications: bell + toasts, email (BullMQ + Mailpit), morning summary, settings
6. ✅ Reports: KPIs, hours per day, by project, team utilization, estimates vs actual, CSV export
7. ✅ Team live chat: channels, DMs, @mentions, task cards, unread, typing, presence (Socket.IO + Redis adapter)
8. ✅ AI assistant "Ask Zing" (OpenAI, ⌘J): reads tasks/calendar/time, proposes changes you confirm
9. ✅ Polish: accessible mobile menu, ⌘K command menu, keyboard shortcuts (`?`)
10. ✅ Two-way Google Calendar sync (encrypted tokens, incremental sync, push or 2-minute polling)
11. ✅ Video calls on 8x8 JaaS (chat, calendar, ringing) with free in-browser recording; next: AI summaries
12. ✅ Spaces › folders › lists with private spaces, emoji/colors, drag & drop, progress and celebrations
13. ✅ Team calendar, calendar zoom, blocks → list tasks, push notifications with snooze, Google reminders
