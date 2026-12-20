// App badge updates, wrapped in feature detection (unsupported on most browsers).

export async function updateBadge(count) {
  if (!('setAppBadge' in navigator)) return;
  try {
    if (count > 0) await navigator.setAppBadge(count);
    else await navigator.clearAppBadge();
  } catch {
    // Ignore: badge is best-effort.
  }
}
