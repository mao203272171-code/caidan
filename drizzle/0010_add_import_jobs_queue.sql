CREATE TABLE import_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  menu_id INTEGER NOT NULL DEFAULT 1,
  raw_text TEXT NOT NULL,
  share_url TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'other',
  preview_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT NOT NULL DEFAULT '',
  dish_id INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
