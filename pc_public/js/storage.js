// IndexedDB storage layer: all reads and writes go through here.

const DB_NAME = 'tasks';
const DB_VERSION = 5;
const TASKS = 'tasks';
const PROJECTS = 'projects';
const OUTBOX = 'outbox';
const META = 'meta';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction;
      if (!db.objectStoreNames.contains(TASKS)) {
        const store = db.createObjectStore(TASKS, { keyPath: 'id' });
        store.createIndex('project', 'project');
        store.createIndex('due_date', 'due_date');
        store.createIndex('plan_date', 'plan_date');
      } else if (!tx.objectStore(TASKS).indexNames.contains('plan_date')) {
        // v1 -> v2: add the plan_date index to existing databases.
        // (db.objectStore() is only valid inside a transaction, so use
        // req.transaction.objectStore() here.)
        tx.objectStore(TASKS).createIndex('plan_date', 'plan_date');
      }
      if (!db.objectStoreNames.contains(PROJECTS)) {
        db.createObjectStore(PROJECTS, { keyPath: 'id' });
      }
      // v3: outbox of pending changes + key/value meta (sync cursors).
      if (!db.objectStoreNames.contains(OUTBOX)) {
        db.createObjectStore(OUTBOX, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META, { keyPath: 'key' });
      }
      // Migrate existing tasks: a missing plan_date means "none" (v2), a
      // missing repeat_every/repeat_unit means "no repeat" (v4), and a missing
      // repeat_mode/repeat_anchor_day means "completion" / no anchor (v5).
      // (In onupgradeneeded, req.result is the transaction, not the database,
      // so object stores must be obtained from the transaction.)
      const store = tx.objectStore(TASKS);
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          if (cursor.value.plan_date === undefined) cursor.value.plan_date = null;
          if (cursor.value.repeat_every === undefined) cursor.value.repeat_every = 0;
          if (cursor.value.repeat_unit === undefined) cursor.value.repeat_unit = '';
          if (cursor.value.repeat_mode === undefined) cursor.value.repeat_mode = '';
          if (cursor.value.repeat_anchor_day === undefined) cursor.value.repeat_anchor_day = null;
          cursor.update(cursor.value);
          cursor.continue();
        }
      };
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(db, stores, mode) {
  return db.transaction(stores, mode);
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllTasks() {
  const db = await openDB();
  return reqToPromise(tx(db, [TASKS], 'readonly').objectStore(TASKS).getAll());
}

async function getAllProjects() {
  const db = await openDB();
  return reqToPromise(tx(db, [PROJECTS], 'readonly').objectStore(PROJECTS).getAll());
}

async function putTask(task) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = tx(db, [TASKS], 'readwrite');
    t.objectStore(TASKS).put(task);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

async function putProject(project) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = tx(db, [PROJECTS], 'readwrite');
    t.objectStore(PROJECTS).put(project);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// Delete a record by id. Used to clean up a locally-created record whose push
// to the server failed (the server rejected it, so the local copy is a ghost).
async function deleteTask(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = tx(db, [TASKS], 'readwrite');
    t.objectStore(TASKS).delete(id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

async function deleteProject(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = tx(db, [PROJECTS], 'readwrite');
    t.objectStore(PROJECTS).delete(id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// --- outbox: pending changes waiting to be pushed to the server ---

async function getOutbox() {
  const db = await openDB();
  return reqToPromise(tx(db, [OUTBOX], 'readonly').objectStore(OUTBOX).getAll());
}

async function addToOutbox(entry) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = tx(db, [OUTBOX], 'readwrite');
    t.objectStore(OUTBOX).put(entry);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

async function removeOutbox(ids) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = tx(db, [OUTBOX], 'readwrite');
    for (const id of ids) t.objectStore(OUTBOX).delete(id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// --- meta: key/value store for sync cursors and auth ---

async function getMeta(key) {
  const db = await openDB();
  const rec = await reqToPromise(tx(db, [META], 'readonly').objectStore(META).get(key));
  return rec ? rec.value : null;
}

async function setMeta(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = tx(db, [META], 'readwrite');
    t.objectStore(META).put({ key, value });
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export {
  getAllTasks, getAllProjects, putTask, putProject,
  deleteTask, deleteProject,
  getOutbox, addToOutbox, removeOutbox,
  getMeta, setMeta,
};

