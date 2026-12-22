// App entry point: state, rendering, quick-add, editing, navigation.

import { getAllTasks, getAllProjects, putTask, putProject, getOutbox, getMeta, setMeta } from './storage.js';
import { newId, successorId } from './ids.js';
import {
  inboxTasks, todayTasks, upcomingTasks, doneTasks,
  projectList, projectTasks, badgeCount, todayStr, isOverdue, toLocalDate, toDateStr,
  compareByPosition, addInterval, hasRepeat, nextRepeatDate, ordinal,
} from './views.js';
import { attachDragReorder } from './drag.js';
import { updateBadge } from './badge.js';
import {
  login, getToken, queueChange, sync, startSync,
  getSyncStatus, isSignedOut, getLocalOnly, setLocalOnly, getUserEmail,
  initSyncMode,
} from './sync.js';
import { enableNotifications, disableNotifications, isSubscribed, canEnableNotifications } from './push.js';
import { downloadBackup, importBackup } from './backup.js';
import { APP_VERSION, SW_CACHE_VERSION, isServerConfigured } from './config.js';

// The static #load-fallback banner is the "the JS never ran" message, and it is
// the page's default state: it needs no script to appear. Reaching this line is
// itself the proof that the module loaded, so the banner's promise is no longer
// true — retire it here, as the first thing the module does, before any session
// check, login overlay, local read or sync can leave it sitting on screen.
//
// This is also what keeps the banner doing its real job: it is only ever hidden
// by a line of app.js, and a module that fails to load — a 404 on app.js, a
// syntax error in a file it imports, an import that throws during evaluation —
// never reaches this line, so the banner stays up over the blank dark page
// instead of pretending the app started.
const loadFallback = document.getElementById('load-fallback');
if (loadFallback) loadFallback.hidden = true;

let tasks = [];
let projects = [];
let currentView = 'inbox';
let currentProjectId = null;
let focusedTaskId = null;
// Set when a local read throws, and cleared by the next one that succeeds. The
// banner above is for "the JS didn't run"; this is for "the JS ran and couldn't
// read your tasks", which is a different problem with a different fix, so it gets
// its own message in the app UI rather than borrowing that banner.
let loadError = '';

const $ = (sel) => document.querySelector(sel);

// --- login / app visibility ---

function showApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
}

function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-error').hidden = true;
}

// Render the local task list from IndexedDB first (instant, no network), then
// kick off sync in the background. sync() is fire-and-forget: it is never
// awaited by the render path, so a hung or unreachable server can't block the
// UI.
async function enterApp() {
  showApp();
  await load();
  renderSyncStatus(); // background; updates the status line
  sync(); // background; never awaited
}

// --- topbar indicators ---

// Two small lights beside the gear button, each reporting a different reason
// why nothing may be syncing: the solid red dot is the network (browser
// connectivity), the hollow accent ring is the account.
function updateOfflineDot() {
  const dot = $('#offline-dot');
  dot.hidden = navigator.onLine;
}

// Whether there is a session to sync with: a stored token that sync.js hasn't
// found invalid. Both meanings (no token at all, or a token sync.js has found
// invalid) are fixed by the same action, so they share one indicator.
async function accountSignedIn() {
  return !isSignedOut() && !!(await getToken());
}

// The ring is shown whenever there is no session to sync with, and hidden
// whenever there is one, so a signed-in device sees no account indicator.
async function updateAccountDot() {
  const dot = $('#signedout-dot');
  if (!dot) return;
  dot.hidden = await accountSignedIn();
}

// --- version footer ---

// The version shown in the footer is the app version with the service worker
// cache number appended as the last part, e.g. "Tasks v1.0.11". Bumping
// SW_CACHE_VERSION in config.js therefore updates both the cache and the label.
function versionLabel() {
  return `Tasks v${APP_VERSION}.${SW_CACHE_VERSION}`;
}

// Sets the footer text. The row is always present below the tab bar (a child
// of #app, not #list, so render() never wipes it) so the tab bar sits at the
// same height on every view. The version label shows only on the Inbox view;
// on the other views the row is an invisible spacer of identical height (a
// non-breaking space) so nothing jumps when switching tabs.
function renderVersion() {
  const el = $('#version');
  if (!el) return;
  el.textContent = currentView === 'inbox' ? versionLabel() : '\u00a0';
}

// Status line at the end of the list: shows the last sync time (or a "Sync
// problem" message) and the number of unsent edits. Hidden when there's
// nothing to report (no sync yet, no pending edits).
async function renderSyncStatus() {
  const el = $('#sync-status');
  if (!el) return;
  const status = getSyncStatus();
  const outbox = await getOutbox();
  const pending = outbox.length;
  const bits = [];
  // Local-only mode has no server to report a last-sync time against, so the
  // status line always names the mode (plus any edits still sitting in the
  // outbox) instead of staying blank.
  if (getLocalOnly()) {
    bits.push('Local only');
  }
  if (status) {
    const ago = timeAgo(status.at);
    if (status.ok) {
      bits.push(`Synced ${ago}`);
    } else if (status.offline) {
      // No route to the server (network down / request timed out). This is the
      // common "away from home" case: the last real sync was fine, there's just
      // no network right now. "Offline" reads as a fact, not an alarm.
      bits.push('Offline');
    } else {
      // The server answered with a real error (5xx). A genuine problem.
      bits.push(`Sync problem · last success ${ago}`);
    }
  }
  if (pending > 0) {
    bits.push(`${pending} unsent`);
  }
  el.textContent = bits.join(' · ');
  el.hidden = bits.length === 0;
}

// Compact relative time: "just now", "5m ago", "3h ago", "2d ago".
function timeAgo(ms) {
  const diff = Date.now() - ms;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}

// --- action sheet (long-press menu for tasks and projects) ---

