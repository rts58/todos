# Self-hosting the Tasks server

The app is fully usable with no server at all: tasks live in the browser on each
device. A server is what syncs them between devices, keeps a copy of your data
off the browser, and runs the daily digest and badge notifications.

This page covers running your own server. To change the app's code, see
[DEVELOPMENT.md](DEVELOPMENT.md).

## What a server gives you

- **Sync between devices.** Sign in on each device and the server copies tasks,
  projects and their structure across. Without a server there is no
  device-to-device transfer: a second device starts with an empty list, because
  it has its own browser and its own storage.
- **An off-device copy of your data.** The database lives in `pb_data/` on the
  server, so a lost or replaced phone doesn't take your tasks with it.
- **Daily digest notifications.** A counter of the tasks due today is pushed to
  subscribed devices each morning, and the app badge is set from the same count.
  Devices that stop responding are removed automatically.

## What works without a server

Everything except sync and notifications:

- Creating, editing, completing, repeating and reordering tasks.
- Backup export and import, which move data between browsers.
- The app itself, once it's cached — it opens with the network off.

The status line below the list reads **Local only** while that switch is on,
and the Account row says "Sync is off." There is no session to sync with, so
there is nothing to sign in to: edits stay in the local outbox and go nowhere
until there's a server to send them to.

With a server, turn the switch off in Settings → **Local only** (the second row
of the dialog, above **Account**) and sign in on the row below it.

On a fresh install that has a server declared, the app first asks whether to
sign in or continue locally. **Continue locally** turns on **Local only** and
remembers it, so the app doesn't ask again; you can switch it off later in
Settings. Edits made while Local only is on stay in the outbox and sync once it
is off and you're signed in. If the session later expires, the gear button shows
a ring and the Account row offers the sign-in form again. There is no sign-out:
a device is either syncing or in Local only.

## Requirements

- A machine that runs Docker and Docker Compose (a home server or NAS is fine).
- A way to reach that machine from your devices. For notifications to arrive,
  the server must be reachable over HTTPS on a domain you control — browsers
  refuse to deliver push notifications from plain-HTTP pages.
- Nothing else. The stack is two containers, described by one `compose.yaml`
  in the repo: the PocketBase server (which also serves the app) and the push
  worker (which sends the daily digest).

## Set up the stack

Everything the stack needs sits in one directory on the host:

```
compose.yaml
.env
pb_migrate/        bootstrap scripts, run on start
pb_public/         the client
pb_data/          the database, created on first boot
push-worker/      the digest worker
```

The client source lives in `pc_public/` in this repo; `compose.yaml` mounts it
from a `pb_public/` directory on the host, so copy or sync the client files
there when setting the server up.

`pb_data/` and `pb_migrate/` are bind mounts, so the database and the bootstrap
scripts stay on the host and survive a rebuild.

The quickest way to a server on your own machine, from the repo root:

```
docker compose up -d
```

