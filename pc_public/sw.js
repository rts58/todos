// Service worker: stale-while-revalidate app shell.
//
// The app shell (HTML, JS, CSS, manifest, icons) is answered from the cache
// immediately, then refreshed from the network in the background (8 s timeout)
// so a new deploy shows up on the next launch. A hung or unreachable network
// never blocks a response: the cached copy is returned first and the background
// refresh simply fails silently. Only when nothing is cached do we go to the
// network. Navigation requests are always answered from the cached index.html.
//
// The one exception is js/config.local.js, the per-deployment server address: it
// is always answered from the network, so an address change takes effect on the
// next launch, and the cached copy is only the offline fallback.
// Bump CACHE on each release.
//
// Also handles web push: shows the notification (required on iOS) and sets the
// app badge from the payload count. Tapping the notification opens the Today
// view.
//
// NOTE: This file is registered as a module worker (type: 'module' in
// index.html). The version comment below must be bumped on every release so
// the script bytes change — otherwise the browser sees an identical sw.js and
// keeps the old registration.
// v55

// The cache number comes from config.js (SW_CACHE_VERSION) so the service
// worker cache and the version shown in the UI footer always stay in sync.
import { SW_CACHE_VERSION } from './js/config.js';

const CACHE = `tasks-shell-v${SW_CACHE_VERSION}`;

// Resolve a scope-relative path against the registration scope, so every URL
// is absolute and the same worker build works both from the web root and from
// a subpath (e.g. served under /todos/ on GitHub Pages).
const assetUrl = (path) => new URL(path, self.registration.scope).href;

const SHELL = [
  '.',
  'style.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/storage.js',
  'js/views.js',
  'js/drag.js',
  'js/drag-geometry.js',
  'js/ids.js',
  'js/badge.js',
  'js/sync.js',
  'js/push.js',
  'js/backup.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-180.png',
].map(assetUrl);

// js/config.local.js is deliberately NOT in SHELL. It is a per-deployment file
// that most installs do not have, and cache.addAll() rejects the whole list on a
// single 404 — the worker would never install. It is served by the network-first
// branch below instead, and cached once it exists so an offline launch still
// finds its server.

// The per-deployment config: never answered from a stale copy, so an address
// change takes effect on the next launch. The cached copy is the fallback for
// when the network is down, and a deploy without the file gets an honest 404
// rather than a broken load.
const LOCAL_CONFIG = 'js/config.local.js';

function isLocalConfig(request) {
  return new URL(request.url).pathname.endsWith(`/${LOCAL_CONFIG}`);
}

// Network first, cache second. The cached copy is only read when the fetch fails
// outright, which is exactly when the app is offline.
function respondLocalConfig(request) {
  return fetch(request, { cache: 'no-cache' })
    .then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })
    .catch(async () => (await caches.match(request)) || new Response(null, { status: 404 }));
}

// Is this request part of the app shell (same-origin GET)? API and push
// traffic is left to the network.
function isShellRequest(request) {
  if (request.method !== 'GET') return false;
  if (!request.url.startsWith(self.location.origin)) return false;
  // Never intercept the PocketBase API or the push-worker endpoints.
  if (request.url.includes('/api/')) return false;
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Background refresh of a shell asset with an 8 s timeout. A hung connection
// (e.g. the phone resolving the server name to a public IP) must fail fast and
// never block a response, so the fetch is raced against a timer. The result is
// cached for the next launch; failures are swallowed.
const REFRESH_TIMEOUT_MS = 8000;
function refresh(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
  return fetch(request, { cache: 'no-cache', signal: controller.signal })
    .then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })
    .catch(() => null) // offline / hung / timed out — keep the stale copy
    .finally(() => clearTimeout(timer));
}

// Stale-while-revalidate for the app shell.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!isShellRequest(request)) return;

  // The per-deployment config is the one asset never answered from a stale copy:
  // an address change has to take effect on the next launch.
  if (isLocalConfig(request)) {
    event.respondWith(respondLocalConfig(request));
    return;
  }

  // Navigation requests must be answered from the cached home page (the
  // scope URL) so the app opens instantly even when the server is
  // unreachable.
  if (request.mode === 'navigate') {
    event.respondWith(
      caches
        .match(self.registration.scope)
        .then((cached) => {
          refresh(request); // keep the cached shell fresh in the background
          return cached || fetch(request);
        })
    );
    return;
  }

  // Other shell assets: answer from cache immediately, then refresh in the
  // background. Only if nothing is cached do we wait on the network.
  event.respondWith(
    caches
      .match(request)
      .then((cached) => {
        if (cached) {
          refresh(request); // update the cache for the next launch
          return cached;
        }
        return fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => caches.match(self.registration.scope));
      })
  );
});

// Push handler. Must always call showNotification() — iOS rejects silent
// pushes. The payload carries the Today-view count; set the badge from it.
self.addEventListener('push', (event) => {
  let data = { count: 0, title: 'Today', body: 'Nothing due today' };
  if (event.data) {
    try {
      data = { ...data, ...event.data.json() };
    } catch {
      // Non-JSON payload; keep the defaults.
    }
  }
  event.waitUntil(
    (async () => {
      const count = Number(data.count) || 0;
      // Set the badge from the payload count (feature-detected; no-op on
      // browsers without setAppBadge).
      if ('setAppBadge' in self.navigator) {
        try {
          if (count > 0) await self.navigator.setAppBadge(count);
          else await self.navigator.clearAppBadge();
        } catch {
          // Best-effort; ignore.
        }
      }
      // Always show the notification (required on iOS).
      await self.registration.showNotification(data.title, {
        body: data.body,
        icon: assetUrl('icons/icon-192.png'),
        badge: assetUrl('icons/icon-192.png'),
        data: { view: 'today', count },
      });
    })()
  );
});

// Tapping the notification opens (or focuses) the app on the Today view.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ('focus' in client) {
            client.focus();
            client.postMessage({ type: 'open-view', view: 'today' });
            return client;
          }
        }
        return self.clients.openWindow(self.registration.scope);
      })
  );
});