// A bottom sheet with a dimmed backdrop. Tapping the backdrop (i.e. anywhere
// else on the page) or pressing Escape dismisses it. The same sheet is used
// for both tasks and projects so they share one dismiss behavior.
const sheet = {
  open: false,
  onDismiss: null,
  show(items) {
    const root = $('#action-sheet');
    const panel = $('#action-sheet-panel');
    if (!root || !panel) return;
    panel.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.className = 'sheet-item' + (item.danger ? ' danger' : '');
      btn.textContent = item.label;
      btn.onclick = () => {
        this.hide();
        item.action();
      };
      panel.appendChild(btn);
    }
    root.hidden = false;
    this.open = true;
  },
  hide() {
    const root = $('#action-sheet');
    if (!root) return;
    root.hidden = true;
    this.open = false;
    const cb = this.onDismiss;
    this.onDismiss = null;
    if (cb) cb();
  },
};

// Wire the sheet to dismiss on a tap anywhere else on the page (the backdrop
// covers the whole viewport) and on Escape.
function initActionSheet() {
  const backdrop = $('#action-sheet-backdrop');
  if (backdrop) backdrop.addEventListener('click', () => sheet.hide());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheet.open) sheet.hide();
  });
}

// Long-press (500 ms) on a row opens the action sheet; a quick tap still
// triggers the row's normal action. Works for both mouse and touch.
function attachLongPress(el, onLongPress, onQuickTap) {
  let timer = null;
  let longFired = false;
  let startX = 0;
  let startY = 0;

  const start = (x, y) => {
    longFired = false;
    startX = x;
    startY = y;
    timer = setTimeout(() => {
      longFired = true;
      onLongPress();
    }, 500);
  };
  const cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    start(e.clientX, e.clientY);
  });
  el.addEventListener('pointermove', (e) => {
    if (timer && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) {
      cancel();
    }
  });
  el.addEventListener('pointerup', () => cancel());
  el.addEventListener('pointercancel', () => cancel());
  el.addEventListener('pointerleave', () => cancel());
  el.addEventListener('click', (e) => {
    if (longFired) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // A drag that just finished (started on the row's drag handle) ends with a
    // synthetic click that bubbles up to the row. Don't treat that as a tap, or
    // the editor would open right after a reorder.
    if (el._dragging) {
      el._dragging = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (onQuickTap) onQuickTap();
  });
}


async function load() {
  try {
    tasks = await getAllTasks();
    projects = await getAllProjects();
    loadError = '';
  } catch (ex) {
    // IndexedDB refused to open, or a read was interrupted. The lists stay empty
    // rather than half-populated, and the reason is reported where the list would
    // have been, so a blank Inbox never gets mistaken for "no tasks".
    tasks = [];
    projects = [];
    loadError = `Couldn't read local storage: ${ex?.message || ex || 'unknown error'}`;
  }
  render();
}

function projectName(id) {
  const p = projects.find((p) => p.id === id);
  return p ? p.name : null;
}

// The line shown where a list would be. A failed local read takes precedence over
// the view's usual "Nothing here." line: the list is empty, but only because
// storage didn't answer, and reporting that as an empty inbox would hide the one
// thing the user needs to act on.
function emptyMessage(text) {
  const p = document.createElement('p');
  p.className = 'empty' + (loadError ? ' load-error' : '');
  p.textContent = loadError || text;
  return p;
}

function nextPosition(list) {
  return list.length ? Math.max(...list.map((t) => t.position ?? 0)) + 1 : 1;
}

// Set the quick-add placeholder to match the current view. In the Projects
// view the field creates a project (so it says so); in an open project it
// adds to that project; everywhere else it adds a task.
//
// The Done view has no quick-add at all: there is nothing to add there, and
// hiding the field keeps the keyboard from opening when the tab is tapped on
// iOS (a focused input would pop the keyboard up and cover the list).
function setQuickAddPlaceholder() {
  const qa = $('#quick-add-input');
  if (!qa) return;
  if (currentView === 'done') {
    qa.hidden = true;
    return;
  }
  qa.hidden = false;
  if (currentView === 'projects' && !currentProjectId) {
    qa.placeholder = 'Add a project, then press Enter';
  } else if (currentView === 'projects' && currentProjectId) {
    qa.placeholder = `Add to ${projectName(currentProjectId) ?? 'project'}, then press Enter`;
  } else {
    qa.placeholder = 'Add a task, then press Enter';
  }
}

function render() {
  const title = $('#view-title');
  const list = $('#list');
  list.innerHTML = '';

  document.querySelectorAll('#tabs button').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === currentView);
  });

  // "‹ Projects" back link: shown only when a project is open. Set before any
  // early return below so it hides when we land on the project list.
  const back = $('#back-link');
  back.hidden = !(currentView === 'projects' && currentProjectId);

  let items = [];
  if (currentView === 'inbox') {
    title.textContent = 'Inbox';
    items = inboxTasks(tasks);
  } else if (currentView === 'today') {
    title.textContent = 'Today';
    items = todayTasks(tasks);
  } else if (currentView === 'upcoming') {
    title.textContent = 'Upcoming';
    renderUpcoming(list);
    updateBadge(badgeCount(tasks));
    setQuickAddPlaceholder();
    return;
  } else if (currentView === 'projects') {
    title.textContent = currentProjectId ? projectName(currentProjectId) ?? 'Projects' : 'Projects';
    if (currentProjectId) {
      items = projectTasks(tasks, currentProjectId);
    } else {
      renderProjects(list);
      updateBadge(badgeCount(tasks));
      setQuickAddPlaceholder();
      return;
    }
  } else if (currentView === 'done') {
    title.textContent = 'Completed';
    items = doneTasks(tasks);
  }

  if (items.length === 0) {
    list.appendChild(emptyMessage('Nothing here.'));
  } else {
    // Reordering is only meaningful where `position` defines the order: the
    // Today view and an open project. Other views sort by date/completion, so
    // their rows get no drag handle.
    const reorderable = currentView === 'today' || (currentView === 'projects' && currentProjectId);
    // Inside an open project the project name is redundant in each row.
    const hideProject = currentView === 'projects' && !!currentProjectId;
    for (const t of items) list.appendChild(taskRow(t, { reorderable, hideProject }));
    if (reorderable) {
      const rows = [...list.querySelectorAll('.task')];
      for (const row of rows) {
        attachDragReorder(row, row.querySelector('.drag-handle'), rows, (ids) => applyReorder(ids, 'tasks', tasks));
      }
    }
  }
  updateBadge(badgeCount(tasks));
  setQuickAddPlaceholder();
  renderVersion();
  renderSyncStatus(); // background; updates the status line
}

