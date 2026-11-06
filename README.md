# Orbit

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
`admin@orbit.local`, `manager@orbit.local`, `member@orbit.local`.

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
8. AI assistant chatbot (Gemini) over your tasks, calendar, and time
9. Polish (⌘K, shortcuts), then Google/Apple calendar sync
