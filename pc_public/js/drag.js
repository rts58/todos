// Drag-to-reorder engine for task rows, driven by pointer events so it works on
// iOS Safari (touch) and desktop (mouse). The HTML5 drag-and-drop API is
// deliberately avoided: it does not fire for touch on iOS.
//
// A drag starts ONLY from a row's drag handle, so normal scrolling and taps on
// the rest of the row are unaffected. While dragging, the row is lifted out of
// the flow (position: fixed) and follows the pointer; a gap opens where it will
// land and the other rows shift to fill it. The list auto-scrolls when the
// pointer is near its top or bottom edge.
//
// This module is UI-only: it never touches storage or sync. On release it
// reports the new order to the caller via onDrop(orderedIds), which persists it.

import { DRAG_THRESHOLD, dropIndexAt, autoScrollDelta } from './drag-geometry.js';

// Attach a drag handle to a task row. `row` is the .task element, `handle` its
// .drag-handle child, `rows` the currently visible rows in the list (in order),
// and `onDrop(orderedIds)` is called with the new top-to-bottom id order when
// the pointer is released. Returns a cleanup function that detaches the
// listeners and releases the pointer capture (used when the row is re-rendered).
export function attachDragReorder(row, handle, rows, onDrop) {
  let raf = 0;
  let dragging = false;
  let startY = 0;
  let startX = 0;
  let lastY = 0;
  let lastX = 0;
  let offsetTop = 0; // pointer.y - row.top at grab time (keeps the row under the finger)
  let offsetLeft = 0; // pointer.x - row.left at grab time

  const list = row.closest('#list');
  if (!list) return () => {};

  // Remove every inline style and class the drag added, restoring the row.
  // Note: _dragging is intentionally NOT cleared here — it must stay set until
  // after the synthetic click event fires (which happens after pointerup), so
  // the row's long-press handler can suppress the quick-tap. The click handler
  // clears it, and a safety timeout in attachLongPress covers edge cases.
  // The drop indicator: a dark line spanning the list width, positioned at the
  // top edge of the row the pointer is over (or the list bottom when the drop
  // lands after the last row). It makes the insertion point obvious at a glance,
  // independent of the row gap.
  let indicator = null;
  const ensureIndicator = () => {
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.className = 'drop-indicator';
      list.appendChild(indicator);
    }
    return indicator;
  };
  const hideIndicator = () => {
    if (indicator) indicator.style.display = 'none';
  };

  const resetRow = () => {
    row.classList.remove('dragging', 'drop-gap');
    row.style.position = '';
    row.style.left = '';
    row.style.top = '';
    row.style.width = '';
    row.style.zIndex = '';
    row.style.boxShadow = '';
    row.style.cursor = '';
    row.style.marginTop = '';
    row.style.marginBottom = '';
  };

  const cleanup = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    resetRow();
    for (const r of rows) r.classList.remove('drop-gap');
    hideIndicator();
    try {
      handle.releasePointerCapture(handle._pid);
    } catch {
    // Pointer already released; nothing to do.
    }
  };
  
  const detach = () => {
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('pointerup', onPointerUp);
    handle.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
  };
  
  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return; // left button / primary touch only
    if (dragging) return;
    startY = e.clientY;
    startX = e.clientX;
    lastY = e.clientY;
    lastX = e.clientX;
    try {
      handle.setPointerCapture(e.pointerId);
      handle._pid = e.pointerId;
    } catch {
      // Pointer capture unsupported; the window listeners still cover movement.
    }
    // The handle's own listeners fire while the pointer is over it; the window
    // listeners cover movement once the pointer leaves the handle.
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', onPointerUp);
    handle.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  };

  const beginDrag = (e) => {
    dragging = true;
    // Flag the row so its long-press handler knows a drag is in progress and
    // skips the quick-tap (open editor) on release.
    row._dragging = true;
    const rect = row.getBoundingClientRect();
    offsetTop = e.clientY - rect.top;
    offsetLeft = e.clientX - rect.left;
    lastY = e.clientY;
    lastX = e.clientX;

    // Lift the row out of the flow and let it follow the pointer.
    row.classList.add('dragging');
    row.style.position = 'fixed';
    row.style.left = rect.left + 'px';
    row.style.top = rect.top + 'px';
    row.style.width = rect.width + 'px';
    row.style.zIndex = '1000';
    row.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.28)';
    row.style.cursor = 'grabbing';

    updateGhostPosition(e);
    updateGap(e);
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  };

  const updateGhostPosition = (e) => {
    row.style.left = e.clientX - offsetLeft + 'px';
    row.style.top = e.clientY - offsetTop + 'px';
  };

  // Open a gap at the drop slot: the row the pointer is over gets a margin so
  // the remaining rows shift, revealing where the dragged row will land. Also
  // moves the dark drop indicator to the insertion point.
  const updateGap = (e) => {
    const others = rows.filter((r) => r !== row);
    const idx = dropIndexAt(e.clientY, others);
    for (const r of others) r.classList.remove('drop-gap');
    if (others[idx]) others[idx].classList.add('drop-gap');
    const ind = ensureIndicator();
    const listRect = list.getBoundingClientRect();
    const last = others[others.length - 1];
    const y = others[idx]
      ? others[idx].getBoundingClientRect().top
      : (last ? last.getBoundingClientRect().bottom : listRect.top);
    ind.style.top = (y - listRect.top + list.scrollTop) + 'px';
    ind.style.display = 'block';
  };

  // Auto-scroll the list when the pointer is near its top/bottom edge.
  const autoScroll = () => {
    const delta = autoScrollDelta(lastY, list.getBoundingClientRect());
    if (delta !== 0) list.scrollTop += delta;
  };

  const tick = () => {
    if (!dragging) return;
    autoScroll();
    // After scrolling, recompute the gap against the (possibly moved) rows.
    updateGap({ clientX: lastX, clientY: lastY });
    raf = requestAnimationFrame(tick);
  };

  const onPointerMove = (e) => {
    if (!row.isConnected) { detach(); cleanup(); return; }
    lastX = e.clientX;
    lastY = e.clientY;
    if (!dragging) {
      if (Math.abs(e.clientX - startX) < DRAG_THRESHOLD && Math.abs(e.clientY - startY) < DRAG_THRESHOLD) {
        return; // not far enough to start a drag
      }
      beginDrag(e);
    }
    updateGhostPosition(e);
    updateGap(e);
  };

  const finish = (commit) => {
    if (!dragging) return;
    dragging = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    // The dragged row is out of the flow, so the visible rows are the others in
    // their shifted order; the drop slot is the row carrying the gap.
    const others = rows.filter((r) => r !== row);
    let toIndex = others.length;
    for (let i = 0; i < others.length; i++) {
      if (others[i].classList.contains('drop-gap')) {
        toIndex = i;
        break;
      }
    }
    const fromIndex = rows.indexOf(row);
    cleanup();
    // Safety net: if the synthetic click never fires (e.g. pointer released
    // outside the row), clear the flag after a short delay so a subsequent tap
    // isn't accidentally suppressed. The click handler clears it immediately if
    // it does fire.
    setTimeout(() => { row._dragging = false; }, 300);
    if (commit && fromIndex !== -1 && fromIndex !== toIndex) {
      const ordered = [...rows];
      ordered.splice(fromIndex, 1);
      ordered.splice(toIndex, 0, row);
      onDrop(ordered.map((r) => r.dataset.id));
    }
  };

  const onPointerUp = () => { detach(); finish(true); };
  const onPointerCancel = () => { detach(); finish(false); };
  handle.addEventListener('pointerdown', onPointerDown);

  return () => {
    handle.removeEventListener('pointerdown', onPointerDown);
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('pointerup', onPointerUp);
    handle.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    cleanup();
  };
}