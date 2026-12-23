# Simple To-Do PWA — Project Spec

> Original design spec. For current setup instructions, see
> [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md).

A minimal, fast to-do app that replaces Things 3 / Mindwtr. One user, three devices
(Linux Mint laptop, Mac, iPhone). Local-first, with sync to a PocketBase server on a
Synology NAS. The goal is *less* interface than other apps, not more.

## Principles
- Simple beats complete. If a feature adds a screen or a setting, leave it out of v1.
- Local-first: the app must be fully usable offline. The server is the source of truth;
  each device keeps a cache and an outbox of pending changes.
- No build step and no UI framework: plain HTML, CSS, and JavaScript (ES modules).
- Everything the app needs is served from one origin (PocketBase `pb_public`).

## Architecture

```
iPhone / Mac / Mint  --HTTPS-->  Synology reverse proxy (tasks.<name>.synology.me)
                                        |
                                   PocketBase (8090)
                                   - API + auth
                                   - serves pb_public (the app)
                                   - SQLite data

push-worker (Node, port 8091, LAN-only)  --compose network-->  PocketBase
  - reads tasks + push_subscriptions
  - sends web push at 07:00 America/New_York
  - /push-now (X-Push-Secret) and /health for manual runs
```

- Both containers run in Docker on the NAS via one `compose.yaml`.
- PocketBase has no official Docker image; the deployment uses `jasonc/pocketbase:latest`.
- Volumes: `./pb_data` (SQLite data), `./pb_migrate` (mounted as `/pb/pb_migrations`
  in the container; migration scripts run on boot, in filename order), `./pb_public`
  (the app). Only the app files go in `pb_public` — never mount the project root,
  because that would publish `pb_data` and `.env`.
- Home access: AdGuard Home DNS rewrite points the hostname at the NAS LAN IP.
- The reverse proxy may be LAN-only. The app must work when the server is unreachable.
- The reverse proxy routes **only** to PocketBase. The Synology DSM reverse proxy
  matches by hostname/port, not by path, so the push-worker cannot be served from the
  same origin. The worker is therefore **not** exposed through the proxy at all: its
  port is bound to the LAN only and is used solely for the secret-protected manual
  trigger. The app gets the VAPID public key from `pb_public/js/config.js`, not from
  the worker.

## Data model (PocketBase collections)

**tasks**
| field | type | notes |
|---|---|---|
| title | text, required | |
| notes | text | optional |
| project | relation → projects | optional; empty = Inbox |
| due_date | date | optional, date only (no time) in v1 |
| plan_date | date | optional, date only; "planned for today" marker |
| done | bool | default false |
| done_at | date | set when done |
| position | number | manual ordering within a list |
| deleted | bool | soft delete so deletions can sync |
| client_updated | number | ms timestamp set by the client on every edit |

**projects**: `name` (text), `position` (number), `deleted` (bool), `client_updated` (number)

**push_subscriptions**: `endpoint` (text, unique), `p256dh` (text), `auth` (text), `device_label` (text)

**Users**: one user, created by the boot migration (`pb_migrate/main.pb_migrate.js`)
from the `PB_USERS_PASSWORD` environment variable. Public signup is locked in the
migration (`users` createRule = null). API rules require auth on everything.

All collections have `created` and `updated` autodate fields (added by
`pb_migrate/z_add_autodate.js`). The sync pull filter uses `updated`.

## Views (v1)
1. **Inbox**: tasks with no project, no due date, and no plan date.
2. **Today**: not done, and (`plan_date <= today` OR `due_date <= today`).
3. **Upcoming**: tasks with a future due date, grouped by date.
4. **Projects**: list of projects; tap one to see its open tasks.
5. **Done**: recently completed (last 14 days), with undo.

UI rules: a quick-add field fixed at the top (Enter adds to Inbox, or to the current
project; a task added in the Today view gets `plan_date` of today). Tap a checkbox to
complete. Tap the sun button on a row to toggle `plan_date` between today and empty.
Tap a task to edit title, notes, due date, the Today toggle, and project.
Keyboard shortcuts on desktop: `n` new task, `t` toggle Today on the focused task,
`/` search, `1`–`5` switch views.
Dark mode follows the system setting.

## Sync design
- All reads and writes go to **IndexedDB** first. The UI renders from IndexedDB only.
- Each local change is also appended to an **outbox** (record id, collection, fields, timestamp).
- Sync runs on: app open, regaining focus, coming back online, and every 60 s while visible.
- Sync steps: (1) push outbox in order, (2) pull records changed since the last sync
  (filter by `updated`), (3) merge into IndexedDB.
