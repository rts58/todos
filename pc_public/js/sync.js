// Sync engine: outbox push, pull, and last-write-wins merge.
//
// All UI reads/writes go to IndexedDB first (see storage.js). This module
// keeps the local database in sync with the PocketBase server:
//   1. push outbox entries in order (oldest first)
//   2. pull records changed since the last sync (PocketBase `updated` filter)
//   3. merge into IndexedDB, last write wins per record (client_updated)
//
// The server is the source of truth when there is one; the app must stay fully
// usable when it is unreachable (fail silently, show the offline dot).
//
// Local-only mode (see setLocalOnly below) turns the server off entirely:
// nothing is pushed or pulled and the status line shows "Local only" instead
// of a sync result. It is the DEFAULT when no server has been declared, so a
// device on a static host has no sign-in to complete and never sends a request
// to a server that isn't there.

import {
  getAllTasks, getAllProjects, putTask, putProject, deleteTask, deleteProject,
  getOutbox, addToOutbox, removeOutbox,
  getMeta, setMeta,
} from './storage.js';
import { getApiBase } from './config.js';

const TOKEN_KEY = 'token';
const EMAIL_KEY = 'email';
const LAST_SYNC_KEY = 'lastSync';
const LAST_SUCCESS_KEY = 'lastSyncSuccess';
const LOCAL_ONLY_KEY = 'syncLocalOnly';
const SYNC_INTERVAL_MS = 60 * 1000;
// Every request to the server is aborted after this many ms so a hung
// connection (the phone resolving the server name to a public IP) fails fast
// instead of hanging. A timeout counts as offline.
const FETCH_TIMEOUT_MS = 8000;

// The URL of the declared server, or a throw when none has been declared.
//
// There is no same-origin default: on a static host, inferring an API from the
// page's own URL is how a build ends up asking for a sign-in against a server
// that isn't there. Callers never build a URL from a possibly-null base — an
// undeclared server means no network at all, rather than a request that
// silently fails against the static host.
function apiBase() {
  const base = getApiBase();
  if (!base) {
    throw new Error('No sync server is configured, so there is nothing to sync with.');
  }
  return base;
}

let syncing = false;
let serverOnline = null; // null = unknown, true/false = last check
// True once the server has told us the stored token is no longer valid: an
// auth-refresh or a push answered 401/403, and both of those paths have already
// dropped the token and the email from META. The flag itself only lasts for this
// page load — a reload starts over from "no token" — while sync() skips push and
// pull but keeps queueing edits in the outbox, so signing in again is all it
// takes to resume syncing.
let signedOut = false;
// Last sync outcome, for the status line at the end of the list:
//   { ok: true,  at: <ms> }  – last successful sync
//   { ok: false, at: <ms> }  – last sync failed for a non-auth reason
//   null                     – no sync has completed yet
let syncStatus = null;
// Local-only (no-server) mode. When on, sync() is a no-op: every edit stays
// in the local database and the outbox, and nothing is ever sent to or pulled
// from a server. The flag is persisted in META so it survives a reload.
//
// A deployment that declares no server has nothing to sync with, so it is
// local-only by default and the persisted flag is irrelevant there — an unset
// flag can never mean "go find a server".
let localOnly = !getApiBase();

// --- fetch with timeout ---

// Every request to the server goes through here. An AbortController aborts the
// fetch after FETCH_TIMEOUT_MS so a hung connection fails fast (as a TypeError)
// instead of blocking forever. Callers treat a thrown error as "offline".
async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// --- auth ---

export async function getToken() {
  return getMeta(TOKEN_KEY);
}

export async function getUserEmail() {
  return getMeta(EMAIL_KEY);
}

