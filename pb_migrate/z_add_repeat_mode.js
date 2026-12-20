migrate((app) => {
  const col = app.findCollectionByNameOrId('tasks');
  if (!col.fields.getByName('repeat_mode')) {
    col.fields.add(new TextField({ name: 'repeat_mode' }));
  }
  if (!col.fields.getByName('repeat_anchor_day')) {
    col.fields.add(new NumberField({ name: 'repeat_anchor_day' }));
  }
  app.save(col);
}, (app) => {});