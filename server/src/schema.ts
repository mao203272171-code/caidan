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

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