Then open `http://your-server:8090`. 8090 is simply the port the stock
`compose.yaml` publishes, and it is arbitrary as far as the client is concerned:
it never infers an API address from the URL that served the page, it talks to
whichever address is declared in `pc_public/js/config.local.js` (see
[Point the app at your server](#point-the-app-at-your-server)).
That plain-HTTP address is good for checking that the server works. Browsers only
install an app, run its offline cache, and accept push notifications from an
HTTPS page, so put the server behind HTTPS (a reverse proxy with a certificate)
before relying on it from your phone.

### The two containers

| Container            | Image or source             | Port   |
| ------------------- | --------------------------- | ------ |
| **todo-pb**          | `jasonc/pocketbase:latest`  | `8090` |
| **todo-push-worker** | built from `./push-worker`  | `8091` |

**todo-pb** serves the client out of `pb_public/` and the API out of `/api`.
Two paths on one origin, but the client makes no such assumption: the address is
declared, not inferred from the URL.

**todo-push-worker** sends the digest and removes subscriptions that stop
responding. It reaches PocketBase over the Compose network at
`http://pocketbase:8090`. Its own port is published to a LAN address only, and
`/push-now` on it requires an `X-Push-Secret` header matching `PUSH_NOW_SECRET`;
`/health` is open, and that's what the healthcheck polls.

## Environment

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
| `TZ`                  | both          | Timezone the digest is computed in.                     |

`.env` is git-ignored, so none of this is committed.

## Point the app at your server

The client has no default. An API address is a declared fact, set once per
deployment, and nothing in the app is inferred from the URL that served the
page. With nothing declared — the shipped default — there is no server: the app
is local-only, never asks for a sign-in, and never sends a byte to `/api`.

Declare it in `pc_public/js/config.local.js`, a file that exists only on your
deployment. It is git-ignored, so the address you write stays on your machine and
out of every commit, and `index.html` loads it before any module runs — when it
exists. A deployment without the file simply has no server.

In the usual self-hosted setup, PocketBase serves both the app and the API from
one address. The app's own origin is then the right answer, and it works over
HTTPS and over a plain LAN address alike:

```js
// pc_public/js/config.local.js
window.TASKS_API_BASE = location.origin + '/api';
```

If the app and the API are on different addresses, declare the API's address
instead. The port is part of it:

```js
// pc_public/js/config.local.js
window.TASKS_API_BASE = 'https://tasks.example.com/api';
```

A plain script, not a module: it assigns a global, and `js/config.js` reads
`window.TASKS_API_BASE` first, then its own `SYNC_SERVER_BASE`, which stays
`null` in the tracked copy. An empty or whitespace-only value means "no server"
rather than half-building a URL.

When the two addresses differ, the request is cross-origin. PocketBase allows
cross-origin requests by default, so there is nothing to configure on the server
side. Browsers refuse mixed content, though, so an HTTPS page — such as one
served from GitHub Pages — can only reach a server that is itself on HTTPS. An
`http://` address only works from a page that is also served over plain `http://`.

## Push worker: the digest and the badge

The worker (`push-worker/`) is a small Node service that:

- Authenticates to PocketBase with the app user from `.env`.
- Every day at 07:00 in the container's timezone (`TZ`), counts the tasks that
  are due today — the same rule as the Today view — and sends each push
  subscription a notification carrying the count, so the app badge stays
  correct overnight.
- Deletes subscriptions whose push endpoint is dead (404/410).
- Exposes a manual trigger, so you don't have to wait for 07:00:
  - HTTP: `GET`/`POST /push-now` on port 8091, requiring an `X-Push-Secret`
    header matching `PUSH_NOW_SECRET`.
  - CLI: `node index.js --push-now` from the `push-worker/` directory (one-shot,
    then exits; no secret needed).

The app itself never talks to the worker: the VAPID public key is embedded in
`pc_public/js/config.js`, and the worker only needs to reach PocketBase (over
the Compose network at `http://pocketbase:8090`) and the push service. When a
notification arrives, the service worker shows it and sets the app badge from
the payload count; tapping it opens the Today view.

## Client configuration

The client is configured by two files. `pc_public/js/config.js` is the tracked
one, and exports three values:

| Export              | What it controls                                                |
| ------------------ | -------------------------------------------------------------- |
| `VAPID_PUBLIC_KEY`  | The key a device subscribes with, embedded in the page.        |
| `APP_VERSION`       | The leading half of the version label, `1.0`.                 |
| `SW_CACHE_VERSION`  | The trailing number, and the name of the service worker cache.  |

`pc_public/js/config.local.js` is the other, and the only one that names a
server: it is git-ignored, it exists only on your deployment, and it sets
`window.TASKS_API_BASE`. See [Point the app at your
server](#point-the-app-at-your-server) above.

### VAPID key

Generate the pair once:

```
npx web-push generate-vapid-keys
```

It prints a `publicKey` and a `privateKey`. Paste the public half into
`VAPID_PUBLIC_KEY` in `config.js`; the private half goes into `.env` on the
server as `VAPID_PRIVATE_KEY`. The public key is safe to commit; the private
key is a secret and `.env` is git-ignored.

Embedding the public key in the page, rather than fetching it from the
push-worker, means the browser needs no second endpoint to talk to: a
subscription is a row in the `push_subscriptions` collection, written over the
API base, and the worker reads it from there. The key only has to travel with
that call, so it can be a constant baked into the client.

The Notifications row is feature-gated on it. `canEnableNotifications()` in
`js/push.js` returns false unless there is a `VAPID_PUBLIC_KEY` and a server
declared in `config.js`, and the button is disabled and reads **Unavailable**
with the note "A sync server has to be configured before reminders can be
delivered." The same happens on a browser with no service worker or no
`PushManager`. Nothing else in the app changes; there is simply no way to
subscribe.

## Updating

**The server.** Pull a new image and bring the stack back up:

```
docker compose pull
docker compose up -d
```

If you changed `push-worker/` or `pb_migrate/` locally, rebuild instead:

```
docker compose up -d --build
```

**The client.** The stack serves the client out of the `pb_public/` directory
on the host. Replace its contents with the new version and the app picks it up
on the next launch: on `activate`, the new service worker deletes every cache
whose name no longer matches, and `clients.claim()` puts it in charge of open
tabs.

## Troubleshooting

- **The status line below the list.** It reports what's going on:
  - **Local only** — local-only mode is on, nothing is syncing.
  - **Synced &lt;ago&gt;** — the last successful pass.
  - **Offline** — no route to the server.
  - **Sync problem · last success &lt;ago&gt;** — the server answered, but a
    request failed.
  - A count of unsent writes is appended whenever the outbox isn't empty.
- **The Notifications button reads "Unavailable."** The browser has no service
  worker or no `PushManager`, `VAPID_PUBLIC_KEY` in
  `pc_public/js/config.js` is empty or still a placeholder, or no server is
  declared in `pc_public/js/config.local.js`.
- **A device won't sign in, or the user is missing.** The migration that
  creates the app user runs only once, on the first start when `pb_data/` is
  empty. If you brought the stack up without `PB_USERS_EMAIL` and
  `PB_USERS_PASSWORD` set, create the user by hand in the PocketBase admin UI.
- **Push notifications never arrive.** Check that the worker container is
  running (`docker compose ps`), that `VAPID_PRIVATE_KEY` and `PUSH_NOW_SECRET`
  are set in `.env`, and that the server is reachable over HTTPS from outside
  your network — browsers refuse mixed content, so an HTTPS page can only reach
  a server that is itself on HTTPS.
- **The worker rejects every `/push-now` request.** `PUSH_NOW_SECRET` is not
  set in `.env`.



