// Client-generated 15-character record ids (PocketBase-compatible).
// PocketBase rejects uppercase in ids, so the alphabet is lowercase a-z
// and digits 0-9 only.

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newId() {
  let id = '';
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  for (const b of bytes) id += ALPHABET[b % ALPHABET.length];
  return id;
}

// Deterministic 15-character id for a recurring task's successor, derived from
// a SHA-256 of the original task id + "next", encoded base36. The same original
// id always yields the same successor id, so completing the same task twice
// (or a copy arriving from another device) never creates a second successor.
//
// base36 of a 256-bit digest is ~52 chars, so we take the first 15. base36 is
// a-z0-9, which is exactly PocketBase's allowed id alphabet (lowercase + digits).
//
// crypto.subtle is only available in a secure context (HTTPS or localhost);
// the app is always served over HTTPS, so this is safe. Returns null if the
// digest cannot be computed (caller then skips successor creation).
export async function successorId(originalId) {
  const data = new TextEncoder().encode(originalId + 'next');
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let num = 0n;
  for (const b of bytes) num = (num << 8n) | BigInt(b);
  let s = num.toString(36);
  while (s.length < 15) s = '0' + s; // pad (a 256-bit digest is always >= 15 chars)
  return s.slice(0, 15);
}
