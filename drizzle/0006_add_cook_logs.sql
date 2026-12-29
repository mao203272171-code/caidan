CREATE TABLE cook_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dish_id INTEGER,
  dish_name TEXT NOT NULL,
  main_ingredient TEXT,
  meals TEXT NOT NULL DEFAULT '[]',
  meal TEXT,
  cooked_date TEXT,
  cooked_hour INTEGER,
  photo_blob_key TEXT,
  from_draw INTEGER NOT NULL DEFAULT 0,
  legacy INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