// Persist a new order for the currently displayed list. `orderedIds` is the
// top-to-bottom id order reported by the drag engine. The affected records are
// renumbered with `position` gaps of 1000 (matching the app's spacing so later
// inserts can land between them) and their `client_updated` bumped, then written
// back and queued for sync. A full reload re-renders the list in the new order.
// `collection` is 'tasks' or 'projects' so the same handler works for both.
async function applyReorder(orderedIds, collection, records) {
  const listEl = $('#list');
  const rowIds = [...listEl.querySelectorAll('.task')].map((r) => r.dataset.id);
  // Only act on ids that are actually in the current list (guards against a
  // stale callback firing after the view changed).
  const valid = orderedIds.filter((id) => rowIds.includes(id));
  if (valid.length !== rowIds.length || valid.length === 0) return;

  const byId = new Map(records.map((r) => [r.id, r]));
  const affected = valid.map((id) => byId.get(id)).filter(Boolean);
  const put = collection === 'projects' ? putProject : putTask;
  const now = Date.now();
  affected.forEach((r, i) => {
    r.position = i * 1000;
    r.client_updated = now;
  });
  for (const r of affected) {
    await put(r);
    await queueChange(collection, r);
  }
  await load();
  // Push the reorder to the server immediately so other devices see the new
  // order without waiting for the 60 s sync interval.
  sync();
}

function renderUpcoming(list) {
  const groups = upcomingTasks(tasks);
  if (groups.length === 0) {
    list.appendChild(emptyMessage('Nothing scheduled.'));
    return;
  }
  for (const [date, group] of groups) {
    const label = document.createElement('div');
    label.className = 'group-label';
    label.textContent = formatDateLabel(date);
    list.appendChild(label);
    for (const t of group) {
      // The group header already shows this date, so a row whose due date
      // matches it doesn't repeat it in the secondary line.
      const due = toLocalDate(t.due_date);
      const hideDate = due ? toDateStr(due) === date : false;
      list.appendChild(taskRow(t, { reorderable: false, hideDate }));
    }
  }
}

function renderProjects(list) {
  const list2 = projectList(projects);
  if (list2.length === 0) {
    list.appendChild(emptyMessage('No projects yet.'));
  }
  for (const p of list2) {
    const row = document.createElement('div');
    row.className = 'task';
    row.dataset.id = p.id;
    const count = projectTasks(tasks, p.id).length;
    row.innerHTML = `<div class="body"><div class="title"></div>
      <div class="meta">${count} open</div></div>`;
    row.querySelector('.title').textContent = p.name;
    attachLongPress(
      row,
      () => {
        sheet.show([
          { label: 'Rename', action: () => openProjectEditor(p) },
          { label: 'Delete', danger: true, action: () => deleteProjectById(p.id) },
        ]);
      },
      () => {
        currentProjectId = p.id;
        render();
      }
    );
    list.appendChild(row);
  }
  // Projects are ordered by `position`, so the list is reorderable by dragging a
  // row's handle — the same manual sort the task lists use. The drag engine
  // (drag.js) is generic: it reads each row's data-id and reports the new
  // top-to-bottom order, which applyReorder persists to the projects collection.
  const rows = [...list.querySelectorAll('.task')];
  for (const row of rows) {
    const handle = document.createElement('div');
    handle.className = 'drag-handle';
    handle.textContent = '⋮⋮';
    handle.title = 'Drag to reorder';
    handle.addEventListener('pointerdown', (e) => e.stopPropagation());
    row.appendChild(handle);
    attachDragReorder(row, handle, rows, (ids) => applyReorder(ids, 'projects', projects));
  }
}

