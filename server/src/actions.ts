// 菜单：记录抖音/小红书看到的好吃的饭并多维分类。
// actions 同时供页面与 Muse 代录入使用（add_dish / list_dishes / update_dish / delete_dish）。

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import { privileged } from "@space/privileged";
import * as schema from "./schema";

const sourceEnum = z.enum(["douyin", "xiaohongshu", "other"]);
const statusEnum = z.enum(["want", "done", "favorite"]);
const dimensionEnum = z.enum(["meal", "type", "tag", "ingredient"]);

const DEFAULT_CATEGORIES: Record<string, string[]> = {
  meal: ["早餐", "午餐", "晚餐", "加餐"],
  type: ["主食", "炒菜", "汤羹", "凉菜", "小吃", "甜品", "饮品"],
  tag: ["减脂", "高蛋白", "快手", "下饭", "家常", "一人食", "宴客"],
  ingredient: ["牛肉", "鸡肉", "猪肉", "鱼虾", "鸡蛋", "素菜", "其他"],
};

const dishSchema = z.object({
  id: z.number(),
  // 所属菜单 id（日常菜单 / 减脂菜单…，list_menus 查全部菜单）
  menu_id: z.number(),
  name: z.string(),
  source: sourceEnum,
  url: z.string().nullable(),
  meals: z.array(z.string()),
  type: z.string().nullable(),
  tags: z.array(z.string()),
  main_ingredient: z.string().nullable(),
  ingredients: z.string(),
  steps: z.string(),
  note: z.string(),
  status: statusEnum,
  done_count: z.number(),
  rating: z.number().nullable(),
  cover_url: z.string().nullable(),
  // 全部图片（第一张即封面）；旧菜只有封面时这里就是那一张
  image_urls: z.array(z.string()),
  image_blob_keys: z.array(z.string()),
  video_url: z.string().nullable(),
  video_mime_type: z.string().nullable(),
  video_size: z.number().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

const shoppingItemSchema = z.object({
  id: z.number(),
  name: z.string(),
  source: z.string(),
  auto: z.boolean(),
  checked: z.boolean(),
});

const menuSchema = z.object({
  id: z.number(),
  name: z.string(),
  sort: z.number(),
  dish_count: z.number(),
});

const categorySchema = z.object({
  id: z.number(),
  dimension: dimensionEnum,
  name: z.string(),
  sort: z.number(),
});

const coverInput = z.object({
  dataBase64: z.string().max(12_000_000),
  mimeType: z.string().max(100),
});

// 多图一项：新图文件（invoke 时 $file 展开为 {dataBase64,mimeType} 或纯 base64
// 字符串）、或保留已有图（blob_key 必须属于这道菜，服务端校验）
const imageInput = z.union([
  z.object({ blob_key: z.string().min(1).max(500) }),
  coverInput,
  z.string().max(12_000_000),
]);

// 原视频：约 64MB 上限（base64 后约 86M 字符）
const videoInput = z.object({
  dataBase64: z.string().max(90_000_000),
  mimeType: z.string().max(100),
  fileName: z.string().max(300).optional(),
});

type DishRow = typeof schema.dishes.$inferSelect;

function parseArray(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value)
      ? value.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

// 全部图片 key：多图字段为空但有封面时，封面就是唯一一张（旧数据兼容）
function imageKeysOf(row: DishRow): string[] {
  const keys = parseArray(row.imageBlobKeys);
  if (keys.length > 0) return keys;
  return row.coverBlobKey ? [row.coverBlobKey] : [];
}

async function toDish(ctx: Ctx, row: DishRow): Promise<z.infer<typeof dishSchema>> {
  const imageKeys = imageKeysOf(row);
  const imageUrls = (
    await Promise.all(
      imageKeys.map((key) => ctx.blobs.getUrl(key).catch(() => null)),
    )
  ).filter((u): u is string => u != null);
  return {
    id: row.id,
    menu_id: row.menuId,
    name: row.name,
    source: row.source,
    url: row.url,
    meals: parseArray(row.meals),
    type: row.dishType,
    tags: parseArray(row.tags),
    main_ingredient: row.mainIngredient,
    ingredients: row.ingredients,
    steps: row.steps,
    note: row.note,
    status: row.status,
    done_count: row.doneCount,
    rating: row.rating,
    cover_url: row.coverBlobKey
      ? await ctx.blobs.getUrl(row.coverBlobKey).catch(() => null)
      : (imageUrls[0] ?? null),
    image_urls: imageUrls,
    image_blob_keys: imageKeys,
    video_url: row.videoBlobKey
      ? await ctx.blobs.getUrl(row.videoBlobKey).catch(() => null)
      : null,
    video_mime_type: row.videoMimeType,
    video_size: row.videoSize,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

async function ensureSeeded(ctx: Ctx): Promise<void> {
  const db = ctx.db<typeof schema>();
  const flag = await db
    .select()
    .from(schema.meta)
    .where(eq(schema.meta.key, "categories_seeded"))
    .limit(1);
  if (flag.length > 0) return;
  const rows: { dimension: "meal" | "type" | "tag" | "ingredient"; name: string; sort: number }[] = [];
  for (const [dimension, names] of Object.entries(DEFAULT_CATEGORIES)) {
    names.forEach((name, i) => {
      rows.push({
        dimension: dimension as "meal" | "type" | "tag" | "ingredient",
        name,
        sort: i,
      });
    });
  }
  // (dimension, name) 有唯一索引：并发首次打开时重复种子会被忽略，不会翻倍
  await db.insert(schema.categories).values(rows).onConflictDoNothing();
  await db
    .insert(schema.meta)
    .values({ key: "categories_seeded", value: "1" })
    .onConflictDoNothing();
}

/* ---------------- 菜单切换：日常 / 减脂…多份菜单互不混 ---------------- */

type MenuRow = typeof schema.menus.$inferSelect;

async function menuRows(ctx: Ctx): Promise<MenuRow[]> {
  const db = ctx.db<typeof schema>();
  return db
    .select()
    .from(schema.menus)
    .orderBy(asc(schema.menus.sort), asc(schema.menus.id));
}

// 解析要用的菜单：传了 menu_id 就校验存在；没传用第一份菜单（日常菜单）。
// 一份菜单都没有时（异常兜底）建一份「日常菜单」，保证永远有菜单可用。
async function resolveMenuId(
  ctx: Ctx,
  menuId: number | undefined,
): Promise<number> {
  const rows = await menuRows(ctx);
  if (menuId != null) {
    if (!rows.some((m) => m.id === menuId)) throw new Error("这个菜单不存在了");
    return menuId;
  }
  const first = rows[0];
  if (first) return first.id;
  const db = ctx.db<typeof schema>();
  const [created] = await db
    .insert(schema.menus)
    .values({ name: "日常菜单", sort: 0 })
    .returning();
  if (!created) throw new Error("保存失败，请重试");
  return created.id;
}

async function toMenu(
  ctx: Ctx,
  row: MenuRow,
): Promise<z.infer<typeof menuSchema>> {
  const db = ctx.db<typeof schema>();
  const dishes = await db
    .select({ id: schema.dishes.id })
    .from(schema.dishes)
    .where(eq(schema.dishes.menuId, row.id));
  return { id: row.id, name: row.name, sort: row.sort, dish_count: dishes.length };
}

// 自动分析分享文案：清洗菜名并推断来源/链接/餐次/类型/标签/主食材。
type ShareAnalysis = {
  name: string;
  url: string | null;
  source: "douyin" | "xiaohongshu" | "other";
  meals: string[];
  type: string;
  tags: string[];
  ingredient: string;
};

// 把分享文案里的标题清洗成干净菜名：去掉口令、@作者、直达尾巴、描述句。
function cleanDishTitle(rawTitle: string): string {
  let t = rawTitle.trim();
  const bracket = t.lastIndexOf("】");
  if (bracket >= 0 && /抖音|作品/.test(t.slice(0, bracket))) {
    t = t.slice(bracket + 1);
  }
  // 尾巴标记：出现即截断（复制口令 / 打开【小红书】/ @作者 / #话题 等）
  const tailMarkers = [
    /复制/,
    /打开【/,
    /直达/,
    /快来看/,
    /@/,
    /发布了/,
    /#/,
    /点击链接/,
    /查看精彩内容/,
    /先复制/,
    /口令/,
  ];
  for (const marker of tailMarkers) {
    const idx = t.search(marker);
    if (idx > 0) t = t.slice(0, idx);
  }
  // emoji / 省略号后面是截断预览的残句，截掉（如「呛锅面！🍜葱...」）
  const emojiIdx = t.search(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/u);
  if (emojiIdx > 0) t = t.slice(0, emojiIdx);
  const ellipsisIdx = t.search(/\.{3,}|…+/);
  if (ellipsisIdx > 0) t = t.slice(0, ellipsisIdx);
  // 作者前缀「某某的厨房：菜名」
  const colon = t.match(/^([^：:]{2,16})[：:]\s*(.+)$/);
  if (colon && /厨房|美食|日记|食堂|的|记/.test(colon[1] ?? "")) {
    t = colon[2] ?? t;
  }
  // 去掉开头的【减脂餐】式标签和数字口令
  t = t.replace(/^【[^】]{1,12}】\s*/, "");
  t = t.replace(/^[^\u4e00-\u9fffA-Za-z【]+/, "");
  // 竖线后是描述，取前段
  t = (t.split(/[|｜/]/)[0] ?? t).trim();
  // 逗号后是描述句（好吃/下饭/做法…）时取前段
  const commaParts = t.split(/[，,]/);
  if (commaParts.length > 1) {
    const first = (commaParts[0] ?? "").trim();
    const rest = commaParts.slice(1).join("，");
    if (
      first.length >= 3 &&
      /好吃|简单|下饭|鲜嫩|美味|做法|教程|分享|必做|绝了|香迷糊|巨|超|软烂|入味|清爽|开胃|减脂|也能吃|必吃|收藏|码住|安排/.test(rest)
    ) {
      t = first;
    }
  }
  // 感叹号分段：「快去做！！巨好吃！！我妈做的巨好吃的呛锅面！」
  // 纯吆喝段（快去做/巨好吃/绝了…）和纯归属段（我妈做的）丢掉，剩下多段挑最像菜名的
  const promoOnly =
    /^(快去做|快去试试|快去吃|都去做|都去试试|赶紧做|赶紧试试|一定要试试|必须试试|一定要做|巨好吃|超好吃|太好吃了?|真好吃|好吃到爆|好吃哭了|香迷糊了?|香哭了|馋哭了|绝了|绝绝子|谁懂啊|家人们|姐妹们|朋友们|救命|下饭神器|yyds)$/i;
  const attributionOnly = /^(我妈|妈妈|老妈|奶奶|外婆|爸爸|我爸|家里)(做|教|传)?的?$/;
  const segments = t
    .split(/[！!。？?；;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length > 1) {
    const kept = segments.filter(
      (s) => !promoOnly.test(s) && !attributionOnly.test(s),
    );
    if (kept.length === 1) {
      t = kept[0] ?? t;
    } else if (kept.length > 1) {
      const dishWord =
        /饭|面|粉|粥|饼|汤|羹|鸡|牛|猪|羊|鸭|鱼|虾|蟹|蛋|豆腐|菜|肉|排骨|蒸|炒|煎|焖|炖|烤|炸|煮|烧|卤|拌|凉|沙拉|蛋糕|饺|包子|馒头|吐司|三明治|汉堡|披萨|年糕|米线|馄饨|肠粉|火锅|麻辣烫/;
      const hype = /好吃|美味|绝|香迷糊|下饭|巨|超|太|快去|一定要|必须|谁懂|家人们|姐妹们/g;
      let best = kept[0] ?? t;
      let bestScore = -Infinity;
      kept.forEach((s, i) => {
        let score = 0;
        if (dishWord.test(s)) score += 10;
        score -= (s.match(hype)?.length ?? 0) * 2;
        if (s.length >= 3 && s.length <= 16) score += 3;
        if (s.length > 24) score -= 4;
        score -= i * 0.1;
        if (score > bestScore) {
          bestScore = score;
          best = s;
        }
      });
      t = best;
    }
  }
  // 描述性前后缀：「这么好吃的X必须拿出来再发一次」「我妈做的巨好吃的呛锅面」→ 菜名
  // 后缀规则必须有菜名在前面才生效，开头的「快去做」按前缀剥掉，绝不整段删空
  t = t
    .replace(/^(一键搞定|手残党必备|懒人必备|有手就会)[～~!！，,、：:\s]*/, "")
    .replace(/^.*?(?:一定要|必须|快去|赶紧|都去)(?:试试|做|吃|尝尝)?(?:这个|这道|这款|这锅)/, "")
    .replace(/^(各种|各式)/, "")
    .replace(/^[^，,]+都可以戒掉[，,]但?/, "")
    .replace(/(我是真|我真|真)戒不掉$/, "")
    .replace(/^(谁懂啊|家人们|姐妹们|朋友们|救命)[，,！!]?/, "")
    .replace(
      /^(快去做|快去试试|快去吃|都去做|都去试试|赶紧做|赶紧试试|一定要试试|必须试试)(这个|这道|这款)?/,
      "",
    )
    .replace(/^(我妈|妈妈|老妈|奶奶|外婆|爸爸|我爸|家里)(做的|教的|传的|做|教)/, "")
    .replace(/^(安利给大家|分享给大家|推荐给大家)(一道|这道|这个)?/, "")
    .replace(/^(巨好吃|超好吃|太好吃了?|真好吃|好吃到爆)的?/, "")
    .replace(/^(这么|那么|超|巨|太|真|非常|特别)?(好吃|美味|香|绝|下饭|简单|好喝)的/, "")
    .replace(
      /^(.+?)(必须|一定要|忍不住|迫不及待)?(拿出来)?(再发一次|发一次|分享给大家|安利给大家|安利|推荐给大家).*$/,
      "$1",
    )
    .replace(/^(.+?)(必须|一定要|都去|快去)(试试|做|吃|收藏|码住|安排).*$/, "$1")
    .replace(/(真的)?(巨好吃|超好吃|太好吃了?|好吃到爆|香迷糊了?|太香了|香到爆|绝绝子|绝了)$/, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, "");
  t = t
    .replace(/(的做法|做法大全|教程|教学|分享)$/, "")
    .replace(/[\s，。！？、·\-—_~～!?.]+$/g, "")
    .replace(/\s+/g, "")
    .trim();
  if (promoOnly.test(t) || attributionOnly.test(t)) return "";
  if (t.length > 30) {
    const seg = t.split(/[，。！？、；;：:]/).find((s) => s.trim().length >= 2);
    t = (seg ?? t).trim().slice(0, 30);
  }
  return t;
}

// 自动分析分享文案：菜名 + 来源 + 链接 + 餐次/类型/标签/主食材全部推断好。
export function analyzeShareText(raw: string): ShareAnalysis {
  const text = raw.trim();
  const urlMatch = text.match(/https?:\/\/[^\s，。！？、）】"']+/);
  const url = urlMatch ? urlMatch[0].replace(/[.,;]+$/, "") : null;
  let source: "douyin" | "xiaohongshu" | "other" = "other";
  if (/xhslink\.com|xiaohongshu\.com|rednote\.com|小红书/.test(text)) source = "xiaohongshu";
  else if (/douyin\.com|iesdouyin\.com|抖音/.test(text)) source = "douyin";

  const withoutUrl = url ? text.replace(url, " ") : text;
  const firstLine =
    withoutUrl
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)[0] ?? "";
  const name = cleanDishTitle(firstLine || withoutUrl);

  const typeName = name.replace(/电饭煲/g, "");
  let type = "炒菜";
  if (/沙拉|凉拌|拌菜|凉菜|拍黄瓜|口水鸡/.test(typeName)) type = "凉菜";
  else if (/蛋糕|布丁|甜品|冰淇淋|雪糕|慕斯|奶冻|糖水|双皮奶|提拉米苏/.test(typeName))
    type = "甜品";
  else if (/奶茶|果汁|咖啡|饮品|柠檬水|气泡水|豆浆|米糊|奶昔|茶饮/.test(typeName))
    type = "饮品";
  else if (/汤|羹/.test(typeName) && !/汤面|汤粉/.test(typeName)) type = "汤羹";
  else if (
    /饭|面|粉|粥|饼|饺子|包子|馒头|花卷|吐司|三明治|汉堡|披萨|年糕|米线|馄饨|云吞|烧麦|肠粉/.test(
      typeName,
    )
  )
    type = "主食";
  else if (/小吃|炸鸡|薯条|烤串|烧烤|麻辣烫|冒菜|关东煮/.test(typeName)) type = "小吃";
  else if (/蒸|炒|煎|焖|炖|烤|炸|煮|烧|卤|爆/.test(typeName)) type = "炒菜";

  let ingredient = "其他";
  if (/牛(?!奶|油果)/.test(name)) ingredient = "牛肉";
  else if (/猪|排骨|五花|里脊|火腿|培根|腊肉|香肠|午餐肉|肉末|肉沫|肉丝|肉片/.test(name))
    ingredient = "猪肉";
  else if (/虾|鱼|蟹|贝|蛤|鱿|蚝|鲍|海鲜/.test(name)) ingredient = "鱼虾";
  else if (/鸡(?!蛋)/.test(name)) ingredient = "鸡肉";
  else if (/蛋/.test(name)) ingredient = "鸡蛋";
  else if (/羊|鸭|鹅/.test(name)) ingredient = "其他";
  else if (
    /豆腐|青菜|白菜|菠菜|生菜|黄瓜|茄子|土豆|番茄|西红柿|蘑菇|香菇|金针菇|娃娃菜|西兰花|花菜|豆角|四季豆|胡萝卜|萝卜|冬瓜|南瓜|玉米|葱|呛锅面|阳春面|素/.test(
      name,
    )
  )
    ingredient = "素菜";

  let meals = ["午餐", "晚餐"];
  if (type === "甜品" || type === "饮品") meals = ["加餐"];
  else if (/早餐|早饭|早点|吐司|三明治|豆浆|油条|包子|烧麦|肠粉|鸡蛋饼|煎饼/.test(name))
    meals = ["早餐"];

  const haystack = `${name} ${text}`;
  const tags: string[] = [];
  if (/减脂|低卡|低脂|减肥|轻食|沙拉|低热量|掉秤/.test(haystack)) tags.push("减脂");
  if (
    /高蛋白|蛋白/.test(haystack) ||
    (tags.includes("减脂") && ["鸡肉", "牛肉", "鱼虾", "鸡蛋"].includes(ingredient))
  )
    tags.push("高蛋白");
  if (/快手|懒人|简单|十分钟|10分钟|五分钟|5分钟|电饭煲|一锅|免开火/.test(haystack))
    tags.push("快手");
  if (/下饭/.test(haystack)) tags.push("下饭");
  if (/家常|妈妈|奶奶|外婆/.test(haystack)) tags.push("家常");
  if (/一人食|一个人/.test(haystack)) tags.push("一人食");
  if (/宴客|年夜饭|聚餐|请客/.test(haystack)) tags.push("宴客");
  if (tags.length === 0) tags.push("家常");

  return { name, url, source, meals, type, tags, ingredient };
}

export function parseShareText(raw: string): {
  name: string;
  url: string | null;
  source: "douyin" | "xiaohongshu" | "other";
} {
  const a = analyzeShareText(raw);
  return { name: a.name, url: a.url, source: a.source };
}

async function storeCover(
  ctx: Ctx,
  cover: z.infer<typeof coverInput>,
): Promise<string> {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(cover.mimeType)) {
    throw new Error("封面只支持 JPG / PNG / WebP / GIF 图片");
  }
  const binary = atob(cover.dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const ext = cover.mimeType.split("/")[1] ?? "jpg";
  const key = `covers/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  await ctx.blobs.put(key, bytes, { contentType: cover.mimeType });
  return key;
}

function sniffImageMime(dataBase64: string): string {
  if (dataBase64.startsWith("/9j/")) return "image/jpeg";
  if (dataBase64.startsWith("iVBOR")) return "image/png";
  if (dataBase64.startsWith("R0lG")) return "image/gif";
  if (dataBase64.startsWith("UklGR")) return "image/webp";
  return "image/jpeg";
}

// 把 images 输入解析成 blob key 数组：新图存入、已有图校验归属后保留
async function resolveImages(
  ctx: Ctx,
  images: z.infer<typeof imageInput>[],
  keepableKeys: string[],
): Promise<string[]> {
  const keys: string[] = [];
  for (const item of images) {
    if (typeof item === "string") {
      keys.push(
        await storeCover(ctx, { dataBase64: item, mimeType: sniffImageMime(item) }),
      );
    } else if ("blob_key" in item) {
      if (!keepableKeys.includes(item.blob_key)) {
        throw new Error("有一张图片不属于这道菜，刷新后重试");
      }
      keys.push(item.blob_key);
    } else {
      keys.push(await storeCover(ctx, item));
    }
  }
  return [...new Set(keys)];
}

const VIDEO_MIME_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
};

async function storeVideo(
  ctx: Ctx,
  video: z.infer<typeof videoInput>,
): Promise<{ key: string; mimeType: string; size: number }> {
  const mimeType = video.mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  const ext = VIDEO_MIME_EXT[mimeType];
  if (!ext) {
    throw new Error("视频只支持 MP4 / MOV / WebM / M4V 文件");
  }
  const binary = atob(video.dataBase64);
  if (binary.length === 0) throw new Error("视频文件是空的");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const key = `videos/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  await ctx.blobs.put(key, bytes, { contentType: mimeType });
  return { key, mimeType, size: bytes.length };
}

// 删掉不再被任何菜引用的封面/视频文件，避免存储里堆孤儿文件；失败不影响主操作
async function deleteBlobs(ctx: Ctx, keys: (string | null | undefined)[]): Promise<void> {
  for (const key of keys) {
    if (key) await ctx.blobs.delete(key).catch(() => {});
  }
}

/* ---------------- 链接自动识别添加 ----------------
   粘贴小红书/抖音分享文案或链接，服务端免登录打开跳转页，
   提取标题/作者/正文/全部图片/视频直链，下载原视频与封面挂到菜品。
   只允许这两个平台的页面域名与它们的媒体 CDN，避免被当成任意抓取入口。 */

const IMPORT_PAGE_HOSTS = [
  "xhslink.com",
  "xiaohongshu.com",
  // 小红书分享链接现在会跳转到 rednote.com（同一平台）
  "rednote.com",
  "douyin.com",
  "iesdouyin.com",
];
const IMPORT_MEDIA_SUFFIXES = [
  ".xhscdn.com",
  ".rednotecdn.com",
  ".douyinvod.com",
  ".douyinpic.com",
  ".douyincdn.com",
  ".byteimg.com",
  ".pstatp.com",
  ".zjcdn.com",
  ".snssdk.com",
];
const IMPORT_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const MAX_VIDEO_BYTES = 64 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function hostIs(host: string, domains: string[]): boolean {
  const h = host.toLowerCase();
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
}

function mediaHostOk(host: string): boolean {
  const h = host.toLowerCase();
  return IMPORT_MEDIA_SUFFIXES.some((s) => h.endsWith(s));
}

type VideoCandidate = {
  url: string;
  codec: string;
  streamType: number;
  size: number;
};

type ImportedPost = {
  source: "douyin" | "xiaohongshu";
  title: string;
  desc: string;
  author: string;
  tags: string[];
  imageUrls: string[];
  videoCandidates: VideoCandidate[];
  noteId: string | null;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}
function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function asNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

// 从页面脚本里抠出 `window.__INITIAL_STATE__ = {...}` 这类 JSON 赋值并解析
function extractAssignedJson(html: string, marker: string): unknown {
  const at = html.indexOf(marker);
  if (at < 0) return null;
  const start = html.indexOf("{", at);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i] ?? "";
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        const raw = html
          .slice(start, i + 1)
          .replace(/([:,\[])undefined(?=[,}\]])/g, "$1null");
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// 深度找第一个满足条件的对象（页面状态结构改版时兜底）
function findDeep(
  value: unknown,
  pred: (o: Record<string, unknown>) => boolean,
  depth = 0,
): Record<string, unknown> | null {
  if (depth > 9) return null;
  const rec = asRecord(value);
  if (rec) {
    if (pred(rec)) return rec;
    for (const v of Object.values(rec)) {
      const found = findDeep(v, pred, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const v of asArray(value)) {
    const found = findDeep(v, pred, depth + 1);
    if (found) return found;
  }
  return null;
}

function unescapeUrl(raw: string): string {
  return raw
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&")
    .trim();
}

function parseXiaohongshu(html: string): ImportedPost | null {
  const state = extractAssignedJson(html, "__INITIAL_STATE__");
  const note =
    asRecord(asRecord(asRecord(state)?.noteData)?.data)?.noteData ??
    findDeep(
      state,
      (o) =>
        typeof o.title === "string" &&
        (Array.isArray(o.imageList) || asRecord(o.video) !== null),
    );
  const noteRec = asRecord(note);
  if (noteRec) {
    const imageUrls: string[] = [];
    for (const item of asArray(noteRec.imageList)) {
      const im = asRecord(item);
      if (!im) continue;
      const info = asRecord(asArray(im.infoList)[0]);
      const url =
        asString(im.urlDefault) || asString(im.url) || asString(info?.url);
      if (url) imageUrls.push(unescapeUrl(url));
    }
    const stream =
      asRecord(asRecord(asRecord(noteRec.video)?.media)?.stream) ?? {};
    const videoCandidates: VideoCandidate[] = [];
    for (const [codec, list] of Object.entries(stream)) {
      for (const item of asArray(list)) {
        const s = asRecord(item);
        const url = asString(s?.masterUrl);
        if (!s || !url) continue;
        videoCandidates.push({
          url: unescapeUrl(url),
          codec,
          streamType: asNumber(s.streamType),
          size: asNumber(s.size),
        });
      }
    }
    const user = asRecord(noteRec.user);
    return {
      source: "xiaohongshu",
      title: asString(noteRec.title),
      desc: asString(noteRec.desc),
      author: asString(user?.nickName) || asString(user?.nickname),
      tags: asArray(noteRec.tagList)
        .map((t) => asString(asRecord(t)?.name))
        .filter(Boolean),
      imageUrls: [...new Set(imageUrls)],
      videoCandidates,
      noteId: asString(noteRec.noteId) || null,
    };
  }
  // 状态 JSON 解析不到时用正则兜底抠标题与视频直链
  const title = html.match(/"title":"((?:[^"\\]|\\.)*)"/)?.[1] ?? "";
  const desc = html.match(/"desc":"((?:[^"\\]|\\.)*)"/)?.[1] ?? "";
  const decode = (s: string) => {
    try {
      return JSON.parse(`"${s}"`) as string;
    } catch {
      return s;
    }
  };
  const videoCandidates: VideoCandidate[] = [];
  for (const m of html.matchAll(/"masterUrl":"([^"]+)"/g)) {
    const url = unescapeUrl(m[1] ?? "");
    if (!url) continue;
    const typeMatch = url.match(/_(\d+)\.mp4/);
    videoCandidates.push({
      url,
      codec: url.includes("_259.") ? "h264" : "",
      streamType: typeMatch ? Number(typeMatch[1]) : 0,
      size: 0,
    });
  }
  const imageUrls = [
    ...new Set(
      [...html.matchAll(/"url":"(https?:\\u002F\\u002F[^"]*xhscdn[^"]*)"/g)].map(
        (m) => unescapeUrl(m[1] ?? ""),
      ),
    ),
  ].slice(0, 20);
  if (!title && videoCandidates.length === 0 && imageUrls.length === 0) {
    return null;
  }
  return {
    source: "xiaohongshu",
    title: decode(title),
    desc: decode(desc),
    author: "",
    tags: [],
    imageUrls,
    videoCandidates,
    noteId: null,
  };
}

function douyinUrlList(v: unknown): string[] {
  return asArray(asRecord(v)?.url_list)
    .map((u) => unescapeUrl(asString(u)))
    .filter(Boolean);
}

function parseDouyin(html: string): ImportedPost | null {
  const router = extractAssignedJson(html, "_ROUTER_DATA");
  const item = findDeep(
    router,
    (o) =>
      typeof o.desc === "string" &&
      (asRecord(o.video) !== null || Array.isArray(o.images)),
  );
  if (item) {
    const video = asRecord(item.video);
    const videoCandidates: VideoCandidate[] = [];
    const playUrls = douyinUrlList(video?.play_addr);
    for (const url of playUrls.slice(0, 2)) {
      videoCandidates.push({
        url: url.replace("playwm", "play"),
        codec: "h264",
        streamType: 0,
        size: asNumber(asRecord(video?.play_addr)?.data_size),
      });
    }
    for (const br of asArray(video?.bit_rate)) {
      const urls = douyinUrlList(asRecord(br)?.play_addr);
      const first = urls[0];
      if (first) {
        videoCandidates.push({
          url: first.replace("playwm", "play"),
          codec: "h264",
          streamType: 0,
          size: asNumber(asRecord(asRecord(br)?.play_addr)?.data_size),
        });
      }
    }
    const imageUrls: string[] = [];
    for (const im of asArray(item.images)) {
      const urls = douyinUrlList(im);
      if (urls[0]) imageUrls.push(urls[0]);
    }
    if (imageUrls.length === 0) {
      const cover =
        douyinUrlList(video?.origin_cover)[0] ??
        douyinUrlList(video?.cover)[0];
      if (cover) imageUrls.push(cover);
    }
    const author = asRecord(item.author);
    return {
      source: "douyin",
      title: asString(item.desc),
      desc: asString(item.desc),
      author: asString(author?.nickname),
      tags: asArray(item.text_extra)
        .map((t) => asString(asRecord(t)?.hashtag_name))
        .filter(Boolean),
      imageUrls: [...new Set(imageUrls)].slice(0, 20),
      videoCandidates,
      noteId: asString(item.aweme_id) || null,
    };
  }
  // 兜底：og 标签 + play_addr 直链正则
  const og = (prop: string) =>
    unescapeUrl(
      html.match(
        new RegExp(`property="og:${prop}"[^>]*content="([^"]*)"`),
      )?.[1] ??
        html.match(
          new RegExp(`content="([^"]*)"[^>]*property="og:${prop}"`),
        )?.[1] ??
        "",
    );
  const playMatch = html.match(
    /"play_addr":\{"uri":"[^"]*","url_list":\["([^"]+)"/,
  );
  const videoCandidates: VideoCandidate[] = playMatch?.[1]
    ? [
        {
          url: unescapeUrl(playMatch[1]).replace("playwm", "play"),
          codec: "h264",
          streamType: 0,
          size: 0,
        },
      ]
    : [];
  const title = og("title");
  const image = og("image");
  if (!title && videoCandidates.length === 0) return null;
  return {
    source: "douyin",
    title,
    desc: og("description"),
    author: "",
    tags: [],
    imageUrls: image ? [image] : [],
    videoCandidates,
    noteId: null,
  };
}

// 打开分享链接并跟随跳转（只跟到小红书/抖音域名），返回最终页 HTML
async function fetchSharePage(
  startUrl: string,
): Promise<{ finalUrl: string; html: string }> {
  try {
    return await fetchSharePageOnce(startUrl);
  } catch (e) {
    // 平台偶尔把请求转去校验页，稍等一下重试一次
    await new Promise((resolve) => setTimeout(resolve, 900));
    try {
      return await fetchSharePageOnce(startUrl);
    } catch {
      throw e;
    }
  }
}

async function fetchSharePageOnce(
  startUrl: string,
): Promise<{ finalUrl: string; html: string }> {
  let current = startUrl;
  for (let hop = 0; hop < 6; hop++) {
    const parsed = new URL(current);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("链接格式不对");
    }
    if (!hostIs(parsed.hostname, IMPORT_PAGE_HOSTS)) {
      throw new Error(
        `链接跳转到了 ${parsed.hostname}，没识别成小红书/抖音页面，点重试或手动添加`,
      );
    }
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      headers: {
        "User-Agent": IMPORT_UA,
        "Accept-Language": "zh-CN,zh;q=0.9",
        Accept: "text/html,application/xhtml+xml",
      },
    }).catch(() => {
      throw new Error("打开链接失败，检查网络后重试");
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new Error("链接跳转失败，换个链接试试");
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) {
      throw new Error(`打开链接失败（${res.status}），可能链接已失效`);
    }
    const html = await res.text();
    if (html.length < 500) throw new Error("页面没打开完整，稍后再试");
    return { finalUrl: current, html };
  }
  throw new Error("链接跳转太多次，换个链接试试");
}

// 下载媒体文件（只下平台 CDN），超限直接放弃这一条
async function downloadMedia(
  rawUrl: string,
  referer: string,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  let current = rawUrl.replace(/^http:\/\//i, "https://");
  for (let hop = 0; hop < 5; hop++) {
    const parsed = new URL(current);
    if (!mediaHostOk(parsed.hostname)) {
      throw new Error("媒体地址不在平台 CDN，已跳过");
    }
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(90_000),
      headers: { "User-Agent": IMPORT_UA, Referer: referer },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new Error("媒体跳转失败");
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) throw new Error(`媒体下载失败（${res.status}）`);
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) throw new Error("文件太大了");
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) throw new Error("媒体文件是空的");
    if (buf.byteLength > maxBytes) throw new Error("文件太大了");
    return {
      bytes: new Uint8Array(buf),
      contentType: (res.headers.get("content-type") ?? "")
        .split(";")[0]
        ?.trim()
        .toLowerCase() ?? "",
    };
  }
  throw new Error("媒体跳转太多次");
}

