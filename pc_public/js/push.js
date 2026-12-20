// Push subscription flow.
//
// The "Enable notifications" button (a user tap, required on iOS) requests
// permission, subscribes the service worker with the VAPID public key, and
// upserts the resulting subscription into the `push_subscriptions` collection.
// The push-worker (a separate Node container) reads that collection and sends
// the daily push.
//
// The VAPID public key is embedded in config.js (not fetched from the worker)
// because the reverse proxy can only route by hostname/port, so the worker
// cannot be served from the same origin as the app. If the key is still the
// placeholder, the button stays disabled and the app keeps working — push is
// a best-effort enhancement.

import { getMeta, setMeta } from './storage.js';
import { getToken } from './sync.js';
import { VAPID_PUBLIC_KEY } from './config.js';

const API_BASE = window.TASKS_API_BASE || `${location.origin}/api`;
const SUB_KEY = 'pushSubscription'; // meta key holding the saved endpoint

// True if the VAPID public key has been filled in (not the placeholder).
export function hasVapidKey() {
  return typeof VAPID_PUBLIC_KEY === 'string' &&
    VAPID_PUBLIC_KEY.length > 0 &&
    !VAPID_PUBLIC_KEY.includes('PASTE_YOUR_VAPID_PUBLIC_KEY');
}

// Convert a base64url string to a Uint8Array (for the push subscription).
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

// Convert an ArrayBuffer (from subscription.getKey()) to a base64 string.
// PocketBase stores the keys as base64 text.
function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; ++i) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// True if this device has an active, saved push subscription.
export async function isSubscribed() {
  const sub = await getMeta(SUB_KEY);
  return !!sub;
}

// Request permission, subscribe, and save the subscription to the server.
// Returns true on success, false if the user denied permission or the
// push-worker is unreachable.
export async function enableNotifications(deviceLabel) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false; // push unsupported in this browser
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return false;

  if (!hasVapidKey()) return false; // key not configured yet

  const registration = await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
  }
  if (!subscription) return false;

  // Remember the subscription locally (endpoint) so we can detect changes.
  await setMeta(SUB_KEY, subscription.endpoint);

  // Upsert the subscription on the server.
  const token = await getToken();
  const p256dh = subscription.getKey('p256dh');
  const auth = subscription.getKey('auth');
  const body = {
    endpoint: subscription.endpoint,
    p256dh: p256dh ? bufferToBase64(p256dh) : '',
    auth: auth ? bufferToBase64(auth) : '',
    device_label: deviceLabel || 'unknown',
  };
  const res = await fetch(`${API_BASE}/collections/push_subscriptions/records`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  // A duplicate endpoint (already subscribed from this device) is fine.
  if (!res.ok && res.status !== 400) return false;
  return true;
}

// Unsubscribe and remove the subscription from the server.
export async function disableNotifications() {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    const token = await getToken();
    await fetch(`${API_BASE}/collections/push_subscriptions/records?filter=${encodeURIComponent(`endpoint = "${subscription.endpoint}"`)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token ?? ''}` },
    }).catch(() => {});
    await subscription.unsubscribe();
  }
  await setMeta(SUB_KEY, null);
}
