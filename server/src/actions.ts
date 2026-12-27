// 菜单：记录抖音/小红书看到的好吃的饭并多维分类。
// actions 同时供页面与 Muse 代录入使用（add_dish / list_dishes / update_dish / delete_dish）。

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq, sql } from "drizzle-orm";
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
    .replace(/(巨好吃|超好吃|太好吃了?|好吃到爆|香迷糊了?)$/, "")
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
  if (/xhslink\.com|xiaohongshu\.com|小红书/.test(text)) source = "xiaohongshu";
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

const dishFields = {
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

export const Actions = {
  list_dishes: defineAction({
    description: "列出菜单里的全部菜品（最新在前），含分类、来源、状态与封面。",
    request: z.object({
      query: z.string().max(100).optional(),
    }),
    response: z.object({ dishes: z.array(dishSchema) }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.dishes)
        .orderBy(desc(schema.dishes.createdAt), desc(schema.dishes.id));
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
      "把一道菜记进菜单：传抖音/小红书分享文案 raw_text 会自动分析——清洗出干净菜名并推断来源、链接、餐次、类型、标签、主食材，未传的字段自动填好；也可逐字段填写。图文笔记把全部图片传 images 多图数组（每项 $file），第一张作封面、详情页全部显示。绝不要把整段分享文案当菜名传。",
    request: z.object(dishFields),
    response: z.object({ dish: dishSchema }),
    async handler(ctx, args) {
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
      const [inserted] = await db
        .insert(schema.dishes)
        .values({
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
          ingredients: args.ingredients ?? "",
          steps: args.steps ?? "",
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

  update_dish: defineAction({
    description: "修改一道菜的任意字段（分类、状态、做过次数、食材、做法等），只传要改的字段；images 多图数组（每项 $file）整组替换全部图片、第一张作封面，给图文笔记补挂全部图片就传它。",
    request: z.object({
      id: z.number().int().positive(),
      ...dishFields,
      remove_cover: z.boolean().optional(),
      remove_video: z.boolean().optional(),
    }),
    response: z.object({ dish: dishSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [existing] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
      if (!existing) throw new Error("这道菜不存在了");
      const patch: Partial<DishRow> = { updatedAt: new Date() };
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

  record_done: defineAction({
    description: "记录这道菜又做过一次：次数在服务端原子 +1（连点不丢数），状态变为做过（收藏保持收藏）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ dish: dishSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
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
      const db = ctx.db<typeof schema>();
      const [existing] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, args.id))
        .limit(1);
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
} satisfies ActionsModule;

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
