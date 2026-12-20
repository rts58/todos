// View logic: which tasks appear in each of the five views, plus date helpers.

export function todayStr() {
  return toDateStr(new Date());
}

export function toDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Turn a stored date value into a local Date. Handles both the date-only
// form the app writes ("YYYY-MM-DD") and the full PocketBase timestamp the
// server returns ("2026-11-26 00:00:00.000Z" — space-separated, which
// `new Date()` rejects in Safari). Date-only values are parsed as local
// midnight via `new Date(y, m-1, d)`; full timestamps are parsed with the
// space replaced by "T". Returns null for empty/invalid values.
export function toLocalDate(value) {
  if (!value) return null;
  const s = String(value);
  if (s.length <= 10) {
    const [y, m, d] = s.slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }
  const d = new Date(s.replace(' ', 'T'));
  return isNaN(d) ? null : d;
}

function dueDateStr(task) {
  const d = toLocalDate(task.due_date);
  return d ? toDateStr(d) : null;
}

// plan_date is stored date-only (YYYY-MM-DD); normalize defensively.
function planDateStr(task) {
  const d = toLocalDate(task.plan_date);
  return d ? toDateStr(d) : null;
}

// Does this task repeat? A task repeats when it has a positive repeat_every
// and a valid unit. An empty/0 repeat_every or a missing/unknown unit means
// "no repeat" (older records predate the field and simply lack it).
export function hasRepeat(t) {
  return !!t && Number(t.repeat_every) > 0 && !!t.repeat_unit;
}

