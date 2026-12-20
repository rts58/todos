// Tasks push worker.
//
// A small Node service that:
//   - authenticates to PocketBase with a dedicated service account
//   - every day at 07:00 America/New_York counts tasks that are due (the same
//     rule as the Today view) and sends each push subscription a notification
//     carrying the count (so the app badge stays correct overnight)
//   - deletes subscriptions whose push endpoint is dead (404/410)
//   - exposes a manual trigger so you don't have to wait for 07:00:
//       * HTTP:  GET/POST /push-now   (requires the X-Push-Secret header)
//       * CLI:   node index.js --push-now   (one-shot, then exits; no secret)
//
// The HTTP server binds to the LAN only (see compose.yaml) and is NOT exposed
// through the reverse proxy. The app no longer talks to the worker: the VAPID
// public key is embedded in the app's js/config.js, so the worker only needs
// to reach PocketBase (over the compose network) and the push service.
//
// All configuration comes from environment variables (see .env.example).
// Nothing secret is hardcoded.

import { setVapidDetails, sendNotification } from 'web-push';
import http from 'node:http';

// --- configuration (all from the environment) ---

const PB_URL = process.env.PB_URL || 'http://pocketbase:8090';
const PB_USER_EMAIL = process.env.PB_USER_EMAIL || '';
const PB_USER_PASSWORD = process.env.PB_USER_PASSWORD || '';
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || '';
const PORT = Number(process.env.PORT) || 8091;
// Shared secret required on the /push-now HTTP endpoint. The --push-now CLI
// flag bypasses this (it runs locally on the NAS, not over the network).
const PUSH_NOW_SECRET = process.env.PUSH_NOW_SECRET || '';

// The TZ env var (set in compose.yaml) makes Date/Intl use America/New_York,
// so "today" and the 07:00 schedule are computed in the right timezone.
const TZ = process.env.TZ || 'America/New_York';

if (!PB_USER_EMAIL || !PB_USER_PASSWORD) {
  console.error('[push-worker] PB_USER_EMAIL / PB_USER_PASSWORD not set; cannot authenticate to PocketBase.');
}
if (!VAPID_PRIVATE_KEY || !VAPID_SUBJECT) {
  console.error('[push-worker] VAPID_PRIVATE_KEY / VAPID_SUBJECT not set; cannot send pushes.');
}
if (!PUSH_NOW_SECRET) {
  console.error('[push-worker] PUSH_NOW_SECRET not set; the /push-now HTTP endpoint will reject all requests.');
}

// --- date handling (must match the app) ---
//
// PocketBase returns dates like "2026-11-26 00:00:00.000Z". We compare only
// the first 10 characters ("YYYY-MM-DD") against today's date computed in the
// America/New_York timezone. ISO date strings compare correctly with `<`/`<=`
// as plain strings.

function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateOnly(value) {
  return value ? String(value).slice(0, 10) : null;
}

// The Today-view rule: not done, not deleted, and (plan_date <= today OR
// due_date <= today).
function isDueToday(task, today) {
  if (task.deleted || task.done) return false;
  const plan = dateOnly(task.plan_date);
  const due = dateOnly(task.due_date);
  return (plan !== null && plan <= today) || (due !== null && due <= today);
}

// Push-classification rule (distinct from isDueToday above): open tasks split
// into NEW (planned or due exactly today) and CARRIED (strictly earlier and
// not already NEW). The badge count is NEW + CARRIED.
function classifyTask(task, today) {
  if (task.deleted || task.done) return null;
  const plan = dateOnly(task.plan_date);
  const due = dateOnly(task.due_date);
  const isToday = (d) => d !== null && d === today;
  const isPast = (d) => d !== null && d < today;
  if (isToday(plan) || isToday(due)) return 'new';
  if (isPast(plan) || isPast(due)) return 'carried';
  return null;
}

// --- PocketBase API ---

let authToken = null;

async function pbFetch(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(`${PB_URL}/api${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

// Log in to PocketBase and cache the token.
async function login() {
  const res = await fetch(`${PB_URL}/api/collections/users/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: PB_USER_EMAIL, password: PB_USER_PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(`PocketBase login failed (${res.status})`);
  }
  const data = await res.json();
  authToken = data.token;
  return data;
}

// Fetch all tasks (paged). Returns the full list.
async function fetchAllTasks() {
  const items = [];
  let page = 1;
  const perPage = 200;
  for (;;) {
    const res = await pbFetch(`/collections/tasks/records?perPage=${perPage}&page=${page}&sort=position`);
    if (!res.ok) throw new Error(`fetchAllTasks failed (${res.status})`);
    const data = await res.json();
    items.push(...data.items);
    if (data.page >= data.totalPages || page >= 50) break;
    page++;
  }
  return items;
}

// Fetch all push subscriptions (paged).
async function fetchSubscriptions() {
  const items = [];
  let page = 1;
  const perPage = 200;
  for (;;) {
    const res = await pbFetch(`/collections/push_subscriptions/records?perPage=${perPage}&page=${page}`);
    if (!res.ok) throw new Error(`fetchSubscriptions failed (${res.status})`);
    const data = await res.json();
    items.push(...data.items);
    if (data.page >= data.totalPages || page >= 50) break;
    page++;
  }
  return items;
}

// Delete a subscription record by id.
async function deleteSubscription(id) {
  const res = await pbFetch(`/collections/push_subscriptions/records/${id}`, { method: 'DELETE' });
  if (!res.ok) console.error(`[push-worker] failed to delete subscription ${id} (${res.status})`);
}

// --- push ---

