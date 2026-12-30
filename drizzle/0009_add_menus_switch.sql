CREATE TABLE menus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO menus (id, name, sort, created_at) VALUES
  (1, '日常菜单', 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  (2, '减脂菜单', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
--> statement-breakpoint
ALTER TABLE dishes ADD COLUMN menu_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
UPDATE dishes SET menu_id = 2 WHERE id = 20 AND name LIKE '%懒人一锅出%';
--> statement-breakpoint
ALTER TABLE cook_logs ADD COLUMN menu_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
UPDATE cook_logs
SET menu_id = COALESCE(
  (SELECT menu_id FROM dishes WHERE dishes.id = cook_logs.dish_id),
  1
);
--> statement-breakpoint
ALTER TABLE week_plan ADD COLUMN menu_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
DROP INDEX week_plan_date_meal_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX week_plan_menu_date_meal_unique ON week_plan (menu_id, plan_date, meal);
--> statement-breakpoint
ALTER TABLE shopping_items ADD COLUMN menu_id INTEGER NOT NULL DEFAULT 1;