function formatDateLabel(dateStr) {
  const today = todayStr();
  if (dateStr === today) return 'Today';
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  if (dateStr === tStr) return 'Tomorrow';
  const d = toLocalDate(dateStr);
  if (!d) return dateStr;
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

// Human label for a repeating task's cadence.
//
// "completion" mode (repeat_mode empty or "completion") uses the compact count
// form: "↻ 3d" for a count above 1, "↻ weekly"/"↻ monthly" for a count of 1.
// "schedule" mode (repeat_mode === "schedule") names the fixed cadence: a week
// repeat shows the weekday of the anchor (due/plan/today) — "↻ Mon" (or
// "↻ every 2w" for a 2-week cadence); a month repeat shows "↻ monthly" or the
// target day-of-month, e.g. "↻ monthly (15th)".
function formatRepeat(t) {
  const unit = t.repeat_unit;
  const every = Number(t.repeat_every) || 1;
  if (t.repeat_mode === 'schedule') {
    if (unit === 'week') {
      const d = toLocalDate(t.due_date || t.plan_date || todayStr());
      const day = d ? d.toLocaleDateString(undefined, { weekday: 'short' }) : '';
      return every > 1 ? `↻ every ${every}w` : `↻ ${day}`;
    }
    if (unit === 'month') {
      const ad = Number(t.repeat_anchor_day);
      if (ad >= 1 && ad <= 31) {
        return every > 1 ? `↻ every ${every}m (${ordinal(ad)})` : `↻ monthly (${ordinal(ad)})`;
      }
      return every > 1 ? `↻ every ${every}m` : '↻ monthly';
    }
    return every > 1 ? `↻ every ${every}d` : '↻ daily';
  }
  if (unit === 'day') return every > 1 ? `↻ ${every}d` : '↻ daily';
  if (unit === 'week') return every > 1 ? `↻ ${every}w` : '↻ weekly';
  if (unit === 'month') return every > 1 ? `↻ ${every}m` : '↻ monthly';
  return '↻';
}

function taskRow(t, opts = {}) {
  const row = document.createElement('div');
  row.className = 'task' + (t.done ? ' done' : '');
  row.dataset.id = t.id;

  const check = document.createElement('div');
  check.className = 'check';
  check.textContent = t.done ? '✓' : '';
  check.onclick = (e) => {
    e.stopPropagation();
    toggleDone(t);
  };

  // Drag handle: the only part of the row that starts a reorder drag, so the
  // rest of the row keeps its tap/long-press behavior and the list scrolls
  // normally. The handle is inert on non-reorderable rows (see render()).
  let handle = null;
  if (opts.reorderable) {
    handle = document.createElement('div');
    handle.className = 'drag-handle';
    handle.textContent = '⋮⋮';
    handle.title = 'Drag to reorder';
    handle.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  const body = document.createElement('div');
  body.className = 'body';
  const titleEl = document.createElement('div');
  titleEl.className = 'title';
  titleEl.textContent = t.title;
  body.appendChild(titleEl);

  const metaBits = [];
  if (t.project && !opts.hideProject) {
    const name = projectName(t.project);
    if (name) metaBits.push(name);
  }
  if (t.due_date && !opts.hideDate) {
    const span = document.createElement('span');
    const due = toLocalDate(t.due_date);
    span.textContent = formatDateLabel(due ? toDateStr(due) : t.due_date.slice(0, 10));
    if (!t.done && isOverdue(t)) span.className = 'overdue';
    metaBits.push(span);
  }
  // A small ↻ marks a repeating task in the row's secondary line.
  if (hasRepeat(t)) {
    const span = document.createElement('span');
    span.className = 'repeat';
    span.textContent = formatRepeat(t);
    span.title = 'Repeats';
    metaBits.push(span);
  }
  if (metaBits.length) {
    const meta = document.createElement('div');
    meta.className = 'meta';
    for (const [i, bit] of metaBits.entries()) {
      if (i) meta.appendChild(document.createTextNode(' · '));
      meta.appendChild(typeof bit === 'string' ? document.createTextNode(bit) : bit);
    }
    body.appendChild(meta);
  }

  // Layout: check (left) · body (fills) · ☀ plan · drag handle (far right).
  // The grip sits at the right edge like iOS Reminders/Mail, keeping it clear of
  // the left edge where Safari's back-swipe gesture starts.
  row.appendChild(check);
  row.appendChild(body);
  // The ☀ "plan for Today" button is meaningless on completed rows.
  if (!t.done) {
    const plan = document.createElement('div');
    plan.className = 'plan' + (t.plan_date ? ' filled' : '');
    plan.textContent = '☀';
    plan.title = t.plan_date ? 'Unplan from Today' : 'Plan for Today';
    plan.onclick = (e) => {
      e.stopPropagation();
      togglePlanDate(t);
    };
    row.appendChild(plan);
  }
  if (handle) row.appendChild(handle);
  attachLongPress(
    row,
    () => {
      focusedTaskId = t.id;
      sheet.onDismiss = () => { focusedTaskId = null; };
      sheet.show([
        { label: 'Edit', action: () => openTaskEditor(t) },
        { label: 'Delete', danger: true, action: () => deleteTaskById(t.id) },
      ]);
    },
    () => {
      focusedTaskId = t.id;
      openTaskEditor(t);
    }
  );
  return row;
}

async function toggleDone(t) {
  t.done = !t.done;
  t.done_at = t.done ? new Date().toISOString() : null;
  t.client_updated = Date.now();
  await putTask(t);
  await queueChange('tasks', t);
  // Completing a repeating task spawns exactly one successor (the next
  // occurrence). Unchecking (done -> false) does nothing here, so a done
  // repeating task keeps its successor; re-completing it finds the same
  // successor id and creates nothing new.
  if (t.done) await createSuccessor(t);
  await load();
  // Defensive: a sync pull that raced ahead of the push can merge the server's
  // pre-completion copy back into IndexedDB between our putTask and load(),
  // making a just-completed task reappear. If that happened, re-read and
  // re-render so the item disappears immediately (the merge guard in sync.js
  // is the primary fix; this closes the remaining race window).
  if (t.done) {
    const fresh = await getAllTasks();
    const reread = fresh.find((x) => x.id === t.id);
    if (reread && reread.done !== true) await load();
  }
}

// Create the next occurrence of a repeating task. The successor id is
// deterministic (SHA-256 of the original id + "next"), so completing the same
// task twice — or a copy arriving from another device — never creates a second
// successor: if a task with that id already exists locally, we skip creation.
//
// The successor copies title/notes/project/repeat fields and is not done. Its
// date depends on the repeat mode:
//   - "completion" (repeat_mode empty/"completion"): next = today (local) +
//     repeat_every of repeat_unit (the interval from when it was completed).
//   - "schedule": next = the next future fixed occurrence, computed from the
//     anchor (due_date, else plan_date, else today) + repeat_every units,
//     skipping ahead one interval at a time while the result is still in the
//     past. For monthly repeats the target day-of-month is repeat_anchor_day,
//     clamped to the last day of the target month.
// The successor's due_date is `next` if the original had one; its plan_date is
// `next` if the original had one (or if it had no due_date); so a task with
// neither date gets plan_date = `next` (it lands in Today/Upcoming, not the
// dateless Inbox).
async function createSuccessor(original) {
  if (!hasRepeat(original)) return;
  const id = await successorId(original.id);
  if (!id) return;
  if (tasks.some((x) => x.id === id)) return; // successor already exists
  const today = todayStr();
  const isSchedule = original.repeat_mode === 'schedule';
  const next = isSchedule
    ? nextRepeatDate(original, today)
    : addInterval(today, original.repeat_every, original.repeat_unit);
  const successor = {
    id,
    title: original.title,
    notes: original.notes || '',
    project: original.project || null,
    due_date: original.due_date ? next : null,
    plan_date: original.due_date ? null : next,
    repeat_every: original.repeat_every,
    repeat_unit: original.repeat_unit,
    repeat_mode: original.repeat_mode ?? '',
    repeat_anchor_day: original.repeat_anchor_day ?? null,
    done: false,
    done_at: null,
    position: original.position ?? 0,
    deleted: false,
    client_updated: Date.now(),
  };
  await putTask(successor);
  await queueChange('tasks', successor);
}

// Toggle plan_date between today's date and empty.
async function togglePlanDate(t) {
  t.plan_date = t.plan_date ? null : todayStr();
  t.client_updated = Date.now();
  await putTask(t);
  await queueChange('tasks', t);
  await load();
}

async function quickAdd(text) {
  // On the Projects list (no project open) the field creates a project.
  if (currentView === 'projects' && !currentProjectId) {
    const p = {
      id: newId(),
      name: text,
      position: nextPosition(projectList(projects)),
      deleted: false,
      client_updated: Date.now(),
    };
    await putProject(p);
    await queueChange('projects', p);
    await load();
    return;
  }
  const target = currentView === 'projects' && currentProjectId ? currentProjectId : null;
  const siblings = target ? projectTasks(tasks, target) : inboxTasks(tasks);
  const task = {
    id: newId(),
    title: text,
    notes: '',
    project: target,
    due_date: null,
    plan_date: currentView === 'today' ? todayStr() : null,
    done: false,
    done_at: null,
    position: nextPosition(siblings),
    deleted: false,
    client_updated: Date.now(),
  };
  await putTask(task);
  await queueChange('tasks', task);
  await load();
  // On the Upcoming tab a task with no date would vanish into the Inbox, so
  // open the editor to let the user set a due date. If they save without one
  // the task simply lands in the Inbox (the intended fallback).
  if (currentView === 'upcoming') openTaskEditor(task);
}

function openTaskEditor(t) {
  const ed = $('#task-editor');
  $('#ed-title').value = t.title;
  $('#ed-notes').value = t.notes || '';
  $('#ed-due').value = t.due_date ? t.due_date.slice(0, 10) : '';
  $('#ed-start').value = t.plan_date ? t.plan_date.slice(0, 10) : '';
  // The Today toggle is on when the task is planned for today or earlier.
  $('#ed-today').checked = !!t.plan_date && t.plan_date.slice(0, 10) <= todayStr();
  const sel = $('#ed-project');
  sel.innerHTML = '';
  const inboxOpt = document.createElement('option');
  inboxOpt.value = '';
  inboxOpt.textContent = 'Inbox';
  sel.appendChild(inboxOpt);
  for (const p of projectList(projects)) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    sel.appendChild(opt);
  }
  sel.value = t.project || '';
  // Repeat: the select holds the unit ("" = Never) and the number the count.
  // An empty/0 repeat_every or missing unit means "no repeat".
  $('#ed-repeat').value = hasRepeat(t) ? t.repeat_unit : '';
  $('#ed-repeat-every').value = Number(t.repeat_every) > 0 ? t.repeat_every : 1;
  $('#ed-repeat-mode').checked = t.repeat_mode === 'schedule';
  syncRepeatClear();
  ed.dataset.taskId = t.id;
  syncStartClear();
  ed.showModal();
  // Don't auto-focus the title field: on iOS a focused input pops the keyboard
  // up, which shrinks the dialog and hides most of it. The user taps the field
  // they want to edit; the whole dialog stays visible until then.
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
}

// Keep the Start-date clear (×) button visible only when a start date is set,
// and keep the Today toggle in sync with the Start field: setting a start date
// of today or earlier turns the toggle on; a future or empty date turns it off.
function syncStartClear() {
  const start = $('#ed-start');
  const clear = $('#ed-start-clear');
  const today = $('#ed-today');
  if (!start || !clear || !today) return;
  clear.hidden = !start.value;
  today.checked = !!start.value && start.value <= todayStr();
}

// Show the repeat count input and the "On a fixed schedule" toggle only when a
// unit (Days/Weeks/Months) is chosen; "Never" hides both. Also updates the unit
// label ("days"/"weeks"/"months") so the row reads e.g. "Every [3] days".
function syncRepeatClear() {
  const unit = $('#ed-repeat');
  const every = $('#ed-repeat-every');
  const wrap = $('#ed-repeat-every-wrap');
  const label = $('#ed-repeat-every-unit');
  const modeWrap = $('#ed-repeat-mode-wrap');
  const mode = $('#ed-repeat-mode');
  if (!unit || !every || !wrap || !label || !modeWrap || !mode) return;
  const show = unit.value !== '';
  wrap.hidden = !show;
  every.hidden = !show;
  label.textContent = unit.value + 's';
  modeWrap.hidden = !show;
}

async function saveTask() {
  const id = $('#task-editor').dataset.taskId;
  const t = tasks.find((x) => x.id === id);
  if (!t) return;
  t.title = $('#ed-title').value.trim() || t.title;
  t.notes = $('#ed-notes').value.trim();
  t.due_date = $('#ed-due').value || null;
  // The Start date is the source of truth for plan_date, except that the
  // Today toggle forces it to today (on) or clears it (off).
  t.plan_date = $('#ed-today').checked ? todayStr() : ($('#ed-start').value || null);
  t.project = $('#ed-project').value || null;
  // Repeat: "Never" clears the repeat fields; otherwise store the chosen unit
  // and the count (min 1, default 1 when the field is empty).
  const repeatUnit = $('#ed-repeat').value;
  if (repeatUnit) {
    const every = parseInt($('#ed-repeat-every').value, 10);
    t.repeat_every = Number.isFinite(every) && every > 0 ? every : 1;
    t.repeat_unit = repeatUnit;
    // The "On a fixed schedule" checkbox: checked = "schedule" mode, unchecked
    // = "completion" (the legacy default; an empty repeat_mode means the same).
    const isSchedule = $('#ed-repeat-mode').checked;
    t.repeat_mode = isSchedule ? 'schedule' : 'completion';
    // A fixed-schedule monthly repeat targets a specific day-of-month, taken
    // from the task's due date (else start date, else today). Other units and
    // completion mode carry no anchor day.
    if (isSchedule && repeatUnit === 'month') {
      const anchor = toLocalDate(t.due_date || t.plan_date || todayStr());
      t.repeat_anchor_day = anchor ? anchor.getDate() : null;
    } else {
      t.repeat_anchor_day = null;
    }
  } else {
    t.repeat_every = 0;
    t.repeat_unit = '';
    t.repeat_mode = '';
    t.repeat_anchor_day = null;
  }
  t.client_updated = Date.now();
  await putTask(t);
  await queueChange('tasks', t);
  $('#task-editor').close();
  await load();
}

async function deleteTask() {
  const id = $('#task-editor').dataset.taskId;
  await deleteTaskById(id);
  $('#task-editor').close();
}

// Duplicate a task: a new copy with a fresh id, the same title (no suffix),
// and the same notes/project/due_date/plan_date. The copy is not done and its
// done_at is empty. It is placed just after the original in the original's
// list (its project, or the Inbox if the original has no project). Returns the
// new task, or null if the original no longer exists.
async function duplicateTask(t) {
  const original = tasks.find((x) => x.id === t.id);
  if (!original) return null;
  const copy = {
    id: newId(),
    title: original.title,
    notes: original.notes || '',
    project: original.project || null,
    due_date: original.due_date ?? null,
    plan_date: original.plan_date || null,
    repeat_every: original.repeat_every ?? 0,
    repeat_unit: original.repeat_unit ?? '',
    repeat_mode: original.repeat_mode ?? '',
    repeat_anchor_day: original.repeat_anchor_day ?? null,
    done: false,
    done_at: null,
    position: (original.position ?? 0) + 1,
    deleted: false,
    client_updated: Date.now(),
  };
  await putTask(copy);
  await queueChange('tasks', copy);
  await load();
  highlightRow(copy.id);
  return copy;
}

// Briefly flash a row (by id) so the user can spot a freshly created task.
// No-op if the row isn't currently rendered (e.g. the copy landed in a view
// that isn't showing) — the task still exists, it just isn't visible here.
function highlightRow(id) {
  const row = $(`#list .task[data-id="${id}"]`);
  if (!row) return;
  row.classList.add('flash');
  row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  row.addEventListener('animationend', () => row.classList.remove('flash'), { once: true });
}

// Delete a task by id (used by the action sheet, which has no open dialog).
async function deleteTaskById(id) {
  const t = tasks.find((x) => x.id === id);
  if (!t) return;
  t.deleted = true;
  t.client_updated = Date.now();
  await putTask(t);
  await queueChange('tasks', t);
  await load();
}

function openProjectEditor(p) {
  const ed = $('#project-editor');
  $('#proj-name').value = p ? p.name : '';
  ed.dataset.projectId = p ? p.id : '';
  ed.showModal();
  // Same as the task editor: don't let the name field grab focus, so the iOS
  // keyboard stays down and the whole dialog is visible.
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
}

async function saveProject() {
  const name = $('#proj-name').value.trim();
  if (!name) return;
  const id = $('#project-editor').dataset.projectId;
  let p = projects.find((x) => x.id === id);
  if (!p) {
    p = {
      id: newId(),
      name,
      position: nextPosition(projectList(projects)),
      deleted: false,
      client_updated: Date.now(),
    };
  } else {
    p.name = name;
    p.client_updated = Date.now();
  }
  await putProject(p);
  await queueChange('projects', p);
  $('#project-editor').close();
  // A brand-new project opens immediately, so the next quick-add entry lands in
  // it. Renaming an existing project just returns to the project list.
  currentProjectId = p.id;
  await load();
}

async function deleteProject() {
  const id = $('#project-editor').dataset.projectId;
  if (!id) return;
  await deleteProjectById(id);
  $('#project-editor').close();
}

// Delete a project by id (used by the action sheet, which has no open dialog).
async function deleteProjectById(id) {
  const p = projects.find((x) => x.id === id);
  if (!p) return;
  p.deleted = true;
  p.client_updated = Date.now();
  await putProject(p);
  await queueChange('projects', p);
  for (const t of tasks) {
    if (t.project === id && !t.deleted) {
      t.project = null;
      t.client_updated = Date.now();
      await putTask(t);
      await queueChange('tasks', t);
    }
  }
  currentProjectId = null;
  await load();
}

function setView(view) {
  currentView = view;
  currentProjectId = null;
  if (sheet.open) sheet.hide();
  render();
}

// --- wiring ---

$('#tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-view]');
  if (btn) setView(btn.dataset.view);
});