export async function login(email, password) {
  // Throws when no server is declared: there is nothing to sign in to, and the
  // Settings row that called this is hidden in that case.
  const res = await fetchWithTimeout(`${apiBase()}/collections/users/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: email, password }),
  });
  if (!res.ok) {
    throw new Error(res.status === 400 ? 'Wrong email or password.' : 'Could not reach the server.');
  }
  const data = await res.json();
  await setMeta(TOKEN_KEY, data.token);
  await setMeta(EMAIL_KEY, email); // remember the identity for the Settings note
  setSignedOut(false); // a fresh token means we're signed in again
  return data;
}

async function authHeaders() {
  const token = await getToken();
  return {
    Authorization: `Bearer ${token ?? ''}`,
    'Content-Type': 'application/json',
  };
}

// Ask PocketBase to refresh the current session. This is the reliable way to
// detect an expired token: PocketBase returns 404 for a PATCH and 400 for the
// fallback POST when the token is expired (never 401), so the push path alone
// can't tell the difference between "record doesn't exist" and "token expired".
// auth-refresh, however, returns 200 for a still-valid token and 401/403 for an
// expired/invalid one, so it disambiguates cleanly.
//
// Returns:
//   'ok'     – token valid (a 200 also extends the session; the new token is
//              stored, so the session is kept alive on every sync)
//   'invalid'– token expired/invalid (401/403/400); the token and the stored
//              email are cleared and the no-session flag (`signedOut`) is set.
//              Local data and the outbox are untouched.
//   'offline'– network error or timeout; treated as offline, nothing changes.
async function authRefresh() {
  const token = await getToken();
  if (!token) return 'ok'; // no token: local-only mode, nothing to refresh
  let res;
  try {
    res = await fetchWithTimeout(`${apiBase()}/collections/users/auth-refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    return 'offline'; // hung connection / timeout / no network
  }
  if (res.status === 200) {
    const data = await res.json().catch(() => null);
    if (data?.token) await setMeta(TOKEN_KEY, data.token); // extend the session
    return 'ok';
  }
  if (res.status === 401 || res.status === 403 || res.status === 400) {
    await setMeta(TOKEN_KEY, null); // token invalid; force re-login
    await setMeta(EMAIL_KEY, null); // drop the stale identity with it
    setSignedOut(true);
    return 'invalid';
  }
  // Any other status (5xx, 404, …): the server is reachable but the refresh
  // didn't succeed. Don't end the session here — keep the token and let the
  // normal push/pull path report the failure.
  return 'ok';
}

function setSignedOut(value) {
  if (signedOut === value) return;
  signedOut = value;
  window.dispatchEvent(new CustomEvent('sync-signedout', { detail: { signedOut: value } }));
}

// Update the status line at the end of the list. `ok` is true for a successful
// sync, false for a non-auth failure. `offline` is true when the failure is a
// network problem (no route to the server) rather than a server-side error —
// the status line shows "Offline" instead of "Sync problem" in that case.
// An invalid token is not a sync "problem" and not "Offline": it means there is no
// session, which the Account row reports, so callers don't pass it here.
function setSyncStatus(ok, offline = false) {
  syncStatus = { ok, offline, at: Date.now() };
  if (ok) {
    // Persist the last success so the "last success 3h ago" label survives a
    // reload. A failure is not persisted: after a reload we don't know whether
    // the pre-reload sync succeeded, so we show nothing rather than a stale
    // "problem" message.
    setMeta(LAST_SUCCESS_KEY, Date.now());
  }
  window.dispatchEvent(new CustomEvent('sync-status', { detail: { ...syncStatus } }));
}

export function getSyncStatus() {
  return syncStatus;
}

export function isSignedOut() {
  return signedOut;
}

// --- local-only mode ---

// True while local-only (no-server) mode is on.
export function getLocalOnly() {
  return localOnly;
}

// Read the persisted flag and return the mode it resolves to.
//
// The module-level flag is initialised from config.js alone, so until this runs
// it cannot see a flag the user set in an earlier session. Anything that has to
// know the real mode before the first sync — the boot path, which decides
// whether there is anything to gate at all — resolves it here rather than
// reading the module flag, which would still be its initial value.
export async function initSyncMode() {
  localOnly = !getApiBase() || (await getMeta(LOCAL_ONLY_KEY)) === '1';
  return localOnly;
}

// Turn local-only mode on or off. Nothing is started or stopped: the triggers
// below keep firing either way, and sync() simply returns early while the mode
// is on, so edits pile up in the outbox instead of reaching the server. The
// flag is persisted in META, and the status line leads with "Local only" while
// it is set. Turning the mode off resumes on the next trigger (tick, focus,
// visibility change, or coming back online).
//
// Turning the mode OFF is only meaningful when a server has been declared: with
// no server there is nothing to switch back to, so the call is refused and the
// mode stays on rather than leaving the app pointed at a URL that was never
// configured.
export async function setLocalOnly(value) {
  if (!getApiBase()) {
    // No server declared, so there is nothing to switch the mode off for. The
    // mode is already on and stays on, rather than leaving the app pointed at a
    // URL that was never configured.
    return;
  }
  localOnly = !!value;
  await setMeta(LOCAL_ONLY_KEY, localOnly ? '1' : null);
  if (localOnly) {
    syncStatus = null; // hide any stale "last success" label
  }
  window.dispatchEvent(new CustomEvent('sync-mode', { detail: { localOnly } }));
  window.dispatchEvent(new CustomEvent('sync-status', { detail: { ...syncStatus } }));
}