// English ordinal for a day-of-month: 1 -> "1st", 2 -> "2nd", 3 -> "3rd",
// 21 -> "21st", 22 -> "22nd", 11 -> "11th". Used to render fixed-schedule
// monthly repeats ("↻ monthly (1st)").
export function ordinal(n) {
  const i = Number(n);
  if (!Number.isFinite(i) || i < 1) return String(n);
  const s = ['th', 'st', 'nd', 'rd'];
  const v = i % 100;
  return i + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Add an interval (n of unit: "day" | "week" | "month") to a date-only
// "YYYY-MM-DD" string, returning a new "YYYY-MM-DD" string.
//
// All math uses local Date parts (getFullYear/getMonth/getDate) — never UTC
// parsing of "YYYY-MM-DD" — so the result is the calendar date in the local
// timezone. For "month" the day-of-month is preserved and clamped to the last
// day of the target month (Jan 31 + 1 month -> Feb 28/29), so adding a month
// to the 31st never silently lands on the 1st of the next month.
//
// `anchorDay` (1–31) is only meaningful for the "month" unit: instead of
// preserving the source date's day-of-month, the result uses `anchorDay` as its
// day-of-month, clamped to the last day of the target month. This lets a
// fixed-schedule monthly repeat keep a stable target day (e.g. the 31st) even
// when the starting date's day differs (Jan 31 -> Feb 28 -> Mar 31).
export function addInterval(dateStr, n, unit, anchorDay) {
  const d = toLocalDate(dateStr);
  if (!d) return dateStr;
  const count = Math.max(1, Math.floor(Number(n) || 1));
  const result = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (unit === 'week') {
    result.setDate(result.getDate() + count * 7);
  } else if (unit === 'month') {
    let day = result.getDate();
    if (Number.isFinite(anchorDay) && anchorDay >= 1 && anchorDay <= 31) {
      day = anchorDay;
    }
    result.setDate(1); // avoid day-overflow when the target month is shorter
    result.setMonth(result.getMonth() + count);
    const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
    result.setDate(Math.min(day, lastDay));
  } else {
    // "day" (default)
    result.setDate(result.getDate() + count);
  }
  return toDateStr(result);
}

// Compute the next occurrence of a repeating task for the fixed-schedule
// ("schedule") repeat mode. The anchor is the task's due_date, else plan_date,
// else today (local). `next` starts at anchor + repeat_every units (day/week/
// month). For "month", `anchorDay` is the target day-of-month, clamped to the
// last day of the target month. While `next` is still in the past (<= today) we
// add another interval, so the successor lands on the next future occurrence.
// Returns a "YYYY-MM-DD" string.
export function nextRepeatDate(original, today) {
  const anchor = original.due_date || original.plan_date || today;
  const every = Number(original.repeat_every) || 1;
  const unit = original.repeat_unit;
  const anchorDay = Number(original.repeat_anchor_day) || null;
  let next = addInterval(anchor, every, unit, anchorDay);
  // Skip ahead one interval at a time until the occurrence is in the future.
  // Bounded: each step advances the date, so this terminates.
  while (next <= today) {
    next = addInterval(next, every, unit, anchorDay);
  }
  return next;
}

export function isOverdue(task) {
  const due = dueDateStr(task);
  return due !== null && due < todayStr();
}

export function isDueToday(task) {
  return dueDateStr(task) === todayStr();
}

// Stable secondary sort key: the task's creation time. PocketBase records carry
// a `created` timestamp; local-only records may not, so fall back to
// `client_updated`, then 0. This keeps the order deterministic when two tasks
// share the same `position` (which happens after a reorder renumbers them).
function createdTime(t) {
  const c = t.created ? new Date(t.created).getTime() : null;
  if (c && !isNaN(c)) return c;
  return t.client_updated ?? 0;
}

// Order by `position`, breaking ties by creation time so the list is stable.
export function compareByPosition(a, b) {
  const p = (a.position ?? 0) - (b.position ?? 0);
  return p !== 0 ? p : createdTime(a) - createdTime(b);
}

// Inbox: no project, no due date, no plan date, not done, not deleted.
export function inboxTasks(tasks) {
  return tasks
    .filter((t) => !t.deleted && !t.done && !t.project && !t.due_date && !t.plan_date)
    .sort(compareByPosition);
}

// Today: not done, not deleted, and (plan_date <= today OR due_date <= today).
export function todayTasks(tasks) {
  const today = todayStr();
  return tasks
    .filter((t) => {
      if (t.deleted || t.done) return false;
      const due = dueDateStr(t);
      const plan = planDateStr(t);
      return (plan !== null && plan <= today) || (due !== null && due <= today);
    })
    .sort(compareByPosition);
}

// Upcoming: a task with a future plan_date and/or due date, not done, not
// deleted. Grouped by the earlier of the two dates (a task that has both
// appears once, under the earlier date). Tasks whose dates are today or
// earlier belong to the Today view, not here.
export function upcomingTasks(tasks) {
  const today = todayStr();
  const list = tasks
    .filter((t) => {
      if (t.deleted || t.done) return false;
      const due = dueDateStr(t);
      const plan = planDateStr(t);
      return (due !== null && due > today) || (plan !== null && plan > today);
    })
    .sort((a, b) => scheduleKey(a).localeCompare(scheduleKey(b)));
  const groups = new Map();
  for (const t of list) {
    const key = scheduleKey(t);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.entries()];
}

// The date a task is scheduled for in Upcoming: the earlier of its future
// plan_date and due_date (whichever is later than today).
function scheduleKey(t) {
  const due = dueDateStr(t);
  const plan = planDateStr(t);
  const candidates = [due, plan].filter((d) => d && d > todayStr());
  return candidates.sort()[0];
}

// Done: completed in the last 14 days, most recent first.
export function doneTasks(tasks) {
  const cutoff = Date.now() - 14 * 24 * 3600 * 1000;
  const doneTime = (t) => toLocalDate(t.done_at)?.getTime() ?? 0;
  return tasks
    .filter((t) => !t.deleted && t.done && doneTime(t) >= cutoff)
    .sort((a, b) => doneTime(b) - doneTime(a));
}

// Projects: not deleted, ordered by position.
export function projectList(projects) {
  return projects
    .filter((p) => !p.deleted)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

// Open tasks belonging to a project, ordered by position.
export function projectTasks(tasks, projectId) {
  return tasks
    .filter((t) => !t.deleted && !t.done && t.project === projectId)
    .sort(compareByPosition);
}

// Count for the app badge: same rule as the Today view.
export function badgeCount(tasks) {
  return todayTasks(tasks).length;
}