// "‹ Projects" back link returns to the project list.
$('#back-link').addEventListener('click', () => setView('projects'));

$('#quick-add').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#quick-add-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  quickAdd(text);
});

$('#task-editor-form').addEventListener('submit', (e) => {
  e.preventDefault();
  saveTask();
});
$('#ed-delete').onclick = deleteTask;
// "Duplicate" makes a single copy of the task (same title/dates, not done).
$('#ed-duplicate').onclick = async () => {
  const t = tasks.find((x) => x.id === $('#task-editor').dataset.taskId);
  if (t) await duplicateTask(t);
};

// Start-date clear button and Today-toggle interplay in the task editor.
$('#ed-start-clear').onclick = () => {
  $('#ed-start').value = '';
  syncStartClear();
};
$('#ed-start').addEventListener('input', syncStartClear);
$('#ed-today').addEventListener('change', () => {
  const start = $('#ed-start');
  if ($('#ed-today').checked) start.value = todayStr();
  else start.value = '';
  syncStartClear();
});
// Show/hide the repeat count input when the unit changes.
$('#ed-repeat').addEventListener('change', syncRepeatClear);
// Tapping the repeat count box selects all of its contents, so typing replaces
// the value instead of inserting at the cursor.
$('#ed-repeat-every').addEventListener('focus', (e) => e.target.select());

