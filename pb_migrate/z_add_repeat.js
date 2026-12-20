migrate((app) => {
  const col = app.findCollectionByNameOrId('tasks');
  if (!col.fields.getByName('repeat_every')) {
    col.fields.add(new NumberField({ name: 'repeat_every' }));
  }
  if (!col.fields.getByName('repeat_unit')) {
    col.fields.add(new TextField({ name: 'repeat_unit' }));
  }
  app.save(col);
}, (app) => {});