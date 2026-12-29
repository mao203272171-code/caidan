import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const dishes = sqliteTable("dishes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  source: text("source", { enum: ["douyin", "xiaohongshu", "other"] })
    .notNull()
    .default("other"),
  url: text("url"),
  // JSON string arrays, e.g. '["午餐","晚餐"]'
  meals: text("meals").notNull().default("[]"),
  dishType: text("dish_type"),
  tags: text("tags").notNull().default("[]"),
  mainIngredient: text("main_ingredient"),
  ingredients: text("ingredients").notNull().default(""),
  steps: text("steps").notNull().default(""),
  note: text("note").notNull().default(""),
  status: text("status", { enum: ["want", "done", "favorite"] })
    .notNull()
    .default("want"),
  doneCount: integer("done_count").notNull().default(0),
  rating: integer("rating"),
  coverBlobKey: text("cover_blob_key"),
  // 全部图片的 blob key JSON 数组（图文笔记/手动多图），第一张即封面
  imageBlobKeys: text("image_blob_keys").notNull().default("[]"),
  // 原视频存应用自己的 blobs，不依赖原文链接
  videoBlobKey: text("video_blob_key"),
  videoMimeType: text("video_mime_type"),
  videoSize: integer("video_size"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const categories = sqliteTable(
  "categories",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    dimension: text("dimension", {
      enum: ["meal", "type", "tag", "ingredient"],
    }).notNull(),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex("categories_dimension_name_unique").on(table.dimension, table.name),
  ],
);

// 做菜记录：每记一次一行。dish_id 可空（菜删了记录保留，荣誉不丢），
// 菜名/主食材/餐次做快照；cooked_date 是用户本地日期 YYYY-MM-DD，
// 历史迁移的旧记录没有日期（legacy=1），只计经验不进日历。
export const cookLogs = sqliteTable("cook_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  dishId: integer("dish_id"),
  dishName: text("dish_name").notNull(),
  mainIngredient: text("main_ingredient"),
  meals: text("meals").notNull().default("[]"),
  meal: text("meal"),
  cookedDate: text("cooked_date"),
  cookedHour: integer("cooked_hour"),
  photoBlobKey: text("photo_blob_key"),
  fromDraw: integer("from_draw").notNull().default(0),
  legacy: integer("legacy").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 一周菜单：某天某餐排一道菜，一天午晚各一个位置；菜删了排菜跟着清掉
export const weekPlan = sqliteTable(
  "week_plan",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    planDate: text("plan_date").notNull(),
    meal: text("meal").notNull(),
    dishId: integer("dish_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex("week_plan_date_meal_unique").on(table.planDate, table.meal),
  ],
);

// 买菜清单：source 是来源菜名（手动加的为空），auto=1 是按一周菜单生成的
export const shoppingItems = sqliteTable("shopping_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  source: text("source").notNull().default(""),
  auto: integer("auto").notNull().default(0),
  checked: integer("checked").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 家人共享：扫邀请码加入的家人。muse_id 是已验证身份（共享打开时），
// 访客只留名字。邀请码本身存在 meta（family_invite_code），撤销即删。
export const familyMembers = sqliteTable("family_members", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  museId: text("muse_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 家人点菜：一人一道一行，再点一次取消；菜删了点菜跟着清掉
export const dishOrders = sqliteTable(
  "dish_orders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    dishId: integer("dish_id").notNull(),
    memberName: text("member_name").notNull(),
    museId: text("muse_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex("dish_orders_dish_member_unique").on(
      table.dishId,
      table.memberName,
    ),
  ],
);

// 帮助与反馈：提交落库，主人在帮助页能看到
export const feedback = sqliteTable("feedback", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  content: text("content").notNull(),
  authorName: text("author_name").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// 厨房管理里的常用食材：冰箱推荐的点选清单从这里来，可增删
export const kitchenIngredients = sqliteTable("kitchen_ingredients", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  sort: integer("sort").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