function sniffImageMimeBytes(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  )
    return "image/webp";
  return null;
}

// 视频流优先级：h264 的 259 流（iPhone 可播）最优先，其次其它 h264，再 h265
function sortVideoCandidates(candidates: VideoCandidate[]): VideoCandidate[] {
  const rank = (c: VideoCandidate) => {
    if (c.codec === "h264" && c.streamType === 259) return 0;
    if (c.codec === "h264") return 1;
    if (c.codec === "h265") return 2;
    return 3;
  };
  const seen = new Set<string>();
  return candidates
    .filter((c) => {
      if (seen.has(c.url)) return false;
      seen.add(c.url);
      return c.size === 0 || c.size <= MAX_VIDEO_BYTES;
    })
    .sort((a, b) => rank(a) - rank(b) || (a.size || 1e12) - (b.size || 1e12));
}

async function downloadPostMedia(
  ctx: Ctx,
  post: ImportedPost,
  wantVideo: boolean,
  wantImages: boolean,
): Promise<{
  video: { key: string; mimeType: string; size: number } | null;
  imageKeys: string[];
  warning: string;
}> {
  const referer =
    post.source === "xiaohongshu"
      ? "https://www.xiaohongshu.com/"
      : "https://www.douyin.com/";
  const warnings: string[] = [];

  const videoPromise = (async () => {
    if (!wantVideo) return null;
    const candidates = sortVideoCandidates(post.videoCandidates);
    if (candidates.length === 0) {
      if (post.videoCandidates.length > 0) {
        warnings.push("原视频超过 64 MB，没存下来");
      }
      return null;
    }
    let lastError = "";
    for (const candidate of candidates.slice(0, 2)) {
      try {
        const { bytes } = await downloadMedia(
          candidate.url,
          referer,
          MAX_VIDEO_BYTES,
        );
        const key = `videos/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.mp4`;
        await ctx.blobs.put(key, bytes, { contentType: "video/mp4" });
        return { key, mimeType: "video/mp4", size: bytes.length };
      } catch (e) {
        lastError = e instanceof Error ? e.message : "下载失败";
      }
    }
    warnings.push(`原视频没下载下来（${lastError}），可手动补`);
    return null;
  })();

  const imagesPromise = (async () => {
    if (!wantImages) return [] as string[];
    const urls = post.imageUrls.slice(0, 20);
    const settled = await Promise.allSettled(
      urls.map(async (url) => {
        const { bytes, contentType } = await downloadMedia(
          url,
          referer,
          MAX_IMAGE_BYTES,
        );
        const mime = /^image\/(jpeg|png|webp|gif)$/.test(contentType)
          ? contentType
          : sniffImageMimeBytes(bytes);
        if (!mime) throw new Error("不是图片");
        const ext = mime.split("/")[1] ?? "jpg";
        const key = `covers/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
        await ctx.blobs.put(key, bytes, { contentType: mime });
        return key;
      }),
    );
    const keys = settled.flatMap((r) =>
      r.status === "fulfilled" ? [r.value] : [],
    );
    if (urls.length > 0 && keys.length === 0) {
      warnings.push("封面图片没下载下来，可手动补");
    }
    return keys;
  })();

  const [video, imageKeys] = await Promise.all([videoPromise, imagesPromise]);
  return { video, imageKeys, warning: warnings.join("；") };
}

// 正文清洗：去掉话题标记与 @，保留真正写的做法/说明
function cleanPostDesc(desc: string): string {
  return desc
    .replace(/#[^#\s]+\[话题\]#/g, " ")
    .replace(/#[^\s#]+/g, " ")
    .replace(/@\S+/g, " ")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

const DISH_WORD =
  /饭|面|粉|粥|饼|汤|羹|鸡|牛|猪|羊|鸭|鱼|虾|蟹|蛋|豆腐|菜|肉|排骨|蒸|炒|煎|焖|炖|烤|炸|煮|烧|卤|拌|凉|沙拉|蛋糕|饺|包子|馒头|吐司|三明治|汉堡|披萨|年糕|米线|馄饨|肠粉|火锅|一锅|低卡|减脂餐/;

// 从标题/分享文案/正文/话题里挑最像菜名的一句
function pickDishName(post: ImportedPost, shareText: string): string {
  const shareFirstLine =
    shareText
      .replace(/https?:\/\/[^\s，。！？、）】"']+/g, " ")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)[0] ?? "";
  const rawCandidates = [
    post.title,
    shareFirstLine,
    ...(post.title.split(/[｜|]/) ?? []),
    ...(post.desc.split("\n")[0]?.split(/[｜|]/) ?? []),
    // 标题不是菜名时，正文里短而带菜品词的一行常是真菜名
    ...cleanPostDesc(post.desc)
      .split("\n")
      .filter((line) => line.length >= 3 && line.length <= 18),
  ];
  const cleaned = rawCandidates
    .map((c) => cleanDishTitle(c ?? ""))
    .filter((c) => c.length >= 2);
  const withDishWord = cleaned.filter((c) => DISH_WORD.test(c));
  let best =
    withDishWord.sort((a, b) => a.length - b.length)[0] ?? cleaned[0] ?? "";
  // 标题不像菜名时，话题里常有现成菜名（如「菌菇三鲜汤」）；
  // 但「减脂餐」这类泛话题不能顶替带菜名的标题
  if (!best || !DISH_WORD.test(best) || best.length > 20) {
    const genericTag =
      /减脂|低卡|低脂|减肥|掉秤|家常|美食|食谱|做法|教程|分享|一人食|下饭|快手|懒人|必吃|收藏|鲜美|美味|好吃|好喝|营养|健康|简单|快手菜/;
    const tagName = post.tags
      .map((t) => cleanDishTitle(t))
      .filter(
        (t) =>
          t.length >= 4 &&
          t.length <= 10 &&
          /汤|羹|饭|面|粉|粥|饼|饺|蛋糕|沙拉|鸡|牛|猪|鱼|虾|蛋|豆腐/.test(t) &&
          !genericTag.test(t),
      )
      // 带具体食材的话题（如「菌菇三鲜汤」）比泛称（如「汤鲜味美」）更像菜名
      .sort(
        (a, b) =>
          Number(/菌菇|豆腐|鸡蛋|牛肉|鸡肉|猪肉|虾|鱼|番茄|土豆|萝卜|冬瓜|玉米|生菜|白菜/.test(b)) -
            Number(/菌菇|豆腐|鸡蛋|牛肉|鸡肉|猪肉|虾|鱼|番茄|土豆|萝卜|冬瓜|玉米|生菜|白菜/.test(a)) ||
          b.length - a.length,
      )[0];
    if (tagName && (!best || !DISH_WORD.test(best) || best.length > 20)) {
      best = tagName;
    }
  }
  return best;
}

/* ---------------- 食材 / 做法提取 ----------------
   能提取多少填多少，绝不编造：先规则解析正文（食材/做法分段、
   编号步骤、带用量的行），正文有料或有图文图片时再让模型只从
   原文/图片里提取。都提取不到时由调用方在备注里写明待补原因。 */

type RecipeExtract = { ingredients: string; steps: string };

const INGREDIENT_MARKER = /^(食材|材料|用料|配料|准备食材|所需食材|原料)[：:】\]]?\s*/;
const STEPS_MARKER = /^(做法|步骤|制作方法|制作步骤|烹饪步骤|操作步骤|教程)[：:】\]]?\s*/;
const QUANTITY =
  /\d+(\.\d+)?\s*(克|g|kg|斤|两|勺|汤匙|茶匙|个|只|根|颗|片|块|条|把|碗|杯|ml|毫升|升|包|盒|瓶|瓣|段|朵)/i;
const COOK_VERB =
  /切|洗净|焯水|下锅|翻炒|炒匀|炒至|煎|蒸|煮|炖|焖|烤|炸|拌匀|调味|加盐|加水|倒入|放入|加入|撒上|出锅|盛出|腌制|腌|搅匀|打散|热锅|烧开|大火|小火|中火|关火|焖煮|收汁|勾芡|淋上|铺上|摆盘/;

function extractRecipeHeuristic(text: string): RecipeExtract {
  const lines = cleanPostDesc(text)
    .split("\n")
    .flatMap((line) => line.split(/(?<=[。；;])\s*/))
    .map((s) => s.trim().replace(/^[【\[]|[】\]]$/g, ""))
    .filter(Boolean);
  const ingredients: string[] = [];
  const steps: string[] = [];
  let section: "ingredients" | "steps" | null = null;
  for (const rawLine of lines) {
    let line = rawLine;
    if (INGREDIENT_MARKER.test(line)) {
      section = "ingredients";
      line = line.replace(INGREDIENT_MARKER, "").trim();
      if (!line) continue;
    } else if (STEPS_MARKER.test(line)) {
      section = "steps";
      line = line.replace(STEPS_MARKER, "").trim();
      if (!line) continue;
    }
    const numbered = line.match(/^(?:\d{1,2}\s*[.、)）]|①|②|③|④|⑤|⑥|⑦|⑧|⑨|⑩|第[一二三四五六七八九十\d]+步[：:]?)\s*(.+)$/);
    if (numbered?.[1]) {
      steps.push(numbered[1].trim());
      section = "steps";
      continue;
    }
    if (section === "ingredients") {
      // 食材段里一行常挤多个食材，按顿号/逗号拆开逐个记
      for (const part of line.split(/[、，,；;]/)) {
        const item = part.trim();
        if (item.length >= 1 && item.length <= 30) ingredients.push(item);
      }
      continue;
    }
    if (section === "steps") {
      steps.push(line);
      continue;
    }
    // 无分段时：带用量且短的行像食材，带烹饪动作的行像步骤
    if (QUANTITY.test(line) && line.length <= 40 && !COOK_VERB.test(line)) {
      for (const part of line.split(/[、，,；;]/)) {
        const item = part.trim();
        if (item && QUANTITY.test(item) && item.length <= 30) {
          ingredients.push(item);
        }
      }
    } else if (
      COOK_VERB.test(line) &&
      line.length >= 8 &&
      line.length <= 120 &&
      // 「一锅焖好的减脂餐！低卡又好吃！」这类标题/宣传句不是做法
      !/好吃|好喝|绝绝子|太香了|香迷糊|巨下饭|谁还没|快去做|赶紧收藏/.test(line)
    ) {
      steps.push(line);
    }
  }
  const dedupe = (list: string[]) => [...new Set(list)].slice(0, 40);
  return {
    ingredients: dedupe(ingredients).join("\n").slice(0, 4000),
    steps: dedupe(steps).join("\n").slice(0, 6000),
  };
}

// 让模型只从原文/图片里提取食材做法与菜名；提取不到就返回空，绝不编
async function extractRecipeWithModel(
  ctx: Ctx,
  post: ImportedPost,
  shareText: string,
  images: { dataBase64: string; mimeType: "image/jpeg" | "image/png" }[],
): Promise<RecipeExtract & { dishName: string }> {
  const empty = { ingredients: "", steps: "", dishName: "" };
  const desc = cleanPostDesc(post.desc).slice(0, 3000);
  // 正文只有标题+话题、又没有图片可看时，模型也无从提取，不白调用
  const descSubstance = desc.replace(post.title.trim(), "").trim();
  if (descSubstance.length < 20 && images.length === 0) return empty;
  try {
    const res = await ctx.inference.complete(
      [
        "下面是一篇菜谱笔记的标题、正文和话题（可能还附了笔记图片）。请只从这些原文和图片里提取信息，原文没写的绝对不要编造、不要按常识补全。",
        `标题：${post.title}`,
        `正文：${desc || "（无）"}`,
        `话题：${post.tags.join("、") || "（无）"}`,
        `分享文案：${shareText.replace(/https?:\/\/\S+/g, "").slice(0, 300)}`,
        "提取要求：dish_name 是这道菜的菜名（标题不是菜名时从正文/话题关键词里找，实在找不到留空）；ingredients 是食材清单，每项一项：原文写了用量的带上用量（如「鸡腿 250克」），标题/正文/图片里明确提到但没写用量的食材名也列出来（如「西兰花」），完全没提食材才返回空数组；steps 是做法步骤，每步一项，只写原文/图片明确写出的烹饪动作，完全没写才返回空数组。调料瓶身/包装标签能读清的写具体名称（如生抽、蚝油、山茶油、海苔碎），不要写「深色调味料」这类模糊描述。宣传句（好吃、低卡、绝绝子之类）不是做法，不要放进 steps。",
      ].join("\n"),
      {
        schema: z.object({
          dish_name: z.string().max(60),
          ingredients: z.array(z.string().max(80)).max(40),
          steps: z.array(z.string().max(300)).max(30),
        }),
        ...(images.length > 0 ? { images } : {}),
        timeout_secs: 45,
      },
    );
    return {
      dishName: cleanDishTitle(res.dish_name),
      ingredients: res.ingredients.map((s) => s.trim()).filter(Boolean).join("\n").slice(0, 4000),
      steps: res.steps.map((s) => s.trim()).filter(Boolean).join("\n").slice(0, 6000),
    };
  } catch {
    return empty;
  }
}

// 提取不到时写进备注的待补原因（说清为什么空、怎么补）
function recipePendingNote(
  post: ImportedPost,
  recipe: RecipeExtract,
): string {
  const hasIngredients = recipe.ingredients.trim() !== "";
  const hasSteps = recipe.steps.trim() !== "";
  if (hasIngredients && hasSteps) return "";
  const desc = cleanPostDesc(post.desc);
  const descSubstance = desc.replace(post.title.trim(), "").trim();
  const hasVideo = post.videoCandidates.length > 0;
  if (!hasIngredients && !hasSteps) {
    if (descSubstance.length < 20 && hasVideo) {
      return "食材/做法待补：原文正文没写，做法在视频里，识别时没提取到；看视频后点编辑补上";
    }
    if (descSubstance.length < 20) {
      return "食材/做法待补：原文只有标题和话题，没写具体食材和步骤；点编辑补上";
    }
    return "食材/做法待补：原文正文里没写具体食材和步骤；点编辑补上";
  }
  if (!hasIngredients) return "食材待补：原文只写了做法，没列食材清单；点编辑补上";
  return "做法待补：原文只列了食材，没写步骤；看原文/视频后点编辑补上";
}

// 下载前两张图文图片给模型看（图片里常有食材表/步骤）；失败就当没有
async function fetchImagesForModel(
  post: ImportedPost,
): Promise<{ dataBase64: string; mimeType: "image/jpeg" | "image/png" }[]> {
  const referer =
    post.source === "xiaohongshu"
      ? "https://www.xiaohongshu.com/"
      : "https://www.douyin.com/";
  const out: { dataBase64: string; mimeType: "image/jpeg" | "image/png" }[] = [];
  for (const url of post.imageUrls.slice(0, 2)) {
    try {
      const { bytes, contentType } = await downloadMedia(url, referer, 3 * 1024 * 1024);
      const mime = /^image\/(jpeg|png)$/.test(contentType)
        ? (contentType as "image/jpeg" | "image/png")
        : sniffImageMimeBytes(bytes);
      if (mime !== "image/jpeg" && mime !== "image/png") continue;
      let binary = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      out.push({ dataBase64: btoa(binary), mimeType: mime });
    } catch {
      // 单张失败不影响识别
    }
  }
  return out;
}

/* ---------------- 从原视频补食材 / 做法 ----------------
   正文没写、做法只在视频里的菜（抖音常见），只读正文食材/做法
   就会空着。和发给 Muse 识别同一标准：下载原视频后抽帧，逐帧
   读画面字幕/文字（有内嵌字幕轨直接用字幕文本），整理出具体
   菜名、食材、做法、分类，用量只写视频里标了的，不编。
   抽帧靠 privileged handler 里的 ffmpeg，读字幕靠 ctx.inference
   视觉模型；这条路实在提取不到，才派后台任务兜底（spawnRecipeFill）。
   导入时自动跑，详情页打开空菜时自动补，已有的空菜用
   backfill_missing_recipes 一次补齐。 */

type VideoRecipeExtract = RecipeExtract & {
  dishName: string;
  type: string;
  mainIngredient: string;
  meals: string[];
};

const EMPTY_VIDEO_EXTRACT: VideoRecipeExtract = {
  ingredients: "",
  steps: "",
  dishName: "",
  type: "",
  mainIngredient: "",
  meals: [],
};

// 最近一次视频提取的失败原因（透出到 warning/message 里方便定位，不进备注）
let lastVideoExtractDetail = "";

async function extractRecipeFromVideo(
  ctx: Ctx,
  post: ImportedPost,
): Promise<VideoRecipeExtract> {
  const candidate = sortVideoCandidates(post.videoCandidates)[0];
  if (!candidate) {
    lastVideoExtractDetail = "页面里没找到视频直链";
    return EMPTY_VIDEO_EXTRACT;
  }
  const referer =
    post.source === "xiaohongshu"
      ? "https://www.xiaohongshu.com/"
      : "https://www.douyin.com/";
  let frames: string[] = [];
  let subtitleText = "";
  try {
    const result = await ctx.executePrivileged(privileged.extractVideoFrames, {
      video_url: candidate.url,
      referer,
      max_frames: 24,
    });
    if (!result.ok) {
      lastVideoExtractDetail = result.detail;
      return EMPTY_VIDEO_EXTRACT;
    }
    frames = result.frames;
    subtitleText = result.subtitle_text;
    lastVideoExtractDetail = result.detail;
  } catch (e) {
    lastVideoExtractDetail =
      e instanceof Error ? e.message : "抽帧调用失败";
    return EMPTY_VIDEO_EXTRACT;
  }
  if (frames.length === 0 && !subtitleText) {
    lastVideoExtractDetail = "没抽到帧也没有字幕轨";
    return EMPTY_VIDEO_EXTRACT;
  }
  const prompt = [
    "附图是从一道菜的原视频里按时间顺序均匀抽的帧（第1张最早，最后一张最晚），画面字幕和文字里写了菜名、食材和做法。请逐帧读字幕，严格按帧的先后顺序整理步骤，不要把后面的步骤提前，只写帧里/字幕里明确出现的内容，绝不按常识编造、不要补用量。食材名以字幕文字为准，并结合画面里实际出现的食材外观核对（如绿色叶菜是生菜不是酸菜），看不清的字不要猜同音字。",
    `原文标题：${post.title}`,
    `作者：${post.author || "（未知）"}`,
    `话题：${post.tags.join("、") || "（无）"}`,
    subtitleText ? `内嵌字幕轨文本：\n${subtitleText}` : "（无内嵌字幕轨，看帧图字幕）",
    "整理要求：dish_name 是视频里这道菜的具体菜名（标题是宣传句时以视频里出现的菜名为准，实在没有就根据主要食材和做法概括一个具体菜名）；ingredients 每项一项，字幕写了用量的带上用量（如「鸡腿 250克」），没写只写食材名；steps 每步一项，按视频顺序写清动作，字幕写了时长/火候/调料用量的带上，没写的不要编；type 从 主食/炒菜/汤羹/凉菜/小吃/甜品/饮品 里选一个；main_ingredient 从 牛肉/鸡肉/猪肉/鱼虾/鸡蛋/素菜/其他 里选一个；meals 从 早餐/午餐/晚餐/加餐 里选。调料瓶身/包装标签能读清的写具体名称（如生抽、蚝油、山茶油、海苔碎），不要写「深色调味料」这类模糊描述。宣传句（好吃、低卡、绝绝子之类）不是做法，不要放进 steps。帧里实在读不到食材/做法时对应数组返回空，不要编造。",
  ].join("\n");
  const schema = z.object({
    dish_name: z.string().max(60),
    ingredients: z.array(z.string().max(80)).max(40),
    steps: z.array(z.string().max(300)).max(30),
    type: z.string().max(30),
    main_ingredient: z.string().max(30),
    meals: z.array(z.string().max(30)).max(4),
  });
  // 分两批读帧（每批 8 帧）再合并，覆盖更密、细节更全；
  // 单批视觉调用失败时隔帧取一半重试这一批
  const batches: string[][] = [];
  for (let i = 0; i < frames.length; i += 8) {
    batches.push(frames.slice(i, i + 8));
  }
  if (batches.length === 0) batches.push([]);
  const results: VideoRecipeExtract[] = [];
  let lastError = "";
  for (const [batchIndex, batch] of batches.entries()) {
    const batchPrompt =
      batches.length > 1
        ? `${prompt}\n这批帧是视频的第 ${batchIndex + 1}/${batches.length} 段，只整理这批帧里出现的内容，不要漏掉任何调料和收尾步骤。`
        : prompt;
    const attempts =
      batch.length > 4 ? [batch, batch.filter((_, i) => i % 2 === 0)] : [batch];
    for (const attemptFrames of attempts) {
      try {
        const res = await ctx.inference.complete(batchPrompt, {
          schema,
          ...(attemptFrames.length > 0
            ? {
                images: attemptFrames.map((dataBase64) => ({
                  dataBase64,
                  mimeType: "image/jpeg" as const,
                })),
              }
            : {}),
          timeout_secs: 90,
        });
        results.push({
          dishName: cleanDishTitle(res.dish_name),
          ingredients: res.ingredients
            .map((s) => s.trim())
            .filter(Boolean)
            .join("\n")
            .slice(0, 4000),
          steps: res.steps
            .map((s) => s.trim())
            .filter(Boolean)
            .join("\n")
            .slice(0, 6000),
          type: res.type.trim(),
          mainIngredient: res.main_ingredient.trim(),
          meals: res.meals.map((m) => m.trim()).filter(Boolean),
        });
        break;
      } catch (e) {
        lastError = e instanceof Error ? e.message : "读帧失败";
      }
    }
  }
  if (results.length === 0) {
    lastVideoExtractDetail = `读帧失败：${lastError}`;
    return EMPTY_VIDEO_EXTRACT;
  }
  const mergeLines = (lists: string[]): string => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const line of lists.flatMap((text) => text.split("\n"))) {
      const item = line.trim();
      if (!item) continue;
      const key = item.replace(/[\s，。、；：:]/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out.join("\n");
  };
  const first = results[0] ?? EMPTY_VIDEO_EXTRACT;
  const merged: VideoRecipeExtract = {
    dishName: results.find((r) => r.dishName)?.dishName ?? "",
    ingredients: mergeLines(results.map((r) => r.ingredients)).slice(0, 4000),
    steps: mergeLines(results.map((r) => r.steps)).slice(0, 6000),
    type: first.type,
    mainIngredient: first.mainIngredient,
    meals: first.meals,
  };
  if (results.length < 2) return merged;
  // 两批合并后再整理一遍：按烹饪顺序排步骤（腌制在下锅前）、
  // 食材去重合并、菜名分类定稿；只用已提取内容，不新增不编造
  try {
    const res = await ctx.inference.complete(
      [
        "下面是从一道菜原视频前后两段分别提取的食材和做法，可能有重复、顺序错位（视频开头常先闪成品镜头）和个别误读。请整理成一份：步骤按实际烹饪顺序排（处理/腌制在下锅前，装盘在最后），重复的合并，食材去重（同一种食材只留一项，带用量的优先），只用下面给出的内容，不要新增食材或步骤，不要补用量。dish_name 给具体菜名，type 从 主食/炒菜/汤羹/凉菜/小吃/甜品/饮品 里选，main_ingredient 从 牛肉/鸡肉/猪肉/鱼虾/鸡蛋/素菜/其他 里选，meals 从 早餐/午餐/晚餐/加餐 里选。",
        `原文标题：${post.title}`,
        `提取到的食材：\n${merged.ingredients}`,
        `提取到的做法：\n${merged.steps}`,
      ].join("\n"),
      { schema, timeout_secs: 60 },
    );
    return {
      dishName: cleanDishTitle(res.dish_name) || merged.dishName,
      ingredients:
        res.ingredients.map((s) => s.trim()).filter(Boolean).join("\n").slice(0, 4000) ||
        merged.ingredients,
      steps:
        res.steps.map((s) => s.trim()).filter(Boolean).join("\n").slice(0, 6000) ||
        merged.steps,
      type: res.type.trim() || merged.type,
      mainIngredient: res.main_ingredient.trim() || merged.mainIngredient,
      meals: res.meals.map((m) => m.trim()).filter(Boolean).length
        ? res.meals.map((m) => m.trim()).filter(Boolean)
        : merged.meals,
    };
  } catch {
    return merged;
  }
}

const RECIPE_EXTRACTING_LINE =
  "食材/做法正在从原视频里提取，好了自动补上，不用等在这里";

function recipeIncomplete(row: DishRow): boolean {
  return !row.ingredients.trim() || !row.steps.trim();
}

// 现有名字不像菜名（宣传句/标题党）：提取到真菜名时才纠正，
// 名字正常时不动用户可能改过的内容
function dishNameWrong(name: string): boolean {
  return (
    !DISH_WORD.test(name) ||
    name.length > 20 ||
    /谁还没|堪比|绝绝子|好吃到|巨好吃|巨好喝|喝不腻|吃不腻|支教/.test(name)
  );
}

// 备注里把「待补」说明换成「正在提取」，补齐后由 save 动作清掉
function noteWithExtracting(note: string): string {
  const lines = note
    .split("\n")
    .filter((line) => !/待补/.test(line) && line.trim() !== RECIPE_EXTRACTING_LINE);
  return [...lines, RECIPE_EXTRACTING_LINE].filter(Boolean).join("\n").slice(0, 3500);
}

async function spawnRecipeFill(
  ctx: Ctx,
  dish: DishRow,
  force = false,
): Promise<boolean> {
  if (!recipeIncomplete(dish)) return false;
  if (!dish.url && !dish.videoBlobKey) return false;
  try {
    const result = await ctx.agent.spawnTask(
      [
        `给菜单应用（slug: cai-dan）里 id=${dish.id} 的这道菜补食材和做法。`,
        "先用 artifact.invoke_action 调 cai-dan 的 list_dishes，找到这个 id，拿到它的 url（抖音/小红书原文链接）和现有字段；如果食材和做法都已经齐全，直接调 save_recipe_extract 传 dish_id 和空的 ingredients/steps 结束，不要改任何东西。",
        "食材或做法有一项是空的，就打开 url 下载原视频（页面数据里的 play_addr / masterUrl 直链），用 ffmpeg 每约 2 秒抽一帧，逐帧读画面字幕和食材/用量文字；字幕不够时再转写口播。图文笔记就看全部图片里的文字。",
        "只写视频/图片里明确出现的内容，绝不按常识编造：ingredients 每行一项，写了用量的带上用量（如「鸡腿 250克」），没写用量只写食材名；steps 每行一步，按视频顺序写清动作和时长/火候（视频里说了才写）。",
        "同时给出 dish_name：视频里这道菜的真菜名（现有名字如果是宣传句/标题党就靠它纠正）；type 从 主食/炒菜/汤羹/凉菜/小吃/甜品/饮品 里选，main_ingredient 从 牛肉/鸡肉/猪肉/鱼虾/鸡蛋/素菜/其他 里选，meals 从 早餐/午餐/晚餐/加餐 里选。",
        "最后调 save_recipe_extract 回填（dish_id、dish_name、ingredients、steps、type、main_ingredient、meals）。实在提取不到（链接失效、视频下不下来、画面里没写），也要调 save_recipe_extract，ingredients/steps 传空、failure_reason 写清原因，不要编造内容凑数。",
      ].join("\n"),
      {
        expectsAction: "save_recipe_extract",
        dedupeKey: `recipe-fill-${dish.id}`,
        ...(force ? { allowParallel: true } : {}),
      },
    );
    if (!result.ok) return false;
  } catch {
    return false;
  }
  dish.note = noteWithExtracting(dish.note);
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.dishes)
    .set({ note: dish.note, updatedAt: new Date() })
    .where(eq(schema.dishes.id, dish.id))
    .catch(() => {});
  ctx.invalidateQueries();
  return true;
}

// 把提取结果回填到菜上：只补空着的食材/做法，不覆盖已填内容；
// 菜名是宣传句时用真菜名纠正并同步修正分类；备注清掉待补说明，
// 还缺且提取失败时如实写明原因
async function applyRecipeExtract(
  ctx: Ctx,
  dish: DishRow,
  extract: {
    dishName?: string;
    ingredients?: string;
    steps?: string;
    type?: string;
    mainIngredient?: string;
    meals?: string[];
    failureReason?: string;
  },
): Promise<{
  updated: DishRow;
  filledIngredients: boolean;
  filledSteps: boolean;
}> {
  const db = ctx.db<typeof schema>();
  const patch: Partial<DishRow> = { updatedAt: new Date() };
  const filledIngredients =
    !dish.ingredients.trim() && !!extract.ingredients?.trim();
  const filledSteps = !dish.steps.trim() && !!extract.steps?.trim();
  if (filledIngredients) patch.ingredients = extract.ingredients?.trim();
  if (filledSteps) patch.steps = extract.steps?.trim();
  const newName = extract.dishName ? cleanDishTitle(extract.dishName) : "";
  const nameReplaced =
    dishNameWrong(dish.name) &&
    !!newName &&
    newName !== dish.name &&
    DISH_WORD.test(newName);
  if (nameReplaced) patch.name = newName;
  const cats = await db.select().from(schema.categories);
  const catNames = (dim: string) =>
    new Set(cats.filter((c) => c.dimension === dim).map((c) => c.name));
  if (
    extract.type &&
    catNames("type").has(extract.type) &&
    (nameReplaced || !dish.dishType)
  ) {
    patch.dishType = extract.type;
  }
  if (
    extract.mainIngredient &&
    catNames("ingredient").has(extract.mainIngredient) &&
    (nameReplaced || !dish.mainIngredient || dish.mainIngredient === "其他")
  ) {
    patch.mainIngredient = extract.mainIngredient;
  }
  if (extract.meals && extract.meals.length > 0 && nameReplaced) {
    const meals = extract.meals.filter((m) => catNames("meal").has(m));
    if (meals.length > 0) patch.meals = JSON.stringify(meals);
  }
  const finalIngredients = patch.ingredients ?? dish.ingredients;
  const finalSteps = patch.steps ?? dish.steps;
  const complete = !!finalIngredients.trim() && !!finalSteps.trim();
  let noteLines = dish.note
    .split("\n")
    .filter(
      (line) => !/待补/.test(line) && line.trim() !== RECIPE_EXTRACTING_LINE,
    );
  if (!complete && extract.failureReason) {
    noteLines = [
      ...noteLines,
      `食材/做法待补：从原视频没提取到（${extract.failureReason}）；看视频后点编辑补上`,
    ];
  }
  patch.note = noteLines.filter(Boolean).join("\n").trim().slice(0, 3500);
  const [updated] = await db
    .update(schema.dishes)
    .set(patch)
    .where(eq(schema.dishes.id, dish.id))
    .returning();
  if (!updated) throw new Error("保存失败，请重试");
  ctx.invalidateQueries();
  return { updated, filledIngredients, filledSteps };
}

// 已有空菜的服务端补齐：打开原文链接 → 正文/图片提取 → 还缺就
// 下载原视频抽帧读字幕 → 回填。补齐返回 true；还缺返回 false，
// 调用方再派后台任务兜底
async function fillRecipeInServer(
  ctx: Ctx,
  dish: DishRow,
): Promise<boolean> {
  if (!dish.url) return false;
  try {
    const { finalUrl, html } = await fetchSharePage(dish.url);
    const post = hostIs(new URL(finalUrl).hostname, [
      "xiaohongshu.com",
      "xhslink.com",
      "rednote.com",
    ])
      ? parseXiaohongshu(html)
      : parseDouyin(html);
    if (!post) return false;
    const heuristic = extractRecipeHeuristic(post.desc);
    const model = await extractRecipeWithModel(
      ctx,
      post,
      dish.url,
      await fetchImagesForModel(post),
    );
    const merged: VideoRecipeExtract = {
      ...EMPTY_VIDEO_EXTRACT,
      dishName: model.dishName,
      ingredients: dish.ingredients.trim()
        ? ""
        : model.ingredients || heuristic.ingredients,
      steps: dish.steps.trim() ? "" : model.steps || heuristic.steps,
    };
    const stillMissing =
      (!dish.ingredients.trim() && !merged.ingredients) ||
      (!dish.steps.trim() && !merged.steps);
    if (stillMissing && post.videoCandidates.length > 0) {
      const fromVideo = await extractRecipeFromVideo(ctx, post);
      merged.ingredients = merged.ingredients || fromVideo.ingredients;
      merged.steps = merged.steps || fromVideo.steps;
      merged.dishName = merged.dishName || fromVideo.dishName;
      merged.type = fromVideo.type;
      merged.mainIngredient = fromVideo.mainIngredient;
      merged.meals = fromVideo.meals;
    }
    const { updated } = await applyRecipeExtract(ctx, dish, merged);
    return !recipeIncomplete(updated);
  } catch {
    return false;
  }
}

const dishFields = {
  // 所属菜单 id（list_menus 查）；add_dish 不传进第一份菜单，update_dish 传了即把菜移到那份菜单
  menu_id: z.number().int().positive().optional(),
  name: z.string().trim().max(120).optional(),
  raw_text: z.string().max(4000).optional(),
  source: sourceEnum.optional(),
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((v) => v === "" || /^https?:\/\//i.test(v), "链接要以 http:// 或 https:// 开头")
    .nullable()
    .optional(),
  meals: z.array(z.string().trim().min(1).max(30)).max(12).optional(),
  type: z.string().trim().max(30).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  main_ingredient: z.string().trim().max(30).nullable().optional(),
  ingredients: z.string().max(8000).optional(),
  steps: z.string().max(12000).optional(),
  note: z.string().max(4000).optional(),
  status: statusEnum.optional(),
  done_count: z.number().int().min(0).max(9999).optional(),
  rating: z.number().int().min(0).max(5).nullable().optional(),
  cover: coverInput.optional(),
  // 全部图片（最多 20 张），第一张自动作封面；update 时整组替换，传 [] 清空
  images: z.array(imageInput).max(20).optional(),
  video: videoInput.optional(),
};

/* ---------------- 回顾：做菜记录 / 厨艺等级 / 成就徽章 ----------------
   经验规则（MAO 定）：做一次 +10，第一次做某道菜再 +20，传成品照 +5。
   经验不落库、由记录实时算：删掉误记的记录，经验自动跟着变，不会算错。 */

const LEVELS = [
  { level: 1, title: "厨房小白", exp: 0 },
  { level: 2, title: "开火新手", exp: 50 },
  { level: 3, title: "家常能手", exp: 150 },
  { level: 4, title: "拿手好厨", exp: 350 },
  { level: 5, title: "私房大厨", exp: 700 },
  { level: 6, title: "家宴主理人", exp: 1200 },
] as const;

type CookLogRow = typeof schema.cookLogs.$inferSelect;

function dishKeyOf(log: CookLogRow): string {
  return log.dishId != null ? `id:${log.dishId}` : `name:${log.dishName}`;
}

function levelOf(exp: number): (typeof LEVELS)[number] {
  let current: (typeof LEVELS)[number] = LEVELS[0];
  for (const lv of LEVELS) if (exp >= lv.exp) current = lv;
  return current;
}

// 一条记录值多少经验：基础 10 + 成品照 5（首次做这道菜的 +20 单独按道数算）
function logExp(log: CookLogRow): number {
  return 10 + (log.photoBlobKey ? 5 : 0);
}

type BadgeDef = {
  key: string;
  name: string;
  desc: string;
  goal: number;
  hidden: boolean;
  progress: (logs: CookLogRow[]) => number;
};

const distinctDishes = (logs: CookLogRow[], pred?: (l: CookLogRow) => boolean) =>
  new Set(logs.filter((l) => !pred || pred(l)).map(dishKeyOf)).size;

const BADGES: BadgeDef[] = [
  {
    key: "first_fire",
    name: "开火大吉",
    desc: "完成第一条做菜记录",
    goal: 1,
    hidden: false,
    progress: (logs) => Math.min(logs.length, 1),
  },
  {
    key: "keep_word",
    name: "言出必行",
    desc: "5 道想做的菜真的做出来",
    goal: 5,
    hidden: false,
    progress: (logs) => distinctDishes(logs),
  },
  {
    key: "beef",
    name: "牛气冲天",
    desc: "做过 7 道不同的牛肉菜",
    goal: 7,
    hidden: false,
    progress: (logs) =>
      distinctDishes(logs, (l) => l.mainIngredient === "牛肉"),
  },
  {
    key: "early_bird",
    name: "早起的人",
    desc: "记录第一顿早餐",
    goal: 1,
    hidden: false,
    // 只认实际吃的那一顿；菜的餐次标签（适合当早餐）不算吃过早餐
    progress: (logs) => (logs.some((l) => l.meal === "早餐") ? 1 : 0),
  },
  {
    key: "chosen",
    name: "天选之菜",
    desc: "抽中后真的做了，累计 3 次",
    goal: 3,
    hidden: false,
    progress: (logs) => logs.filter((l) => l.fromDraw === 1).length,
  },
  {
    key: "midnight",
    name: "深夜食堂",
    desc: "晚上 10 点后开火",
    goal: 1,
    hidden: true,
    progress: (logs) =>
      logs.some((l) => l.cookedHour != null && l.cookedHour >= 22) ? 1 : 0,
  },
];

function computeReview(logs: CookLogRow[]) {
  const distinct = distinctDishes(logs);
  const exp =
    logs.reduce((sum, l) => sum + logExp(l), 0) + distinct * 20;
  const current = levelOf(exp);
  const next = LEVELS.find((lv) => lv.exp > exp) ?? null;
  const expToNext = next ? next.exp - exp : 0;
  // 再做几道新菜能升级：一道新菜首次做 = 30 经验
  const newDishesToNext = next ? Math.ceil(expToNext / 30) : 0;
  return {
    exp,
    level: current.level,
    level_title: current.title,
    level_exp: current.exp,
    next_level: next?.level ?? null,
    next_level_title: next?.title ?? null,
    next_level_exp: next?.exp ?? null,
    exp_to_next: expToNext,
    new_dishes_to_next: newDishesToNext,
    total_cooks: logs.length,
    distinct_dishes: distinct,
    badges: BADGES.map((b) => {
      const progress = Math.min(b.progress(logs), b.goal);
      return {
        key: b.key,
        name: b.name,
        desc: b.desc,
        goal: b.goal,
        progress,
        unlocked: progress >= b.goal,
        hidden: b.hidden,
      };
    }),
  };
}

// 历史做过次数迁移成记录：只跑一次。旧记录没有真实日期，cooked_date 留空
//（只计经验和徽章、不进日历），不伪造开火日子。
async function ensureCookLogsBackfilled(ctx: Ctx): Promise<void> {
  const db = ctx.db<typeof schema>();
  const flag = await db
    .select()
    .from(schema.meta)
    .where(eq(schema.meta.key, "cook_logs_backfilled"))
    .limit(1);
  if (flag.length > 0) return;
  const dishRows = await db.select().from(schema.dishes);
  const rows: (typeof schema.cookLogs.$inferInsert)[] = [];
  for (const dish of dishRows) {
    for (let i = 0; i < dish.doneCount; i++) {
      rows.push({
        menuId: dish.menuId,
        dishId: dish.id,
        dishName: dish.name,
        mainIngredient: dish.mainIngredient,
        meals: dish.meals,
        meal: null,
        cookedDate: null,
        cookedHour: null,
        photoBlobKey: null,
        fromDraw: 0,
        legacy: 1,
      });
    }
  }
  if (rows.length > 0) await db.insert(schema.cookLogs).values(rows);
  await db
    .insert(schema.meta)
    .values({ key: "cook_logs_backfilled", value: "1" })
    .onConflictDoNothing();
}

// 做菜记录：传 menuId 只取那份菜单的（回顾/月报统计只看当前菜单），不传取全部
async function allCookLogs(
  ctx: Ctx,
  menuId?: number,
): Promise<CookLogRow[]> {
  await ensureCookLogsBackfilled(ctx);
  const db = ctx.db<typeof schema>();
  const query = db.select().from(schema.cookLogs);
  const rows =
    menuId != null
      ? await query
          .where(eq(schema.cookLogs.menuId, menuId))
          .orderBy(desc(schema.cookLogs.createdAt), desc(schema.cookLogs.id))
      : await query.orderBy(
          desc(schema.cookLogs.createdAt),
          desc(schema.cookLogs.id),
        );
  return rows;
}

// 服务端兜底的「今天」按上海时间算（客户端会传本地日期，一般用不上）
function shanghaiNow(): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
  };
}

const badgeSchema = z.object({
  key: z.string(),
  name: z.string(),
  desc: z.string(),
  goal: z.number(),
  progress: z.number(),
  unlocked: z.boolean(),
  hidden: z.boolean(),
});

const cookLogSchema = z.object({
  id: z.number(),
  dish_id: z.number().nullable(),
  dish_name: z.string(),
  meal: z.string().nullable(),
  cooked_date: z.string().nullable(),
  cooked_hour: z.number().nullable(),
  photo_url: z.string().nullable(),
  from_draw: z.boolean(),
  legacy: z.boolean(),
  created_at: z.string(),
});

async function toCookLog(
  ctx: Ctx,
  row: CookLogRow,
): Promise<z.infer<typeof cookLogSchema>> {
  return {
    id: row.id,
    dish_id: row.dishId,
    dish_name: row.dishName,
    meal: row.meal,
    cooked_date: row.cookedDate,
    cooked_hour: row.cookedHour,
    photo_url: row.photoBlobKey
      ? await ctx.blobs.getUrl(row.photoBlobKey).catch(() => null)
      : null,
    from_draw: row.fromDraw === 1,
    legacy: row.legacy === 1,
    created_at: row.createdAt.toISOString(),
  };
}

/* ---------------- 后台识别队列 ----------------
   粘贴链接先入队立刻返回（抽屉马上关、不让人等），服务端后台
   打开链接、下载原视频/封面、提取食材做法；首页占位卡轮询任务
   状态，完成后静默变成正式菜。失败留在占位卡上可重试/删除，
   可连续粘贴多条排队。关掉应用没跑完的，下次打开自动接着跑。 */

type ImportJobRow = typeof schema.importJobs.$inferSelect;

const importJobSchema = z.object({
  id: z.number(),
  menu_id: z.number(),
  preview_name: z.string(),
  source: sourceEnum,
  status: z.enum(["pending", "running", "done", "failed"]),
  error: z.string(),
  dish_id: z.number().nullable(),
  created_at: z.string(),
});

function toImportJob(row: ImportJobRow): z.infer<typeof importJobSchema> {
  return {
    id: row.id,
    menu_id: row.menuId,
    preview_name: row.previewName,
    source: row.source,
    status: row.status,
    error: row.error,
    dish_id: row.dishId,
    created_at: row.createdAt.toISOString(),
  };
}

function shareUrlOf(rawText: string): string | null {
  const match = rawText.match(/https?:\/\/[^\s，。！？、）】"']+/);
  return match ? match[0].replace(/[.,;]+$/, "") : null;
}

function assertSupportedShareUrl(rawText: string): string {
  const shareUrl = shareUrlOf(rawText);
  if (!shareUrl) {
    throw new Error("没找到链接，把小红书 / 抖音的分享文案整段粘进来");
  }
  const host = (() => {
    try {
      return new URL(shareUrl).hostname;
    } catch {
      return "";
    }
  })();
  if (!hostIs(host, IMPORT_PAGE_HOSTS)) {
    throw new Error("只支持小红书 / 抖音链接，其它链接请手动添加");
  }
  return shareUrl;
}

// 真正干活的一次识别：打开链接 → 提取菜名/食材/做法 → 下载视频封面 → 落库。
// 同一链接已记过不重复建，只补缺的视频/图片/食材/做法。
async function runImportFromLink(
  ctx: Ctx,
  rawText: string,
  menuIdArg: number | undefined,
): Promise<{
  dish: z.infer<typeof dishSchema>;
  already_exists: boolean;
  has_video: boolean;
  image_count: number;
  author: string;
  warning: string;
}> {
  await ensureSeeded(ctx);
  const shareUrl = assertSupportedShareUrl(rawText);
  const { finalUrl, html } = await fetchSharePage(shareUrl);
  const post = hostIs(new URL(finalUrl).hostname, [
    "xiaohongshu.com",
    "xhslink.com",
    "rednote.com",
  ])
    ? parseXiaohongshu(html)
    : parseDouyin(html);
  if (!post || (!post.title && !post.desc)) {
    throw new Error(
      "没识别出这篇笔记的内容，可能链接失效或平台拦截了；点重试，或手动添加再补视频",
    );
  }
  const db = ctx.db<typeof schema>();
  const menuId = await resolveMenuId(ctx, menuIdArg);
  const cleanDesc = cleanPostDesc(post.desc);

  // 食材/做法提取：规则解析 + 模型从原文/图文图片提取；还缺的
  // 再下载原视频抽帧逐帧读字幕补齐（和发给 Muse 识别同一标准），
  // 合并取更全的，实在提取不到才在备注里写待补
  const extractRecipe = async (): Promise<VideoRecipeExtract> => {
    const heuristic = extractRecipeHeuristic(post.desc);
    const needModel =
      !heuristic.ingredients || !heuristic.steps || post.imageUrls.length > 0;
    const model = needModel
      ? await extractRecipeWithModel(
          ctx,
          post,
          rawText,
          heuristic.ingredients && heuristic.steps
            ? []
            : await fetchImagesForModel(post),
        )
      : { ingredients: "", steps: "", dishName: "" };
    const merged: VideoRecipeExtract = {
      ...EMPTY_VIDEO_EXTRACT,
      dishName: model.dishName,
      ingredients: model.ingredients || heuristic.ingredients,
      steps: model.steps || heuristic.steps,
    };
    if (
      (!merged.ingredients || !merged.steps) &&
      post.videoCandidates.length > 0
    ) {
      const fromVideo = await extractRecipeFromVideo(ctx, post);
      merged.ingredients = merged.ingredients || fromVideo.ingredients;
      merged.steps = merged.steps || fromVideo.steps;
      merged.dishName = merged.dishName || fromVideo.dishName;
      merged.type = fromVideo.type;
      merged.mainIngredient = fromVideo.mainIngredient;
      merged.meals = fromVideo.meals;
    }
    return merged;
  };

  const buildNote = (recipe: RecipeExtract): string =>
    [
      post.author ? `作者：${post.author}` : "",
      cleanDesc,
      recipePendingNote(post, recipe),
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 3500);

  // 同一链接已记过：不重复建，只补缺的视频/图片/食材/做法/备注
  const allRows = await db.select().from(schema.dishes);
  const existing = allRows.find(
    (r) =>
      r.url === shareUrl ||
      r.url === finalUrl ||
      (post.noteId != null && (r.url ?? "").includes(post.noteId)),
  );
  if (existing) {
    const wantVideo = !existing.videoBlobKey;
    const wantImages = imageKeysOf(existing).length === 0;
    const wantRecipe = !existing.ingredients.trim() || !existing.steps.trim();
    let warning = "";
    if (wantVideo || wantImages || wantRecipe) {
      const [media, recipe] = await Promise.all([
        downloadPostMedia(ctx, post, wantVideo, wantImages),
        wantRecipe
          ? extractRecipe()
          : Promise.resolve(EMPTY_VIDEO_EXTRACT),
      ]);
      warning = media.warning;
      const patch: Partial<DishRow> = { updatedAt: new Date() };
      if (media.video) {
        patch.videoBlobKey = media.video.key;
        patch.videoMimeType = media.video.mimeType;
        patch.videoSize = media.video.size;
      }
      if (media.imageKeys.length > 0) {
        patch.imageBlobKeys = JSON.stringify(media.imageKeys);
        patch.coverBlobKey = media.imageKeys[0] ?? null;
      }
      if (!existing.ingredients.trim() && recipe.ingredients) {
        patch.ingredients = recipe.ingredients;
      }
      if (!existing.steps.trim() && recipe.steps) {
        patch.steps = recipe.steps;
      }
      // 名字是宣传句时用视频里提取的真菜名纠正，分类一并修正
      if (
        recipe.dishName &&
        dishNameWrong(existing.name) &&
        DISH_WORD.test(recipe.dishName)
      ) {
        patch.name = recipe.dishName;
        const cats = await db.select().from(schema.categories);
        const catNames = (dim: string) =>
          new Set(cats.filter((c) => c.dimension === dim).map((c) => c.name));
        if (recipe.type && catNames("type").has(recipe.type)) {
          patch.dishType = recipe.type;
        }
        if (
          recipe.mainIngredient &&
          catNames("ingredient").has(recipe.mainIngredient)
        ) {
          patch.mainIngredient = recipe.mainIngredient;
        }
        const meals = recipe.meals.filter((m) => catNames("meal").has(m));
        if (meals.length > 0) patch.meals = JSON.stringify(meals);
      }
      const finalRecipe: RecipeExtract = {
        ingredients: patch.ingredients ?? existing.ingredients,
        steps: patch.steps ?? existing.steps,
      };
      const pending = recipePendingNote(post, finalRecipe);
      if (!existing.note) {
        patch.note = buildNote(finalRecipe);
      } else if (!pending && /待补/.test(existing.note)) {
        // 这次补齐了，把旧的待补说明去掉
        patch.note = existing.note
          .split("\n")
          .filter((line) => !/待补/.test(line))
          .join("\n")
          .trim();
      } else if (pending && !existing.note.includes(pending)) {
        patch.note = `${existing.note}\n${pending}`.slice(0, 3500);
      }
      const [updated] = await db
        .update(schema.dishes)
        .set(patch)
        .where(eq(schema.dishes.id, existing.id))
        .returning();
      if (updated) {
        ctx.invalidateQueries();
        if (recipeIncomplete(updated) && lastVideoExtractDetail) {
          warning = [warning, `视频提取：${lastVideoExtractDetail}`]
            .filter(Boolean)
            .join("；");
        }
        // 服务端抽帧也提取不到才派后台任务兜底
        await spawnRecipeFill(ctx, updated);
        const dish = await toDish(ctx, updated);
        return {
          dish,
          already_exists: true,
          has_video: dish.video_url != null,
          image_count: dish.image_urls.length,
          author: post.author,
          warning,
        };
      }
    }
    await spawnRecipeFill(ctx, existing);
    const dish = await toDish(ctx, existing);
    return {
      dish,
      already_exists: true,
      has_video: dish.video_url != null,
      image_count: dish.image_urls.length,
      author: post.author,
      warning,
    };
  }

  // 新菜：提取与媒体下载并行，菜名标题不像菜名时用正文/话题关键词
  const [media, recipe] = await Promise.all([
    downloadPostMedia(ctx, post, true, true),
    extractRecipe(),
  ]);
  let name = pickDishName(post, rawText);
  if (
    recipe.dishName &&
    (!name || dishNameWrong(name)) &&
    DISH_WORD.test(recipe.dishName)
  ) {
    name = recipe.dishName;
  }
  if (!name) name = cleanDishTitle(post.title) || recipe.dishName;
  if (!name) {
    throw new Error("打开了链接但没识别出菜名，点重试，或手动添加");
  }
  // 分类：菜名 + 标题 + 正文 + 话题一起推断餐次/类型/标签/主食材
  const analysis = analyzeShareText(
    `${name}\n${post.title} ${post.desc} ${post.tags.join(" ")} ${shareUrl}`,
  );
  const cats = await db.select().from(schema.categories);
  const namesOf = (dim: string) =>
    new Set(cats.filter((c) => c.dimension === dim).map((c) => c.name));
  let ingredient = analysis.ingredient;
  if (ingredient === "其他") {
    const hay = `${post.title} ${post.desc} ${post.tags.join(" ")} ${recipe.ingredients}`;
    if (/牛(?!奶|油果)/.test(hay)) ingredient = "牛肉";
    else if (/猪|排骨|五花|里脊|火腿|培根/.test(hay)) ingredient = "猪肉";
    else if (/虾|鱼|蟹|贝|蛤|鱿|海鲜/.test(hay)) ingredient = "鱼虾";
    else if (/鸡(?!蛋)/.test(hay)) ingredient = "鸡肉";
    else if (/蛋/.test(hay)) ingredient = "鸡蛋";
    else if (/豆腐|菌菇|蘑菇|香菇|金针菇|青菜|白菜|菠菜|生菜|黄瓜|茄子|土豆|番茄|西红柿|冬瓜|南瓜|玉米|萝卜/.test(hay))
      ingredient = "素菜";
  }
  // 标题里「奶茶都可以戒掉，但这锅汤…」这类比喻会把类型带偏成饮品，
  // 菜名/话题明确是汤时以汤为准，餐次也回到午餐/晚餐
  let dishType = analysis.type;
  let mealList = analysis.meals;
  if (
    /汤|羹/.test(`${name} ${post.tags.join(" ")}`) &&
    !/汤面|汤粉/.test(name)
  ) {
    dishType = "汤羹";
    if (mealList.length === 1 && mealList[0] === "加餐") {
      mealList = ["午餐", "晚餐"];
    }
  }
  // 视频帧提取给出的分类比标题推断准，有就优先用
  if (recipe.type && namesOf("type").has(recipe.type)) dishType = recipe.type;
  if (
    recipe.mainIngredient &&
    namesOf("ingredient").has(recipe.mainIngredient) &&
    recipe.mainIngredient !== "其他"
  ) {
    ingredient = recipe.mainIngredient;
  }
  if (recipe.meals.length > 0) mealList = recipe.meals;
  const meals = mealList.filter((m) => namesOf("meal").has(m));
  const [inserted] = await db
    .insert(schema.dishes)
    .values({
      menuId,
      name,
      source: post.source,
      url: shareUrl,
      meals: JSON.stringify(meals),
      dishType: namesOf("type").has(dishType) ? dishType : null,
      tags: JSON.stringify(analysis.tags.filter((t) => namesOf("tag").has(t))),
      mainIngredient: namesOf("ingredient").has(ingredient) ? ingredient : null,
      ingredients: recipe.ingredients,
      steps: recipe.steps,
      note: buildNote(recipe),
      status: "want",
      doneCount: 0,
      rating: null,
      coverBlobKey: media.imageKeys[0] ?? null,
      imageBlobKeys: JSON.stringify(media.imageKeys),
      videoBlobKey: media.video?.key ?? null,
      videoMimeType: media.video?.mimeType ?? null,
      videoSize: media.video?.size ?? null,
    })
    .returning();
  if (!inserted) throw new Error("保存失败，请重试");
  ctx.invalidateQueries();
  // 服务端抽帧也提取不到才派后台任务兜底，不留空
  await spawnRecipeFill(ctx, inserted);
  const dish = await toDish(ctx, inserted);
  return {
    dish,
    already_exists: false,
    has_video: dish.video_url != null,
    image_count: dish.image_urls.length,
    author: post.author,
    warning: media.warning,
  };
}

// 卡住的 running（应用关掉/进程中断）超过 4 分钟没动静就放回队列
async function reclaimStaleJobs(ctx: Ctx): Promise<void> {
  const db = ctx.db<typeof schema>();
  const cutoff = new Date(Date.now() - 4 * 60_000);
  const stale = await db
    .select()
    .from(schema.importJobs)
    .where(eq(schema.importJobs.status, "running"));
  for (const job of stale) {
    if (job.updatedAt >= cutoff) continue;
    if (job.attempts >= 3) {
      await db
        .update(schema.importJobs)
        .set({
          status: "failed",
          error: "识别中断了几次，点重试再试一次",
          updatedAt: new Date(),
        })
        .where(eq(schema.importJobs.id, job.id));
    } else {
      await db
        .update(schema.importJobs)
        .set({ status: "pending", updatedAt: new Date() })
        .where(eq(schema.importJobs.id, job.id));
    }
  }
}

// 依次处理排队任务：认领（pending→running 条件更新防重复跑）→ 识别 → 标结果
async function processImportQueue(
  ctx: Ctx,
  maxJobs = 5,
): Promise<{ processed: number; done: number; failed: number }> {
  const db = ctx.db<typeof schema>();
  await reclaimStaleJobs(ctx);
  let processed = 0;
  let done = 0;
  let failed = 0;
  while (processed < maxJobs) {
    const [next] = await db
      .select()
      .from(schema.importJobs)
      .where(eq(schema.importJobs.status, "pending"))
      .orderBy(asc(schema.importJobs.createdAt), asc(schema.importJobs.id))
      .limit(1);
    if (!next) break;
    const [claimed] = await db
      .update(schema.importJobs)
      .set({
        status: "running",
        attempts: next.attempts + 1,
        error: "",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.importJobs.id, next.id),
          eq(schema.importJobs.status, "pending"),
        ),
      )
      .returning();
    if (!claimed) continue; // 被别的处理抢先了，找下一条
    processed++;
    try {
      const result = await runImportFromLink(ctx, claimed.rawText, claimed.menuId);
      await db
        .update(schema.importJobs)
        .set({
          status: "done",
          dishId: result.dish.id,
          error: result.warning,
          updatedAt: new Date(),
        })
        .where(eq(schema.importJobs.id, claimed.id));
      done++;
    } catch (e) {
      await db
        .update(schema.importJobs)
        .set({
          status: "failed",
          error: e instanceof Error ? e.message : "识别失败，点重试再试一次",
          updatedAt: new Date(),
        })
        .where(eq(schema.importJobs.id, claimed.id));
      failed++;
    }
    ctx.invalidateQueries();
  }
  return { processed, done, failed };
}

// 入队后立刻在服务端后台开跑，不等它跑完，关掉应用也继续识别下载；
// 页面调 process_import_jobs 只是兜底恢复被中断的任务，认领机制保证不重复跑。
function kickImportQueue(ctx: Ctx): void {
  void processImportQueue(ctx, 20).catch(() => {});
}

export const Actions = {
  list_menus: defineAction({
    description:
      "列出全部菜单（日常菜单、减脂菜单…）及每份菜单的菜品道数，顺序即首页标题下拉里的顺序。",
    request: z.object({}),
    response: z.object({ menus: z.array(menuSchema) }),
    async handler(ctx) {
      await resolveMenuId(ctx, undefined);
      const rows = await menuRows(ctx);
      return { menus: await Promise.all(rows.map((r) => toMenu(ctx, r))) };
    },
  }),

  add_menu: defineAction({
    description: "新建一份菜单（如减脂菜单），建好后可切换过去往里加菜。",
    request: z.object({
      name: z.string().trim().min(1, "菜单名不能为空").max(30),
    }),
    response: z.object({ menu: menuSchema }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const rows = await menuRows(ctx);
      if (rows.some((m) => m.name === args.name)) {
        throw new Error(`「${args.name}」已经有了`);
      }
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.menus)
        .values({
          name: args.name,
          sort: rows.reduce((max, m) => Math.max(max, m.sort), -1) + 1,
        })
        .returning();
      if (!inserted) throw new Error("保存失败，请重试");
      ctx.invalidateQueries();
      return { menu: await toMenu(ctx, inserted) };
    },
  }),

  rename_menu: defineAction({
    description: "给一份菜单改名，里面的菜不受影响。",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "菜单名不能为空").max(30),
    }),
    response: z.object({ menu: menuSchema }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const rows = await menuRows(ctx);
      const menu = rows.find((m) => m.id === args.id);
      if (!menu) throw new Error("这个菜单不存在了");
      if (rows.some((m) => m.id !== args.id && m.name === args.name)) {
        throw new Error(`「${args.name}」已经有了`);
      }
      const db = ctx.db<typeof schema>();
      const [updated] = await db
        .update(schema.menus)
        .set({ name: args.name })
        .where(eq(schema.menus.id, args.id))
        .returning();
      if (!updated) throw new Error("保存失败，请重试");
      ctx.invalidateQueries();
      return { menu: await toMenu(ctx, updated) };
    },
  }),

  delete_menu: defineAction({
    description:
      "删除一份菜单：里面的菜、一周排菜、买菜清单和做菜记录移到剩下的第一份菜单，菜不会被删。只剩一份菜单时不能删。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      ok: z.literal(true),
      moved_dish_count: z.number(),
      moved_to: z.object({ id: z.number(), name: z.string() }),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      moved_dish_count: number;
      moved_to: { id: number; name: string };
    }> {
      requireOwner(ctx);
      const rows = await menuRows(ctx);
      const menu = rows.find((m) => m.id === args.id);
      if (!menu) throw new Error("这个菜单不存在了");
      const target = rows.find((m) => m.id !== args.id);
      if (!target) throw new Error("至少保留一个菜单");
      const db = ctx.db<typeof schema>();
      const movedDishes = await db
        .select({ id: schema.dishes.id })
        .from(schema.dishes)
        .where(eq(schema.dishes.menuId, args.id));
      await db
        .update(schema.dishes)
        .set({ menuId: target.id, updatedAt: new Date() })
        .where(eq(schema.dishes.menuId, args.id));
      // 一周排菜：目标菜单同一位置已有排菜的，被移的那格让位删掉，其余整格移过去
      const targetSlots = await db
        .select()
        .from(schema.weekPlan)
        .where(eq(schema.weekPlan.menuId, target.id));
      const taken = new Set(
        targetSlots.map((s) => `${s.planDate}|${s.meal}`),
      );
      const movingSlots = await db
        .select()
        .from(schema.weekPlan)
        .where(eq(schema.weekPlan.menuId, args.id));
      for (const slot of movingSlots) {
        if (taken.has(`${slot.planDate}|${slot.meal}`)) {
          await db
            .delete(schema.weekPlan)
            .where(eq(schema.weekPlan.id, slot.id));
        }
      }
      await db
        .update(schema.weekPlan)
        .set({ menuId: target.id })
        .where(eq(schema.weekPlan.menuId, args.id));
      await db
        .update(schema.shoppingItems)
        .set({ menuId: target.id })
        .where(eq(schema.shoppingItems.menuId, args.id));
      await db
        .update(schema.cookLogs)
        .set({ menuId: target.id })
        .where(eq(schema.cookLogs.menuId, args.id));
      await db
        .update(schema.importJobs)
        .set({ menuId: target.id })
        .where(eq(schema.importJobs.menuId, args.id));
      await db.delete(schema.menus).where(eq(schema.menus.id, args.id));
      ctx.invalidateQueries();
      return {
        ok: true,
        moved_dish_count: movedDishes.length,
        moved_to: { id: target.id, name: target.name },
      };
    },
  }),

  list_dishes: defineAction({
    description:
      "列出菜品（最新在前），含所属菜单 menu_id、分类、来源、状态与封面；传 menu_id 只看那份菜单，不传看全部。",
    request: z.object({
      query: z.string().max(100).optional(),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({ dishes: z.array(dishSchema) }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      if (args.menu_id != null) await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      const allRows = await db
        .select()
        .from(schema.dishes)
        .orderBy(desc(schema.dishes.createdAt), desc(schema.dishes.id));
      const rows =
        args.menu_id != null
          ? allRows.filter((r) => r.menuId === args.menu_id)
          : allRows;
      const q = args.query?.trim().toLowerCase();
      const filtered = q
        ? rows.filter((r) =>
            [r.name, r.ingredients, r.tags, r.meals, r.dishType ?? "", r.mainIngredient ?? "", r.note]
              .join(" ")
              .toLowerCase()
              .includes(q),
          )
        : rows;
      return { dishes: await Promise.all(filtered.map((r) => toDish(ctx, r))) };
    },
  }),

  add_dish: defineAction({
    description:
      "把一道菜记进菜单：传 menu_id 指定记进哪份菜单（日常/减脂…，list_menus 查），不传进第一份菜单。传抖音/小红书分享文案 raw_text 会自动分析——清洗出干净菜名并推断来源、链接、餐次、类型、标签、主食材，未传的字段自动填好；也可逐字段填写。图文笔记把全部图片传 images 多图数组（每项 $file），第一张作封面、详情页全部显示。绝不要把整段分享文案当菜名传。",
    request: z.object(dishFields),
    response: z.object({ dish: dishSchema }),
    async handler(ctx, args) {
      requireOwner(ctx);
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      // 自动分析：raw_text 优先；若 name 本身是整段分享文案（含链接/口令标记），也按文案分析，绝不整段当菜名存
      const nameLooksRaw =
        !!args.name &&
        /https?:\/\/|xhslink|douyin|复制.*(打开|口令)|【小红书】|【抖音】/.test(args.name);
      const analysis = args.raw_text
        ? analyzeShareText(args.raw_text)
        : nameLooksRaw && args.name
          ? analyzeShareText(args.name)
          : null;
      const name = (
        nameLooksRaw && analysis ? analysis.name : args.name?.trim() || analysis?.name || ""
      ).trim();
      if (!name) throw new Error("请填写菜名，或粘贴带标题的分享文案");
      // 推断出的分类只保留现有分类里有的，避免存进已删除/改名的分类
      let inferred: ShareAnalysis | null = analysis;
      if (analysis) {
        const cats = await db.select().from(schema.categories);
        const namesOf = (dim: string) =>
          new Set(cats.filter((c) => c.dimension === dim).map((c) => c.name));
        const mealNames = namesOf("meal");
        const typeNames = namesOf("type");
        const tagNames = namesOf("tag");
        const ingredientNames = namesOf("ingredient");
        inferred = {
          ...analysis,
          meals: analysis.meals.filter((m) => mealNames.has(m)),
          type: typeNames.has(analysis.type) ? analysis.type : "",
          tags: analysis.tags.filter((t) => tagNames.has(t)),
          ingredient: ingredientNames.has(analysis.ingredient) ? analysis.ingredient : "",
        };
      }
      // 多图：images 全部存下、第一张作封面；只传 cover 时它就是唯一一张；
      // 两者都传则 cover 排第一、后面跟 images，一张不丢
      const imageKeys = args.images ? await resolveImages(ctx, args.images, []) : [];
      if (args.cover) imageKeys.unshift(await storeCover(ctx, args.cover));
      const coverKey = imageKeys[0] ?? null;
      const video = args.video ? await storeVideo(ctx, args.video) : null;
      const menuId = await resolveMenuId(ctx, args.menu_id);
      // 分享文案里写了食材/做法就顺手提取填上，不留空
      const recipeFromText =
        args.raw_text && (!args.ingredients?.trim() || !args.steps?.trim())
          ? extractRecipeHeuristic(args.raw_text)
          : { ingredients: "", steps: "" };
      const [inserted] = await db
        .insert(schema.dishes)
        .values({
          menuId,
          name,
          source: args.source ?? analysis?.source ?? "other",
          url: args.url !== undefined ? args.url || null : (analysis?.url ?? null),
          meals: JSON.stringify(
            args.meals && args.meals.length > 0 ? args.meals : (inferred?.meals ?? []),
          ),
          dishType: args.type ?? (inferred?.type || null),
          tags: JSON.stringify(
            args.tags && args.tags.length > 0 ? args.tags : (inferred?.tags ?? []),
          ),
          mainIngredient: args.main_ingredient ?? (inferred?.ingredient || null),
          ingredients: args.ingredients?.trim()
            ? args.ingredients
            : recipeFromText.ingredients,
          steps: args.steps?.trim() ? args.steps : recipeFromText.steps,
          note: args.note ?? "",
          status: args.status ?? "want",
          doneCount: args.done_count ?? 0,
          rating: args.rating ?? null,
          coverBlobKey: coverKey,
          imageBlobKeys: JSON.stringify(imageKeys),
          videoBlobKey: video?.key ?? null,
          videoMimeType: video?.mimeType ?? null,
          videoSize: video?.size ?? null,
        })
        .returning();
      if (!inserted) throw new Error("保存失败，请重试");
      ctx.invalidateQueries();
      return { dish: await toDish(ctx, inserted) };
    },
  }),

  import_from_link: defineAction({
    description:
      "粘贴小红书/抖音分享文案或链接同步识别添加（等下载完才返回）：服务端打开链接提取标题、作者、正文、食材、做法、全部图片与原视频直链，下载原视频（iPhone 可播的 259 流优先）与封面挂到菜品，自动分类记进 menu_id 指定的菜单（不传进第一份菜单）。同一链接已在菜单里时不重复建，只把缺的视频/图片/食材/做法补上。页面里用 enqueue_import 后台识别，这个留给代录入时确认结果用。",
    request: z.object({
      raw_text: z.string().trim().min(1).max(4000),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      dish: dishSchema,
      already_exists: z.boolean(),
      has_video: z.boolean(),
      image_count: z.number(),
      author: z.string(),
      warning: z.string(),
    }),
    privileged: [privileged.extractVideoFrames],
    async handler(ctx, args) {
      requireOwner(ctx);
      return runImportFromLink(ctx, args.raw_text, args.menu_id);
    },
  }),

  enqueue_import: defineAction({
    description:
      "把小红书/抖音分享文案或链接加入后台识别队列并立刻返回，不等下载：服务端后台打开链接、下载原视频/封面、提取食材做法，完成后菜品自动出现在 menu_id 指定的菜单（不传进第一份菜单）。同一链接已在排队/识别中不重复入队；已完整记过（有视频或图片且食材做法齐全）直接告诉已存在。可连续入队多条。",
    request: z.object({
      raw_text: z.string().trim().min(1).max(4000),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      job: importJobSchema.nullable(),
      already_exists: z.boolean(),
      dish_name: z.string(),
    }),
    privileged: [privileged.extractVideoFrames],
    async handler(ctx, args) {
      requireOwner(ctx);
      await ensureSeeded(ctx);
      const shareUrl = assertSupportedShareUrl(args.raw_text);
      const menuId = await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      await reclaimStaleJobs(ctx);
      const jobs = await db.select().from(schema.importJobs);
      const queued = jobs.find(
        (j) =>
          j.shareUrl === shareUrl &&
          (j.status === "pending" || j.status === "running"),
      );
      if (queued) {
        return { job: toImportJob(queued), already_exists: false, dish_name: "" };
      }
      // 已完整记过的链接不用再识别一遍
      const dishes = await db.select().from(schema.dishes);
      const existing = dishes.find((d) => d.url === shareUrl);
      if (
        existing &&
        (existing.videoBlobKey || imageKeysOf(existing).length > 0) &&
        existing.ingredients.trim() &&
        existing.steps.trim()
      ) {
        return { job: null, already_exists: true, dish_name: existing.name };
      }
      const analysis = analyzeShareText(args.raw_text);
      const [inserted] = await db
        .insert(schema.importJobs)
        .values({
          menuId,
          rawText: args.raw_text,
          shareUrl,
          source: analysis.source,
          previewName: analysis.name || "正在识别的菜",
          status: "pending",
        })
        .returning();
      if (!inserted) throw new Error("加入队列失败，请重试");
      ctx.invalidateQueries();
      kickImportQueue(ctx);
      return { job: toImportJob(inserted), already_exists: false, dish_name: "" };
    },
  }),

  list_import_jobs: defineAction({
    description:
      "列出后台识别队列里未完成的任务（排队中/识别中/失败），首页占位卡用；已完成的任务不在列，菜品直接出现在菜单里。",
    request: z.object({}),
    response: z.object({ jobs: z.array(importJobSchema) }),
    async handler(ctx) {
      await reclaimStaleJobs(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.importJobs)
        .orderBy(asc(schema.importJobs.createdAt), asc(schema.importJobs.id));
      return {
        jobs: rows.filter((r) => r.status !== "done").map(toImportJob),
      };
    },
  }),

  process_import_jobs: defineAction({
    description:
      "处理后台识别队列：依次打开排队链接、下载原视频/封面、提取食材做法并落库，一次最多处理 5 条。页面打开时自动调，把上次没跑完的接着跑完。",
    request: z.object({}),
    response: z.object({
      processed: z.number(),
      done: z.number(),
      failed: z.number(),
      remaining: z.number(),
    }),
    privileged: [privileged.extractVideoFrames],
    async handler(ctx) {
      requireOwner(ctx);
      const result = await processImportQueue(ctx, 5);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.importJobs.id })
        .from(schema.importJobs)
        .where(eq(schema.importJobs.status, "pending"));
      return { ...result, remaining: rows.length };
    },
  }),

  retry_import_job: defineAction({
    description: "重试一条失败的后台识别任务，重新排队并在后台开跑。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ job: importJobSchema }),
    privileged: [privileged.extractVideoFrames],
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [job] = await db
        .select()
        .from(schema.importJobs)
        .where(eq(schema.importJobs.id, args.id))
        .limit(1);
      if (!job) throw new Error("这条识别任务不存在了");
      if (job.status === "done") throw new Error("这道菜已经识别好了");
      const [updated] = await db
        .update(schema.importJobs)
        .set({ status: "pending", error: "", attempts: 0, updatedAt: new Date() })
        .where(eq(schema.importJobs.id, args.id))
        .returning();
      if (!updated) throw new Error("重试失败，请再试一次");
      ctx.invalidateQueries();
      kickImportQueue(ctx);
      return { job: toImportJob(updated) };
    },
  }),

  delete_import_job: defineAction({
    description: "删掉一条后台识别任务（失败占位卡的删除），不影响已记好的菜。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.importJobs)
        .where(eq(schema.importJobs.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  fill_recipe_from_video: defineAction({
    description:
      "给一道食材/做法有空缺的菜补齐：服务端打开原文链接，下载原视频抽帧逐帧读字幕提取菜名/食材/做法/分类并回填；实在提取不到再派后台任务兜底。详情页打开空菜时自动调，也可手动重试。",
    request: z.object({
      id: z.number().int().positive(),
      force: z.boolean().optional(),
    }),
    response: z.object({
      started: z.boolean(),
      filled: z.boolean(),
      message: z.string(),
    }),
    privileged: [privileged.extractVideoFrames],
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [dish] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
      if (!dish) throw new Error("这道菜不存在了");
      if (!recipeIncomplete(dish)) {
        return { started: false, filled: true, message: "食材做法已经齐全" };
      }
      if (!dish.url && !dish.videoBlobKey) {
        return {
          started: false,
          filled: false,
          message: "这道菜没有原文链接和视频，没法自动提取，点编辑手动补",
        };
      }
      // 先服务端抽帧读字幕补齐（和发给 Muse 识别同一标准）
      const filled = await fillRecipeInServer(ctx, dish);
      if (filled) {
        return { started: false, filled: true, message: "已从原视频补齐食材做法" };
      }
      const [fresh] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
      const started = fresh
        ? await spawnRecipeFill(ctx, fresh, args.force ?? false)
        : false;
      return {
        started,
        filled: false,
        message: started
          ? "正在从原视频里提取食材做法，好了自动补上"
          : `没提取到（${lastVideoExtractDetail || "原因未知"}），可点编辑手动补`,
      };
    },
  }),

  save_recipe_extract: defineAction({
    description:
      "后台看原视频提取食材/做法后的回填入口：只补空着的食材/做法，不覆盖已填内容；菜名是宣传句时用真菜名纠正并同步修正分类。提取不到时传空并在 failure_reason 写清原因。",
    request: z.object({
      dish_id: z.number().int().positive(),
      dish_name: z.string().trim().max(60).optional(),
      ingredients: z.string().max(8000).optional(),
      steps: z.string().max(12000).optional(),
      type: z.string().trim().max(30).optional(),
      main_ingredient: z.string().trim().max(30).optional(),
      meals: z.array(z.string().trim().min(1).max(30)).max(4).optional(),
      failure_reason: z.string().trim().max(300).optional(),
    }),
    response: z.object({
      dish: dishSchema,
      filled_ingredients: z.boolean(),
      filled_steps: z.boolean(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [dish] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.dish_id))
        .limit(1);
      if (!dish) throw new Error("这道菜不存在了");
      const { updated, filledIngredients, filledSteps } =
        await applyRecipeExtract(ctx, dish, {
          dishName: args.dish_name,
          ingredients: args.ingredients,
          steps: args.steps,
          type: args.type,
          mainIngredient: args.main_ingredient,
          meals: args.meals,
          failureReason: args.failure_reason,
        });
      return {
        dish: await toDish(ctx, updated),
        filled_ingredients: filledIngredients,
        filled_steps: filledSteps,
      };
    },
  }),

  backfill_missing_recipes: defineAction({
    description:
      "扫描食材/做法有空缺且带原文链接或视频的菜，逐道在服务端下载原视频抽帧读字幕补齐（一次最多 5 道），提取不到的派后台任务兜底。",
    request: z.object({}),
    response: z.object({
      started: z.number(),
      dish_ids: z.array(z.number()),
    }),
    privileged: [privileged.extractVideoFrames],
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.dishes)
        .orderBy(asc(schema.dishes.id));
      const targets = rows
        .filter((r) => recipeIncomplete(r) && (r.url || r.videoBlobKey))
        .slice(0, 5);
      const doneIds: number[] = [];
      for (const dish of targets) {
        if (await fillRecipeInServer(ctx, dish)) {
          doneIds.push(dish.id);
          continue;
        }
        const [fresh] = await db
          .select()
          .from(schema.dishes)
          .where(eq(schema.dishes.id, dish.id))
          .limit(1);
        if (fresh && (await spawnRecipeFill(ctx, fresh))) {
          doneIds.push(dish.id);
        }
      }
      return { started: doneIds.length, dish_ids: doneIds };
    },
  }),

  update_dish: defineAction({
    description: "修改一道菜的任意字段（分类、状态、做过次数、食材、做法等），只传要改的字段；传 menu_id 把菜移到另一份菜单；images 多图数组（每项 $file）整组替换全部图片、第一张作封面，给图文笔记补挂全部图片就传它。",
    request: z.object({
      id: z.number().int().positive(),
      ...dishFields,
      remove_cover: z.boolean().optional(),
      remove_video: z.boolean().optional(),
    }),
    response: z.object({ dish: dishSchema }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [existing] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
      if (!existing) throw new Error("这道菜不存在了");
      const patch: Partial<DishRow> = { updatedAt: new Date() };
      if (args.menu_id !== undefined) {
        patch.menuId = await resolveMenuId(ctx, args.menu_id);
      }
      if (args.name !== undefined) {
        if (!args.name.trim()) throw new Error("菜名不能为空");
        patch.name = args.name.trim();
      }
      if (args.source !== undefined) patch.source = args.source;
      if (args.url !== undefined) patch.url = args.url || null;
      if (args.meals !== undefined) patch.meals = JSON.stringify(args.meals);
      if (args.type !== undefined) patch.dishType = args.type || null;
      if (args.tags !== undefined) patch.tags = JSON.stringify(args.tags);
      if (args.main_ingredient !== undefined)
        patch.mainIngredient = args.main_ingredient || null;
      if (args.ingredients !== undefined) patch.ingredients = args.ingredients;
      if (args.steps !== undefined) patch.steps = args.steps;
      if (args.note !== undefined) patch.note = args.note;
      if (args.status !== undefined) patch.status = args.status;
      if (args.done_count !== undefined) patch.doneCount = args.done_count;
      if (args.rating !== undefined) patch.rating = args.rating;
      // 图片：传 images 整组替换（第一张作封面，[] 清空）；只传 cover 换第一张；
      // remove_cover 去掉封面、下一张顶上
      const oldImageKeys = imageKeysOf(existing);
      let newImageKeys: string[] | null = null;
      if (args.images !== undefined) {
        newImageKeys = await resolveImages(ctx, args.images, oldImageKeys);
      } else if (args.cover) {
        const key = await storeCover(ctx, args.cover);
        newImageKeys = [
          key,
          ...oldImageKeys.filter((k) => k !== existing.coverBlobKey),
        ];
      } else if (args.remove_cover) {
        newImageKeys = oldImageKeys.filter((k) => k !== existing.coverBlobKey);
      }
      if (newImageKeys) {
        patch.imageBlobKeys = JSON.stringify(newImageKeys);
        patch.coverBlobKey = newImageKeys[0] ?? null;
      }
      if (args.video) {
        const video = await storeVideo(ctx, args.video);
        patch.videoBlobKey = video.key;
        patch.videoMimeType = video.mimeType;
        patch.videoSize = video.size;
      } else if (args.remove_video) {
        patch.videoBlobKey = null;
        patch.videoMimeType = null;
        patch.videoSize = null;
      }
      const [updated] = await db
        .update(schema.dishes)
        .set(patch)
        .where(eq(schema.dishes.id, args.id))
        .returning();
      if (!updated) throw new Error("保存失败，请重试");
      // 菜移到另一份菜单后，它在旧菜单一周排菜里的位置清掉，不留空占位
      if (patch.menuId !== undefined && patch.menuId !== existing.menuId) {
        const slots = await db
          .select()
          .from(schema.weekPlan)
          .where(eq(schema.weekPlan.dishId, args.id));
        for (const slot of slots) {
          if (slot.menuId !== patch.menuId) {
            await db
              .delete(schema.weekPlan)
              .where(eq(schema.weekPlan.id, slot.id));
          }
        }
      }
      // 图片/视频被替换或移除后，不再被引用的旧文件一并删掉
      await deleteBlobs(ctx, [
        ...(newImageKeys
          ? oldImageKeys.filter((k) => !newImageKeys.includes(k))
          : []),
        patch.videoBlobKey !== undefined && patch.videoBlobKey !== existing.videoBlobKey
          ? existing.videoBlobKey
          : null,
      ]);
      ctx.invalidateQueries();
      return { dish: await toDish(ctx, updated) };
    },
  }),

  record_cook: defineAction({
    description:
      "记一次做菜：落一条做菜记录（可传成品照 photo、本地日期 cooked_date、小时 cooked_hour、餐次 meal、是否抽一顿抽中的 from_draw），经验按做一次+10/首次做这道菜+20/成品照+5 实时算，返回本次涨的经验、是否升级、新解锁徽章。",
    request: z.object({
      dish_id: z.number().int().positive(),
      cooked_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式不对")
        .optional(),
      cooked_hour: z.number().int().min(0).max(23).optional(),
      meal: z.string().trim().max(30).nullable().optional(),
      from_draw: z.boolean().optional(),
      photo: coverInput.optional(),
    }),
    response: z.object({
      dish: dishSchema,
      gained_exp: z.number(),
      exp: z.number(),
      level: z.number(),
      level_title: z.string(),
      leveled_up: z.boolean(),
      newly_unlocked: z.array(z.string()),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [dish] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.dish_id))
        .limit(1);
      if (!dish) throw new Error("这道菜不存在了");
      const fallback = shanghaiNow();
      if (args.cooked_date) {
        const [y = 0, m = 0, d = 0] = args.cooked_date.split("-").map(Number);
        const parsed = new Date(Date.UTC(y, m - 1, d));
        const valid =
          parsed.getUTCFullYear() === y &&
          parsed.getUTCMonth() === m - 1 &&
          parsed.getUTCDate() === d;
        if (!valid) throw new Error("日期不对，重新选一下");
        if (args.cooked_date > fallback.date)
          throw new Error("还没到那天呢，日期选今天或以前");
      }
      // 经验/等级按这道菜所属菜单算，和回顾页只看当前菜单的口径一致
      const before = computeReview(await allCookLogs(ctx, dish.menuId));
      const photoKey = args.photo ? await storeCover(ctx, args.photo) : null;
      await db.insert(schema.cookLogs).values({
        menuId: dish.menuId,
        dishId: dish.id,
        dishName: dish.name,
        mainIngredient: dish.mainIngredient,
        meals: dish.meals,
        meal: args.meal ?? null,
        cookedDate: args.cooked_date ?? fallback.date,
        cookedHour: args.cooked_hour ?? fallback.hour,
        photoBlobKey: photoKey,
        fromDraw: args.from_draw ? 1 : 0,
        legacy: 0,
      });
      const [updated] = await db
        .update(schema.dishes)
        .set({
          doneCount: sql`${schema.dishes.doneCount} + 1`,
          status: sql`CASE WHEN ${schema.dishes.status} = 'favorite' THEN 'favorite' ELSE 'done' END`,
          updatedAt: new Date(),
        })
        .where(eq(schema.dishes.id, dish.id))
        .returning();
      if (!updated) throw new Error("保存失败，请重试");
      const after = computeReview(await allCookLogs(ctx, dish.menuId));
      ctx.invalidateQueries();
      return {
        dish: await toDish(ctx, updated),
        gained_exp: after.exp - before.exp,
        exp: after.exp,
        level: after.level,
        level_title: after.level_title,
        leveled_up: after.level > before.level,
        newly_unlocked: after.badges
          .filter(
            (b) =>
              b.unlocked &&
              !before.badges.find((x) => x.key === b.key)?.unlocked,
          )
          .map((b) => b.name),
      };
    },
  }),

  record_done: defineAction({
    description: "记录这道菜又做过一次（记一次做菜的简版，日期按今天）：次数 +1 并落一条做菜记录，状态变为做过（收藏保持收藏）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ dish: dishSchema }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [dish] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
      if (!dish) throw new Error("这道菜不存在了");
      await ensureCookLogsBackfilled(ctx);
      const now = shanghaiNow();
      await db.insert(schema.cookLogs).values({
        menuId: dish.menuId,
        dishId: dish.id,
        dishName: dish.name,
        mainIngredient: dish.mainIngredient,
        meals: dish.meals,
        meal: null,
        cookedDate: now.date,
        cookedHour: now.hour,
        photoBlobKey: null,
        fromDraw: 0,
        legacy: 0,
      });
      const [updated] = await db
        .update(schema.dishes)
        .set({
          doneCount: sql`${schema.dishes.doneCount} + 1`,
          status: sql`CASE WHEN ${schema.dishes.status} = 'favorite' THEN 'favorite' ELSE 'done' END`,
          updatedAt: new Date(),
        })
        .where(eq(schema.dishes.id, args.id))
        .returning();
      if (!updated) throw new Error("这道菜不存在了");
      ctx.invalidateQueries();
      return { dish: await toDish(ctx, updated) };
    },
  }),

  get_review: defineAction({
    description:
      "回顾数据：厨艺等级与经验进度、成就徽章（含进度）、开火日历（每天做了几次）、最近做菜记录。传 menu_id 只看那份菜单的统计，不传看全部。历史做过次数首次调用时迁移成记录计入经验。",
    request: z.object({
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      exp: z.number(),
      level: z.number(),
      level_title: z.string(),
      level_exp: z.number(),
      next_level: z.number().nullable(),
      next_level_title: z.string().nullable(),
      next_level_exp: z.number().nullable(),
      exp_to_next: z.number(),
      new_dishes_to_next: z.number(),
      total_cooks: z.number(),
      distinct_dishes: z.number(),
      badges: z.array(badgeSchema),
      calendar: z.array(z.object({ date: z.string(), count: z.number() })),
      recent_logs: z.array(cookLogSchema),
    }),
    async handler(ctx, args) {
      if (args.menu_id != null) await resolveMenuId(ctx, args.menu_id);
      const logs = await allCookLogs(ctx, args.menu_id);
      const review = computeReview(logs);
      const byDate = new Map<string, number>();
      for (const log of logs) {
        if (log.cookedDate)
          byDate.set(log.cookedDate, (byDate.get(log.cookedDate) ?? 0) + 1);
      }
      return {
        ...review,
        calendar: [...byDate.entries()]
          .map(([date, count]) => ({ date, count }))
          .sort((a, b) => a.date.localeCompare(b.date)),
        recent_logs: await Promise.all(
          logs.slice(0, 30).map((l) => toCookLog(ctx, l)),
        ),
      };
    },
  }),

  delete_cook_log: defineAction({
    description: "删掉一条记错的做菜记录：经验、徽章、日历随之回退，对应菜的做过次数 -1。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [log] = await db
        .select()
        .from(schema.cookLogs)
        .where(eq(schema.cookLogs.id, args.id))
        .limit(1);
      if (!log) return { ok: true };
      await db.delete(schema.cookLogs).where(eq(schema.cookLogs.id, args.id));
      if (log.photoBlobKey) await deleteBlobs(ctx, [log.photoBlobKey]);
      if (log.dishId != null) {
        const remaining = await db
          .select()
          .from(schema.cookLogs)
          .where(eq(schema.cookLogs.dishId, log.dishId));
        const [dish] = await db
          .select()
          .from(schema.dishes)
          .where(eq(schema.dishes.id, log.dishId))
          .limit(1);
        if (dish) {
          await db
            .update(schema.dishes)
            .set({
              doneCount: Math.max(0, dish.doneCount - 1),
              status:
                remaining.length === 0 && dish.status === "done"
                  ? "want"
                  : dish.status,
              updatedAt: new Date(),
            })
            .where(eq(schema.dishes.id, dish.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  attach_video: defineAction({
    description:
      "给菜单里一道已有的菜挂上原视频文件（存进应用自己的存储，原文删了也能看）；video 传视频文件 base64（invoke 时可用 $file 传文件路径），已有视频会被替换。",
    request: z.object({
      id: z.number().int().positive(),
      // $file 展开形态兼容：对象 {dataBase64,mimeType} 或纯 base64 字符串
      video: z.union([videoInput, z.string().max(90_000_000)]),
      mime_type: z.string().max(100).optional(),
    }),
    response: z.object({ dish: dishSchema }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [existing] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
      if (!existing) throw new Error("这道菜不存在了");
      const input =
        typeof args.video === "string"
          ? { dataBase64: args.video, mimeType: args.mime_type ?? "video/mp4" }
          : { ...args.video, mimeType: args.mime_type ?? args.video.mimeType };
      const video = await storeVideo(ctx, input);
      const [updated] = await db
        .update(schema.dishes)
        .set({
          videoBlobKey: video.key,
          videoMimeType: video.mimeType,
          videoSize: video.size,
          updatedAt: new Date(),
        })
        .where(eq(schema.dishes.id, args.id))
        .returning();
      if (!updated) throw new Error("保存失败，请重试");
      if (existing.videoBlobKey && existing.videoBlobKey !== video.key) {
        await deleteBlobs(ctx, [existing.videoBlobKey]);
      }
      ctx.invalidateQueries();
      return { dish: await toDish(ctx, updated) };
    },
  }),

  repair_raw_dishes: defineAction({
    description:
      "修复历史上把整段分享文案当菜名存、分类为空的菜：自动分析文案，补上干净菜名与餐次/类型/标签/主食材，只动这类明显未分析的行，已填字段不覆盖。",
    request: z.object({}),
    response: z.object({ repaired: z.number() }),
    async handler(ctx) {
      requireOwner(ctx);
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.dishes);
      let repaired = 0;
      for (const row of rows) {
        const looksRaw = /复制|【小红书】|【抖音】|直达|@/.test(row.name);
        const unclassified =
          parseArray(row.meals).length === 0 || !row.dishType || !row.mainIngredient;
        if (!looksRaw || !unclassified) continue;
        const a = analyzeShareText(`${row.name} ${row.url ?? ""}`);
        if (!a.name) continue;
        await db
          .update(schema.dishes)
          .set({
            name: a.name,
            meals:
              parseArray(row.meals).length > 0 ? row.meals : JSON.stringify(a.meals),
            dishType: row.dishType ?? a.type,
            tags:
              parseArray(row.tags).length > 0 ? row.tags : JSON.stringify(a.tags),
            mainIngredient: row.mainIngredient ?? a.ingredient,
            updatedAt: new Date(),
          })
          .where(eq(schema.dishes.id, row.id));
        repaired++;
      }
      if (repaired > 0) ctx.invalidateQueries();
      return { repaired };
    },
  }),

  delete_dish: defineAction({
    description: "从菜单里删除一道菜。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [existing] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
      // 做菜记录保留（荣誉不丢），只断开与这道菜的关联，菜名快照还在
      await db
        .update(schema.cookLogs)
        .set({ dishId: null })
        .where(eq(schema.cookLogs.dishId, args.id));
      await db
        .delete(schema.weekPlan)
        .where(eq(schema.weekPlan.dishId, args.id));
      await db
        .delete(schema.dishOrders)
        .where(eq(schema.dishOrders.dishId, args.id));
      await db.delete(schema.dishes).where(eq(schema.dishes.id, args.id));
      if (existing) {
        await deleteBlobs(ctx, [
          ...imageKeysOf(existing),
          existing.coverBlobKey,
          existing.videoBlobKey,
        ]);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  list_categories: defineAction({
    description: "列出全部自定义分类（餐次/类型/标签/主食材四个维度）。",
    request: z.object({}),
    response: z.object({ categories: z.array(categorySchema) }),
    async handler(ctx) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.categories)
        .orderBy(asc(schema.categories.dimension), asc(schema.categories.sort), asc(schema.categories.id));
      return {
        categories: rows.map((r) => ({
          id: r.id,
          dimension: r.dimension,
          name: r.name,
          sort: r.sort,
        })),
      };
    },
  }),

  add_category: defineAction({
    description: "在某个维度（meal 餐次 / type 类型 / tag 标签 / ingredient 主食材）新增一个分类。",
    request: z.object({
      dimension: dimensionEnum,
      name: z.string().trim().min(1, "分类名不能为空").max(30),
    }),
    response: z.object({ category: categorySchema }),
    async handler(ctx, args) {
      requireOwner(ctx);
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.dimension, args.dimension));
      if (existing.some((c) => c.name === args.name)) {
        throw new Error(`「${args.name}」已经有了`);
      }
      const [inserted] = await db
        .insert(schema.categories)
        .values({
          dimension: args.dimension,
          name: args.name,
          sort: existing.length,
        })
        .returning();
      if (!inserted) throw new Error("保存失败，请重试");
      ctx.invalidateQueries();
      return {
        category: {
          id: inserted.id,
          dimension: inserted.dimension,
          name: inserted.name,
          sort: inserted.sort,
        },
      };
    },
  }),

  rename_category: defineAction({
    description: "给分类改名，已归到该分类的菜会同步更新。",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "分类名不能为空").max(30),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [cat] = await db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.id, args.id))
        .limit(1);
      if (!cat) throw new Error("这个分类不存在了");
      if (cat.name !== args.name) {
        const siblings = await db
          .select()
          .from(schema.categories)
          .where(eq(schema.categories.dimension, cat.dimension));
        if (siblings.some((c) => c.name === args.name)) {
          throw new Error(`「${args.name}」已经有了`);
        }
        await db
          .update(schema.categories)
          .set({ name: args.name })
          .where(eq(schema.categories.id, args.id));
        await rewriteDishCategory(ctx, cat.dimension, cat.name, args.name);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  delete_category: defineAction({
    description: "删除一个分类，并从所有菜上移除这个分类标记（菜本身保留）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [cat] = await db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.id, args.id))
        .limit(1);
      if (!cat) return { ok: true };
      await db.delete(schema.categories).where(eq(schema.categories.id, args.id));
      await rewriteDishCategory(ctx, cat.dimension, cat.name, null);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  /* ---------------- 一周菜单 / 买菜清单 / 月报 ---------------- */

  get_week_plan: defineAction({
    description:
      "取某一周（start_date 为周一，YYYY-MM-DD）的排菜：每天午餐/晚餐各排了哪道菜。传 menu_id 看那份菜单的排菜，不传看第一份菜单。",
    request: z.object({
      start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式不对"),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      slots: z.array(
        z.object({
          plan_date: z.string(),
          meal: z.string(),
          dish_id: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const menuId = await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      const end = addDays(args.start_date, 7);
      const rows = await db
        .select()
        .from(schema.weekPlan)
        .where(
          and(
            eq(schema.weekPlan.menuId, menuId),
            gte(schema.weekPlan.planDate, args.start_date),
            lt(schema.weekPlan.planDate, end),
          ),
        )
        .orderBy(asc(schema.weekPlan.planDate), asc(schema.weekPlan.id));
      return {
        slots: rows.map((r) => ({
          plan_date: r.planDate,
          meal: r.meal,
          dish_id: r.dishId,
        })),
      };
    },
  }),

  set_week_plan: defineAction({
    description:
      "给某天某餐排一道菜（dish_id 为 null 表示清空这个位置），同一位置重复排会替换。传 menu_id 排那份菜单的一周，不传排第一份菜单；菜必须属于那份菜单。",
    request: z.object({
      plan_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式不对"),
      meal: z.enum(["午餐", "晚餐"]),
      dish_id: z.number().int().positive().nullable(),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const menuId = await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      if (args.dish_id == null) {
        await db
          .delete(schema.weekPlan)
          .where(
            and(
              eq(schema.weekPlan.menuId, menuId),
              eq(schema.weekPlan.planDate, args.plan_date),
              eq(schema.weekPlan.meal, args.meal),
            ),
          );
      } else {
        const [dish] = await db
          .select()
          .from(schema.dishes)
          .where(eq(schema.dishes.id, args.dish_id))
          .limit(1);
        if (!dish) throw new Error("这道菜不存在了");
        if (dish.menuId !== menuId) throw new Error("这道菜不在这个菜单里");
        await db
          .insert(schema.weekPlan)
          .values({
            menuId,
            planDate: args.plan_date,
            meal: args.meal,
            dishId: args.dish_id,
          })
          .onConflictDoUpdate({
            target: [
              schema.weekPlan.menuId,
              schema.weekPlan.planDate,
              schema.weekPlan.meal,
            ],
            set: { dishId: args.dish_id },
          });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  list_shopping: defineAction({
    description:
      "列出买菜清单（未买的在前），含来源菜名和是否已买。传 menu_id 看那份菜单的清单，不传看第一份菜单。",
    request: z.object({
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({ items: z.array(shoppingItemSchema) }),
    async handler(ctx, args) {
      const menuId = await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.shoppingItems)
        .where(eq(schema.shoppingItems.menuId, menuId))
        .orderBy(
          asc(schema.shoppingItems.checked),
          asc(schema.shoppingItems.id),
        );
      return { items: rows.map(toShoppingItem) };
    },
  }),

  generate_shopping: defineAction({
    description:
      "按某一周（start_date 为周一）排好的菜合并食材生成买菜清单：同名食材合并、标注用在哪道菜；已勾选和手动加的不动。传 menu_id 按那份菜单的一周排菜生成，不传按第一份菜单。",
    request: z.object({
      start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式不对"),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      items: z.array(shoppingItemSchema),
      dish_count: z.number(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const menuId = await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      const end = addDays(args.start_date, 7);
      const slots = await db
        .select()
        .from(schema.weekPlan)
        .where(
          and(
            eq(schema.weekPlan.menuId, menuId),
            gte(schema.weekPlan.planDate, args.start_date),
            lt(schema.weekPlan.planDate, end),
          ),
        );
      const dishIds = [...new Set(slots.map((s) => s.dishId))];
      const dishRows = await db.select().from(schema.dishes);
      const byId = new Map(dishRows.map((d) => [d.id, d]));
      // 合并食材：名字 -> 用到的菜名集合
      const merged = new Map<string, Set<string>>();
      for (const id of dishIds) {
        const dish = byId.get(id);
        if (!dish) continue;
        for (const name of parseIngredients(dish.ingredients)) {
          if (!merged.has(name)) merged.set(name, new Set());
          merged.get(name)?.add(dish.name);
        }
      }
      // 清掉这份菜单旧的自动未勾选项，已勾选/手动保留；同名已存在的跳过
      const existing = await db
        .select()
        .from(schema.shoppingItems)
        .where(eq(schema.shoppingItems.menuId, menuId));
      for (const item of existing) {
        if (item.auto === 1 && item.checked === 0) {
          await db
            .delete(schema.shoppingItems)
            .where(eq(schema.shoppingItems.id, item.id));
        }
      }
      const keepNames = new Set(
        existing
          .filter((i) => i.auto === 0 || i.checked === 1)
          .map((i) => i.name),
      );
      const inserts = [...merged.entries()]
        .filter(([name]) => !keepNames.has(name))
        .map(([name, sources]) => ({
          menuId,
          name,
          source: [...sources].join("、"),
          auto: 1,
          checked: 0,
        }));
      if (inserts.length > 0)
        await db.insert(schema.shoppingItems).values(inserts);
      const rows = await db
        .select()
        .from(schema.shoppingItems)
        .where(eq(schema.shoppingItems.menuId, menuId))
        .orderBy(
          asc(schema.shoppingItems.checked),
          asc(schema.shoppingItems.id),
        );
      ctx.invalidateQueries();
      return { items: rows.map(toShoppingItem), dish_count: dishIds.length };
    },
  }),

  add_shopping_item: defineAction({
    description:
      "手动往买菜清单加一样东西。传 menu_id 加进那份菜单的清单，不传加进第一份菜单。",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({ items: z.array(shoppingItemSchema) }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const menuId = await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      await db.insert(schema.shoppingItems).values({
        menuId,
        name: args.name,
        source: "",
        auto: 0,
        checked: 0,
      });
      const rows = await db
        .select()
        .from(schema.shoppingItems)
        .where(eq(schema.shoppingItems.menuId, menuId))
        .orderBy(
          asc(schema.shoppingItems.checked),
          asc(schema.shoppingItems.id),
        );
      ctx.invalidateQueries();
      return { items: rows.map(toShoppingItem) };
    },
  }),

  update_shopping_item: defineAction({
    description: "勾选/取消勾选买菜清单里的一样东西。",
    request: z.object({
      id: z.number().int().positive(),
      checked: z.boolean(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.shoppingItems)
        .set({ checked: args.checked ? 1 : 0 })
        .where(eq(schema.shoppingItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  delete_shopping_item: defineAction({
    description: "从买菜清单删掉一样东西。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.shoppingItems)
        .where(eq(schema.shoppingItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  clear_checked_shopping: defineAction({
    description:
      "清掉买菜清单里已勾选（买好了）的东西。传 menu_id 只清那份菜单的清单，不传清第一份菜单。",
    request: z.object({
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const menuId = await resolveMenuId(ctx, args.menu_id);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.shoppingItems)
        .where(
          and(
            eq(schema.shoppingItems.menuId, menuId),
            eq(schema.shoppingItems.checked, 1),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  get_monthly_report: defineAction({
    description:
      "某月（month 为 YYYY-MM）的厨房月报：做了几顿、开火几天、新学几道、最常做的菜、等级经验。传 menu_id 只看那份菜单的统计，不传看全部。",
    request: z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/, "月份格式不对"),
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      month: z.string(),
      cooks: z.number(),
      fire_days: z.number(),
      new_dishes: z.array(z.string()),
      top_dishes: z.array(
        z.object({ name: z.string(), count: z.number() }),
      ),
      exp: z.number(),
      level: z.number(),
      level_title: z.string(),
      badges_unlocked: z.number(),
      badges_total: z.number(),
    }),
    async handler(ctx, args) {
      if (args.menu_id != null) await resolveMenuId(ctx, args.menu_id);
      const logs = await allCookLogs(ctx, args.menu_id);
      const inMonth = logs.filter(
        (l) => l.cookedDate != null && l.cookedDate.startsWith(args.month),
      );
      const fireDays = new Set(inMonth.map((l) => l.cookedDate)).size;
      // 新学：这道菜的第一条带日期记录落在这个月
      const firstDateByDish = new Map<string, string>();
      for (const l of logs) {
        if (!l.cookedDate) continue;
        const key = dishKeyOf(l);
        const prev = firstDateByDish.get(key);
        if (!prev || l.cookedDate < prev) firstDateByDish.set(key, l.cookedDate);
      }
      const nameByKey = new Map(logs.map((l) => [dishKeyOf(l), l.dishName]));
      const newDishes = [...firstDateByDish.entries()]
        .filter(([, date]) => date.startsWith(args.month))
        .map(([key]) => nameByKey.get(key) ?? "")
        .filter(Boolean);
      const counts = new Map<string, number>();
      for (const l of inMonth)
        counts.set(l.dishName, (counts.get(l.dishName) ?? 0) + 1);
      const topDishes = [...counts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3);
      const review = computeReview(logs);
      return {
        month: args.month,
        cooks: inMonth.length,
        fire_days: fireDays,
        new_dishes: newDishes,
        top_dishes: topDishes,
        exp: review.exp,
        level: review.level,
        level_title: review.level_title,
        badges_unlocked: review.badges.filter((b) => b.unlocked).length,
        badges_total: review.badges.length,
      };
    },
  }),

  /* ---------------- 家人共享 / 帮助反馈 / 厨房食材 ---------------- */

  get_family: defineAction({
    description:
      "家人共享状态：成员名单、家人点菜标记；邀请码只给主人看（家人扫码后凭码加入）。传 menu_id 点菜标记只看那份菜单的菜。",
    request: z.object({
      menu_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      is_owner: z.boolean(),
      invite_code: z.string().nullable(),
      members: z.array(
        z.object({ id: z.number(), name: z.string(), joined_at: z.string() }),
      ),
      orders: z.array(
        z.object({
          id: z.number(),
          dish_id: z.number(),
          dish_name: z.string(),
          member_name: z.string(),
          created_at: z.string(),
        }),
      ),
      my_member_name: z.string().nullable(),
    }),
    async handler(ctx, args) {
      return familyState(ctx, args.menu_id);
    },
  }),

  generate_invite: defineAction({
    description:
      "生成（或重新生成）家人邀请码：旧码立刻失效，家人凭新码加入。仅主人可操作。",
    request: z.object({}),
    response: z.object({ invite_code: z.string() }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const code = makeInviteCode();
      await db
        .insert(schema.meta)
        .values({ key: "family_invite_code", value: code })
        .onConflictDoUpdate({
          target: schema.meta.key,
          set: { value: code },
        });
      ctx.invalidateQueries();
      return { invite_code: code };
    },
  }),

  revoke_invite: defineAction({
    description: "撤销家人邀请码：撤销后没人能再凭旧码加入，已加入的家人不受影响。仅主人可操作。",
    request: z.object({}),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.meta)
        .where(eq(schema.meta.key, "family_invite_code"));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  join_family: defineAction({
    description:
      "凭邀请码加入家人共享：填名字（已验证身份时自动用其名字），加入后可看菜单、点菜、看一周菜单。",
    request: z.object({
      code: z.string().trim().min(1, "填一下邀请码").max(30),
      name: z.string().trim().max(30).optional(),
    }),
    response: z.object({ member_name: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [invite] = await db
        .select()
        .from(schema.meta)
        .where(eq(schema.meta.key, "family_invite_code"))
        .limit(1);
      if (!invite || normalizeCode(args.code) !== normalizeCode(invite.value)) {
        throw new Error("邀请码不对，问主人要最新的");
      }
      const identity = viewerIdentity(ctx);
      const name = (identity.name ?? args.name ?? "").trim();
      if (!name) throw new Error("填一下你的名字，点菜时主人能认出来");
      const members = await db.select().from(schema.familyMembers);
      const mine = identity.museId
        ? members.find((m) => m.museId === identity.museId)
        : members.find((m) => m.name === name);
      if (mine) {
        if (mine.name !== name) {
          await db
            .update(schema.familyMembers)
            .set({ name })
            .where(eq(schema.familyMembers.id, mine.id));
          await db
            .update(schema.dishOrders)
            .set({ memberName: name })
            .where(eq(schema.dishOrders.memberName, mine.name));
        }
        ctx.invalidateQueries();
        return { member_name: name };
      }
      await db.insert(schema.familyMembers).values({
        name,
        museId: identity.museId,
      });
      ctx.invalidateQueries();
      return { member_name: name };
    },
  }),

  remove_family_member: defineAction({
    description: "把一位家人移出共享（其点菜标记一并清掉）。仅主人可操作。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [member] = await db
        .select()
        .from(schema.familyMembers)
        .where(eq(schema.familyMembers.id, args.id))
        .limit(1);
      if (member) {
        await db
          .delete(schema.dishOrders)
          .where(eq(schema.dishOrders.memberName, member.name));
        await db
          .delete(schema.familyMembers)
          .where(eq(schema.familyMembers.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggle_order: defineAction({
    description:
      "家人点菜：给一道菜标「想吃这个」，再点一次取消。主人能看到谁点了什么。",
    request: z.object({
      dish_id: z.number().int().positive(),
      member_name: z.string().trim().max(30).optional(),
    }),
    response: z.object({ ordered: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [dish] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.dish_id))
        .limit(1);
      if (!dish) throw new Error("这道菜不存在了");
      const identity = viewerIdentity(ctx);
      const members = await db.select().from(schema.familyMembers);
      let memberName: string;
      if (identity.isOwner) {
        memberName = "我";
      } else {
        const mine = identity.museId
          ? members.find((m) => m.museId === identity.museId)
          : members.find((m) => m.name === (args.member_name ?? "").trim());
        if (!mine) throw new Error("先凭邀请码加入家人共享，再点菜");
        memberName = mine.name;
      }
      const [existing] = await db
        .select()
        .from(schema.dishOrders)
        .where(
          and(
            eq(schema.dishOrders.dishId, args.dish_id),
            eq(schema.dishOrders.memberName, memberName),
          ),
        )
        .limit(1);
      if (existing) {
        await db
          .delete(schema.dishOrders)
          .where(eq(schema.dishOrders.id, existing.id));
        ctx.invalidateQueries();
        return { ordered: false };
      }
      await db.insert(schema.dishOrders).values({
        dishId: args.dish_id,
        memberName,
        museId: identity.museId,
      });
      ctx.invalidateQueries();
      return { ordered: true };
    },
  }),

  clear_orders: defineAction({
    description: "清掉全部家人点菜标记（比如这顿做完了）。仅主人可操作。",
    request: z.object({}),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.dishOrders);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  submit_feedback: defineAction({
    description: "提交一条帮助与反馈，落库保存，主人在帮助页能看到。",
    request: z.object({
      content: z.string().trim().min(1, "写点什么再提交").max(2000),
      author_name: z.string().trim().max(30).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const identity = viewerIdentity(ctx);
      await db.insert(schema.feedback).values({
        content: args.content,
        authorName:
          identity.name ??
          args.author_name?.trim() ??
          (identity.isOwner ? "主人" : ""),
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  list_feedback: defineAction({
    description: "列出收到的反馈（仅主人可见，家人打开时返回空）。",
    request: z.object({}),
    response: z.object({
      items: z.array(
        z.object({
          id: z.number(),
          content: z.string(),
          author_name: z.string(),
          created_at: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      if (!viewerIdentity(ctx).isOwner) return { items: [] };
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.feedback)
        .orderBy(desc(schema.feedback.createdAt), desc(schema.feedback.id))
        .limit(50);
      return {
        items: rows.map((r) => ({
          id: r.id,
          content: r.content,
          author_name: r.authorName,
          created_at: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  list_kitchen_ingredients: defineAction({
    description:
      "列出厨房常用食材（冰箱推荐的点选清单），首次打开自动备好常见食材。",
    request: z.object({}),
    response: z.object({
      ingredients: z.array(z.object({ id: z.number(), name: z.string() })),
    }),
    async handler(ctx) {
      await ensureKitchenIngredients(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.kitchenIngredients)
        .orderBy(
          asc(schema.kitchenIngredients.sort),
          asc(schema.kitchenIngredients.id),
        );
      return {
        ingredients: rows.map((r) => ({ id: r.id, name: r.name })),
      };
    },
  }),

  add_kitchen_ingredient: defineAction({
    description: "往厨房常用食材里加一样（冰箱推荐里就能点选它）。",
    request: z.object({
      name: z.string().trim().min(1, "食材名不能为空").max(20),
    }),
    response: z.object({
      ingredients: z.array(z.object({ id: z.number(), name: z.string() })),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      await ensureKitchenIngredients(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.kitchenIngredients);
      if (existing.some((i) => i.name === args.name)) {
        throw new Error(`「${args.name}」已经有了`);
      }
      await db.insert(schema.kitchenIngredients).values({
        name: args.name,
        sort: existing.length,
      });
      const rows = await db
        .select()
        .from(schema.kitchenIngredients)
        .orderBy(
          asc(schema.kitchenIngredients.sort),
          asc(schema.kitchenIngredients.id),
        );
      ctx.invalidateQueries();
      return {
        ingredients: rows.map((r) => ({ id: r.id, name: r.name })),
      };
    },
  }),

  delete_kitchen_ingredient: defineAction({
    description: "从厨房常用食材里删掉一样（冰箱推荐里不再出现）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.kitchenIngredients)
        .where(eq(schema.kitchenIngredients.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;


/* ---------------- 家人共享小工具 ---------------- */

// 谁在操作：主人 / 已验证的家人（peer 或主人代家人）/ 分享访客。
// 没有 viewer 的是主人自己的 Muse 代操作，按主人算。
function viewerIdentity(ctx: Ctx): {
  isOwner: boolean;
  museId: string | null;
  name: string | null;
} {
  const v = ctx.viewer;
  if (!v) return { isOwner: true, museId: null, name: null };
  if (v.source === "peer")
    return { isOwner: false, museId: v.museId, name: v.name ?? null };
  if (v.source === "local" && v.onBehalfOf)
    return {
      isOwner: false,
      museId: v.onBehalfOf.museId,
      name: v.onBehalfOf.name ?? null,
    };
  return { isOwner: v.isOwner, museId: null, name: null };
}

function requireOwner(ctx: Ctx): void {
  if (!viewerIdentity(ctx).isOwner) throw new Error("只有主人能做这个操作");
}

function makeInviteCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let raw = "";
  for (let i = 0; i < 8; i++)
    raw += chars[Math.floor(Math.random() * chars.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function normalizeCode(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

async function familyState(ctx: Ctx, menuId?: number) {
  const db = ctx.db<typeof schema>();
  const identity = viewerIdentity(ctx);
  const [invite] = await db
    .select()
    .from(schema.meta)
    .where(eq(schema.meta.key, "family_invite_code"))
    .limit(1);
  const members = await db
    .select()
    .from(schema.familyMembers)
    .orderBy(asc(schema.familyMembers.id));
  const orderRows = await db
    .select()
    .from(schema.dishOrders)
    .orderBy(desc(schema.dishOrders.createdAt), desc(schema.dishOrders.id));
  const dishRows = await db.select().from(schema.dishes);
  const dishName = new Map(
    dishRows
      .filter((d) => menuId == null || d.menuId === menuId)
      .map((d) => [d.id, d.name]),
  );
  const mine = identity.museId
    ? members.find((m) => m.museId === identity.museId)
    : undefined;
  return {
    is_owner: identity.isOwner,
    // 邀请码只给主人看，家人凭码加入后不需要再看到它
    invite_code: identity.isOwner ? (invite?.value ?? null) : null,
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      joined_at: m.createdAt.toISOString(),
    })),
    orders: orderRows
      .filter((o) => dishName.has(o.dishId))
      .map((o) => ({
        id: o.id,
        dish_id: o.dishId,
        dish_name: dishName.get(o.dishId) ?? "",
        member_name: o.memberName,
        created_at: o.createdAt.toISOString(),
      })),
    my_member_name: mine?.name ?? null,
  };
}

const DEFAULT_KITCHEN_INGREDIENTS = [
  "牛肉", "鸡蛋", "番茄", "鸡肉", "土豆", "娃娃菜", "香菇", "生菜",
  "洋葱", "木耳", "白菜", "虾", "猪肉", "豆腐", "青菜", "胡萝卜",
  "玉米", "葱",
];

async function ensureKitchenIngredients(ctx: Ctx): Promise<void> {
  const db = ctx.db<typeof schema>();
  const flag = await db
    .select()
    .from(schema.meta)
    .where(eq(schema.meta.key, "kitchen_ingredients_seeded"))
    .limit(1);
  if (flag.length > 0) return;
  await db.insert(schema.kitchenIngredients).values(
    DEFAULT_KITCHEN_INGREDIENTS.map((name, i) => ({ name, sort: i })),
  );
  await db
    .insert(schema.meta)
    .values({ key: "kitchen_ingredients_seeded", value: "1" })
    .onConflictDoNothing();
}

function toShoppingItem(row: typeof schema.shoppingItems.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    source: row.source,
    auto: row.auto === 1,
    checked: row.checked === 1,
  };
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// 把食材文本拆成食材名：去「酱汁：」前缀、去用量和括号说明
function parseIngredients(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split("\n")) {
    const body = line.includes("：")
      ? line.slice(line.indexOf("：") + 1)
      : line.includes(":")
        ? line.slice(line.indexOf(":") + 1)
        : line;
    for (const part of body.split(/[、，,；;]/)) {
      let name = part
        .replace(/[（(].*?[）)]/g, "")
        .replace(/[（(].*$/, "")
        .replace(/\d+(\.\d+)?\s*(克|g|千卡|大卡|勺|个|根|颗|片|把|ml|毫升|斤|两|只|块|条|包|盒|瓶)?/gi, "")
        .replace(/少许|适量|若干|半勺|一勺/g, "")
        .replace(/[-—·\s]+$/g, "")
        .trim();
      // 「总热量约369大卡」这类说明行不是食材
      if (!name || /热量|大卡|千卡|原文|用量/.test(name)) continue;
      if (name.length > 12) continue;
      names.push(name);
    }
  }
  return [...new Set(names)];
}

async function rewriteDishCategory(
  ctx: Ctx,
  dimension: "meal" | "type" | "tag" | "ingredient",
  oldName: string,
  newName: string | null,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.dishes);
  for (const row of rows) {
    const patch: Partial<DishRow> = {};
    if (dimension === "meal" || dimension === "tag") {
      const list = parseArray(dimension === "meal" ? row.meals : row.tags);
      if (!list.includes(oldName)) continue;
      const next = newName
        ? list.map((v) => (v === oldName ? newName : v))
        : list.filter((v) => v !== oldName);
      if (dimension === "meal") patch.meals = JSON.stringify(next);
      else patch.tags = JSON.stringify(next);
    } else if (dimension === "type") {
      if (row.dishType !== oldName) continue;
      patch.dishType = newName;
    } else {
      if (row.mainIngredient !== oldName) continue;
      patch.mainIngredient = newName;
    }
    patch.updatedAt = new Date();
    await db.update(schema.dishes).set(patch).where(eq(schema.dishes.id, row.id));
  }
}