// Send the daily push to every subscription. Returns a summary object
// ({ count, title, body, sent, failed, removed }). With dry=true it computes
// the title/body and returns without sending.
async function sendDailyPush({ dry = false } = {}) {
  await login();

  const today = todayStr();
  const tasks = await fetchAllTasks();

  // Split open tasks into NEW (planned or due exactly today) and CARRIED
  // (strictly earlier and not in NEW). Badge count = NEW + CARRIED.
  const newTasks = [];
  const carriedTasks = [];
  for (const t of tasks) {
    const cls = classifyTask(t, today);
    if (cls === 'new') newTasks.push(t);
    else if (cls === 'carried') carriedTasks.push(t);
  }
  const count = newTasks.length + carriedTasks.length;

  // Title: "Today: N new tasks" (singular/plural; "no new task" for zero).
  // The badge count (payload) still carries the total (new + carried).
  const title =
    newTasks.length === 0
      ? 'Today: no new task'
      : newTasks.length === 1
        ? 'Today: 1 new task'
        : `Today: ${newTasks.length} new tasks`;
  // Body: up to 3 NEW titles, then " and X more"; fall back to "Nothing new
  // today"; append " · Y carried over" when there is carry-over.
  let body;
  if (newTasks.length === 0) {
    body = 'Nothing new today';
  } else {
    body = newTasks
      .slice(0, 3)
      .map((t) => t.title)
      .filter(Boolean)
      .join(', ');
    if (newTasks.length > 3) body += ` and ${newTasks.length - 3} more`;
  }
  if (carriedTasks.length > 0) {
    body += ` · ${carriedTasks.length} carried over`;
  }
  const payload = JSON.stringify({ count, title, body });

  const subs = await fetchSubscriptions();
  if (dry) {
    console.log(
      `[push-worker] dry run ${today}: new=${newTasks.length} carried=${carriedTasks.length} subs=${subs.length} (no send)`
    );
    return { count, title, body, sent: 0, failed: 0, removed: 0 };
  }
  if (subs.length === 0) {
    console.log(
      `[push-worker] ${today} new=${newTasks.length} carried=${carriedTasks.length} subs=0 sent=0 failed=0 removed=0 (no subscriptions)`
    );
    return { count, title, body, sent: 0, failed: 0, removed: 0 };
  }

  // Configure web-push with the VAPID keys.
  setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  let sent = 0;
  let failed = 0;
  let removed = 0;

  for (const sub of subs) {
    const subscription = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth },
    };
    try {
      await sendNotification(subscription, payload);
      sent++;
    } catch (err) {
      failed++;
      const status = err.statusCode;
      // 404 (endpoint gone) or 410 (expired) — remove the subscription.
      if (status === 404 || status === 410) {
        await deleteSubscription(sub.id);
        removed++;
        console.log(`[push-worker] removed dead subscription ${sub.id} (${status})`);
      } else {
        console.error(`[push-worker] push to ${sub.id} failed (${status}): ${err.message}`);
      }
    }
  }

  // One line per run: time, NEW/CARRIED counts, subscriptions, sent, failed,
  // removed.
  const stamp = new Date().toISOString();
  console.log(
    `[push-worker] ${stamp} ${today} new=${newTasks.length} carried=${carriedTasks.length} subs=${subs.length} sent=${sent} failed=${failed} removed=${removed}`
  );
  return { count, title, body, sent, failed, removed };
}

// --- manual trigger (HTTP) ---
//
// The server binds to the LAN (HOST, default 0.0.0.0) and is NOT exposed
// through the reverse proxy. /push-now requires the X-Push-Secret header to
// match PUSH_NOW_SECRET; /health is open (used for the compose healthcheck).

const HOST = process.env.HOST || '0.0.0.0';

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);

  // Manual trigger: run the daily push now. Requires the shared secret.
  // ?dry=1 returns the title/body that would be sent without sending.
  if (url.pathname === '/push-now' && (req.method === 'GET' || req.method === 'POST')) {
    const provided = req.headers['x-push-secret'];
    if (!PUSH_NOW_SECRET || provided !== PUSH_NOW_SECRET) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
      return;
    }
    const dry = url.searchParams.get('dry') === '1';
    sendDailyPush({ dry })
      .then((summary) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...summary }));
      })
      .catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
    return;
  }

  // Health check (open; used by the compose healthcheck).
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

// --- scheduling: run at 07:00 America/New_York every day ---
//
// The container's TZ is America/New_York, so we compute the next 07:00 local
// time and schedule a setTimeout for it, then re-arm daily. This avoids
// depending on a cron binary in the image.

function scheduleNextRun() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(7, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1); // already past 07:00 today
  const delay = next.getTime() - now.getTime();
  console.log(`[push-worker] next run at ${next.toISOString()} (in ${Math.round(delay / 60000)} min)`);
  setTimeout(async () => {
    try {
      await sendDailyPush();
    } catch (err) {
      console.error(`[push-worker] scheduled run failed: ${err.message}`);
    }
    scheduleNextRun();
  }, delay);
}

// --- entry point ---

const pushNow = process.argv.includes('--push-now');
// --push-now --dry computes the title/body and prints it without sending.
const pushNowDry = process.argv.includes('--dry');

if (pushNow) {
  // One-shot: send the push now (or dry-run) and exit (for testing / cron).
  sendDailyPush({ dry: pushNowDry })
    .then((summary) => {
      console.log(JSON.stringify(summary));
      process.exit(0);
    })
    .catch((err) => {
      console.error(`[push-worker] --push-now failed: ${err.message}`);
      process.exit(1);
    });
} else {
  server.listen(PORT, HOST, () => {
    console.log(`[push-worker] listening on ${HOST}:${PORT} (TZ=${TZ})`);
  });
  scheduleNextRun();
}