// --- outbox ---

// Queue a local change for the next sync. Called by app.js after every
// local write. The entry id matches the record id so repeated edits to the
// same record collapse into one outbox entry (latest wins).
export async function queueChange(collection, record) {
  await addToOutbox({
    id: record.id,
    collection,
    record,
    queued_at: Date.now(),
  });
}

// --- sync ---

// Full sync: push, then pull. Safe to call concurrently; a second call
// while one is in flight is a no-op.
export async function sync() {
  if (syncing) return;
  if (localOnly) return; // no server: edits stay in the local outbox
  if (!navigator.onLine) {
    setOnlineState(false);
    return;
  }
  syncing = true;
  try {
    // 0. Refresh the session first. This is what makes an expired token visible:
    // PocketBase answers auth-refresh with 401/403 for an expired token (unlike
    // the 404/400 the push path sees), so we drop the dead token and ask for a
    // fresh sign-in instead of failing silently forever. A 200 extends the
    // session.
    const refresh = await authRefresh();
    if (refresh === 'invalid') {
      // The stored token is dead and authRefresh() has already dropped it from
      // META, so there is no session to sync with: skip push and pull for this
      // round. Edits keep queueing in the outbox (queueChange is unaffected) and
      // nothing local is deleted, so the Account row can offer a sign-in and the
      // next successful login resumes syncing on its own.
      return;
    }
    // 'offline' (network error/timeout) or 'ok': continue as usual.

    const token = await getToken();
    if (!token) return; // not logged in; local-only mode

    // 1. Push outbox in order.
    const entries = (await getOutbox()).sort((a, b) => a.queued_at - b.queued_at);
    const pushed = []; // { id, queued_at }
    let authFailed = false;
    for (const entry of entries) {
      const result = await pushEntry(entry);
      if (result === 'ok') {
        pushed.push({ id: entry.id, queued_at: entry.queued_at });
      } else if (result === 'auth') {
        // A push hit 401/403 (or a PATCH 404 followed by a POST 400/401/403):
        // the token is invalid. Stop the push loop and run the auth-refresh
        // check (step 1) instead of retrying the same entries forever.
        authFailed = true;
        break;
      }
      // 'error': keep the entry in the outbox but don't block the rest
      // of the queue; it will be retried on the next sync.
    }
    if (authFailed) {
      const refresh = await authRefresh();
      if (refresh === 'invalid') return; // no session; skip pull, keep outbox
      // Refresh succeeded (token was actually valid — e.g. a transient 403):
      // continue to the pull below.
    }
    // Remove pushed entries, but only if the outbox still holds the same
    // entry (same queued_at). If the user edited the record during the sync,
    // a newer outbox entry exists; leave it so it's pushed next time.
    if (pushed.length) {
      const current = new Map((await getOutbox()).map((e) => [e.id, e]));
      const stale = pushed.filter((p) => {
        const e = current.get(p.id);
        return e && e.queued_at === p.queued_at;
      }).map((p) => p.id);
      if (stale.length) await removeOutbox(stale);
    }

    // 2. Pull records changed since the last sync.
    // The cursor is the largest `updated` value returned by the server,
    // stored exactly as the server returned it (space-separated, e.g.
    // "2026-11-25 15:35:13.074Z"). Never derived from the device clock.
    const cursor = (await getMeta(LAST_SYNC_KEY)) || '1970-01-01 00:00:00.000Z';
    const [tasks, projects] = await Promise.all([
      pullCollection('tasks', cursor),
      pullCollection('projects', cursor),
    ]);
    if (!tasks.ok || !projects.ok) {
      // A pull failed for a non-auth reason (a 401/403 here would have been
      // caught by the auth-refresh at the top of sync). Record the failure so
      // the status line can show "Sync problem · last success …".
      //
      // pullCollection reports the HTTP status of the failed request (0 =
      // network failure — fetch threw, no route to the server; otherwise the
      // HTTP code). A dead network reads as "Offline" to the user; a real
      // HTTP error (5xx) is a genuine "Sync problem".
      const offline =
        (!tasks.ok && tasks.status === 0) ||
        (!projects.ok && projects.status === 0);
      setSyncStatus(false, offline);
      return;
    }
    const mergedCount =
      (await mergeTasks(tasks.items)) +
      (await mergeProjects(projects.items));

    // 3. Advance the cursor only if BOTH pulls succeeded. If either failed,
    // keep the old cursor so the next sync re-pulls from the same point.
    const allPulled = [...tasks.items, ...projects.items];
    if (allPulled.length) {
      const maxUpdated = allPulled.reduce(
        (max, r) => (r.updated > max ? r.updated : max),
        cursor
      );
      await setMeta(LAST_SYNC_KEY, maxUpdated);
    }
    console.log(
      `[sync] cursor=${cursor} pulled=${tasks.items.length + projects.items.length} ` +
      `(tasks=${tasks.items.length} projects=${projects.items.length} merged=${mergedCount})`
    );
    if (mergedCount > 0) {
      window.dispatchEvent(new CustomEvent('sync-merged'));
    }
    setOnlineState(true);
    setSyncStatus(true); // push + pull both succeeded
  } catch {
    setOnlineState(false); // network failure; fail silently
    // A thrown exception here is a network failure (fetch rejected / the 8 s
    // timeout fired) — the server never answered. Report it as "Offline", not
    // "Sync problem": to the user, "no route to the server" is the same thing.
    setSyncStatus(false, true);
  } finally {
    syncing = false;
  }
}

