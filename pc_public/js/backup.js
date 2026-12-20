// backup.js — plain JSON backup / restore for the local database.
//
// The backup file is a single JSON document:
//   { app: 'tasks', version: 1, exported_at, tasks: [...], projects: [...] }
// Meta (auth token, sync cursors) and the outbox are intentionally excluded:
//   - meta holds the server token, which must never leave the device in a
//     user-visible file;
//   - outbox entries are unsent copies of records already in the database,
//     and the import clears them, so the imported snapshot is authoritative.
//
// Import replaces the local database entirely: every existing task and project
// is deleted before the snapshot records are written, and the outbox is
// emptied so stale push copies can't overwrite the restored data on next sync.

import {
  getAllTasks, getAllProjects, putTask, putProject,
  deleteTask, deleteProject, getOutbox, removeOutbox,
} from './storage.js';

const APP_NAME = 'tasks';
const BACKUP_VERSION = 1;

// Build the snapshot object (reads only, writes nothing).
export async function buildBackup() {
  const [tasks, projects] = await Promise.all([getAllTasks(), getAllProjects()]);
  return {
    app: APP_NAME,
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    tasks,
    projects,
  };
}

// Serialize the snapshot and trigger a browser download. Returns the data so
// callers can report counts ("Exported 12 tasks, 3 projects").
export async function downloadBackup() {
  const data = await buildBackup();
  const stamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${APP_NAME}-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { tasks: data.tasks.length, projects: data.projects.length };
}

// Validate a parsed backup document. Throws a human-readable error if the
// shape is wrong (wrong file, truncated download, hand-edited JSON).
function normalizeBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Backup file is not valid JSON.');
  }
  if (!Array.isArray(data.tasks) || !Array.isArray(data.projects)) {
    throw new Error('Backup file is missing a "tasks" or "projects" list.');
  }
  return { tasks: data.tasks, projects: data.projects };
}

// Replace the local database with the snapshot and clear the pending outbox.
// Returns counts of imported records.
export async function importBackup(data) {
  const { tasks, projects } = normalizeBackup(data);

  const [localTasks, localProjects, outbox] = await Promise.all([
    getAllTasks(), getAllProjects(), getOutbox(),
  ]);

  // Delete everything local, then write the snapshot.
  await Promise.all(localTasks.map((t) => deleteTask(t.id)));
  await Promise.all(localProjects.map((p) => deleteProject(p.id)));
  await Promise.all(tasks.map((t) => putTask(t)));
  await Promise.all(projects.map((p) => putProject(p)));

  // Drop unsent push copies: the restored records are now authoritative,
  // and a stale outbox entry would otherwise overwrite them on the next sync.
  if (outbox.length > 0) {
    await removeOutbox(outbox.map((e) => e.id));
  }

  return { tasks: tasks.length, projects: projects.length };
}