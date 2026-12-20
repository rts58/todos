// Node test for the addInterval() date helper in pc_public/js/views.js.
// Run with: node tools/test_add_interval.js
//
// addInterval is a pure function of local Date parts, so it behaves identically
// in Node and in the browser. The cases below cover the month-clamping edge
// cases (end-of-month day-of-month carry) and a day addition across a month end.

import { addInterval, nextRepeatDate, ordinal } from '../pc_public/js/views.js';

let failures = 0;
function check(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: got ${actual}, expected ${expected}`);
}

// Jan 31 + 1 month -> Feb 28 (2026 is not a leap year).
check('2026-01-31 + 1 month', addInterval('2026-01-31', 1, 'month'), '2026-02-28');

// Feb 28 + 1 month -> Mar 28 (day-of-month preserved, no clamping needed).
check('2026-02-28 + 1 month', addInterval('2026-02-28', 1, 'month'), '2026-03-28');

// +3 days across a month end: Jan 29 + 3 days -> Feb 1.
check('2026-01-29 + 3 days', addInterval('2026-01-29', 3, 'day'), '2026-02-01');

// A couple of extra sanity checks.
check('2026-01-31 + 1 week', addInterval('2026-01-31', 1, 'week'), '2026-02-07');
check('2026-01-31 + 2 months (clamped to Feb 28)', addInterval('2026-01-31', 2, 'month'), '2026-03-31');

// ---- addInterval with an anchor-day (fixed-schedule monthly repeats) ----
// The anchor-day is the target day-of-month, clamped to the last day of the
// target month. 2026 is not a leap year (Feb = 28 days).
// Jan 31 monthly, anchored to day 31: -> Feb 28 (clamped) -> Mar 31.
check('2026-01-31 + 1 month (anchorDay 31) -> Feb 28', addInterval('2026-01-31', 1, 'month', 31), '2026-02-28');
check('2026-02-28 + 1 month (anchorDay 31) -> Mar 31', addInterval('2026-02-28', 1, 'month', 31), '2026-03-31');
// A shorter target month clamps the anchor day: Jan 31 + 1 month anchored to
// day 30 -> Feb 28.
check('2026-01-31 + 1 month (anchorDay 30) -> Feb 28', addInterval('2026-01-31', 1, 'month', 30), '2026-02-28');
// An anchor day that fits the target month is used as-is.
check('2026-01-31 + 1 month (anchorDay 15) -> Feb 15', addInterval('2026-01-31', 1, 'month', 15), '2026-02-15');

// ---- nextRepeatDate: fixed-schedule repeats ----
// nextRepeatDate(original, today): anchor = due_date, else plan_date, else
// today; next = anchor + interval, then advance while next <= today.
//
// Weekly, anchored to a Monday, completed on the following Tuesday (2026-01-05
// is a Monday; 2026-01-06 a Tuesday). The first occurrence (Mon + 1 week =
// 2026-01-12) is still in the future, so that is the successor.
check(
  'weekly Mon, completed Tue 2026-01-06 -> next Mon 2026-01-12',
  nextRepeatDate({ due_date: '2026-01-05', repeat_every: 1, repeat_unit: 'week', repeat_mode: 'schedule' }, '2026-01-06'),
  '2026-01-12'
);
// Same Monday task completed three weeks late (Tue 2026-01-27): the scheduled
// occurrences 01-12, 01-19, and 01-26 are all in the past, so it advances one
// more interval to the next future occurrence, 2026-02-02.
check(
  'weekly Mon, completed 3 weeks late Tue 2026-01-27 -> 2026-02-02',
  nextRepeatDate({ due_date: '2026-01-05', repeat_every: 1, repeat_unit: 'week', repeat_mode: 'schedule' }, '2026-01-27'),
  '2026-02-02'
);
// Every 2 weeks anchored to a Monday, completed on the Tuesday after the next
// due date (2026-01-13 Tue; due 2026-01-05 Mon): the first 2-week occurrence
// (01-19) is still in the future, so that is the successor.
check(
  'every 2 weeks Mon, completed Tue 2026-01-13 -> 2026-01-19',
  nextRepeatDate({ due_date: '2026-01-05', repeat_every: 2, repeat_unit: 'week', repeat_mode: 'schedule' }, '2026-01-13'),
  '2026-01-19'
);
// Monthly anchored to day 31, completed in February: the anchor occurrence
// (Feb 28) is in the past, so it advances to the next month's 31st.
check(
  'monthly anchor 31, completed 2026-02-28 -> 2026-03-31',
  nextRepeatDate({ due_date: '2026-01-31', repeat_every: 1, repeat_unit: 'month', repeat_mode: 'schedule', repeat_anchor_day: 31 }, '2026-02-28'),
  '2026-03-31'
);

// ---- ordinal: English day-of-month suffixes ----
// The fixed-schedule monthly repeat label uses this (e.g. "↻ monthly (1st)").
// 1/2/3 -> st/nd/rd, 4-20 -> th, 21/22/23 -> st/nd/rd, 24-30 -> th, 31 -> st.
check('ordinal(1)', ordinal(1), '1st');
check('ordinal(2)', ordinal(2), '2nd');
check('ordinal(3)', ordinal(3), '3rd');
check('ordinal(4)', ordinal(4), '4th');
check('ordinal(11)', ordinal(11), '11th');
check('ordinal(21)', ordinal(21), '21st');
check('ordinal(22)', ordinal(22), '22nd');
check('ordinal(23)', ordinal(23), '23rd');
check('ordinal(30)', ordinal(30), '30th');
check('ordinal(31)', ordinal(31), '31st');

if (failures) {
  console.error(`\n${failures} test(s) failed.`);
  process.exit(1);
}
console.log('\nAll addInterval tests passed.');
