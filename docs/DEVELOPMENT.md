# Development

How the app is put together, and how to change it. If you want to run your own
server instead of using a hosted one, read
[SELF-HOSTING.md](SELF-HOSTING.md) first.

## Requirements

- A static file server for local development (anything that serves `pc_public/`).
- Docker and Docker Compose, if you want to run the sync backend and the push
  worker locally.
- Node.js, only for the push worker (the client has no build step and no
  dependencies).

## Repo layout

| Path | What it is |
| --- | --- |
| `pc_public/` | The client: plain HTML, CSS and JavaScript ES modules. |
| `pc_public/index.html` | Single page, one module entry point, inline bootstrap. |
| `pc_public/style.css` | All styling. |
| `pc_public/manifest.webmanifest` | PWA manifest (name, icons, standalone display). |
| `pc_public/sw.js` | Service worker: cache, offline shell, push, notifications. |
| `pc_public/js/` | The client modules (see below). |
| `push-worker/` | The daily digest worker, a separate Node package. |
| `pb_migrate/` | PocketBase migration scripts, applied on first start. |
| `tools/` | Icon generator and a test harness for the repeat-date math. |
| `compose.yaml` | Both containers, on one Docker network. |
| `docs/` | This documentation and the screenshots. |

## The client

The client is a single page app with no framework, no bundler and no build step.
Every file in `pc_public/` is served as-is, which is why a change shows up on
the next reload without any compile.

### Module map

| Module | Responsibility |
| --- | --- |
| `app.js` | Boot, event handling, rendering, the editor and settings dialogs. |
| `views.js` | The four views and the date/repeat math behind them. |
| `storage.js` | The IndexedDB layer. |
| `sync.js` | Push, pull, merge, the outbox, and the status line. |
| `backup.js` | Export and import of the local database as JSON. |
| `push.js` | Notification permission and subscription. |
| `drag.js` | Pointer handling for reordering. |
| `drag-geometry.js` | The measurements behind the reorder. |
| `ids.js` | Id generation, including the deterministic successor id. |
| `badge.js` | The app-icon badge count. |
| `config.js` | The VAPID public key, the API base, and the version numbers. |

`index.html` loads `js/config.local.js` before `js/app.js`, so a deployment can
declare an API on an origin of its choice without editing a module. That file is
git-ignored and absent from a fresh clone, where there is then no server and the
app stays local-only. `index.html` goes on to import `js/app.js` as a module and
register the service worker. See
[SELF-HOSTING.md](SELF-HOSTING.md) for what to put in the file.

### Local-first storage

`storage.js` opens an IndexedDB database named `tasks` at version 5 and creates
four object stores in an `onupgradeneeded` handler:

- `tasks` and `projects`, both keyed by `id`.
- `outbox`, also keyed by `id`, holding writes that have not reached the server.
- `meta`, keyed by `key`, holding sync cursors and other small settings.

The UI never waits on the network. It renders from the local database, and a
write is a local write plus an outbox entry.

### Sync

`sync.js` pushes the outbox oldest record first, then pulls server changes and
merges them. Each record carries a `client_updated` timestamp, and the newer
timestamp wins per record. Timestamps always come from the server, never from the
device clock, so a phone with a wrong clock cannot corrupt a record.

A pass runs every 60 seconds while the tab is visible, and again on focus
regain. A reorder is pushed immediately rather than waiting for the next tick.

### Offline and status

Requests time out after 8 seconds. A failed request is not an error to the user:
the edit stays in the outbox and goes out on the next pass. The status line
reports **Local only**, **Synced <ago>**, **Offline** or
**Sync problem · last success <ago>**, plus a count of unsent writes when there
are any.

### Backup

`backup.js` writes a single JSON document:

```
{ app: 'tasks', version: 1, exported_at, tasks: [...], projects: [...] }
```

Meta and the outbox are deliberately excluded — meta holds the server token, and
an outbox entry is a copy of a record that is already in the database. Import
replaces the local database entirely and empties the outbox, so the imported
snapshot is authoritative.

### The service worker and the cache

`sw.js` builds its cache name from `SW_CACHE_VERSION`, so the worker script
changes on every release. Bump it with `APP_VERSION` in `pc_public/js/config.js`
before you deploy: the cache name is the cache, and the last component of the
version shown in the footer is the same number.

## The push worker

`push-worker/` is a separate Node package, not part of the client. It depends only
on `web-push`, and reads its configuration from the environment.

| Script | What it does |
| --- | --- |
| `npm start` | Runs the worker on a schedule. |
| `npm run push` | Sends a push now, ignoring the schedule. |

The digest and the badge are both built by the worker. Read
[SELF-HOSTING.md](SELF-HOSTING.md) for the keys and environment variables it
needs.

## Migrations

`pb_migrate/` holds PocketBase migration scripts, applied on the first start when
`pb_data/` is empty. `main.pb_migrate.js` creates the app user and the schema;
the `z_*.js` files add the repeat fields.

## Testing

`tools/test_add_interval.js` exercises the repeat-date math, and `tools/gen_icon.py`
regenerates the app icons. There is no test runner installed; run a test file
directly with `node`.