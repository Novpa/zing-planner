# Orbit

Company planning app: tasks, calendar, reminders, time tracking, and reports.

- `apps/web` — Next.js 15 (App Router, Tailwind v4, TanStack Query) on **:3100**
- `apps/api` — Express 5 + Prisma + PostgreSQL on **:4100**
- `packages/shared` — Zod schemas & types shared by both

The web app proxies `/api/*` to the API, so auth cookies are first-party.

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
npm run db:up        # Postgres on :5440, Redis on :6390
npm run db:migrate   # apply migrations
npm run db:seed      # demo users
npm run dev          # web + api
```

Open http://localhost:3100 and sign in with a seeded user (password `password123`):
`admin@orbit.local`, `manager@orbit.local`, `member@orbit.local`.

## Tests

```bash
npm test   # API integration tests against the orbit_test database
```

## Roadmap

1. ✅ Monorepo, Prisma schema, auth (JWT cookies + rotating refresh) & roles, team management
2. ✅ Projects & tasks (list + board, detail drawer, subtasks, natural-language quick-add)
3. ✅ Calendar (day/week/month, team view) + drag tasks to schedule; Today view
4. ✅ Time tracking: timer, time entries + Time page, calendar → log suggestions
5. Reminders & notifications (BullMQ)
6. Dashboards & reports
7. Team live chat (channels, DMs, mentions — realtime via Socket.IO)
8. AI assistant chatbot (Gemini) over your tasks, calendar, and time
9. Polish (⌘K, shortcuts), then Google/Apple calendar sync
