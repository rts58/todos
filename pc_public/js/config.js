// Client-side configuration.
//
// The VAPID public key is embedded here (not fetched from the push-worker)
// because the browser never talks to the worker directly: a subscription is a
// row in the `push_subscriptions` collection, written over the API base below,
// and the worker reads it from there. The key only has to travel with that call,
// so it is a constant baked into the client rather than a second endpoint to
// discover and to keep in sync.
//
// Fill in the public key below. Generate the key pair ONCE with:
//   npx web-push generate-vapid-keys
// It prints a `publicKey` and a `privateKey`.
//   - publicKey  -> paste into VAPID_PUBLIC_KEY here (safe to commit; it is public)
//   - privateKey -> put in .env as VAPID_PRIVATE_KEY (NEVER commit; it is secret)
//
// The public key is base64url. Keep it exactly as printed (no quotes around it
// in the value, no line breaks).

export const VAPID_PUBLIC_KEY = 'BKDYegdH0QK4b6f1LZOLFFiGcxjQcSEVqrwMp0By2aiD7dBFkV4SwHKaDgQNvXENB8zn4XU_i5W8YKsaBruc_Eo';

// --- sync server ---
//
// A server is a DECLARED fact, never inferred from the URL. This module is the
// one place that decides whether the app has a server, and every network path
// in the app (sync, auth, push subscriptions) is gated on it.
//
// With nothing declared — the shipped default — the app is local-only: it never
// asks for a sign-in, never sends a byte to /api, and never offers a server to
// connect to. A server is a deliberate act, not something a URL implies.
//
// Two ways to declare one, in priority order:
//
//   1. window.TASKS_API_BASE, set by a script that runs before this module. The
//      per-deployment address belongs in js/config.local.js, which is git-ignored
//      and loaded by index.html first, when it exists. A deploy without that file
//      simply has no server, and no tracked file has to name anyone's address.
//
//   2. SYNC_SERVER_BASE below, for a deployment that ships with its API address
//      baked in. Set it to the API path of that origin, and the app talks to
//      wherever the page was served from — an API on another host or port, for
//      instance, is still just another address to declare here.
export const SYNC_SERVER_BASE = null;

// The configured API base, or null when no server is configured. An empty or
// whitespace-only value means "no server" rather than producing a URL like
// "…/api /collections/…", so a hand-edited value can't half-work.
export function getApiBase() {
  const declared = window.TASKS_API_BASE ?? SYNC_SERVER_BASE;
  if (typeof declared !== 'string') return null;
  const base = declared.trim().replace(/\/+$/, '');
  return base === '' ? null : base;
}

// Whether there is a server to talk to at all. Every network path in the app
// (sync, push subscriptions, the digest) is gated on this.
export function isServerConfigured() {
  return getApiBase() !== null;
}

// App version, shown in the footer at the bottom of the screen.
//
// The last part of the displayed version is the service worker cache number
// (SW_CACHE_VERSION below), so the footer reads e.g. "Tasks v1.0.11". Bump
// SW_CACHE_VERSION on every release — that both bumps the cache in sw.js and
// updates the version shown in the UI. Bump the major/minor part of
// APP_VERSION only for a meaningful feature release.
export const APP_VERSION = '1.0';
export const SW_CACHE_VERSION = 56;
