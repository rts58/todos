// Pure geometry helpers for the drag-to-reorder engine (see drag.js). No DOM
// side effects: these only read rectangles and return numbers, so they are easy
// to reason about and test.

// Pointer must move this far (px) from the grab point before a drag begins, so
// a plain tap on the handle is not mistaken for a drag.
export const DRAG_THRESHOLD = 6;
// Pointer within this many px of the list's top/bottom edge triggers
// auto-scroll.
export const AUTO_SCROLL_EDGE = 56;
// Per-frame auto-scroll speed (px), scaled up toward the very edge.
export const AUTO_SCROLL_SPEED = 16;

// Index in `rows` where a drop at pointer Y `y` should land: the first row whose
// vertical midpoint is below `y`. Returns `rows.length` (append) if the pointer
// is below every row. `rows` must be in top-to-bottom order.
export function dropIndexAt(y, rows) {
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].getBoundingClientRect();
    if (y < r.top + r.height / 2) return i;
  }
  return rows.length;
}

// Per-frame auto-scroll delta for the list, given the pointer Y. Negative
// scrolls up, positive scrolls down, 0 does nothing. Speed grows the closer the
// pointer is to the very edge.
export function autoScrollDelta(y, listRect) {
  if (y < listRect.top + AUTO_SCROLL_EDGE) {
    return -AUTO_SCROLL_SPEED * (1 + (listRect.top + AUTO_SCROLL_EDGE - y) / AUTO_SCROLL_EDGE);
  }
  if (y > listRect.bottom - AUTO_SCROLL_EDGE) {
    return AUTO_SCROLL_SPEED * (1 + (y - (listRect.bottom - AUTO_SCROLL_EDGE)) / AUTO_SCROLL_EDGE);
  }
  return 0;
}