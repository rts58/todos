// Bootstraps the Tasks app collections and the single app user.
// Safe to re-run: every step checks whether it already exists.

migrate((app) => {
  const find = (name) => {
    try { return app.findCollectionByNameOrId(name); } catch (_) { return null; }
  };
  const rules = {
    listRule: '@request.auth.id != ""',
    viewRule: '@request.auth.id != ""',
    createRule: '@request.auth.id != ""',
    updateRule: '@request.auth.id != ""',
    deleteRule: '@request.auth.id != ""',
  };

  // --- projects (first, because tasks relates to it) ---
  let projects = find('projects');
  if (!projects) {
    projects = new Collection({
      type: 'base',
      name: 'projects',
      ...rules,
      fields: [
        { name: 'name', type: 'text', required: true },
        { name: 'position', type: 'number' },
        { name: 'deleted', type: 'bool' },
        { name: 'client_updated', type: 'number' },
      ],
    });
    app.save(projects);
  }

  // --- tasks ---
  if (!find('tasks')) {
    const tasks = new Collection({
      type: 'base',
      name: 'tasks',
      ...rules,
      fields: [
        { name: 'title', type: 'text', required: true },
        { name: 'notes', type: 'text' },
        { name: 'project', type: 'relation', maxSelect: 1, collectionId: projects.id },
        { name: 'due_date', type: 'date' },
        { name: 'plan_date', type: 'date' },
        { name: 'done', type: 'bool' },
        { name: 'done_at', type: 'date' },
        { name: 'position', type: 'number' },
        { name: 'deleted', type: 'bool' },
        { name: 'client_updated', type: 'number' },
      ],
    });
    app.save(tasks);
  }

  // --- push_subscriptions (used in phase 3) ---
  if (!find('push_subscriptions')) {
    const subs = new Collection({
      type: 'base',
      name: 'push_subscriptions',
      ...rules,
      fields: [
        { name: 'endpoint', type: 'text', required: true },
        { name: 'p256dh', type: 'text', required: true },
        { name: 'auth', type: 'text', required: true },
        { name: 'device_label', type: 'text' },
      ],
      indexes: ['CREATE UNIQUE INDEX idx_push_endpoint ON push_subscriptions (endpoint)'],
    });
    app.save(subs);
  }

  // --- lock down public signup on the users collection ---
  const users = find('users');
  if (users) {
    users.createRule = null;
    app.save(users);
  }

  // --- single app user ---
  const email = $os.getenv('PB_USERS_EMAIL');
  const password = $os.getenv('PB_USERS_PASSWORD');
  if (!email || !password || !users) {
    console.log('[tasks] PB_USERS_EMAIL / PB_USERS_PASSWORD not set; skipping app user creation.');
    return;
  }
  let existing = null;
  try {
    existing = app.findAuthRecordByEmail('users', email);
  } catch (_) {}
  if (!existing) {
    const user = new Record(users);
    user.set('email', email);
    user.set('password', password);
    user.set('passwordConfirm', password);
    user.set('verified', true);
    app.save(user);
    console.log('[tasks] created app user');
  }
}, (app) => {
  for (const name of ['tasks', 'push_subscriptions', 'projects']) {
    try { app.delete(app.findCollectionByNameOrId(name)); } catch (_) {}
  }
});