// Client-side configuration.
//
// The VAPID public key is embedded here (not fetched from the push-worker)
// because the Synology reverse proxy can only route by hostname/port, not by
// path — so the worker cannot be served from the same origin as the app.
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

// App version, shown in the footer at the bottom of the screen.
//
// The last part of the displayed version is the service worker cache number
// (SW_CACHE_VERSION below), so the footer reads e.g. "Tasks v1.0.11". Bump
// SW_CACHE_VERSION on every release — that both bumps the cache in sw.js and
// updates the version shown in the UI. Bump the major/minor part of
// APP_VERSION only for a meaningful feature release.
export const APP_VERSION = '1.0';
export const SW_CACHE_VERSION = 53;
