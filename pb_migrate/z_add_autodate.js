migrate((app) => {
  for (const name of ['tasks', 'projects', 'push_subscriptions']) {
    let col;
    try { col = app.findCollectionByNameOrId(name); } catch (_) { continue; }
    if (!col.fields.getByName('created')) {
      col.fields.add(new AutodateField({ name: 'created', onCreate: true }));
    }
    if (!col.fields.getByName('updated')) {
      col.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }));
    }
    app.save(col);
  }
}, (app) => {});