$('#project-editor-form').addEventListener('submit', (e) => {
  e.preventDefault();
  saveProject();
});
$('#proj-delete').onclick = deleteProject;

// Login form.
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#login-email').value.trim();
  const password = $('#login-password').value;
  const err = $('#login-error');
  try {
    await login(email, password);
    await enterApp();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

// "Continue locally" is a decision, not a way to skip a screen: it turns the mode
// on for real, so the choice is remembered, the status line leads with "Local
// only", and the gate does not come back on the next reload. setLocalOnly writes
// the flag and dispatches 'sync-mode', which re-renders the Settings rows, so the
// toggle reads checked from then on.
$('#login-skip').onclick = async () => {
  await setLocalOnly(true);
  await enterApp();
};

// Re-render when sync merges new/changed records from the server.
// Skip the re-render while a task or project edit dialog is open so the
// user's in-progress edits aren't clobbered.
window.addEventListener('sync-merged', () => {
  if ($('#task-editor').open || $('#project-editor').open) return;
  load();
});

// Update the status line and the lights when sync records a success or failure,
// or a token turns out to be invalid.
window.addEventListener('sync-status', () => {
  if ($('#app').hidden) return;
  updateAccountDot();
  renderSyncStatus();
});

// Topbar lights: the red dot tracks browser connectivity, the accent ring tracks
// whether there is an account to sync with. Both are refreshed on load, on
// connectivity change, and on the events below.
updateOfflineDot();
updateAccountDot();
window.addEventListener('online', () => { updateOfflineDot(); renderSyncStatus(); });
window.addEventListener('offline', () => { updateOfflineDot(); renderSyncStatus(); });

// Both lights come and go with sign-in state: the accent ring appears on a 401,
// and the status line explains how to get back.
window.addEventListener('sync-mode', () => {
  updateAccountDot();
  renderSyncStatus();
});

// Version footer: set its text for the current view. The row is always present
// (constant height); the label shows only on the Inbox view. render() re-calls
// this on every view switch to keep the text in sync.
renderVersion();

// Action sheet: dismiss on a tap anywhere else on the page or on Escape.
initActionSheet();

// Tapping the backdrop of an open editor dialog (anywhere outside the dialog)
// closes it and discards unsaved edits — the same as Cancel. Only the Save
// button persists changes.
for (const id of ['task-editor', 'project-editor']) {
  const dlg = document.getElementById(id);
  if (dlg) dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
}

// Tapping the list background (not a row or button) blurs the focused input so
// the iOS keyboard dismisses. Tapping a row or button is left alone, and the
// quick-add field is outside #list so pressing Enter in it keeps focus.
$('#list').addEventListener('click', (e) => {
  if (e.target.closest('.task, button, input, textarea, select, a')) return;
  const active = document.activeElement;
  if (active && typeof active.blur === 'function') active.blur();
});

// --- Settings dialog ---
//
// Opened from the gear button in the topbar. All notification and sync controls
// live here, and each action reports its result inline in #set-msg. Closing is
// explicit (✕ or Done), so a mis-tap can't silently discard a half-configured
// import.

// Whether the sign-in form is open in place of the Account row's button.
let accountFormOpen = false;

// Report a result (or an error) inline, in the row under the backup buttons.
function showSetMsg(text, isError) {
  const msg = $('#set-msg');
  msg.textContent = text;
  msg.classList.toggle('err', !!isError);
  msg.hidden = !text;
}

// Reflect the current subscription state on the Notifications row. The button
// label names the action ("Turn off"/"Enable"), and the note explains what the
// row does — or why it's unavailable.
async function renderNotifyRow() {
  const btn = $('#set-notify-btn');
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !canEnableNotifications()) {
    btn.disabled = true;
    btn.textContent = 'Unavailable';
    btn.classList.remove('active');
    $('#set-notify-note').textContent = 'A sync server has to be configured before reminders can be delivered.';
    return;
  }
  const subscribed = await isSubscribed();
  btn.disabled = false;
  btn.textContent = subscribed ? 'Turn off' : 'Enable';
  btn.classList.toggle('active', subscribed);
  $('#set-notify-note').textContent = 'Remind me about due tasks.';
}

