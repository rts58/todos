# Tasks

Tasks is a local-first to-do app. The client is plain HTML, CSS and JavaScript
ES modules — no framework, no bundler, no build step — so there is nothing to
compile and nothing to install on your machine beyond a browser. Point it at a
folder of static files and it runs.

Your data lives in the browser's IndexedDB. A server is optional: it only exists
to mirror that data elsewhere, so a second device or a browser reinstall doesn't
lose anything. With no server at all the app is fully usable — it just keeps its
data on the one device.

## Contents

- [Install on your phone](#install-on-your-phone)
- [Using the app](#using-the-app)
- [How it works](#how-it-works)
- [Running your own server](#running-your-own-server)
- [Client configuration](#client-configuration)
- [Updating](#updating)

## Install on your phone

The app is a website you open on your phone and add to your home screen. There
is nothing to download and no app store. It keeps its own window, its own icon,
and it works offline once it has loaded.

### The link

> **[Install on your phone →](https://user.github.io/todos/)**
>
> *The app can also be served from any subpath, not just the web root: the
> manifest's `start_url` and `scope` are `./`, and the service worker resolves
> every URL it precaches or reports against its own registration scope, so the
> same build works at `https://user.github.io/todos/` or anywhere else. See
> [Running your own server](#running-your-own-server) for the options.*

### Requirements

A browser with ES modules, IndexedDB and a service worker — any current Chrome,
Edge, Firefox or Safari. On Android the install link only appears in a Chromium
browser.

### Add it to your home screen

**iPhone / iPad**

1. Open the link above in **Safari**.
2. Tap the **Share** button — the square with an arrow coming out of it.
3. Scroll down and tap **Add to Home Screen**.
4. Tap **Add**.

**Android**

1. Open the link in **Chrome**.
2. Tap **⋮** → *Install app*, or *Add to Home screen* if Chrome doesn't
   offer to install it.

The icon, the name and the standalone window come from the manifest, so the
entry on your home screen looks like a native app rather than a link.

### Installing changes nothing about where your data lives

The data is stored in the browser on that device, against the origin that
served it. Installing it does not move it and does not make it sync between
devices — that is what the optional server is for.

### Moving your data: export and import

Installing the app copies nothing. Your data lives in the browser's storage on
that one device, and the browser can throw it away — clearing website data, or
removing the app, takes the tasks with it. An exported file is the only way to
get the data back out.

**To export**, open ⚙️ → **Backup** → **Export**. The app downloads one JSON
file, `tasks-backup-2026-12-20.json`, named with the date, and tells you how
many records it wrote.

Keep the file somewhere it will outlive the phone. Your cloud file storage and
your computer are both more likely to still exist than a phone that gets lost,
replaced or handed on.

**To import**, on the device you want the data on, open the same link and go
to ⚙️ → **Backup** → **Import**, then pick the file.

Importing replaces everything in that browser — it is a restore, not a merge.
The existing tasks and projects are deleted first, then the file is written,
and the app reloads with the imported data.

The file holds your tasks, projects and their structure. It deliberately holds
no credentials, so importing on a fresh device starts a clean session.

### A second device

There is no device-to-device transfer. A second device starts with an empty
list, because it has its own browser and its own storage. Either import the
same file on it, or point both devices at the same server and sign in, and
the server copies the data across.

### Install it on a computer

The same PWA installs on a desktop and keeps its own window:

- **Chrome / Edge** — the install icon in the address bar, or ⋮ → *Install
  page*/*Install app*.
- **Safari on macOS** — *File* → *Add to Dock…*.

### What works without a server

Everything except sync and notifications:

- Creating, editing, completing, repeating and reordering tasks.
- Backup export and import, which move data between browsers.
- The app itself, once it's cached — it opens with the network off.

The status line below the list reads **Local only** while that switch is on,
and the Account row says "Sync is off." There is no session to sync with, so
there is nothing to sign in to: edits stay in the local outbox and go nowhere
until there's a server to send them to.

With a server, turn the switch off in ⚙️ → **Local only** (the second row of the
dialog, above **Account**) and sign in on the row below it.

### Point it at a server

The client assumes its API lives at `${location.origin}/api`, which is right
when PocketBase is serving the page. To use a server elsewhere — or a server on
another port of the same machine — set the address before the modules load.
There's a stub for exactly that near the end of `pc_public/index.html`:

```html
<script>
  if (location.port !== '8090') {
    // window.TASKS_API_BASE = 'http://YOUR_NAS_IP:8090/api';
  }
</script>
```

Uncomment the assignment and put in your server's address. The guard is there
because on port 8090 the origin is already correct.

That request is cross-origin when the two don't share an origin, and PocketBase
allows cross-origin requests by default, so there is nothing to configure on the
server side. Browsers refuse mixed content, though, so an HTTPS page — such as
one served from GitHub Pages — can only reach a server that is itself on HTTPS.

See [Client configuration](#client-configuration) for the rest.

To run the server itself, see [Running your own server](#running-your-own-server).

## Using the app

### Views

Five views, switched from the tab bar:

| View          | Shows                                                                |
| ------------- | -------------------------------------------------------------------- |
| **Inbox**     | Open tasks with no project and no date.                            |
| **Today**     | Open tasks that are due or planned for today, or earlier.           |
| **Upcoming**  | Tasks with a future due or plan date, grouped by date.              |
| **Projects**  | Every project, with a count of its open tasks.                     |
| **Completed** | Tasks completed in the last 14 days, most recent first.             |

### Adding tasks

One field in the top bar does the adding, and what it creates depends on where
you are:

- On the **Projects** view with no project open, it creates a **project**.
- On **Inbox**, **Today**, or an open project, it creates a **task** there
  (on the Today view the task is also planned for today).
- On **Upcoming**, it opens the editor first so you can give the task a date.

### Editing tasks

Tapping a row opens the editor: title, notes, a **start date**, a **due date**,
a **Today** checkbox, **repeat**, and **project**, plus **Delete**,
**Duplicate** and **Save**.

- The start date and the Today checkbox both feed the task's *plan date*. If
  both are set, the checkbox wins.
- Each row also has a ☀ button that plans the task for today (or unplanned it),
  and fills in while the task is planned.
- Press and hold a row (500 ms) for an action sheet with **Edit** and
  **Delete** (Delete is styled as destructive).

### Repeating tasks

Repeat is **Never**, **Days**, **Weeks** or **Months**, with an "Every" count,
plus an **On a fixed schedule** toggle:

- **Unticked (completion)** — the next occurrence is dated from the day you
  completed the task.
- **Ticked (schedule)** — the next occurrence is the next step of the cadence
  after the anchor (the task's due date, else its plan date, else today).
  Monthly repeats target a specific day of the month, clamped to the last day
  of shorter months.

Completing a repeating task creates its successor with a deterministic id, so
completing the same task twice — or a copy arriving from another device — never
produces a second copy.

### Projects

A project is just a name plus an ordering. Rename or delete it from the
press-and-hold sheet on its row; delete keeps the tasks and moves them to the
Inbox. Drag a row by the ⋮⋮ handle on its right edge to reorder — the handle
sits there to stay clear of Safari's back-swipe gesture. Reordering is only
available where order is meaningful: the Today view and an open project. A new
order syncs immediately instead of waiting for the next sync pass.

### Keyboard shortcuts

Ignored while you're typing in a field:

| Key       | Action                                    |
| --------- | ----------------------------------------- |
| `n`       | Focus the quick-add field.               |
| `1` – `5` | Jump to the view at that position.       |
| `t`       | Plan or unplan the focused task for today. |

### Notifications

A daily digest runs on the server at 07:00 in the container's timezone. It
counts the tasks that are due today and sends one notification per subscribed
device. Subscriptions that stop responding are removed automatically.

### Settings

The ⚙️ button in the top bar opens a dialog with four rows:

- **Notifications** — enable or disable the daily digest.
- **Local only** — stop syncing with the server.
- **Account** — the current session on one line, with the sign-in form right
  underneath it.
- **Backup** — download a snapshot, or restore one.

### Backup

Export writes one JSON document — `{ app: "tasks", version: 1, exported_at,
tasks, projects }` — and reports how many records it wrote. Import replaces the
local database entirely and empties the outbox, so the next sync pass pushes
everything back up. The snapshot holds your data only: the auth token and the
sync cursors are deliberately left out, so importing on a fresh device starts a
clean session.

## How it works

### Local-first storage

The UI never waits on the network. Reads and writes go to IndexedDB, which holds
the `tasks` and `projects` records, a `meta` store for sync cursors, and an
`outbox` of writes that haven't reached the server yet. Every screen renders
from that local state, which is what keeps typing, checking and reordering
instant.

### Sync

When you're signed in, the client pushes the outbox oldest record first, then
pulls everything the server has changed since the last pass and merges it into
IndexedDB. Each record carries a `client_updated` timestamp and the newer one
wins per record. Timestamps always come from the server, never from the device
clock, so two devices agree on what changed last.

A sync pass runs every 60 seconds while the tab is visible, and again the moment
the tab regains focus. A reorder pushes immediately rather than waiting for the
timer.

### Offline and status

The app doesn't need the network to be usable. If the server can't be reached,
requests time out after 8 seconds and edits queue in the outbox; they go out on
the next pass. The status line below the list reports what's going on:

- **Local only** — local-only mode is on, nothing is syncing.
- **Synced &lt;ago&gt;** — the last successful pass.
- **Offline** — no route to the server.
- **Sync problem · last success &lt;ago&gt;** — the server answered, but a
  request failed.
- A count of unsent writes is appended whenever the outbox isn't empty.

### Local only

The **Local only** switch stops syncing with the server and leaves the stored
session in place — there is no sign-out on the Account row, and Local only is
how you keep working on one device without a server.

### Install and caching

The app installs as a standalone PWA (a manifest, plus 192px and 512px icons,
and an apple-touch-icon). A service worker caches the app shell; its cache name
is derived from `SW_CACHE_VERSION`, which is why that value has to be bumped
with every release.

### Version

The Inbox view carries a version line — `Tasks v<APP_VERSION>.<SW_CACHE_VERSION>`
— so you can tell at a glance which build a device is running.

## Running your own server

Everything above works with no server at all. This section is for when you want
one: a server is what syncs the app between your devices, keeps a copy of your
data off your browser, and runs the daily digest.

Two containers on one Docker host, both described by `compose.yaml`: the
PocketBase server, which also serves the app, and the push worker, which sends
the daily digest.

The quickest way to a server on your own machine is that same `compose.yaml`:
`docker compose up -d`, then open <http://localhost:8090>. The port is
arbitrary — the client talks to `/api` on whichever origin served the page —
but 8090 is the one the stock `compose.yaml` publishes.

### Layout

Everything the stack needs sits in one directory on the host:

```
compose.yaml
.env
pb_migrate/        bootstrap scripts, run on start
pb_public/         the client
pb_data/          the database, created on first boot
push-worker/      the digest worker
```

`pb_data/` and `pb_migrate/` are bind mounts, so the database and the bootstrap
scripts stay on the host and survive a rebuild.

### The two containers

| Container            | Image or source             | Port   |
| ------------------- | --------------------------- | ------ |
| **todo-pb**          | `jasonc/pocketbase:latest`  | `8090` |
| **todo-push-worker** | built from `./push-worker`  | `8091` |

**todo-pb** serves the client out of `pb_public/` and the API out of `/api`, so
the app and its server share one origin.

**todo-push-worker** sends the digest and removes subscriptions that stop
responding. It reaches PocketBase over the Compose network at
`http://pocketbase:8090`. Its own port is published to a LAN address only, and
`/push-now` on it requires an `X-Push-Secret` header matching `PUSH_NOW_SECRET`;
`/health` is open, and that's what the healthcheck polls.

### Environment

Both containers read a single `.env` file next to `compose.yaml`. The migration
uses it to create the app user; the worker uses it to sign in.

**Set the email and password before the first `docker compose up -d`.** The
migration that creates the app user runs only once, on the first start when
`pb_data/` is empty. If you bring the stack up without these values, no user is
created and the migration never runs again — a user added later has to be
created by hand in the PocketBase admin UI.

| Key                  | Used by       | What it is                                             |
| -------------------- | ------------- | --------------------------------------------------------- |
| `PB_USERS_EMAIL`      | the migration | Email for the single app user it creates.               |
| `PB_USERS_PASSWORD`   | the migration | Password for that user.                                |
| `PB_USER_EMAIL`       | the worker    | The account the worker signs in with.                   |
| `PB_USER_PASSWORD`    | the worker    | That account's password.                               |
| `VAPID_PUBLIC_KEY`    | the worker    | `publicKey` from the key pair below.                    |
| `VAPID_PRIVATE_KEY`   | the worker    | `privateKey` from the key pair below.                   |
| `VAPID_SUBJECT`       | the worker    | Contact the push service can reach — a URL or an email.  |
| `PUSH_NOW_SECRET`     | the worker    | Shared secret for the `/push-now` endpoint.              |
| `PB_URL`              | the worker    | PocketBase base URL, default `http://pocketbase:8090`.   |
| `PORT`                | the worker    | Listen port, default `8091`.                           |
| `HOST`                | the worker    | Bind address, default `0.0.0.0`.                       |
| `TZ`                  | both          | Timezone the digest is computed in, America/New_York.    |

`.env` is git-ignored, so none of this is committed.

## Client configuration

The client is configured by one file, `pc_public/js/config.js`. It exports three
values:

| Export              | What it controls                                                 |
| ------------------ | -------------------------------------------------------------- |
| `VAPID_PUBLIC_KEY`  | The key a device subscribes with, embedded in the page.        |
| `APP_VERSION`       | The leading half of the version label, `1.0`.                 |
| `SW_CACHE_VERSION`  | The trailing number, and the name of the service worker cache.  |

### VAPID key

Generate the pair once:

```
npx web-push generate-vapid-keys
```

It prints a `publicKey` and a `privateKey`. Paste the public half into
`VAPID_PUBLIC_KEY` in `config.js`; the private half goes into `.env` on the
server as `VAPID_PRIVATE_KEY`.

Embedding the public key in the page, rather than fetching it from the
push-worker, avoids depending on a same-origin endpoint on the worker. A reverse
proxy routes by hostname and port, not by path, so the worker cannot be served
from the app's origin.

The Notifications button is feature-gated on it: `hasVapidKey()` in `js/push.js`
returns false for an empty or still-placeholder key, and the button is disabled
and reads **Unavailable** with the note "This device can't receive
notifications." The same happens on a browser with no service worker or no
`PushManager`. Nothing else in the app changes; there is simply no way to
subscribe.

### API address

`js/sync.js` and `js/push.js` both talk to `${location.origin}/api`, unless
`window.TASKS_API_BASE` is set before they load. An inline script near the end
of `index.html` exists for that, and its assignment is commented out:

```html
<script>
  if (location.port !== '8090') {
    // window.TASKS_API_BASE = 'http://YOUR_NAS_IP:8090/api';
  }
</script>
```

The guard is the point: served by PocketBase itself on port 8090, the origin is
already correct and the line is skipped. Uncomment it, with your server's
address, only to serve the client from a plain static server on another port.

## Updating

A release is two edits and one command.

**Bump the version.** Raise `SW_CACHE_VERSION` in `pc_public/js/config.js`. That
single number drives both the name of the service worker cache and the last part
of the label in the footer, which reads e.g. `Tasks v1.0.53`. `APP_VERSION` is
the leading part and rarely changes.

**Bump the marker comment.** The header of `pc_public/sw.js` carries a bare
`// v53` line. Change it on every release so the bytes of the script change —
otherwise the browser sees an identical `sw.js` and keeps the old registration.

**Redeploy.** Run `./deploy.sh` from the repo root, or `./deploy.sh --dry-run`
first to see what would move. It rsyncs `pc_public/` to
`/Volumes/docker/todo-pb/pb_public/` and `push-worker/` to
`/Volumes/docker/todo-pb/push-worker/`, both with `--delete`, so files you
remove locally disappear on the server too. `.env` and `node_modules` are
excluded, so the server's keys and the worker's dependencies survive the
redeploy.

The new code is live on the next launch of the app. On `activate`, the new
worker deletes every cache whose name no longer matches, and `clients.claim()`
puts it in charge of open tabs.
