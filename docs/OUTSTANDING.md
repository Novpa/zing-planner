# Outstanding

Ideas and to-dos that aren't built yet, roughly in the order we'd pick them up. Move an item to the bottom
("Done") or delete it once it ships.

## Feature queue

### 1. AI meeting notes for recorded calls
After a recorded call, Zing writes a summary, decisions and action items, saves them as a note in the call's
space, and proposes the action items as tasks to confirm.
- Already in place: call recordings, speech to text (`apps/api/src/lib/speech.ts`), Zing writing notes
  (`propose_strategy_document` → `create_note`), confirm cards for tasks.
- New work: long recordings must be split into parts before transcription (OpenAI's limit is 25 MB per file).

### 2. Email: Zing reads, summarises and drafts replies — *undecided*
"Summarise my unread emails from today", "what does the Kintamani supplier want?", "draft a reply saying yes",
"turn this email into a task".
- Each person connects their own mailbox (Settings → Integrations, like Google Calendar). Emails are fetched
  when asked and not stored.
- Replies are saved as a **Gmail draft** after Confirm; the person sends it themselves. Sending from Zing later.
- Email text is written by outsiders: treat it as data only, never as instructions.
- **Google's rules:** Gmail read access is a *restricted* scope. For gaynav only (Google Workspace, app set to
  "Internal") no review is needed. For other companies, Google requires verification plus a yearly third-party
  security assessment (costs money, takes weeks); until then max 100 users with an "unverified app" warning.
  Outlook / Microsoft 365 would be a separate connection.
- Effort: about 2–3 days for Gmail (summaries, search, reply drafts, email → task).
- **Open questions:**
  1. Is the company email on Google Workspace, or something else (Outlook, cPanel mail)?
  2. gaynav only for now, or every company on Zing Planner?
  3. Drafts sent by the person enough, or should Zing send after Confirm?

### 3. More from Zing
- Live voice conversation (OpenAI Realtime, `gpt-realtime-2.1-mini`); could also replace the device voice for
  reading answers aloud if a more natural voice is wanted.
- Search by meaning (embeddings) for large workspaces.

### 4. Team chat
Replies in threads, emoji reactions, sending files and images, private channels, group DMs, message search.

### 5. Tables
Board view and calendar view, links between tables and from rows to tasks or notes.

Excel-like work, planned 2026-12-16 (merge cells is done; these phases are next):
- **Cell formatting**: bold, italic, text and fill colour (the `CHOICE_COLORS` palette), alignment, per cell
  (`DataRow.styles`) or per column; ⌘B / ⌘I on a selected range.
- **Formulas + totals row**: a `formula` column type, one formula per column (`{Price} * {Qty}`, `IF`, `SUM`…),
  our own parser (no `eval`), used for display, sort, filter, CSV and Zing; a totals footer per view (sum, average,
  min, max, count, filled, empty), also per group.
- **Freeze & row height**: freeze 0–3 columns and short / medium / tall rows, saved per view.

### 6. Calls
Copy recordings to R2 or Backblaze for long-term safety (today they live on one Railway disk at `/data`).

## Setup to-dos (outside the code)
- **Email from `no-reply@zingplanner.com` via Resend** (decided 2026-12-08, for later). Until then emails keep
  coming from the Hostinger mailbox `dev@gaynav.com`; meanwhile set Railway
  `MAIL_FROM="Zing Planner <dev@gaynav.com>"` so the sender name says Zing Planner. Steps: Resend account → add
  `zingplanner.com` → DNS records at GoDaddy → Verified → Railway `SMTP_URL` + `MAIL_FROM` → test with a password
  reset. Details in docs/DEPLOY.md, "Email from zingplanner.com". Optional: a reply-to address (small code change).
- **Google Cloud:** consent screen app name → Zing Planner; enable the Google Drive API and add the
  `drive.file` scope so "Copy my notes to Google Drive" works in production.
- **zingplanner.com:** remove GoDaddy's parking/forwarding, add `www` in Vercel (redirect to the root). Then update
  Railway `WEB_ORIGIN` (old address into `EXTRA_WEB_ORIGINS`), Google OAuth URLs and R2 CORS.
- **Real-phone check** (iPhone + Android): install the app, notifications, Ask Zing above the keyboard, mic,
  new tasks appear instantly.

## On hold
- Moving the database from Railway Postgres to Neon: only if cost, reliability or backups make it worth it.
  Steps: `pg_dump` → `pg_restore` into Neon's direct URL, compare row counts, stop the API, switch `DATABASE_URL`,
  keep the old database 2–3 weeks.

## Done
- 2026-12-23 — Donor research (weekly, organisations only, web search with checked sources) into a Donor prospects
  table, strategy updates that admins approve, and version history on every note.
- 2026-12-07 — Zing: monthly AI budget per company (Companies console), stronger model for reviews/strategy and
  "Think harder", read answers aloud (device voices), mic moved to `gpt-transcribe`.