// The rows that talk to a server are only offered when there is one to talk to.
// Nothing here is inferred from the URL: a server is a declared fact (config.js),
// and with no server declared the dialog says so once, in its own row, and drops
// the rest. Backup stays — it's the only way to get tasks off the device.
function renderSyncRows() {
  const hasServer = isServerConfigured();
  accountFormOpen = false;
  $('#set-noserver').hidden = hasServer;
  $('#set-local-row').hidden = !hasServer;
  $('#set-account-row').hidden = !hasServer;
  $('#set-account-form').hidden = true;
  $('#set-local').checked = getLocalOnly();
}

// The Account row's form and its button are two views of one action: the button
// opens the form, and the form takes the button's place while it's open, so an
// account change never takes you out of the dialog.
function showAccountForm(open) {
  accountFormOpen = !!open;
  $('#set-account-form').hidden = !accountFormOpen;
  if (accountFormOpen) {
    $('#set-email').focus();
  } else {
    // Don't leave a typed password sitting in the DOM once the form is closed.
    $('#set-password').value = '';
  }
  renderAccountRow();
}

// The note always says which state the device is in, and the button appears only
// in the one state where there is something to fix. Local-only has nothing to sign
// in to, a live session has nothing to change, and only a device without a token —
// either never signed in here or one the server rejected — has a session to start
// over. Nothing on this row can end one; that's the Local-only switch's job.
async function renderAccountRow() {
  const localOnly = getLocalOnly();
  const hasSession = await accountSignedIn();

  if (localOnly) {
    $('#set-account-note').textContent = 'Sync is off.';
  } else if (hasSession) {
    $('#set-account-note').textContent = `Signed in as ${(await getUserEmail()) || 'this device'}.`;
  } else {
    $('#set-account-note').textContent = 'Not signed in. Sign in to sync with the server.';
  }

  $('#set-account-btn').hidden = accountFormOpen || localOnly || hasSession;
}

// Render the whole dialog. Called on open and after any action that changes
// state, so every row always reflects live state.
function renderSettings() {
  showSetMsg('');
  renderSyncRows(); // hides the rows that have nothing to talk to, and restores the rest
  renderNotifyRow();
  showAccountForm(false); // also re-renders the Account row
}

$('#settings-btn')?.addEventListener('click', () => {
  renderSettings();
  const dlg = $('#settings');
  dlg.showModal();
  // Same as the editor dialogs: blur the gear button so the on-screen
  // keyboard on iOS doesn't jump back up.
  const active = document.activeElement;
  if (active && typeof active.blur === 'function') active.blur();
});

$('#settings-close')?.addEventListener('click', () => $('#settings').close());
$('#settings-done')?.addEventListener('click', () => $('#settings').close());

// Notifications row: same enable/disable flow as the topbar bell, minus the
// Inbox-view visibility rules. Errors are reported inline, not via the bell.
$('#set-notify-btn')?.addEventListener('click', async () => {
  const subscribed = await isSubscribed();
  try {
    if (subscribed) {
      await disableNotifications();
    } else {
      const label =
        /iphone|ipad|ipod/i.test(navigator.userAgent) ? 'iPhone' :
        /mac/i.test(navigator.userAgent) ? 'Mac' :
        /android/i.test(navigator.userAgent) ? 'Android' : 'device';
      await enableNotifications(label);
    }
  } catch (ex) {
    showSetMsg(ex.message || "Couldn't change the notification setting.", true);
    return;
  }
  await renderNotifyRow();
  showSetMsg(subscribed ? 'Notifications turned off.' : 'Notifications turned on.');
});

