# Tasks

Tasks is a to-do app that keeps its list on your phone or computer, and works
even with no internet. It is free, and there is nothing to sign up for.

<p align="center">
  <img src="docs/images/today.png" alt="The Today view, with a short list of tasks" width="300">
  <br>
  <em>Today: everything you need to get done, in one place.</em>
</p>

## Get started

Open <https://rts58.github.io/todos/> in your browser. That's all — no
download, no account.

To use it like an app, add it to your home screen:

- **iPhone (Safari):** tap the Share button, then **Add to Home Screen**.
- **Android or a computer (Chrome):** tap the install icon in the address bar,
  or open the menu and choose **Install app**.

## The views

Tasks has five views, switched from the tab bar at the top:

| View | What it shows |
| --- | --- |
| **Inbox** | Open tasks with no project and no date. |
| **Today** | Tasks due or planned for today, or earlier. |
| **Upcoming** | Tasks with a future date, grouped by date. |
| **Projects** | Every project, with a count of open tasks. |
| **Completed** | Tasks completed in the last 14 days, most recent first. |

## Adding tasks

<p align="center">
  <img src="docs/images/add-task.png" alt="The quick-add field in the top bar, ready for a new task" width="300">
  <br>
  <em>Adding: one field at the top, and the task lands wherever you are.</em>
</p>

One field in the top bar does the adding, and what it creates depends on where
you are:

- On **Inbox**, **Today** or an open project, it creates a **task** there. On
  **Today** the task is also planned for today.
- On **Projects** with no project open, it creates a **project**.
- On **Upcoming** it opens the editor first, so you can give the task a date.

## Editing tasks

Tapping a task opens the editor: title, notes, a **start date**, a **due date**,
a **Today** checkbox, **repeat** and **project**, plus **Delete**, **Duplicate**
and **Save**.

The start date and the Today checkbox both feed the task's *plan date*. If both
are set, the checkbox wins. Each row also has a ☀ button that plans the task for
today (or unplanned it) and fills in while planned.

Press and hold a row for a moment to get a menu with **Edit** and **Delete**,
styled as destructive for the latter.

## Repeating tasks

Repeat is **Never**, **Days**, **Weeks** or **Months**, with an "Every" count,
plus an **On a fixed schedule** toggle:

- Unticked (completion) dates the next occurrence from the day you completed
  the task.
- Ticked (schedule) makes the next occurrence the next step of the cadence after
  the anchor — the task's due date, else its plan date, else today.

Monthly repeats target a specific day of the month, clamped to the last day of
shorter months.

## Projects

<p align="center">
  <img src="docs/images/projects.png" alt="The Projects view, listing every project" width="300">
  <br>
  <em>Projects: each one is a place for its own list of tasks.</em>
</p>

A project is just a name plus an ordering. Rename or delete it from the
press-and-hold menu on its row; delete keeps the tasks and moves them to the
Inbox.

Drag a row by the ⋮⋮ handle on its right edge to reorder.

## Keyboard shortcuts

Ignored while you're typing in a field.

| Key | Action |
| --- | --- |
| `n` | Start a new task. |
| `1` – `5` | Jump to the view at that position. |
| `t` | Plan or unplan the focused task for today. |

## Notifications

Reminders need a sync server to deliver them from, and there is none on the
hosted copy, so on <https://rts58.github.io/todos/> the Notifications option
reads **Unavailable**. On a server you've set up yourself, turning notifications
on in **Settings** gets you a daily reminder: it counts the tasks due today and
sends one notification per subscribed device.

The digest runs on the server, so it works even when the app is closed.
Subscriptions that stop responding are removed automatically.

## Settings

<p align="center">
  <img src="docs/images/settings-backup.png" alt="The Settings dialog, with the Backup option" width="300">
  <br>
  <em>Settings, with Backup to move your data in and out.</em>
</p>

The ⚙️ button in the top bar opens a dialog:

- **Notifications** — enable or disable the daily reminder.
- **Local only** — stop syncing with the server.
- **Account** — the current session, with the sign-in form underneath it.
- **Backup** — download a snapshot, or restore one.

Sync is optional, and the app needs no account. Local only and Account are only
offered when a server has been declared; on the hosted copy there is none, and
the dialog says so once, in a **Sync** row that points at Backup as the way to
move tasks between devices.

## Your data and backups

Your tasks live only on the device you use them on. Nothing is sent to us, and
there is no tracking.

That also means a task can be lost if you clear your browser data or get a new
device. To keep a copy, go to **Settings** and **Export** to save a file, or
**Import** to bring a saved file back.

Export now, and from then on whenever you've added anything worth keeping.

## Good to know

- It needs a connection the first time you open it, so the app has to be
  downloaded before it can be used on a plane or underground.
- Turning notifications on needs a sync server, so on the hosted copy the option
  reads **Unavailable**. On a server you've set up yourself it works on most
  browsers and phones, and the reminder arrives once a day, in the morning.
- Deleting a task is forever. There is no undo and no trash to dig through, so
  export a file first if you're not sure.

## Want to sync across devices, or run it yourself?

Both are possible, and both are for people who are comfortable with a little
technical setup: see the [self-hosting guide](docs/SELF-HOSTING.md) for running
your own server, and the [development guide](docs/DEVELOPMENT.md) if you want to
change the code.

## License

[MIT](LICENSE)