// Push one outbox entry as an idempotent upsert. Returns:
//   'ok'    – saved successfully (caller removes the entry from the outbox)
//   'auth'  – 401, token expired (caller stops the queue; retry after re-login)
//   'error' – other failure (caller keeps the entry but continues the queue)
//
// PocketBase updates records with PATCH (PUT is not supported). A record
// created offline (client-generated id) does not exist on the server yet, so
// it must be created with POST, not PATCH.
//
// We do NOT rely on "PATCH returns 404, then retry as POST": that is racy. If
// the record is created on the server (by this device's earlier push, or by
// another device) and then pulled back into IndexedDB, the local copy gains
// the server's `updated` timestamp. A later push of the still-pending outbox
// entry would then PATCH a record that exists, and PocketBase's PATCH is a
// full-record replace — it would clobber the server's `id` with the
// client-generated one, failing with "no rows in result set" and orphaning
// the record. This is exactly what breaks a multi-date duplicate (each copy
// has a different due_date, so a different `updated`, so it gets pulled back).
//
// Instead we check whether the record exists first and pick POST or PATCH
// explicitly, so the push is idempotent no matter how many times it runs.
async function pushEntry(entry) {
  const headers = await authHeaders();
  // Send date fields as date-only "YYYY-MM-DD" (or "") so the server stores
  // a clean date. The server returns them as full timestamps on pull; the
  // merge step normalizes them back.
  if (entry.collection === 'tasks') {
    entry.record.due_date = dateOnly(entry.record.due_date);
    entry.record.plan_date = dateOnly(entry.record.plan_date);
    // Repeat fields: an older record may lack them; send 0/""/null so the
    // server stores an explicit "no repeat" rather than an absent field.
    entry.record.repeat_every = entry.record.repeat_every ?? 0;
    entry.record.repeat_unit = entry.record.repeat_unit ?? '';
    entry.record.repeat_mode = entry.record.repeat_mode ?? '';
    entry.record.repeat_anchor_day = entry.record.repeat_anchor_day ?? null;
  }
  const exists = await recordExists(entry.collection, entry.record.id, headers);
  if (exists === null) {
    // The existence check itself failed (network). Treat as an error so the
    // entry stays queued and is retried on the next sync.
    return 'error';
  }
  let res;
  let patchStatus = null; // the PATCH status, when we tried a PATCH
  if (exists) {
    res = await fetchWithTimeout(`${apiBase()}/collections/${entry.collection}/records/${entry.record.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(entry.record),
    });
    patchStatus = res.status;
    // PocketBase answers a PATCH on a record that doesn't exist with 404. An
    // expired token ALSO produces a 404 here, so a 404 is ambiguous: fall
    // through to a POST and let the POST status disambiguate (see below).
    if (res.status === 404) {
      res = await fetchWithTimeout(`${apiBase()}/collections/${entry.collection}/records`, {
        method: 'POST',
        headers,
        body: JSON.stringify(entry.record),
      });
    }
  } else {
    res = await fetchWithTimeout(`${apiBase()}/collections/${entry.collection}/records`, {
      method: 'POST',
      headers,
      body: JSON.stringify(entry.record),
    });
  }
  if (res.status === 401 || res.status === 403) {
    await setMeta(TOKEN_KEY, null); // token expired; force re-login
    return 'auth';
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error(`[sync] push ${entry.collection}/${entry.record.id} failed (${res.status}):`, body);
    // The real bug: with an expired token PocketBase returns 404 for the PATCH
    // and 400 for the fallback POST (never 401), so the push fails silently
    // forever. A POST 400 that follows a PATCH 404 is the signature of an
    // expired token, so treat it as an auth problem (stop the loop; the caller
    // runs the auth-refresh check) instead of deleting the local record.
    if (res.status === 400 && patchStatus === 404) {
      return 'auth';
    }
    if (res.status === 400) {
      // The server rejected the record outright (e.g. a client-generated id the
      // server's schema won't accept, or an invalid field value). Retrying this
      // entry forever would keep logging errors every sync. The record doesn't
      // exist on the server, so delete the local copy to clean up the ghost —
      // it's a locally-created record the user never saw, so this is safe.
      if (entry.collection === 'tasks') await deleteTask(entry.record.id);
      else if (entry.collection === 'projects') await deleteProject(entry.record.id);
      return 'ok';
    }
    return 'error';
  }
  // The server assigns its own `updated` timestamp; keep the local copy
  // consistent with what the server now holds.
  const server = await res.json();
  entry.record.updated = server.updated;
  return 'ok';
}

// Does a record with this id exist on the server? Returns true/false, or null
// if the check request failed (network) so the caller can keep the entry
// queued. A 404 means "does not exist".
async function recordExists(collection, id, headers) {
  const res = await fetchWithTimeout(
    `${apiBase()}/collections/${collection}/records/${id}?perPage=1`,
    { headers }
  );
  if (res.status === 404) return false;
  if (!res.ok) return null;
  return true;
}

// Pull records changed since `cursor` (a server-formatted `updated` string).
// Uses `>=` so records with the same timestamp as the cursor aren't missed;
// the merge step skips records already identical locally. Pages through
// results with perPage=200, sorted by `updated`, until all pages are fetched.
// Capped at 50 pages (10 000 records) as a safety net.
//
// Returns { ok, status, items }:
//   ok     — true when every page was fetched successfully
//   status — 0 for a network failure (fetch threw / timeout), otherwise the
//            HTTP status of the failed request. The caller uses this to tell
//            "Offline" (status 0) apart from a genuine "Sync problem" (5xx).
//   items  — the pulled records (empty on failure)
async function pullCollection(collection, cursor) {
  const headers = await authHeaders();
  const items = [];
  let page = 1;
  const MAX_PAGES = 50;
  for (;;) {
    let res;
    try {
      res = await fetchWithTimeout(
        `${apiBase()}/collections/${collection}/records?filter=${encodeURIComponent(`updated >= "${cursor}"`)}&sort=updated&perPage=200&page=${page}`,
        { headers }
      );
    } catch {
      // fetch rejected (no route to the server) or the 8 s timeout fired.
      return { ok: false, status: 0, items };
    }
    if (!res.ok) return { ok: false, status: res.status, items };
    const data = await res.json();
    items.push(...data.items);
    if (data.page >= data.totalPages || page >= MAX_PAGES) break;
    page++;
  }
  return { ok: true, status: 200, items };
}

// PocketBase returns date fields as full timestamps ("2026-11-26 00:00:00.000Z")
// while the app stores date-only "YYYY-MM-DD". Normalize a date field to the
// first 10 chars (or "" if empty) so the local copy matches the app's format.
function dateOnly(value) {
  return value ? String(value).slice(0, 10) : '';
}

// Merge pulled records into IndexedDB. A pulled record replaces the local
// copy unless the local one has an unsent outbox entry with a newer
// client_updated (pending local edit wins). Records already identical
// locally are skipped to avoid redundant writes. Returns the number of
// records actually written.
async function mergeTasks(serverTasks) {
  const local = new Map((await getAllTasks()).map((t) => [t.id, t]));
  const outbox = new Map((await getOutbox()).map((e) => [e.id, e]));
  let merged = 0;
  for (const s of serverTasks) {
    const l = local.get(s.id);
    if (l && l.updated === s.updated && l.client_updated === s.client_updated) {
      continue; // already identical
    }
    const pending = outbox.get(s.id);
    if (pending && (pending.record.client_updated ?? 0) > (s.client_updated ?? 0)) {
      continue; // unsent local edit is newer; keep it
    }
    // Never regress a locally-completed task back to incomplete. The
    // client_updated comparison above is the normal guard, but a pull can race
    // ahead of the push (e.g. the 60 s timer fires, or a focus/visibility
    // sync starts) and return the server's pre-completion copy. A pending
    // outbox entry for a task the user just completed is the signal that the
    // completion hasn't reached the server yet — keep the local done state.
    if (
      pending &&
      l &&
      l.done === true &&
      s.done !== true &&
      (pending.record.done ?? false) === true
    ) {
      continue; // local completion is newer than the server copy; keep it
    }
    // Normalize date fields to date-only before storing (see dateOnly).
    s.due_date = dateOnly(s.due_date);
    s.plan_date = dateOnly(s.plan_date);
    // Repeat fields: an older server record without them means "no repeat".
    s.repeat_every = s.repeat_every ?? 0;
    s.repeat_unit = s.repeat_unit ?? '';
    s.repeat_mode = s.repeat_mode ?? '';
    s.repeat_anchor_day = s.repeat_anchor_day ?? null;
    await putTask(s);
    merged++;
  }
  return merged;
}

async function mergeProjects(serverProjects) {
  const local = new Map((await getAllProjects()).map((p) => [p.id, p]));
  const outbox = new Map((await getOutbox()).map((e) => [e.id, e]));
  let merged = 0;
  for (const s of serverProjects) {
    const l = local.get(s.id);
    if (l && l.updated === s.updated && l.client_updated === s.client_updated) {
      continue; // already identical
    }
    const pending = outbox.get(s.id);
    if (pending && (pending.record.client_updated ?? 0) > (s.client_updated ?? 0)) {
      continue; // unsent local edit is newer; keep it
    }
    await putProject(s);
    merged++;
  }
  return merged;
}

// --- online state + sync triggers ---

function setOnlineState(online) {
  if (serverOnline === online) return;
  serverOnline = online;
  document.body.classList.toggle('offline', !online);
  // Let the app react to the connectivity change. A timeout or network
  // failure lands here with online=false.
  window.dispatchEvent(new CustomEvent('sync-online', { detail: { online } }));
}

export function isServerOnline() {
  return serverOnline;
}

// Wire up the sync triggers: app open, regaining focus, coming back
// online, and every 60 s while visible.
export async function startSync() {
  // Resolve the mode before the first sync. A deployment that declares no server
  // is local-only whatever the persisted flag says — the flag only ever chose
  // between two servers, and there is nothing here to switch to. Otherwise load
  // the persisted flag so the mode survives a reload. While local-only is on,
  // nothing is pushed or pulled and the status line leads with "Local only"
  // (plus any unsent edits) rather than a last-sync time.
  await initSyncMode();
  window.dispatchEvent(new CustomEvent('sync-mode', { detail: { localOnly } }));
  if (!localOnly) {
    // Seed the status line from the persisted last-success timestamp so a
    // reload shows "Synced 3h ago" (or nothing if there was never a
    // success) instead of a blank line. The first real sync() overwrites this.
    getMeta(LAST_SUCCESS_KEY).then((at) => {
      if (at) {
        syncStatus = { ok: true, at };
        window.dispatchEvent(new CustomEvent('sync-status', { detail: { ...syncStatus } }));
      }
    });
    sync();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) sync();
  });
  window.addEventListener('focus', () => sync());
  window.addEventListener('online', () => sync());
  window.addEventListener('offline', () => setOnlineState(false));
  setInterval(() => {
    if (!document.hidden) sync();
  }, SYNC_INTERVAL_MS);
}
