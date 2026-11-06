# Orbit

Company planning app: tasks, calendar, reminders, time tracking, and reports.

- `apps/web` — Next.js 15 (App Router, Tailwind v4, TanStack Query) on **:3100**
- `apps/api` — Express 5 + Prisma + PostgreSQL on **:4100**
- `packages/shared` — Zod schemas & types shared by both

The web app proxies `/api/*` to the API, so auth cookies are first-party.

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
3. Calendar + drag task → schedule; Today view
4. Timer + time entries + calendar → entry suggestions
5. Reminders & notifications (BullMQ)
6. Dashboards & reports
7. Team live chat (channels, DMs, mentions — realtime via Socket.IO)
8. Polish (⌘K, shortcuts), then Google/Apple calendar sync