// Local-only row: stops syncing with the server. sync.js dispatches 'sync-mode'
// and 'sync-status', so the status line updates on its own.
//
// Turning the mode OFF is a promise to sync again, and a device that has promised
// to sync needs a session to keep it. When there is no session to resume, the
// sign-in form opens here in the Account row — the same place the button opens it
// from — rather than dropping the user back through the full-screen gate.
$('#set-local')?.addEventListener('change', async () => {
  const on = $('#set-local').checked;
  await setLocalOnly(on);
  renderSyncStatus();
  renderAccountRow();
  if (!on && isServerConfigured() && !(await accountSignedIn())) {
    showAccountForm(true);
  }
});

// Account row: the button appears only when there is a session to start (a dead
// or missing token), and it only ever opens the form. Nothing on this row ends a
// session — turning the connection back off is the Local-only switch's job.
$('#set-account-btn')?.addEventListener('click', () => {
  showSetMsg('');
  showAccountForm(true);
});

$('#set-account-cancel')?.addEventListener('click', () => {
  showAccountForm(false);
  showSetMsg('');
});

$('#set-account-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#set-account-submit');
  const email = $('#set-email').value.trim();
  const password = $('#set-password').value;
  btn.disabled = true;
  try {
    await login(email, password);
  } catch (ex) {
    // Keep the form open with the fields filled so the password can be fixed.
    showSetMsg(ex.message || 'Could not sign in.', true);
    btn.disabled = false;
    return;
  }
  // With a live session there is nothing left for the button to do, so it goes
  // away with the form and the note takes over.
  btn.disabled = false;
  showAccountForm(false);
  updateAccountDot();
  showSetMsg(`Signed in as ${email}.`);
  sync(); // flush the outbox with the new token
});

// The session state changed (a sign-in, or a token sync.js found invalid): update
// the topbar ring, and the Account row if the dialog is open.
window.addEventListener('sync-signedout', () => {
  updateAccountDot();
  if ($('#settings').open) renderAccountRow();
});

// Backup row: Export downloads a snapshot JSON. Import replaces the local
// database with the snapshot (clearing the outbox first), then reloads the
// app state so the imported records show up.
$('#set-export')?.addEventListener('click', async () => {
  try {
    const { tasks, projects } = await downloadBackup();
    showSetMsg(
      `Exported ${tasks} ${tasks === 1 ? 'task' : 'tasks'}, ` +
      `${projects} ${projects === 1 ? 'project' : 'projects'}.`
    );
  } catch (ex) {
    showSetMsg(ex.message || 'Export failed.', true);
  }
});

$('#set-import')?.addEventListener('click', () => $('#set-file').click());

$('#set-file')?.addEventListener('change', async () => {
  const input = $('#set-file');
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const { tasks, projects } = await importBackup(data);
    showSetMsg(
      `Imported ${tasks} ${tasks === 1 ? 'task' : 'tasks'}, ` +
      `${projects} ${projects === 1 ? 'project' : 'projects'}.`
    );
  } catch (ex) {
    showSetMsg(ex.message || 'Import failed.', true);
  } finally {
    // Clear the picker so the same file can be chosen again if needed.
    input.value = '';
  }
  await load();
});

// Re-render the dialog when sync mode changes (e.g. the Local-only toggle was
// switched from elsewhere, or a 401 wiped the token).
window.addEventListener('sync-mode', () => {
  if (!$('#settings').open) return;
  renderSettings();
});

// When the service worker opens the app from a notification tap, switch to
// the requested view (Today) and refresh.
window.addEventListener('message', (e) => {
  if (e.data?.type === 'open-view') {
    setView(e.data.view || 'today');
    load();
  }
});

// Keyboard shortcuts: n = new task, 1-5 = switch views.
document.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (typing) return;
  if (e.key === 'n') {
    e.preventDefault();
    $('#quick-add-input').focus();
  } else if (e.key === 't' && focusedTaskId) {
    e.preventDefault();
    const t = tasks.find((x) => x.id === focusedTaskId);
    if (t) togglePlanDate(t);
  } else if (['1', '2', '3', '4', '5'].includes(e.key)) {
    setView(['inbox', 'today', 'upcoming', 'projects', 'done'][Number(e.key) - 1]);
  }
});

// Ask the browser to persist storage (reduces iOS eviction risk).
if ('storage' in navigator && 'persist' in navigator.storage) {
  navigator.storage.persist().catch(() => {});
}

// Reload when the tab regains focus (cheap local refresh).
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});

// Startup: open straight to the local task list, rendered from IndexedDB with no
// network (see enterApp). The full-screen sign-in is a screen a deployment with a
// server can show, and only when there is nothing to lose by showing it: no
// session to resume, and nothing already on the device to orphan.
//
// Neither of those holds on a device that has no server declared — there is
// nothing to sign in to, so the gate is skipped entirely and the app starts
// local-only. Nor does it hold once the user has chosen to work locally: the
// persisted flag is a decision, not a state to be asked about again on every
// reload. Otherwise all edits stay queued in the outbox until sign-in succeeds.
(async () => {
  const [token, existingTasks, existingProjects] = await Promise.all([
    getToken(),
    getAllTasks(),
    getAllProjects(),
  ]);
  const hasLocalData = existingTasks.length > 0 || existingProjects.length > 0;
  const localOnly = await initSyncMode();
  const gated = isServerConfigured() && !localOnly && !token && !hasLocalData;
  if (gated) {
    showLogin(); // first-ever launch, nothing to show
  } else {
    await enterApp();
  }
  // Register the sync triggers (online, focus, visibility, 60 s interval) so
  // the outbox is pushed as soon as the device comes back online — even if the
  // app was already open when the connection returned.
  startSync();
})();

// Exported for the automated test harness (no-op in normal use).
export { load, quickAdd, togglePlanDate, openTaskEditor, saveTask, setView, enterApp, showLogin, duplicateTask };