- Conflict rule: **last write wins per record**, comparing `client_updated`.
- Deletes are soft (`deleted = true`) and hidden in the UI.
- Create records with a client-generated 15-character id so offline creates need no round trip.
- If the server is unreachable, fail silently; show a small "offline" dot, never an error dialog.
- Call `navigator.storage.persist()` on first run to reduce the chance of iOS evicting data.

## Badge and push (v1 requirement)
Goal: the app icon badge shows the count of tasks in the Today view, and stays
correct overnight without opening the app.

In the app:
- After every local change and every sync, compute the Today-view count (not done, and
  `plan_date <= today` OR `due_date <= today`) and call `navigator.setAppBadge(count)`,
  or `navigator.clearAppBadge()` when it is 0. Wrap in feature detection; do nothing if
  unsupported.

Push (needed because a PWA cannot run in the background on iOS):
- Settings screen has an "Enable notifications" button (iOS requires a user tap) that
  requests permission, subscribes with the VAPID public key, and saves the subscription
  to `push_subscriptions` with a device label.
- The VAPID **public** key is embedded in `pb_public/js/config.js` (a small ES module
  imported by `push.js`). It is not fetched from the worker because the reverse proxy
  cannot route by path. If the key is still the placeholder, the button is hidden and
  the app keeps working — push is a best-effort enhancement.
- Service worker `push` handler: **must call `showNotification()`** (iOS rejects silent
  pushes), and also calls `setAppBadge(count)` using the count in the payload.
- Tapping the notification opens the Today view.

**push-worker** (separate small Node container, using the `web-push` npm package; do
not try to send web push from PocketBase JS hooks):
- Authenticates to PocketBase with a dedicated service account.
- Every day at **07:00 America/New_York**, counts tasks where `done = false`,
  `deleted = false`, and (`plan_date <= today` OR `due_date <= today`) — the same rule as
  the Today view — then sends each subscription a push:
  title "Today", body "N tasks due", payload `{ "count": N }`.
- Skip sending when N is 0, but still send a push with `count: 0` once so the badge clears
  (use a quiet body such as "Nothing due today").
- Delete a subscription from `push_subscriptions` when the push service returns 404 or 410.
- VAPID keys are generated once. The **private** key and `VAPID_SUBJECT` live in `.env`
  (never committed); the **public** key is also pasted into `pb_public/js/config.js`
  (safe to commit).
- The worker's HTTP port is bound to the LAN only and is **not** exposed through the
  reverse proxy. It serves:
  - `GET/POST /push-now` — runs the daily push immediately; requires the
    `X-Push-Secret` header to match `PUSH_NOW_SECRET` (401 otherwise).
  - `GET /health` — open, used by the compose healthcheck.
  - `node index.js --push-now` — one-shot CLI trigger that needs no secret (for the
    NAS shell / cron).
- Phase 2 (not v1): per-task timed reminders.

## Hosting and PWA requirements
- `manifest.webmanifest` with name, icons (192, 512, plus a 180 px Apple touch icon),
  `display: standalone`, theme colors.
- Service worker caches the app shell (cache-first) so the app opens offline.
  Bump a cache version string on each release.
- Include `<meta name="apple-mobile-web-app-capable">` and the Apple touch icon link.
- Everything must work over HTTPS only.

## Build phases (do one at a time; stop and wait for review after each)
1. **Local-only app**: Inbox, Today, Upcoming, Projects, Done, quick-add, editing,
   IndexedDB storage, no server. Installable PWA with offline shell.
2. **Server and sync**: `compose.yaml` for PocketBase (`jasonc/pocketbase`), collections
   and rules via `pb_migrate/`, login screen, outbox sync, soft deletes, offline indicator.
3. **Push and badge**: push-worker container, subscription flow, service worker push
   handler, in-app badge updates.
4. **Polish**: keyboard shortcuts, search, drag-to-reorder, import from a Things 3 export
   (CSV or JSON, one-time script).

## Out of scope for v1
Recurring tasks, times of day on tasks, checklists, sub-tasks, tags, sharing, calendar
view, widgets, and anything that needs a native app.

## Known platform limits (don't try to work around these)
- iOS: no background sync, no widgets, no share-sheet target, no locally scheduled
  notifications. Push and badge need the app installed to the home screen (iOS 16.4+).
- Notifications and badges on iOS require the user to grant permission after a tap.

## Acceptance checks
- Add, edit, complete, and delete tasks with the network off; changes appear on the other
  devices after reconnecting.
- Edit the same task on two devices offline: the later edit wins on both.
- The badge on the iPhone shows the correct count after the 07:00 push without opening the app.
- Installing on iPhone, Mac, and Mint all give a working standalone window or icon.
