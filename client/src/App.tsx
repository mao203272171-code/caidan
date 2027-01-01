import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type TextareaHTMLAttributes,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, useSpaceViewer } from "@hatch/space-sdk/client";
import QRCodeImport from "react-qr-code";

// react-qr-code 实际是命名导出，类型声明写的默认导出，运行时取命名导出兜底
const QRCode =
  (QRCodeImport as unknown as { QRCode?: typeof QRCodeImport }).QRCode ??
  QRCodeImport;
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  ArrowLeft,
  BarChart3,
  Bookmark,
  CalendarRange,
  Camera,
  Check,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardPaste,
  CookingPot,
  Copy,
  Download,
  ExternalLink,
  Heart,
  ImagePlus,
  Film,
  Layers,
  LoaderCircle,
  LayoutGrid,
  Medal,
  Pencil,
  MessageCircle,
  Play,
  Plus,
  QrCode,
  Refrigerator,
  RefreshCw,
  Search,
  Settings,
  ShoppingBasket,
  Shuffle,
  Sparkles,
  Trash2,
  Trophy,
  UserPlus,
  UserRound,
  Users,
  UtensilsCrossed,
  X
} from "lucide-react";

const FIELDS = actionFields<typeof Actions>();

type Dish = ApiResponse<typeof api, "list_dishes">["dishes"][number];
type Menu = ApiResponse<typeof api, "list_menus">["menus"][number];
type Review = ApiResponse<typeof api, "get_review">;
type ShoppingItem = ApiResponse<typeof api, "list_shopping">["items"][number];
type MonthlyReport = ApiResponse<typeof api, "get_monthly_report">;
type FamilyState = ApiResponse<typeof api, "get_family">;
type RecordResult = ApiResponse<typeof api, "record_cook">;
type Category = ApiResponse<typeof api, "list_categories">["categories"][number];
type ImportJob = ApiResponse<typeof api, "list_import_jobs">["jobs"][number];
type Dimension = Category["dimension"];
type Source = Dish["source"];
type Status = Dish["status"];

// 界面只显示餐次 / 类型 / 主食材（标签已去掉，旧数据保留不显示）
type VisibleDimension = Exclude<Dimension, "tag">;
const DIMENSIONS: { key: VisibleDimension; label: string }[] = [
  { key: "meal", label: "餐次" },
  { key: "type", label: "类型" },
  { key: "ingredient", label: "主食材" },
];
const SOURCE_LABEL: Record<Source, string> = {
  douyin: "抖音",
  xiaohongshu: "小红书",
  other: "其他",
};
const STATUS_LABEL: Record<Status, string> = {
  want: "想做",
  done: "做过",
  favorite: "收藏",
};

// 无图封面的极淡渐变（按菜名稳定取色）
const PASTELS: [string, string][] = [
  ["#D9F2EE", "#E6E0F5"],
  ["#FBE3EC", "#FDF0D5"],
  ["#E0ECFB", "#D9F2EE"],
  ["#F3E8FB", "#FBE3EC"],
  ["#E4F5E0", "#FDF0D5"],
  ["#FDEBD9", "#FBE3EC"],
];
function pastelFor(name: string): [string, string] {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return PASTELS[h % PASTELS.length] ?? PASTELS[0]!;
}

type ShareAnalysis = {
  name: string;
  url: string | null;
  source: Source;
  meals: string[];
  type: string;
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
        /饭|面|粉|粥|饼|汤|羹|鸡|牛|猪|羊|鸭|鱼|虾|蟹|蛋(?!白)|豆腐|菜|肉|排骨|蒸|炒|煎|焖|炖|烤|炸|煮|烧|卤|拌|凉|沙拉|蛋糕|饺|包子|馒头|吐司|三明治|汉堡|披萨|年糕|米线|馄饨|肠粉|火锅|麻辣烫/;
      const hype = /好吃|美味|绝|香迷糊|下饭|巨|超|太|快去|一定要|必须|谁懂|家人们|姐妹们/g;
      // 「低卡高蛋白」这类营养卖点段不是菜名，压分
      const sellingPoint = /低卡|高蛋白|减脂|低脂|无糖|控卡|低热量|高纤维/;
      let best = kept[0] ?? t;
      let bestScore = -Infinity;
      kept.forEach((s, i) => {
        let score = 0;
        if (dishWord.test(s)) score += 10;
        if (sellingPoint.test(s)) score -= 8;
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
    .replace(/(真的)?(巨好吃|超好吃|太好吃了?|好吃到爆|香迷糊了?|绝了|绝绝子)$/, "")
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

// 自动分析分享文案：菜名 + 来源 + 链接 + 餐次/类型/主食材全部推断好。
function analyzeShareText(raw: string): ShareAnalysis {
  const text = raw.trim();
  const urlMatch = text.match(/https?:\/\/[^\s，。！？、）】"']+/);
  const url = urlMatch ? urlMatch[0].replace(/[.,;]+$/, "") : null;
  let source: Source = "other";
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
  else if (/蛋(?!白)/.test(name)) ingredient = "鸡蛋";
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

  return { name, url, source, meals, type, ingredient };
}

/* ---------------- 回顾小工具 ---------------- */

// 本地日期 YYYY-MM-DD（开火日历按用户本地日子算）
function localDateStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 抽一顿点了「就它了」先记在本机：之后记这道菜时自动带上「抽中的」
function saveDrawnMark(dishId: number) {
  try {
    window.localStorage.setItem(
      "cai-dan-drawn",
      JSON.stringify({ dishId, date: localDateStr(new Date()) }),
    );
  } catch {
    // 存不了就不自动带，记一次时可手动打开开关
  }
}
function isDrawnToday(dishId: number): boolean {
  try {
    const raw = window.localStorage.getItem("cai-dan-drawn");
    if (!raw) return false;
    const v = JSON.parse(raw) as { dishId?: unknown; date?: unknown };
    return v.dishId === dishId && v.date === localDateStr(new Date());
  } catch {
    return false;
  }
}

// 连续开火周数：周一到周日算一周；本周还没开火不算断，从上周往前数
function streakWeeks(calendar: { date: string; count: number }[]): number {
  const fired = new Set(calendar.map((c) => c.date));
  if (fired.size === 0) return 0;
  const mondayOf = (d: Date) => {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const offset = (x.getDay() + 6) % 7; // 周一为一周开始
    x.setDate(x.getDate() - offset);
    return x;
  };
  const weekFired = (monday: Date) => {
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(d.getDate() + i);
      if (fired.has(localDateStr(d))) return true;
    }
    return false;
  };
  let cursor = mondayOf(new Date());
  if (!weekFired(cursor)) cursor.setDate(cursor.getDate() - 7);
  let weeks = 0;
  while (weekFired(cursor)) {
    weeks++;
    cursor.setDate(cursor.getDate() - 7);
  }
  return weeks;
}

type Tab = "home" | "categories" | "draw" | "mine";

// 「我的」页设置存在本机：打开默认页、抽一顿默认只抽想做
function readDefaultTab(): Tab {
  try {
    const v = window.localStorage.getItem("cai-dan-default-tab");
    return v === "draw" || v === "mine" ? v : "home";
  } catch {
    return "home";
  }
}
function readDrawOnlyWant(): boolean {
  try {
    return window.localStorage.getItem("cai-dan-draw-only-want") === "1";
  } catch {
    return false;
  }
}
function saveSetting(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 存不了也不挡使用，本次打开内仍然生效
  }
}

// 刷新后停留在当前页面：当前视图（底栏页 / 详情 / 设置·导出子页 / 编辑）记在
// sessionStorage，刷新只重新取数据、不跳回首页。关掉页面重新打开不恢复，
// 仍按「打开时默认停在」设置走。
type MineSubPage =
  | "settings"
  | "review"
  | "week"
  | "shopping"
  | "mastery"
  | "monthly"
  | "fridge"
  | "family"
  | "help"
  | "kitchen"
  | null;
type SessionView = {
  tab: Tab;
  detailId: number | null;
  mineSubPage: MineSubPage;
  // 当前菜单（日常 / 减脂…）：刷新后停在同一份菜单
  menuId: number | null;
  // null = 没开编辑；dishId null = 新增菜品，数字 = 编辑这道菜
  editor: { dishId: number | null } | null;
};
const SESSION_VIEW_KEY = "cai-dan-session-view";

function isDishId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function readSessionView(): SessionView | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_VIEW_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const v = parsed as Record<string, unknown>;
    const tab: Tab =
      v.tab === "categories" || v.tab === "draw" || v.tab === "mine"
        ? v.tab
        : "home";
    const mineSubPage: MineSubPage =
      v.mineSubPage === "settings" ||
      v.mineSubPage === "review" ||
      v.mineSubPage === "week" ||
      v.mineSubPage === "shopping" ||
      v.mineSubPage === "mastery" ||
      v.mineSubPage === "monthly" ||
      v.mineSubPage === "fridge" ||
      v.mineSubPage === "family" ||
      v.mineSubPage === "help" ||
      v.mineSubPage === "kitchen"
        ? v.mineSubPage
        : null;
    let editor: SessionView["editor"] = null;
    if (typeof v.editor === "object" && v.editor !== null) {
      const dishId = (v.editor as Record<string, unknown>).dishId;
      if (dishId === null || isDishId(dishId)) editor = { dishId };
    }
    return {
      tab,
      detailId: isDishId(v.detailId) ? v.detailId : null,
      mineSubPage,
      menuId: isDishId(v.menuId) ? v.menuId : null,
      editor,
    };
  } catch {
    return null;
  }
}

function saveSessionView(view: SessionView) {
  try {
    window.sessionStorage.setItem(SESSION_VIEW_KEY, JSON.stringify(view));
  } catch {
    // 存不了就退回旧行为：刷新回默认页，不挡使用
  }
}

// 记住上次用的菜单：关掉重开也停在那份菜单。id + 名字一起存，
// 菜单列表还没回来时标题先显示上次的名字，不闪一下「菜单」。
const CURRENT_MENU_KEY = "cai-dan-current-menu";
function readCurrentMenu(): { id: number; name: string } | null {
  try {
    const raw = window.localStorage.getItem(CURRENT_MENU_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { id?: unknown; name?: unknown };
    return isDishId(v.id) && typeof v.name === "string" && v.name
      ? { id: v.id, name: v.name }
      : null;
  } catch {
    return null;
  }
}
function saveCurrentMenu(menu: { id: number; name: string }) {
  try {
    window.localStorage.setItem(CURRENT_MENU_KEY, JSON.stringify(menu));
  } catch {
    // 存不了也不挡使用，本次打开内仍然生效
  }
}

type Filter = { dimension: Dimension; name: string } | null;
// 餐次之下的二级筛选：类型 / 主食材可叠加（首页不按来源筛选）
type SubFilters = Partial<Record<"type" | "ingredient", string>>;

function dishMatchesFilter(dish: Dish, filter: Filter): boolean {
  if (!filter) return true;
  switch (filter.dimension) {
    case "meal":
      return dish.meals.includes(filter.name);
    case "type":
      return dish.type === filter.name;
    case "ingredient":
      return dish.main_ingredient === filter.name;
    default:
      return false;
  }
}

export function App() {
  const queryClient = useQueryClient();
  // 刷新恢复：有上次的视图就停在那一页，没有（新打开）才用默认页设置
  const [restoredView] = useState<SessionView | null>(() => readSessionView());
  // 当前菜单：刷新停同一份，关掉重开记住上次用的那份
  const [storedMenu] = useState(() => readCurrentMenu());
  const [currentMenuId, setCurrentMenuId] = useState<number | null>(
    () => restoredView?.menuId ?? storedMenu?.id ?? null,
  );
  const menusQuery = useQuery({
    queryKey: ["menus"],
    queryFn: () => api.list_menus({}),
  });
  const menus = menusQuery.data?.menus ?? [];
  // 记着的菜单被删了就落到第一份；列表还没回来先用记着的 id/name，不闪
  const currentMenu =
    menus.find((m) => m.id === currentMenuId) ?? menus[0] ?? null;
  const effectiveMenuId = currentMenu?.id ?? currentMenuId;
  const currentMenuName = currentMenu?.name ?? storedMenu?.name ?? "菜单";
  const switchMenu = (menu: { id: number; name: string }) => {
    setCurrentMenuId(menu.id);
    saveCurrentMenu(menu);
  };
  const dishesQuery = useQuery({
    queryKey: ["dishes"],
    queryFn: () => api.list_dishes({}),
  });
  // 后台识别队列：占位卡数据源，有任务在跑时轮询，好了静默变正式菜
  const jobsQuery = useQuery({
    queryKey: ["import-jobs"],
    queryFn: () => api.list_import_jobs({}),
  });
  const importJobs = jobsQuery.data?.jobs ?? [];
  const hasActiveJobs = importJobs.some(
    (j) => j.status === "pending" || j.status === "running",
  );
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.list_categories({}),
  });
  const reviewQuery = useQuery({
    queryKey: ["review", effectiveMenuId],
    queryFn: () =>
      api.get_review(
        effectiveMenuId != null ? { menu_id: effectiveMenuId } : {},
      ),
  });
  const [tab, setTab] = useState<Tab>(() => restoredView?.tab ?? readDefaultTab());
  const [defaultTab, setDefaultTab] = useState<Tab>(() => readDefaultTab());
  const [drawOnlyWant, setDrawOnlyWant] = useState<boolean>(() =>
    readDrawOnlyWant(),
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<Status | "all">("all");
  // 餐次是一级入口：全部 / 早餐 / 午餐 / 晚餐 / 加餐
  const [mealFilter, setMealFilter] = useState<string>("all");
  const [subFilters, setSubFilters] = useState<SubFilters>({});
  const [detailId, setDetailId] = useState<number | null>(
    () => restoredView?.detailId ?? null,
  );
  const [mineSubPage, setMineSubPage] = useState<MineSubPage>(
    () => restoredView?.mineSubPage ?? null,
  );
  const [editor, setEditor] = useState<{ dish: Dish | null } | null>(() =>
    restoredView?.editor && restoredView.editor.dishId === null
      ? { dish: null }
      : null,
  );
  // 刷新前在编辑某道菜：等菜品数据回来再把编辑页打开
  const [pendingEditorDishId, setPendingEditorDishId] = useState<number | null>(
    () => restoredView?.editor?.dishId ?? null,
  );
  const [notice, setNotice] = useState("");
  // 记一次做菜：recordDish 是正在记的菜；pickerOpen 是从回顾页选菜
  const [recordDish, setRecordDish] = useState<Dish | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // 升级瞬间翻卡
  const [levelUp, setLevelUp] = useState<RecordResult | null>(null);

  // 当前视图一变就记下来，刷新后原样恢复
  useEffect(() => {
    saveSessionView({
      tab,
      detailId,
      mineSubPage,
      menuId: effectiveMenuId,
      editor: editor
        ? { dishId: editor.dish?.id ?? null }
        : pendingEditorDishId != null
          ? { dishId: pendingEditorDishId }
          : null,
    });
  }, [tab, detailId, mineSubPage, effectiveMenuId, editor, pendingEditorDishId]);

  // 切底栏页：离开「我的」时设置/导出子页一并收起，再回来是「我的」主页
  const goTab = (next: Tab) => {
    setTab(next);
    if (next !== "mine") setMineSubPage(null);
  };

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["menus"] });
    void queryClient.invalidateQueries({ queryKey: ["dishes"] });
    void queryClient.invalidateQueries({ queryKey: ["categories"] });
    void queryClient.invalidateQueries({ queryKey: ["review"] });
    void queryClient.invalidateQueries({ queryKey: ["week-plan"] });
    void queryClient.invalidateQueries({ queryKey: ["shopping"] });
    void queryClient.invalidateQueries({ queryKey: ["monthly"] });
    void queryClient.invalidateQueries({ queryKey: ["family"] });
    void queryClient.invalidateQueries({ queryKey: ["import-jobs"] });
  };

  // 后台识别在服务端自主跑（入队即开跑，关掉应用也继续）；页面只轮询
  // 静默刷新任务与菜品，占位卡好了直接变正式菜，不整页刷新。
  const drainingRef = useRef(false);
  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: ["import-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["dishes"] });
      void queryClient.invalidateQueries({ queryKey: ["menus"] });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, queryClient]);
  useEffect(() => {
    if (!importJobs.some((j) => j.status === "pending")) return;
    if (drainingRef.current) return;
    drainingRef.current = true;
    void (async () => {
      try {
        let remaining = 1;
        while (remaining > 0) {
          const result = await api.process_import_jobs({});
          remaining = result.remaining;
          invalidate();
        }
      } catch {
        // 兜底恢复请求断了没关系：服务端后台仍在跑，任务不会丢
      } finally {
        drainingRef.current = false;
        invalidate();
      }
    })();
    // importJobs 变化时重新检查有没有待处理任务
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importJobs]);

  const retryJob = useMutation({
    mutationFn: (id: number) => api.retry_import_job({ id }),
    onSuccess: () => {
      setNotice("已重新加入后台识别");
      invalidate();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "重试失败"),
  });
  const deleteJob = useMutation({
    mutationFn: (id: number) => api.delete_import_job({ id }),
    onSuccess: () => invalidate(),
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败"),
  });
  // 记完一次：经验涨了多少、新徽章、升级翻卡，一次说清
  const onRecorded = (result: RecordResult) => {
    invalidate();
    setRecordDish(null);
    if (result.leveled_up) {
      setLevelUp(result);
    } else if (result.newly_unlocked.length > 0) {
      setNotice(
        `+${result.gained_exp} 经验 · 解锁徽章「${result.newly_unlocked.join("」「")}」`,
      );
    } else {
      setNotice(`记上了，+${result.gained_exp} 经验`);
    }
  };
  const showError = (e: unknown) =>
    setNotice(e instanceof Error ? e.message : "操作失败，请重试");

  const dishes = dishesQuery.data?.dishes ?? [];
  // 切换菜单后首页/分类/抽一顿/我的都只看当前菜单；详情仍从全部菜里找，
  // 刷新恢复详情、编辑移菜都不受当前菜单影响。切换是本地过滤，零等待。
  const menuDishes = useMemo(
    () =>
      effectiveMenuId == null
        ? dishes
        : dishes.filter((d) => d.menu_id === effectiveMenuId),
    [dishes, effectiveMenuId],
  );
  const categories = categoriesQuery.data?.categories ?? [];
  const detailDish = detailId != null ? dishes.find((d) => d.id === detailId) : undefined;

  // 刷新恢复编辑页：数据回来后打开；菜已被删或用户已先打开别的编辑就不打扰
  useEffect(() => {
    if (pendingEditorDishId == null || dishesQuery.isPending) return;
    const dish = dishes.find((d) => d.id === pendingEditorDishId);
    if (dish && editor == null) setEditor({ dish });
    setPendingEditorDishId(null);
  }, [pendingEditorDishId, dishes, dishesQuery.isPending, editor]);

  // 恢复的详情菜已不存在（被删了）：回到它底下的那一页，不卡在空白详情
  useEffect(() => {
    if (
      detailId != null &&
      !dishesQuery.isPending &&
      !dishesQuery.isError &&
      !detailDish
    ) {
      setDetailId(null);
    }
  }, [detailId, detailDish, dishesQuery.isPending, dishesQuery.isError]);

  const mealOptions = useMemo(() => {
    const fromCategories = categories
      .filter((c) => c.dimension === "meal")
      .map((c) => c.name);
    // 分类还没加载完时先用默认餐次占位；加载完就以实际分类为准（删光了也不冒充）
    return categories.length === 0
      ? ["早餐", "午餐", "晚餐", "加餐"]
      : fromCategories;
  }, [categories]);

  // 选中的餐次/类型/主食材被改名或删除后，清掉失效筛选，避免列表莫名变空
  useEffect(() => {
    if (categories.length === 0) return;
    if (mealFilter !== "all" && !mealOptions.includes(mealFilter)) {
      setMealFilter("all");
    }
    setSubFilters((prev) => {
      const next: SubFilters = {};
      for (const [dimension, name] of Object.entries(prev)) {
        if (
          name &&
          categories.some((c) => c.dimension === dimension && c.name === name)
        ) {
          next[dimension as "type" | "ingredient"] = name;
        }
      }
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [categories, mealFilter, mealOptions]);

  // 提示条几秒后自己消失，不一直挡着底部
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 2600);
    return () => clearTimeout(t);
  }, [notice]);

  // 详情/编辑打开时锁住背景滚动，Esc 关闭最上层
  const overlayOpen =
    editor != null || detailDish != null || recordDish != null || pickerOpen;
  useEffect(() => {
    if (!overlayOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editor) setEditor(null);
      else setDetailId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [overlayOpen, editor]);
  const mealCount = (name: string) =>
    name === "all"
      ? menuDishes.length
      : menuDishes.filter((d) => d.meals.includes(name)).length;
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuDishes.filter((d) => {
      if (mealFilter !== "all" && !d.meals.includes(mealFilter)) return false;
      if (statusFilter !== "all" && d.status !== statusFilter) return false;
      for (const [dimension, name] of Object.entries(subFilters)) {
        if (name && !dishMatchesFilter(d, { dimension: dimension as Dimension, name }))
          return false;
      }
      if (!q) return true;
      return [d.name, d.ingredients, d.meals.join(" "), d.type ?? "", d.main_ingredient ?? "", d.note]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [menuDishes, search, statusFilter, mealFilter, subFilters]);

  // 切底栏页时回到顶部，先看到第一组内容；首次挂载（刷新恢复）不冲掉位置
  const tabMountedRef = useRef(false);
  useEffect(() => {
    if (!tabMountedRef.current) {
      tabMountedRef.current = true;
      return;
    }
    window.scrollTo({ top: 0 });
  }, [tab]);

  // 当前菜单的后台识别占位卡：刚粘贴的菜先占个位，不受搜索/筛选影响
  const menuJobs = importJobs.filter(
    (j) => effectiveMenuId == null || j.menu_id === effectiveMenuId,
  );

  const loading = dishesQuery.isPending || categoriesQuery.isPending;
  const loadError = dishesQuery.error ?? categoriesQuery.error;

  return (
    <div className="relative min-h-screen bg-white text-[#1C1C1E]">
      <SafeAreaTopScrim backgroundColor="transparent" />
      {/* 顶部极淡极光光晕 */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-72 overflow-hidden">
        <div className="absolute -top-24 left-[-10%] h-56 w-56 rounded-full bg-[#BFE9E0] opacity-50 blur-3xl" />
        <div className="absolute -top-28 left-[38%] h-56 w-56 rounded-full bg-[#DCD2F5] opacity-50 blur-3xl" />
        <div className="absolute -top-24 right-[-8%] h-56 w-56 rounded-full bg-[#FBD9E6] opacity-50 blur-3xl" />
      </div>

      <main
        className={`relative mx-auto w-full max-w-xl px-5 pt-safe ${
          tab === "draw" ? "pb-24" : "pb-32"
        }`}
      >
        {tab === "home" ? (
          <>
            <header className="flex items-start justify-between gap-4 pt-6">
              <div className="min-w-0">
                <MenuSwitcher
                  menus={menus}
                  currentMenuId={effectiveMenuId}
                  currentMenuName={currentMenuName}
                  onSwitch={switchMenu}
                  invalidate={invalidate}
                  showError={showError}
                  setNotice={setNotice}
                />
                <p className="mt-1 text-sm text-[#8E8E93]">
                  {menuDishes.length > 0
                    ? `收藏了 ${menuDishes.length} 道好吃的饭`
                    : "把抖音、小红书看到的好吃的记下来"}
                </p>
              </div>
              <button
                type="button"
                aria-label="添加菜品"
                onClick={() => setEditor({ dish: null })}
                className="mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1C1C1E] text-white shadow-[0_6px_18px_rgba(0,0,0,0.16)] active:scale-95"
              >
                <Plus size={22} strokeWidth={2} aria-hidden />
              </button>
            </header>

            <div className="mt-5 flex items-center gap-2 rounded-full bg-[#F5F5F7] px-4 py-1">
              <Search size={17} className="shrink-0 text-[#8E8E93]" aria-hidden />
              <input
                aria-label="搜索菜名或食材"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜菜名、食材"
                className="h-10 w-full bg-transparent text-[15px] placeholder:text-[#AEAEB2]"
              />
              {search && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setSearch("")}
                  className="shrink-0 rounded-full p-1 text-[#8E8E93]"
                >
                  <X size={16} aria-hidden />
                </button>
              )}
            </div>

            {/* 餐次一级入口：全部 / 早餐 / 午餐 / 晚餐 / 加餐，带道数 */}
            <div
              className="mt-4 flex rounded-full bg-[#F5F5F7] p-1"
              role="tablist"
              aria-label="按餐次筛选"
            >
              {["all", ...mealOptions].map((meal) => {
                const active = mealFilter === meal;
                return (
                  <button
                    key={meal}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={
                      meal === "all"
                        ? `全部餐次，共 ${mealCount(meal)} 道`
                        : `只看${meal}，共 ${mealCount(meal)} 道`
                    }
                    onClick={() => setMealFilter(meal)}
                    className={`flex-1 whitespace-nowrap rounded-full py-2 text-[15px] transition ${
                      active
                        ? "bg-[#1C1C1E] font-semibold text-white"
                        : "text-[#636366]"
                    }`}
                  >
                    {meal === "all" ? "全部" : meal}
                    <span
                      className={`ml-1 text-[11px] tabular-nums ${
                        active ? "text-white/60" : "text-[#AEAEB2]"
                      }`}
                    >
                      {mealCount(meal)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 状态分段控件 */}
            <div
              className="mt-3 flex rounded-full bg-[#F5F5F7] p-1"
              role="tablist"
              aria-label="按状态筛选"
            >
              {(["all", "want", "done", "favorite"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === st}
                  aria-label={st === "all" ? "全部状态" : STATUS_LABEL[st]}
                  onClick={() => setStatusFilter(st)}
                  className={`flex-1 rounded-full py-1.5 text-[13px] transition ${
                    statusFilter === st
                      ? "bg-white font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.10)]"
                      : "text-[#8E8E93]"
                  }`}
                >
                  {st === "all" ? "全部状态" : STATUS_LABEL[st]}
                </button>
              ))}
            </div>

            {/* 类型 / 主食材胶囊横滑，可与餐次、状态叠加 */}
            <div className="no-scrollbar mt-3 flex items-center gap-2 overflow-x-auto pb-1">
              <FilterChip
                label="全部"
                ariaLabel="全部类型和主食材"
                active={Object.keys(subFilters).length === 0}
                onClick={() => setSubFilters({})}
              />
              {DIMENSIONS.filter((dim) => dim.key !== "meal").map((dim) => (
                <span key={dim.key} className="flex shrink-0 items-center gap-2">
                  <span className="pl-1.5 text-[11px] text-[#AEAEB2]">{dim.label}</span>
                  {categories
                    .filter((c) => c.dimension === dim.key)
                    .map((c) => {
                      const key = dim.key as "type" | "ingredient";
                      const active = subFilters[key] === c.name;
                      return (
                        <FilterChip
                          key={c.id}
                          label={c.name}
                          ariaLabel={`按${dim.label}筛选：${c.name}`}
                          active={active}
                          onClick={() =>
                            setSubFilters((prev) => {
                              const next = { ...prev };
                              if (active) delete next[key];
                              else next[key] = c.name;
                              return next;
                            })
                          }
                        />
                      );
                    })}
                </span>
              ))}
            </div>

            <section className="mt-4" aria-label="菜品列表">
              {loading ? (
                <p className="py-16 text-center text-sm text-[#8E8E93]">正在打开菜单…</p>
              ) : loadError ? (
                <div className="py-16 text-center">
                  <p className="text-sm text-[#8E8E93]">菜单没打开，检查一下网络再试</p>
                  <button
                    type="button"
                    onClick={() => {
                      void dishesQuery.refetch();
                      void categoriesQuery.refetch();
                    }}
                    className="mt-4 rounded-full bg-[#1C1C1E] px-5 py-2 text-sm font-medium text-white"
                  >
                    重新加载
                  </button>
                </div>
              ) : menuDishes.length === 0 && menuJobs.length === 0 ? (
                <EmptyState
                  title={`「${currentMenuName}」还没有菜`}
                  hint="在抖音或小红书看到想吃的，复制分享文案粘进来，添加的菜会记进这个菜单"
                  actionLabel="添加第一道菜"
                  onAction={() => setEditor({ dish: null })}
                />
              ) : visible.length === 0 && menuJobs.length === 0 ? (
                <EmptyState
                  title="没有符合的菜"
                  hint="换个分类或搜索词试试"
                  actionLabel="清除筛选"
                  onAction={() => {
                    setSubFilters({});
                    setMealFilter("all");
                    setStatusFilter("all");
                    setSearch("");
                  }}
                />
              ) : (
                <div className="overflow-hidden rounded-[28px] bg-[#F5F5F7]">
                  {menuJobs.map((job, i) => (
                    <ImportJobRow
                      key={`job-${job.id}`}
                      job={job}
                      queueAhead={
                        job.status === "pending"
                          ? menuJobs
                              .slice(0, i)
                              .filter(
                                (j) =>
                                  j.status === "pending" ||
                                  j.status === "running",
                              ).length
                          : 0
                      }
                      last={i === menuJobs.length - 1 && visible.length === 0}
                      busy={retryJob.isPending || deleteJob.isPending}
                      onRetry={() => retryJob.mutate(job.id)}
                      onDelete={() => deleteJob.mutate(job.id)}
                    />
                  ))}
                  {visible.map((dish, i) => (
                    <DishRow
                      key={dish.id}
                      dish={dish}
                      last={i === visible.length - 1}
                      onOpen={() => setDetailId(dish.id)}
                      onRecord={() => setRecordDish(dish)}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        ) : tab === "draw" ? (
          <DrawView
            dishes={menuDishes}
            mealOptions={mealOptions}
            loading={loading}
            initialOnlyWant={drawOnlyWant}
            onOpenDish={(id) => setDetailId(id)}
            onAddDish={() => setEditor({ dish: null })}
          />
        ) : tab === "mine" ? (
          <MineView
            dishes={menuDishes}
            menuId={effectiveMenuId}
            menuName={currentMenuName}
            categories={categories}
            review={reviewQuery.data ?? null}
            reviewLoading={reviewQuery.isPending}
            onRecordPick={() => setPickerOpen(true)}
            invalidate={invalidate}
            showError={showError}
            loading={loading}
            loadFailed={!!loadError}
            onRetry={() => {
              void dishesQuery.refetch();
              void categoriesQuery.refetch();
            }}
            onOpenDish={(id) => setDetailId(id)}
            onPickCategory={(dimension, name) => {
              setSearch("");
              setStatusFilter("all");
              if (dimension === "meal") {
                setMealFilter(name);
                setSubFilters({});
              } else {
                setMealFilter("all");
                setSubFilters({ [dimension]: name });
              }
              goTab("home");
            }}
            onPickStatus={(status) => {
              setSearch("");
              setMealFilter("all");
              setSubFilters({});
              setStatusFilter(status);
              goTab("home");
            }}
            onAddDish={() => setEditor({ dish: null })}
            setNotice={setNotice}
            defaultTab={defaultTab}
            onDefaultTabChange={(t) => {
              setDefaultTab(t);
              saveSetting("cai-dan-default-tab", t);
              setNotice("已设置，下次打开就停在这一页");
            }}
            drawOnlyWant={drawOnlyWant}
            onDrawOnlyWantChange={(v) => {
              setDrawOnlyWant(v);
              saveSetting("cai-dan-draw-only-want", v ? "1" : "0");
            }}
            subPage={mineSubPage}
            onSubPageChange={setMineSubPage}
          />
        ) : (
          <CategoriesView
            categories={categories}
            dishes={menuDishes}
            onPick={(dimension, name) => {
              // 从分类页点进来只看这个分类，清掉搜索/状态等旧筛选免得列表是空的
              setSearch("");
              setStatusFilter("all");
              if (dimension === "meal") {
                setMealFilter(name);
                setSubFilters({});
              } else {
                setMealFilter("all");
                setSubFilters({ [dimension]: name });
              }
              goTab("home");
            }}
            invalidate={invalidate}
            showError={showError}
            setNotice={setNotice}
          />
        )}
      </main>

      {/* 毛玻璃小悬浮底栏：居中窄胶囊 */}
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 flex justify-center pb-safe"
      >
        <div className="mb-3 flex items-center gap-0.5 rounded-full border border-black/[0.04] bg-white/85 p-1 shadow-[0_8px_28px_rgba(0,0,0,0.10)] backdrop-blur-xl">
          <TabButton
            label="菜单"
            active={tab === "home" && detailId == null}
            onClick={() => {
              goTab("home");
              setDetailId(null);
            }}
            icon={<UtensilsCrossed size={20} strokeWidth={1.8} aria-hidden />}
          />
          <TabButton
            label="分类"
            active={tab === "categories"}
            onClick={() => {
              goTab("categories");
              setDetailId(null);
            }}
            icon={<LayoutGrid size={20} strokeWidth={1.8} aria-hidden />}
          />
          <TabButton
            label="抽一顿"
            active={tab === "draw"}
            onClick={() => {
              goTab("draw");
              setDetailId(null);
            }}
            icon={<Layers size={20} strokeWidth={1.8} aria-hidden />}
          />
          <TabButton
            label="我的"
            active={tab === "mine"}
            onClick={() => {
              goTab("mine");
              setDetailId(null);
            }}
            icon={<UserRound size={20} strokeWidth={1.8} aria-hidden />}
          />
        </div>
      </nav>

      {notice && (
        <button
          type="button"
          aria-label="关闭提示"
          onClick={() => setNotice("")}
          className="fade-in fixed inset-x-0 bottom-24 z-[60] mx-auto w-fit max-w-[86%] rounded-full bg-[#1C1C1E]/90 px-4 py-2 text-sm text-white shadow-lg backdrop-blur"
        >
          {notice}
        </button>
      )}

      {/* 刷新恢复详情/编辑时数据还没回来：先盖住，不闪一下底下的页面 */}
      {dishesQuery.isPending &&
        ((detailId != null && !detailDish) || pendingEditorDishId != null) && (
          <div
            className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-white"
            role="status"
            aria-label="加载中"
          >
            <div
              aria-hidden
              className="h-8 w-8 animate-spin rounded-full border-[3px] border-black/10 border-t-black/50"
            />
            <p className="text-sm text-[#8E8E93]">加载中…</p>
          </div>
        )}

      {detailDish && (
        <DetailView
          dish={detailDish}
          onClose={() => setDetailId(null)}
          onEdit={() => setEditor({ dish: detailDish })}
          onRecord={() => setRecordDish(detailDish)}
          invalidate={invalidate}
          showError={showError}
          setNotice={setNotice}
          onDeleted={() => setDetailId(null)}
        />
      )}

      {pickerOpen && (
        <DishPickerSheet
          dishes={menuDishes}
          onClose={() => setPickerOpen(false)}
          onPick={(dish) => {
            setPickerOpen(false);
            setRecordDish(dish);
          }}
          onAddDish={() => {
            setPickerOpen(false);
            setEditor({ dish: null });
          }}
        />
      )}

      {recordDish && (
        <RecordSheet
          dish={recordDish}
          onClose={() => setRecordDish(null)}
          onRecorded={onRecorded}
          showError={showError}
        />
      )}

      {levelUp && (
        <LevelUpOverlay result={levelUp} onClose={() => setLevelUp(null)} />
      )}

      {editor && (
        <EditorSheet
          dish={editor.dish}
          categories={categories}
          menus={menus}
          currentMenuId={effectiveMenuId}
          onClose={() => setEditor(null)}
          invalidate={invalidate}
          showError={showError}
          setNotice={setNotice}
        />
      )}
    </div>
  );
}

/* ---------------- 菜单切换：点首页标题下拉 ----------------
   日常 / 减脂…多份菜单互不混；下拉里可切换、新建、改名、删除。
   删菜单不删菜：菜移到剩下的第一份菜单，删除前先确认说清。 */
function MenuSwitcher({
  menus,
  currentMenuId,
  currentMenuName,
  onSwitch,
  invalidate,
  showError,
  setNotice,
}: {
  menus: Menu[];
  currentMenuId: number | null;
  currentMenuName: string;
  onSwitch: (menu: { id: number; name: string }) => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<Menu | null>(null);
  const [formError, setFormError] = useState("");

  const close = () => {
    setOpen(false);
    setAdding(false);
    setNewName("");
    setRenamingId(null);
    setFormError("");
  };

  const createMenu = useMutation({
    mutationFn: (name: string) => api.add_menu({ name }),
    onSuccess: (data) => {
      invalidate();
      onSwitch({ id: data.menu.id, name: data.menu.name });
      close();
      setNotice(`已新建「${data.menu.name}」，添加的菜会记进这个菜单`);
    },
    onError: (e) =>
      setFormError(e instanceof Error ? e.message : "新建失败，请重试"),
  });
  const renameMenu = useMutation({
    mutationFn: (args: { id: number; name: string }) =>
      api.rename_menu(args),
    onSuccess: (data) => {
      invalidate();
      if (data.menu.id === currentMenuId) {
        onSwitch({ id: data.menu.id, name: data.menu.name });
      }
      setRenamingId(null);
      setFormError("");
      setNotice(`已改名为「${data.menu.name}」`);
    },
    onError: (e) =>
      setFormError(e instanceof Error ? e.message : "改名失败，请重试"),
  });
  const deleteMenu = useMutation({
    mutationFn: (id: number) => api.delete_menu({ id }),
    onSuccess: (data, deletedId) => {
      invalidate();
      if (deletedId === currentMenuId) onSwitch(data.moved_to);
      setConfirmDelete(null);
      close();
      setNotice(
        data.moved_dish_count > 0
          ? `菜单已删除，${data.moved_dish_count} 道菜移到了「${data.moved_to.name}」`
          : "菜单已删除",
      );
    },
    onError: (e) => {
      setConfirmDelete(null);
      showError(e);
    },
  });

  const submitNew = () => {
    const name = newName.trim();
    if (!name) {
      setFormError("先给新菜单起个名字");
      return;
    }
    setFormError("");
    createMenu.mutate(name);
  };
  const submitRename = (menu: Menu) => {
    const name = renameDraft.trim();
    if (!name) {
      setFormError("菜单名不能为空");
      return;
    }
    if (name === menu.name) {
      setRenamingId(null);
      return;
    }
    setFormError("");
    renameMenu.mutate({ id: menu.id, name });
  };

  const deleteTarget = confirmDelete
    ? (menus.find((m) => m.id !== confirmDelete.id) ?? null)
    : null;

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`当前菜单 ${currentMenuName}，点开切换菜单`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className="-ml-1 flex max-w-full items-center gap-1.5 rounded-2xl px-1 py-0.5 text-left active:opacity-70"
      >
        <span className="max-w-[72vw] shrink-0 truncate text-[34px] font-bold leading-tight tracking-tight">
          {currentMenuName}
        </span>
        <ChevronDown
          size={24}
          strokeWidth={2.4}
          aria-hidden
          className={`mt-1 shrink-0 text-[#1C1C1E] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="关闭菜单切换"
            onClick={close}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="menu"
            aria-label="切换菜单"
            className="fade-in absolute left-0 top-full z-50 mt-2 w-[320px] max-w-[calc(100vw-40px)] rounded-[28px] border border-black/[0.04] bg-white/95 p-2 shadow-[0_18px_48px_rgba(0,0,0,0.14)] backdrop-blur-xl"
          >
            {menus.map((menu) => {
              const active = menu.id === currentMenuId;
              if (renamingId === menu.id) {
                return (
                  <div
                    key={menu.id}
                    className="flex items-center gap-1.5 rounded-full bg-[#F5F5F7] py-1.5 pl-4 pr-1.5"
                  >
                    <input
                      {...FIELDS.rename_menu.name}
                      aria-label={`把「${menu.name}」改名为`}
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") submitRename(menu);
                        if (e.key === "Escape") setRenamingId(null);
                      }}
                      placeholder="菜单名"
                      autoFocus
                      className="h-10 min-w-0 flex-1 bg-transparent text-[16px] font-medium placeholder:text-[#AEAEB2]"
                    />
                    <button
                      type="button"
                      aria-label="保存菜单名"
                      disabled={renameMenu.isPending}
                      onClick={() => submitRename(menu)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1C1C1E] text-white disabled:opacity-40"
                    >
                      <Check size={17} strokeWidth={2.4} aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label="取消改名"
                      onClick={() => setRenamingId(null)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[#8E8E93]"
                    >
                      <X size={16} aria-hidden />
                    </button>
                  </div>
                );
              }
              return (
                <div
                  key={menu.id}
                  className={`flex items-center rounded-full py-1 pl-4 pr-1.5 ${
                    active ? "bg-[#F5F5F7]" : ""
                  }`}
                >
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`切换到${menu.name}，共 ${menu.dish_count} 道`}
                    aria-current={active ? "true" : undefined}
                    onClick={() => {
                      onSwitch({ id: menu.id, name: menu.name });
                      close();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left active:opacity-60"
                  >
                    <span
                      className={`min-w-0 flex-1 truncate text-[17px] ${
                        active ? "font-bold" : "font-normal text-[#3A3A3C]"
                      }`}
                    >
                      {menu.name}
                    </span>
                    <span className="shrink-0 text-sm tabular-nums text-[#AEAEB2]">
                      {menu.dish_count} 道
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`给${menu.name}改名`}
                    onClick={() => {
                      setRenamingId(menu.id);
                      setRenameDraft(menu.name);
                      setAdding(false);
                      setFormError("");
                    }}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#AEAEB2] active:bg-black/[0.04]"
                  >
                    <Pencil size={15} strokeWidth={1.9} aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label={`删除${menu.name}`}
                    onClick={() => {
                      if (menus.length <= 1) {
                        setNotice("至少保留一个菜单");
                        return;
                      }
                      setConfirmDelete(menu);
                    }}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#AEAEB2] active:bg-black/[0.04]"
                  >
                    <Trash2 size={15} strokeWidth={1.9} aria-hidden />
                  </button>
                </div>
              );
            })}

            <div className="mx-4 my-1 border-t border-black/[0.05]" />
            {adding ? (
              <div className="flex items-center gap-1.5 rounded-full bg-[#F5F5F7] py-1.5 pl-4 pr-1.5">
                <input
                  {...FIELDS.add_menu.name}
                  aria-label="新菜单名字"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitNew();
                    if (e.key === "Escape") setAdding(false);
                  }}
                  placeholder="比如：减脂菜单"
                  autoFocus
                  className="h-10 min-w-0 flex-1 bg-transparent text-[16px] font-medium placeholder:text-[#AEAEB2]"
                />
                <button
                  type="button"
                  aria-label="确定新建菜单"
                  disabled={createMenu.isPending}
                  onClick={submitNew}
                  className="shrink-0 rounded-full bg-[#1C1C1E] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {createMenu.isPending ? "新建中" : "新建"}
                </button>
                <button
                  type="button"
                  aria-label="取消新建菜单"
                  onClick={() => setAdding(false)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[#8E8E93]"
                >
                  <X size={16} aria-hidden />
                </button>
              </div>
            ) : (
              <button
                type="button"
                role="menuitem"
                aria-label="新建菜单"
                onClick={() => {
                  setAdding(true);
                  setRenamingId(null);
                  setFormError("");
                }}
                className="flex w-full items-center gap-2 rounded-full px-4 py-3 text-left text-[17px] text-[#3A3A3C] active:bg-black/[0.03]"
              >
                <Plus size={18} strokeWidth={2} aria-hidden />
                新建菜单
              </button>
            )}
            {formError && (
              <p className="px-4 pb-2 pt-1 text-sm text-[#B3261E]">
                {formError}
              </p>
            )}
          </div>
        </>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 px-6 backdrop-blur-[2px]">
          <div
            role="alertdialog"
            aria-label={`删除${confirmDelete.name}`}
            className="fade-in w-full max-w-sm rounded-[28px] bg-white p-6 shadow-2xl"
          >
            <h2 className="text-[19px] font-bold leading-snug">
              删除「{confirmDelete.name}」？
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-[#636366]">
              {confirmDelete.dish_count > 0
                ? `里面的 ${confirmDelete.dish_count} 道菜会移到「${deleteTarget?.name ?? ""}」，菜不会被删；一周排菜和买菜清单也一起移过去。`
                : "这个菜单是空的，删掉不影响其他菜单的菜。"}
            </p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                aria-label="取消删除菜单"
                disabled={deleteMenu.isPending}
                onClick={() => setConfirmDelete(null)}
                className="flex-1 rounded-full bg-[#F5F5F7] py-3 text-[15px] font-semibold disabled:opacity-40"
              >
                取消
              </button>
              <button
                type="button"
                aria-label={`确认删除${confirmDelete.name}`}
                disabled={deleteMenu.isPending}
                onClick={() => deleteMenu.mutate(confirmDelete.id)}
                className="flex-1 rounded-full bg-[#B3261E] py-3 text-[15px] font-semibold text-white disabled:opacity-40"
              >
                {deleteMenu.isPending ? "删除中" : "删除菜单"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TabButton({
  label,
  active,
  onClick,
  icon,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={`flex w-[62px] flex-col items-center gap-0.5 rounded-full px-2 py-1.5 transition ${
        active ? "bg-[#EDEDEF] text-[#1C1C1E]" : "text-[#8E8E93]"
      }`}
    >
      {icon}
      <span className="text-[11px] leading-none">{label}</span>
    </button>
  );
}

function FilterChip({
  label,
  ariaLabel,
  active,
  onClick,
}: {
  label: string;
  ariaLabel?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      aria-pressed={active}
      onClick={onClick}
      className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm transition ${
        active
          ? "bg-[#1C1C1E] font-medium text-white"
          : "bg-[#F5F5F7] text-[#3A3A3C]"
      }`}
    >
      {label}
    </button>
  );
}

function EmptyState({
  title,
  hint,
  actionLabel,
  onAction,
}: {
  title: string;
  hint: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <ChefHat size={40} strokeWidth={1.2} className="text-[#D1D1D6]" aria-hidden />
      <p className="mt-4 text-[15px] font-medium">{title}</p>
      <p className="mt-1 text-sm text-[#8E8E93]">{hint}</p>
      <button
        type="button"
        onClick={onAction}
        className="mt-5 rounded-full bg-[#1C1C1E] px-5 py-2.5 text-sm font-medium text-white"
      >
        {actionLabel}
      </button>
    </div>
  );
}

function formatSize(bytes: number | null): string {
  if (bytes == null || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 原视频播放：先把整个文件取下来转成本地对象地址再播。
 * 直接把存储路由的 URL 喂给 <video> 时，iOS Safari 因分段（Range）请求
 * 得不到 206 响应会卡在 0:00；本地对象地址可正常播放和拖动。
 */
// 最近看过的一个视频留在内存里，再打开同一道菜不用重新下载整个文件
let videoCache: { sourceUrl: string; objectUrl: string } | null = null;

function DishVideo({ dish }: { dish: Dish }) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [slow, setSlow] = useState(false);
  const [bufferingLong, setBufferingLong] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [aspect, setAspect] = useState(9 / 16);
  const bufferTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (bufferTimer.current) clearTimeout(bufferTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!dish.video_url) return;
    if (attempt === 0 && videoCache?.sourceUrl === dish.video_url) {
      setObjectUrl(videoCache.objectUrl);
      setProgress(100);
      setFailed(false);
      return;
    }
    const ctrl = new AbortController();
    let cancelled = false;
    setFailed(false);
    setSlow(false);
    setBufferingLong(false);
    setProgress(0);
    const slowTimer = setTimeout(() => {
      if (!cancelled) setSlow(true);
    }, 15000);
    void (async () => {
      try {
        const res = await fetch(dish.video_url as string, {
          signal: ctrl.signal,
          credentials: "same-origin",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const mime = dish.video_mime_type ?? "video/mp4";
        const total =
          dish.video_size ?? Number(res.headers.get("content-length") ?? 0);
        let blob: Blob;
        if (res.body && total > 0) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.length;
              if (!cancelled)
                setProgress(Math.min(99, Math.round((received / total) * 100)));
            }
          }
          blob = new Blob(chunks as BlobPart[], { type: mime });
        } else {
          const raw = await res.blob();
          blob = raw.type === mime ? raw : new Blob([raw], { type: mime });
        }
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        if (videoCache && videoCache.objectUrl !== url) {
          URL.revokeObjectURL(videoCache.objectUrl);
        }
        videoCache = { sourceUrl: dish.video_url as string, objectUrl: url };
        setObjectUrl(url);
        setProgress(100);
      } catch (e) {
        if (!cancelled && !(e instanceof DOMException && e.name === "AbortError"))
          setFailed(true);
      } finally {
        clearTimeout(slowTimer);
      }
    })();
    return () => {
      cancelled = true;
      ctrl.abort();
      clearTimeout(slowTimer);
      // objectUrl 留在 videoCache 里供下次打开复用，这里不释放
      setObjectUrl(null);
    };
  }, [dish.video_url, dish.video_size, dish.video_mime_type, attempt]);

  const retry = () => setAttempt((n) => n + 1);
  const ext =
    dish.video_mime_type === "video/quicktime"
      ? "mov"
      : dish.video_mime_type === "video/webm"
        ? "webm"
        : "mp4";

  return (
    <figure>
      <div
        className="relative mx-auto w-full overflow-hidden rounded-[28px] bg-black"
        style={{
          aspectRatio: `${aspect}`,
          maxWidth: aspect >= 1 ? "100%" : "340px",
          maxHeight: "62dvh",
        }}
      >
        {objectUrl && !failed ? (
          <>
            <video
              src={objectUrl}
              poster={dish.cover_url ?? undefined}
              controls
              playsInline
              preload="auto"
              aria-label={`${dish.name}原视频`}
              className="h-full w-full object-contain"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth > 0 && v.videoHeight > 0) {
                  setAspect(
                    Math.min(16 / 9, Math.max(0.5, v.videoWidth / v.videoHeight)),
                  );
                }
              }}
              onError={() => setFailed(true)}
              onWaiting={() => {
                if (bufferTimer.current) clearTimeout(bufferTimer.current);
                bufferTimer.current = setTimeout(() => setBufferingLong(true), 12000);
              }}
              onPlaying={() => {
                if (bufferTimer.current) clearTimeout(bufferTimer.current);
                setBufferingLong(false);
              }}
              onCanPlay={() => {
                if (bufferTimer.current) clearTimeout(bufferTimer.current);
                setBufferingLong(false);
              }}
            />
            {bufferingLong && (
              <div className="absolute inset-x-0 bottom-14 flex justify-center">
                <span className="flex items-center gap-2 rounded-full bg-black/65 px-3.5 py-1.5 text-xs text-white backdrop-blur-sm">
                  缓冲较久
                  <button
                    type="button"
                    aria-label="重新加载视频"
                    onClick={retry}
                    className="font-semibold underline underline-offset-2"
                  >
                    重新加载
                  </button>
                </span>
              </div>
            )}
          </>
        ) : (
          <>
            {dish.cover_url && (
              <img
                src={dish.cover_url}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full object-cover opacity-50"
              />
            )}
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-white">
              {failed ? (
                <>
                  <p className="text-[15px] font-medium">视频没加载出来</p>
                  <p className="text-xs text-white/70">检查一下网络，再重新加载</p>
                  <button
                    type="button"
                    aria-label="重新加载视频"
                    onClick={retry}
                    className="mt-1 rounded-full bg-white px-5 py-2 text-sm font-semibold text-[#1C1C1E]"
                  >
                    重新加载
                  </button>
                </>
              ) : (
                <>
                  <span
                    aria-hidden
                    className="h-8 w-8 animate-spin rounded-full border-[3px] border-white/25 border-t-white"
                  />
                  <p className="text-[15px] font-medium tabular-nums">
                    正在加载视频{progress > 0 ? ` ${progress}%` : "…"}
                  </p>
                  {slow && (
                    <>
                      <p className="text-xs text-white/70">网络较慢，还在加载</p>
                      <button
                        type="button"
                        aria-label="重新加载视频"
                        onClick={retry}
                        className="mt-1 rounded-full bg-white px-5 py-2 text-sm font-semibold text-[#1C1C1E]"
                      >
                        重新加载
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
      <figcaption className="mt-2.5 flex items-center justify-center gap-2 text-xs text-[#8E8E93]">
        <span className="flex items-center gap-1">
          <Film size={13} aria-hidden />
          原视频已存进菜单{dish.video_size ? ` · ${formatSize(dish.video_size)}` : ""}
        </span>
        <a
          href={objectUrl ?? dish.video_url ?? undefined}
          download={`${dish.name}.${ext}`}
          aria-label="保存原视频到手机"
          className="font-medium text-[#1C1C1E] underline underline-offset-2"
        >
          保存到手机
        </a>
      </figcaption>
    </figure>
  );
}

function CoverThumb({ dish, size }: { dish: Dish; size: number }) {
  const [a, b] = pastelFor(dish.name);
  return (
    <span className="relative shrink-0" style={{ width: size, height: size }}>
      {dish.cover_url ? (
        <img
          src={dish.cover_url}
          alt={`${dish.name}封面`}
          loading="lazy"
          decoding="async"
          className="rounded-2xl object-cover"
          style={{ width: size, height: size }}
        />
      ) : (
        <span
          aria-hidden
          className="flex items-center justify-center rounded-2xl text-lg font-semibold text-[#1C1C1E]/50"
          style={{
            width: size,
            height: size,
            background: `linear-gradient(135deg, ${a}, ${b})`,
          }}
        >
          {dish.name.slice(0, 1)}
        </span>
      )}
      {dish.video_url && (
        <span
          aria-label="已存原视频"
          className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm"
        >
          <Play size={10} className="ml-px fill-white" aria-hidden />
        </span>
      )}
    </span>
  );
}

// 后台识别占位卡：和正式菜行同款式，识别中转圈、失败可重试/删除，
// 识别好了这一行静默换成正式菜行（同位置、零感知）。
function ImportJobRow({
  job,
  queueAhead,
  last,
  busy,
  onRetry,
  onDelete,
}: {
  job: ImportJob;
  queueAhead: number;
  last: boolean;
  busy: boolean;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const failed = job.status === "failed";
  const [a, b] = pastelFor(job.preview_name);
  const statusText = failed
    ? job.error || "识别失败了"
    : job.status === "running"
      ? "正在后台识别，下载原视频和封面…"
      : queueAhead > 0
        ? `排队识别中，前面还有 ${queueAhead} 道`
        : "排队识别中…";
  return (
    <div
      className="flex w-full items-center gap-2 pl-4 pr-2.5"
      role="status"
      aria-label={
        failed
          ? `${job.preview_name}识别失败，可重试或删除`
          : `${job.preview_name}正在后台识别`
      }
    >
      <div className="flex min-w-0 flex-1 items-center gap-3.5 py-3.5">
        <span
          aria-hidden
          className="relative flex shrink-0 items-center justify-center rounded-2xl"
          style={{
            width: 56,
            height: 56,
            background: `linear-gradient(135deg, ${a}, ${b})`,
          }}
        >
          {failed ? (
            <X size={20} className="text-[#636366]" aria-hidden />
          ) : (
            <LoaderCircle
              size={22}
              className="animate-spin text-[#636366]"
              aria-hidden
            />
          )}
        </span>
        <span
          className={`-mb-3.5 min-w-0 flex-1 pb-3.5 pt-0 ${
            last ? "" : "border-b border-black/[0.05]"
          }`}
        >
          <span className="block truncate text-[16px] font-semibold leading-snug text-[#636366]">
            {job.preview_name}
          </span>
          <span
            className={`mt-1.5 block text-xs leading-relaxed ${
              failed ? "text-[#B3261E]" : "text-[#8E8E93]"
            }`}
          >
            {statusText}
            {!failed && <span> · 好了自动出现在这里</span>}
          </span>
          {failed && (
            <span className="mt-2 flex gap-2">
              <button
                type="button"
                aria-label={`重试识别${job.preview_name}`}
                disabled={busy}
                onClick={onRetry}
                className="flex items-center gap-1 rounded-full bg-[#1C1C1E] px-3.5 py-1.5 text-[13px] font-medium text-white active:opacity-80 disabled:opacity-40"
              >
                <RefreshCw size={13} aria-hidden />
                重试
              </button>
              <button
                type="button"
                aria-label={`删除这条识别任务${job.preview_name}`}
                disabled={busy}
                onClick={onDelete}
                className="flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#636366] active:opacity-70 disabled:opacity-40"
              >
                <Trash2 size={13} aria-hidden />
                删除
              </button>
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

function DishRow({
  dish,
  last,
  onOpen,
  onRecord,
}: {
  dish: Dish;
  last: boolean;
  onOpen: () => void;
  onRecord: () => void;
}) {
  const chips = [
    ...(dish.type ? [dish.type] : []),
    ...(dish.main_ingredient ? [dish.main_ingredient] : []),
  ];
  return (
    <div className="flex w-full items-center gap-2 pl-4 pr-2.5">
    <button
      type="button"
      onClick={onOpen}
      aria-label={`查看${dish.name}`}
      className="flex min-w-0 flex-1 items-center gap-3.5 py-3.5 text-left active:bg-black/[0.03]"
    >
      <CoverThumb dish={dish} size={56} />
      <span
        className={`-mb-3.5 min-w-0 flex-1 pb-3.5 pt-0 ${
          last ? "" : "border-b border-black/[0.05]"
        }`}
      >
        <span className="flex items-center gap-2">
          <span className="truncate text-[16px] font-semibold leading-snug">
            {dish.name}
          </span>
          {dish.status === "favorite" && (
            <Heart size={14} className="shrink-0 fill-[#1C1C1E] text-[#1C1C1E]" aria-label="已收藏" />
          )}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {dish.meals.map((meal) => (
            <span
              key={meal}
              className="rounded-full bg-[#1C1C1E] px-2 py-0.5 text-[11px] font-medium text-white"
            >
              {meal}
              </span>
            ))}
          {chips.slice(0, 4).map((c, i) => (
            <span
              key={`${i}-${c}`}
              className="shrink-0 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[11px] text-[#636366]"
            >
              {c}
            </span>
          ))}
          {chips.length > 4 && (
            <span className="shrink-0 text-[11px] tabular-nums text-[#AEAEB2]">
              +{chips.length - 4}
            </span>
          )}
        </span>
        <span className="mt-1.5 block text-xs text-[#8E8E93]">
          {STATUS_LABEL[dish.status]}
          {dish.video_url && <span> · 已存视频</span>}
          {dish.done_count > 0 && (
            <span className="tabular-nums"> · 做过 {dish.done_count} 次</span>
          )}
        </span>
      </span>
    </button>
    <button
      type="button"
      onClick={onRecord}
      aria-label={`记录做过一次${dish.name}`}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-[#1C1C1E] shadow-[0_2px_10px_rgba(0,0,0,0.06)] active:scale-95"
    >
      <Plus size={19} strokeWidth={2} aria-hidden />
    </button>
    </div>
  );
}


/* ---------------- 我的 ---------------- */

function MineRow({
  icon,
  label,
  hint,
  last,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  last?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-2 text-left active:bg-black/[0.03]"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-[#1C1C1E]">
        {icon}
      </span>
      <span
        className={`-mb-2 flex min-w-0 flex-1 items-center gap-2 pb-2 ${
          last ? "" : "border-b border-black/[0.05]"
        }`}
      >
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
          {label}
        </span>
        {hint ? (
          <span className="shrink-0 text-[13px] tabular-nums text-[#AEAEB2]">{hint}</span>
        ) : null}
        <ChevronRight size={16} aria-hidden className="shrink-0 text-[#C7C7CC]" />
      </span>
    </button>
  );
}

function MineView({
  dishes,
  menuId,
  menuName,
  categories,
  review,
  reviewLoading,
  onRecordPick,
  invalidate,
  showError,
  loading,
  loadFailed,
  onRetry,
  onOpenDish,
  onPickCategory,
  onPickStatus,
  onAddDish,
  setNotice,
  defaultTab,
  onDefaultTabChange,
  drawOnlyWant,
  onDrawOnlyWantChange,
  subPage,
  onSubPageChange,
}: {
  // dishes 已是当前菜单的菜；统计/一周/买菜/冰箱/熟练度都只看当前菜单
  dishes: Dish[];
  menuId: number | null;
  menuName: string;
  categories: Category[];
  review: Review | null;
  reviewLoading: boolean;
  onRecordPick: () => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  loading: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  onOpenDish: (id: number) => void;
  onPickCategory: (dimension: VisibleDimension, name: string) => void;
  onPickStatus: (status: Status | "all") => void;
  onAddDish: () => void;
  setNotice: (text: string) => void;
  defaultTab: Tab;
  onDefaultTabChange: (tab: Tab) => void;
  drawOnlyWant: boolean;
  onDrawOnlyWantChange: (value: boolean) => void;
  // 设置 / 导出单独开页面，不在「我的」页展开；状态在 App 层，刷新能恢复到子页
  subPage: MineSubPage;
  onSubPageChange: (subPage: MineSubPage) => void;
}) {
  // 进出子页回到顶部；首次挂载（刷新恢复到子页）不冲掉位置
  const subPageMountedRef = useRef(false);
  useEffect(() => {
    if (!subPageMountedRef.current) {
      subPageMountedRef.current = true;
      return;
    }
    window.scrollTo({ top: 0 });
  }, [subPage]);
  const countOf = (st: Status) => dishes.filter((d) => d.status === st).length;
  const doneTimes = dishes.reduce((sum, d) => sum + d.done_count, 0);
  const videoCount = dishes.filter((d) => d.video_url).length;
  const imageCount = dishes.reduce((sum, d) => sum + d.image_urls.length, 0);
  const visibleCategories = categories.filter((c) => c.dimension !== "tag");
  // 列表右侧的真实数字：本周已排几顿、买菜清单几样待买
  const weekStart = localDateStr(mondayOfDate(new Date()));
  const weekQuery = useQuery({
    queryKey: ["week-plan", menuId, weekStart],
    queryFn: () =>
      api.get_week_plan({
        start_date: weekStart,
        ...(menuId != null ? { menu_id: menuId } : {}),
      }),
  });
  const shoppingQuery = useQuery({
    queryKey: ["shopping", menuId],
    queryFn: () =>
      api.list_shopping(menuId != null ? { menu_id: menuId } : {}),
  });
  const weekPlanned = weekQuery.data?.slots.length ?? 0;
  const shoppingPending =
    shoppingQuery.data?.items.filter((i) => !i.checked).length ?? 0;
  // 收藏菜单第几天：从第一道菜记进来那天算
  const menuDays = useMemo(() => {
    if (dishes.length === 0) return 1;
    const first = Math.min(
      ...dishes.map((d) => new Date(d.created_at).getTime()),
    );
    const start = new Date(first);
    const a = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const now = new Date();
    const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
  }, [dishes]);
  const [nickname, setNickname] = useState<string>(() => {
    try {
      return window.localStorage.getItem("cai-dan-nickname") ?? "";
    } catch {
      return "";
    }
  });
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");


  const exportMenu = () => {
    if (dishes.length === 0) {
      setNotice("菜单还是空的，先添加一道菜再导出");
      return;
    }
    const payload = {
      menu: menuName,
      exported_at: new Date().toISOString(),
      dish_count: dishes.length,
      categories: visibleCategories.map((c) => ({
        dimension: c.dimension,
        name: c.name,
      })),
      dishes: dishes.map((d) => ({
        name: d.name,
        source: SOURCE_LABEL[d.source],
        url: d.url,
        meals: d.meals,
        type: d.type,
        main_ingredient: d.main_ingredient,
        ingredients: d.ingredients,
        steps: d.steps,
        note: d.note,
        status: STATUS_LABEL[d.status],
        done_count: d.done_count,
        image_count: d.image_urls.length,
        has_video: !!d.video_url,
        created_at: d.created_at,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const today = new Date();
    const stamp = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`;
    a.href = url;
    a.download = `${menuName}-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setNotice(`已导出 ${dishes.length} 道菜`);
  };

  const copyMenuList = async () => {
    if (dishes.length === 0) {
      setNotice("菜单还是空的，先添加一道菜再复制");
      return;
    }
    const lines = [`${menuName} · 共 ${dishes.length} 道`];
    for (const st of ["favorite", "want", "done"] as Status[]) {
      const group = dishes.filter((d) => d.status === st);
      if (group.length === 0) continue;
      lines.push("", `【${STATUS_LABEL[st]}】${group.length} 道`);
      for (const d of group) {
        const meta = [...d.meals, d.type, d.main_ingredient]
          .filter(Boolean)
          .join(" · ");
        lines.push(`- ${d.name}${meta ? `（${meta}）` : ""}`);
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setNotice("菜单清单已复制");
    } catch {
      setNotice("复制失败，换个浏览器再试");
    }
  };

  const subPageHeader = (title: string) => (
    <header className="pt-6">
      <button
        type="button"
        aria-label="返回我的"
        onClick={() => onSubPageChange(null)}
        className="flex items-center gap-1 rounded-full bg-[#F5F5F7] py-2 pl-2.5 pr-4 text-sm font-medium"
      >
        <ArrowLeft size={17} aria-hidden /> 我的
      </button>
      <h1 className="mt-4 text-[34px] font-bold leading-tight tracking-tight">
        {title}
      </h1>
    </header>
  );

  if (subPage === "review") {
    return (
      <div className="fade-in">
        {subPageHeader("我的回顾")}
        <ReviewView
          dishes={dishes}
          review={review}
          loading={reviewLoading}
          onRecordPick={onRecordPick}
          onOpenDish={onOpenDish}
          onAddDish={onAddDish}
          invalidate={invalidate}
          showError={showError}
          setNotice={setNotice}
        />
      </div>
    );
  }

  if (subPage === "week") {
    return (
      <div className="fade-in">
        {subPageHeader("一周菜单")}
        <WeekPlanView
          dishes={dishes}
          menuId={menuId}
          onOpenDish={onOpenDish}
          showError={showError}
          setNotice={setNotice}
        />
      </div>
    );
  }

  if (subPage === "shopping") {
    return (
      <div className="fade-in">
        {subPageHeader("买菜清单")}
        <ShoppingView menuId={menuId} showError={showError} setNotice={setNotice} />
      </div>
    );
  }

  if (subPage === "mastery") {
    return (
      <div className="fade-in">
        {subPageHeader("菜品熟练度")}
        <MasteryView dishes={dishes} onOpenDish={onOpenDish} />
      </div>
    );
  }

  if (subPage === "monthly") {
    return (
      <div className="fade-in">
        {subPageHeader("月报与海报")}
        <MonthlyView menuId={menuId} showError={showError} setNotice={setNotice} />
      </div>
    );
  }

  if (subPage === "fridge") {
    return (
      <div className="fade-in">
        <FridgeView
          dishes={dishes}
          onBack={() => onSubPageChange(null)}
          onOpenDish={onOpenDish}
          showError={showError}
          setNotice={setNotice}
        />
      </div>
    );
  }

  if (subPage === "family") {
    return (
      <div className="fade-in">
        {subPageHeader("家人共享")}
        <FamilyView
          dishes={dishes}
          menuId={menuId}
          onOpenDish={onOpenDish}
          showError={showError}
          setNotice={setNotice}
        />
      </div>
    );
  }

  if (subPage === "help") {
    return (
      <div className="fade-in">
        {subPageHeader("帮助与反馈")}
        <HelpView showError={showError} setNotice={setNotice} />
      </div>
    );
  }

  if (subPage === "kitchen") {
    return (
      <div className="fade-in">
        {subPageHeader("厨房管理")}
        <KitchenView
          categories={categories}
          dishes={dishes}
          onPickCategory={(dimension, name) => {
            onSubPageChange(null);
            onPickCategory(dimension, name);
          }}
          invalidate={invalidate}
          showError={showError}
          setNotice={setNotice}
        />
      </div>
    );
  }

  if (subPage === "settings") {
    const groupLabel = "px-1 text-[13px] font-medium text-[#8E8E93]";
    return (
      <div className="fade-in pb-10">
        <header className="pt-4">
          <button
            type="button"
            aria-label="返回我的"
            onClick={() => onSubPageChange(null)}
            className="-ml-1.5 flex items-center gap-0.5 rounded-full py-1 pr-3"
          >
            <ChevronLeft size={24} strokeWidth={2.2} aria-hidden />
            <span className="text-[24px] font-bold leading-tight tracking-tight">
              设置
            </span>
          </button>
        </header>

        <section aria-label="偏好" className="mt-4">
          <h2 className={groupLabel}>偏好</h2>
          <div className="mt-2 rounded-[28px] bg-[#F5F5F7] px-5 py-3.5">
            <p className="text-[15px] font-medium">打开时默认停在</p>
            <div
              className="mt-3 flex rounded-full bg-white p-1"
              role="tablist"
              aria-label="打开时默认停在"
            >
              {(
                [
                  ["home", "菜单"],
                  ["draw", "抽一顿"],
                  ["mine", "我的"],
                ] as [Tab, string][]
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={defaultTab === value}
                  aria-label={`打开时默认停在${label}`}
                  onClick={() => onDefaultTabChange(value)}
                  className={`flex-1 rounded-full py-2 text-sm transition ${
                    defaultTab === value
                      ? "bg-[#1C1C1E] font-semibold text-white"
                      : "text-[#8E8E93]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3.5 flex items-center gap-3 border-t border-black/[0.05] pt-3.5">
              <span className="min-w-0 flex-1 text-[15px] font-medium">
                抽一顿默认只抽想做
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={drawOnlyWant}
                aria-label="抽一顿默认只抽想做"
                onClick={() => onDrawOnlyWantChange(!drawOnlyWant)}
                className={`relative h-8 w-[52px] shrink-0 rounded-full transition ${
                  drawOnlyWant ? "bg-[#1C1C1E]" : "bg-[#E5E5EA]"
                }`}
              >
                <span
                  aria-hidden
                  className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${
                    drawOnlyWant ? "left-[24px]" : "left-1"
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        <section aria-label="数据统计" className="mt-4">
          <h2 className={groupLabel}>数据统计</h2>
          <div className="mt-2 rounded-[28px] bg-[#F5F5F7] px-5 py-1.5">
            <dl className="text-sm tabular-nums">
              {[
                ["菜品", `${dishes.length} 道`],
                [
                  "想做 / 做过 / 收藏",
                  `${countOf("want")} / ${countOf("done")} / ${countOf("favorite")}`,
                ],
                ["一共做过", `${doneTimes} 次`],
                ["原视频 · 图片", `${videoCount} 道 · ${imageCount} 张`],
              ].map(([k, v], i, arr) => (
                <div
                  key={k}
                  className={`flex items-baseline justify-between gap-4 py-2 ${
                    i < arr.length - 1 ? "border-b border-black/[0.05]" : ""
                  }`}
                >
                  <dt className="text-[#636366]">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section aria-label="导出菜单" className="mt-4">
          <h2 className={groupLabel}>导出菜单</h2>
          <div className="mt-2 rounded-[28px] bg-[#F5F5F7] px-5">
            <button
              type="button"
              aria-label="导出菜单 JSON 文件"
              onClick={exportMenu}
              className="flex w-full items-center gap-3 border-b border-black/[0.05] py-3 text-left active:opacity-60"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">JSON 文件</span>
                <span className="mt-0.5 block text-[13px] text-[#AEAEB2]">
                  含分类食材做法 · 备份
                </span>
              </span>
              <ChevronRight size={16} aria-hidden className="shrink-0 text-[#C7C7CC]" />
            </button>
            <button
              type="button"
              aria-label="复制菜单文本清单"
              onClick={() => void copyMenuList()}
              className="flex w-full items-center gap-3 py-3 text-left active:opacity-60"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">文本清单</span>
                <span className="mt-0.5 block text-[13px] text-[#AEAEB2]">
                  按状态分组 · 复制分享
                </span>
              </span>
              <ChevronRight size={16} aria-hidden className="shrink-0 text-[#C7C7CC]" />
            </button>
          </div>
        </section>

        <section aria-label="关于" className="mt-4">
          <h2 className={groupLabel}>关于</h2>
          <div className="mt-2 rounded-[28px] bg-[#F5F5F7] px-5 py-3.5">
            <p className="text-[15px] font-medium">菜单</p>
            <p className="mt-0.5 text-[13px] text-[#AEAEB2]">
              记录抖音小红书的好吃的饭
            </p>
          </div>
        </section>
      </div>
    );
  }

  const stats: { key: Status | "all"; label: string; value: number }[] = [
    { key: "all", label: "全部", value: dishes.length },
    { key: "want", label: "想做", value: countOf("want") },
    { key: "done", label: "做过", value: countOf("done") },
    { key: "favorite", label: "收藏", value: countOf("favorite") },
  ];

  return (
    <>
      {/* 极光头像居中 + 昵称 + 第几天 */}
      <header className="pt-8 text-center">
        <button
          type="button"
          aria-label="修改昵称"
          onClick={() => {
            setNameDraft(nickname);
            setEditingName(!editingName);
          }}
          className="relative mx-auto block active:scale-95"
        >
          <span
            aria-hidden
            className="draw-aurora flex h-[76px] w-[76px] items-center justify-center rounded-full text-[30px] font-bold text-[#1C1C1E] shadow-[0_10px_28px_rgba(0,0,0,0.10)] ring-4 ring-white/70"
          >
            {nickname.trim()[0] ?? "厨"}
          </span>
          <span
            aria-hidden
            className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#1C1C1E] text-white ring-2 ring-white"
          >
            <Pencil size={11} strokeWidth={2.2} />
          </span>
        </button>
        <p className="mt-3 truncate text-[21px] font-bold leading-tight">
          {nickname.trim() || "很高兴遇见你"}
        </p>
        <p className="mt-1 text-[13px] tabular-nums text-[#8E8E93]">
          收藏菜单的第 {menuDays} 天 · {menuName}
        </p>
        {editingName && (
          <div className="fade-in mx-auto mt-4 flex max-w-sm items-center gap-2 rounded-full bg-[#F5F5F7] p-1.5 pl-4">
            <input
              aria-label="昵称"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="给自己起个名字"
              className="h-10 min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-[#AEAEB2]"
              autoFocus
            />
            <button
              type="button"
              aria-label="保存昵称"
              onClick={() => {
                const v = nameDraft.trim();
                setNickname(v);
                saveSetting("cai-dan-nickname", v);
                setEditingName(false);
                setNotice(v ? "昵称已保存" : "昵称已清空");
              }}
              className="shrink-0 rounded-full bg-[#1C1C1E] px-5 py-2.5 text-sm font-semibold text-white active:scale-95"
            >
              保存
            </button>
          </div>
        )}
      </header>

      {loadFailed && !loading ? (
        <div className="py-16 text-center">
          <p className="text-sm text-[#8E8E93]">菜单没打开，检查一下网络再试</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 rounded-full bg-[#1C1C1E] px-5 py-2 text-sm font-medium text-white"
          >
            重新加载
          </button>
        </div>
      ) : (
        <>
          {/* 统计卡：全部 / 想做 / 做过 / 收藏，点进菜单对应筛选 */}
          <section
            aria-label="菜单统计"
            className="mt-6 grid grid-cols-4 rounded-[24px] bg-[#F5F5F7] px-2 py-4"
          >
            {stats.map((stat) => (
              <button
                key={stat.key}
                type="button"
                aria-label={`${stat.label} ${stat.value} 道，查看菜单`}
                onClick={() => onPickStatus(stat.key)}
                className="rounded-2xl py-1 text-center active:bg-black/[0.03]"
              >
                <span className="block text-[24px] font-bold leading-none tabular-nums">
                  {stat.value}
                </span>
                <span className="mt-1.5 block text-[13px] text-[#8E8E93]">
                  {stat.label}
                </span>
              </button>
            ))}
          </section>

          {/* 灰分组列表：现在的入口都在 */}
          <div className="mt-3 overflow-hidden rounded-[24px] bg-[#F5F5F7] py-1">
            <MineRow
              icon={<Trophy size={19} strokeWidth={1.6} aria-hidden />}
              label="我的回顾"
              onClick={() => onSubPageChange("review")}
            />
            <MineRow
              icon={<CalendarRange size={19} strokeWidth={1.6} aria-hidden />}
              label="一周菜单"
              hint={`已排 ${weekPlanned} / 14`}
              onClick={() => onSubPageChange("week")}
            />
            <MineRow
              icon={<ShoppingBasket size={19} strokeWidth={1.6} aria-hidden />}
              label="买菜清单"
              hint={`${shoppingPending} 样待买`}
              onClick={() => onSubPageChange("shopping")}
            />
            <MineRow
              icon={<Refrigerator size={19} strokeWidth={1.6} aria-hidden />}
              label="冰箱推荐"
              last
              onClick={() => onSubPageChange("fridge")}
            />
          </div>

          <div className="mt-3 overflow-hidden rounded-[24px] bg-[#F5F5F7] py-1">
            <MineRow
              icon={<Medal size={19} strokeWidth={1.6} aria-hidden />}
              label="菜品熟练度"
              onClick={() => onSubPageChange("mastery")}
            />
            <MineRow
              icon={<BarChart3 size={19} strokeWidth={1.6} aria-hidden />}
              label="月报与海报"
              onClick={() => onSubPageChange("monthly")}
            />
            <MineRow
              icon={<Users size={19} strokeWidth={1.6} aria-hidden />}
              label="家人共享"
              onClick={() => onSubPageChange("family")}
            />
            <MineRow
              icon={<CookingPot size={19} strokeWidth={1.6} aria-hidden />}
              label="厨房管理"
              onClick={() => onSubPageChange("kitchen")}
            />
            <MineRow
              icon={<MessageCircle size={19} strokeWidth={1.6} aria-hidden />}
              label="帮助与反馈"
              onClick={() => onSubPageChange("help")}
            />
            <MineRow
              icon={<Settings size={19} strokeWidth={1.6} aria-hidden />}
              label="设置"
              last
              onClick={() => onSubPageChange("settings")}
            />
          </div>
        </>
      )}
    </>
  );
}

/* ---------------- 冰箱推荐 ---------------- */

// 调料不算「还差」：家里一般都有，不该挡住一道菜
const PANTRY_STAPLES = [
  "盐", "油", "食用油", "糖", "白糖", "冰糖", "酱油", "生抽", "老抽",
  "醋", "料酒", "蚝油", "胡椒", "胡椒粉", "花椒", "八角", "桂皮",
  "香叶", "淀粉", "水", "清水", "葱花", "姜", "蒜", "蒜末", "姜末",
  "辣椒", "干辣椒", "豆瓣酱", "番茄酱", "芝麻", "香油", "味精", "鸡精",
  "五香粉", "孜然", "孜然粉", "辣椒粉", "辣椒面", "白胡椒", "黑胡椒",
];

// 同一种食材的不同叫法
const INGREDIENT_SYNONYMS: string[][] = [
  ["番茄", "西红柿"],
  ["鸡蛋", "蛋"],
  ["土豆", "马铃薯"],
  ["虾", "虾仁", "大虾"],
  ["牛肉", "牛腩", "牛里脊", "肥牛"],
  ["猪肉", "五花肉", "里脊", "排骨", "肉末", "肉沫"],
  ["鸡肉", "鸡胸", "鸡腿", "鸡翅"],
  ["青菜", "小青菜", "上海青"],
  ["葱", "小葱", "香葱", "大葱"],
  ["香菇", "蘑菇"],
];

function ingredientMatches(selected: string, needed: string): boolean {
  if (selected === needed) return true;
  if (needed.includes(selected) || selected.includes(needed)) return true;
  return INGREDIENT_SYNONYMS.some(
    (group) =>
      group.some((g) => selected.includes(g) || g.includes(selected)) &&
      group.some((g) => needed.includes(g) || g.includes(needed)),
  );
}

// 把菜的食材文本拆成食材名（和服务端买菜清单同一套拆法）
function parseDishIngredients(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split("\n")) {
    const body = line.includes("：")
      ? line.slice(line.indexOf("：") + 1)
      : line.includes(":")
        ? line.slice(line.indexOf(":") + 1)
        : line;
    for (const part of body.split(/[、，,；;]/)) {
      const name = part
        .replace(/[（(].*?[）)]/g, "")
        .replace(/[（(].*$/, "")
        .replace(
          /\d+(\.\d+)?\s*(克|g|千卡|大卡|勺|个|根|颗|片|把|ml|毫升|斤|两|只|块|条|包|盒|瓶)?/gi,
          "",
        )
        .replace(/少许|适量|若干|半勺|一勺/g, "")
        .replace(/[\s\-—–·]+$/g, "")
        .trim();
      if (!name || /热量|大卡|千卡|原文|用量/.test(name)) continue;
      if (name.length > 12) continue;
      names.push(name);
    }
  }
  return [...new Set(names)];
}

function FridgeView({
  dishes,
  onBack,
  onOpenDish,
  showError,
}: {
  dishes: Dish[];
  onBack: () => void;
  onOpenDish: (id: number) => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
}) {
  const queryClient = useQueryClient();
  const ingredientsQuery = useQuery({
    queryKey: ["kitchen-ingredients"],
    queryFn: () => api.list_kitchen_ingredients({}),
  });
  const options = ingredientsQuery.data?.ingredients ?? [];
  const [selected, setSelected] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem("cai-dan-fridge");
      const v: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(v)
        ? v.filter((x): x is string => typeof x === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [custom, setCustom] = useState("");

  const saveSelected = (next: string[]) => {
    setSelected(next);
    try {
      window.localStorage.setItem("cai-dan-fridge", JSON.stringify(next));
    } catch {
      // 存不了就只在本次打开内生效
    }
  };
  const toggle = (name: string) =>
    saveSelected(
      selected.includes(name)
        ? selected.filter((n) => n !== name)
        : [...selected, name],
    );

  const addIngredient = useMutation({
    mutationFn: (name: string) => api.add_kitchen_ingredient({ name }),
    onSuccess: (_data, name) => {
      void queryClient.invalidateQueries({ queryKey: ["kitchen-ingredients"] });
      if (!selected.includes(name)) saveSelected([...selected, name]);
      setCustom("");
    },
    onError: showError,
  });

  // 匹配：菜的食材（去掉调料）里，选中的占了几样、还差几样；齐全排最前
  const results = useMemo(() => {
    if (selected.length === 0) return [];
    const scored = dishes
      .map((dish) => {
        const needed = parseDishIngredients(dish.ingredients).filter(
          (n) => !PANTRY_STAPLES.some((p) => n === p || n.endsWith(p)),
        );
        // 没写食材的菜，用主食材兜底匹配
        const effective =
          needed.length > 0
            ? needed
            : dish.main_ingredient && dish.main_ingredient !== "其他"
              ? [dish.main_ingredient]
              : [];
        const missing = effective.filter(
          (n) => !selected.some((sel) => ingredientMatches(sel, n)),
        );
        const matched = effective.length - missing.length;
        return { dish, missing, matched, total: effective.length };
      })
      .filter((r) => r.matched > 0);
    scored.sort(
      (a, b) =>
        a.missing.length - b.missing.length || b.matched - a.matched,
    );
    return scored.slice(0, 12);
  }, [dishes, selected]);

  const first = results[0];
  const firstComplete = first != null && first.missing.length === 0;
  const rest = firstComplete ? results.slice(1) : results;

  return (
    <>
      <header className="pt-4">
        <button
          type="button"
          aria-label="返回我的"
          onClick={onBack}
          className="-ml-1.5 flex items-center gap-0.5 rounded-full py-1 pr-3"
        >
          <ChevronLeft size={24} strokeWidth={2.2} aria-hidden />
          <span className="text-[15px] font-medium">我的</span>
        </button>
        <h1 className="mt-2 text-[34px] font-bold leading-[1.15] tracking-tight">
          冰箱里
          <br />
          有什么，就做什么
        </h1>
      </header>

      <section
        aria-label="点选食材"
        className="mt-5 rounded-[28px] bg-white/85 px-5 py-4 shadow-[0_10px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-[#8E8E93]">点选食材</h2>
          {selected.length > 0 && (
            <button
              type="button"
              aria-label="清空已选食材"
              onClick={() => saveSelected([])}
              className="rounded-full bg-[#F5F5F7] px-3 py-1 text-[13px] font-medium text-[#636366] active:scale-95"
            >
              清空 · 已选 {selected.length}
            </button>
          )}
        </div>
        {ingredientsQuery.isPending ? (
          <p className="py-8 text-center text-sm text-[#8E8E93]">正在打开冰箱…</p>
        ) : (
          <div className="mt-3 grid grid-cols-4 gap-y-4">
            {options.map((opt) => {
              const active = selected.includes(opt.name);
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-label={`${active ? "取消" : "选中"}食材${opt.name}`}
                  aria-pressed={active}
                  onClick={() => toggle(opt.name)}
                  className="flex flex-col items-center gap-1.5 active:scale-95"
                >
                  <span
                    aria-hidden
                    className={`flex h-[52px] w-[52px] items-center justify-center rounded-full text-[19px] font-bold transition ${
                      active
                        ? "bg-[#1C1C1E] text-white shadow-[0_6px_16px_rgba(0,0,0,0.20)]"
                        : "bg-[#F5F5F7] text-[#8E8E93]"
                    }`}
                  >
                    {opt.name[0]}
                  </span>
                  <span
                    className={`text-[13px] ${
                      active ? "font-semibold text-[#1C1C1E]" : "text-[#AEAEB2]"
                    }`}
                  >
                    {opt.name}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="mt-4 flex items-center gap-2 rounded-full bg-[#F5F5F7] p-1.5 pl-4">
          <input
            {...FIELDS.add_kitchen_ingredient.name}
            aria-label="输入其他食材"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && custom.trim()) {
                addIngredient.mutate(custom.trim());
              }
            }}
            placeholder="冰箱里还有别的？输入添加"
            className="h-10 min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-[#AEAEB2]"
          />
          <button
            type="button"
            aria-label="添加食材"
            disabled={!custom.trim() || addIngredient.isPending}
            onClick={() => addIngredient.mutate(custom.trim())}
            className="flex shrink-0 items-center gap-1 rounded-full bg-[#1C1C1E] px-4 py-2.5 text-sm font-semibold text-white active:scale-95 disabled:opacity-40"
          >
            <Plus size={15} strokeWidth={2.4} aria-hidden /> 添加
          </button>
        </div>
      </section>

      <section aria-label="今晚能做" className="mt-6">
        <h2 className="text-[19px] font-bold">今晚能做</h2>
        {selected.length === 0 ? (
          <p className="mt-3 rounded-[24px] bg-[#F5F5F7] px-5 py-6 text-center text-sm text-[#8E8E93]">
            点选冰箱里有的食材，这里会出现能做的菜
          </p>
        ) : results.length === 0 ? (
          <p className="mt-3 rounded-[24px] bg-[#F5F5F7] px-5 py-6 text-center text-sm text-[#8E8E93]">
            菜单里还没有用到这些食材的菜，换几样试试
          </p>
        ) : (
          <>
            {firstComplete && first && (
              <div className="mt-3 rounded-[28px] bg-[#1C1C1E] px-5 py-5 text-white shadow-[0_14px_36px_rgba(0,0,0,0.22)]">
                <p className="text-[22px] font-bold leading-tight">
                  {first.dish.name}
                </p>
                <p className="mt-1.5 text-sm text-white/60">
                  食材齐全 · {STATUS_LABEL[first.dish.status]}
                  {first.dish.type ? ` · ${first.dish.type}` : ""}
                </p>
                <button
                  type="button"
                  aria-label={`就做它：${first.dish.name}`}
                  onClick={() => onOpenDish(first.dish.id)}
                  className="mt-4 rounded-full bg-white px-6 py-2.5 text-[15px] font-bold text-[#1C1C1E] active:scale-95"
                >
                  就做它
                </button>
              </div>
            )}
            <div className="mt-3 space-y-2.5">
              {rest.map(({ dish, missing }) => (
                <button
                  key={dish.id}
                  type="button"
                  aria-label={`查看${dish.name}${
                    missing.length === 0
                      ? "，食材齐全"
                      : `，还差${missing.join("、")}`
                  }`}
                  onClick={() => onOpenDish(dish.id)}
                  className="flex w-full items-center gap-3 rounded-[24px] bg-[#F5F5F7] px-5 py-4 text-left active:scale-[0.99]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold">
                      {dish.name}
                    </span>
                    <span
                      className={`mt-0.5 block truncate text-[13px] ${
                        missing.length === 0
                          ? "font-medium text-[#2E7D5B]"
                          : "text-[#8E8E93]"
                      }`}
                    >
                      {missing.length === 0
                        ? "食材齐全"
                        : `还差${missing.join("、")}`}
                    </span>
                  </span>
                  <ChevronRight
                    size={16}
                    aria-hidden
                    className="shrink-0 text-[#C7C7CC]"
                  />
                </button>
              ))}
            </div>
            <p className="mt-3 px-1 text-xs text-[#AEAEB2]">
              按菜单里每道菜写的食材匹配，盐、油、酱油这类调料不算「还差」。
            </p>
          </>
        )}
      </section>
    </>
  );
}

/* ---------------- 家人共享 ---------------- */

function FamilyView({
  dishes,
  menuId,
  onOpenDish,
  showError,
  setNotice,
}: {
  dishes: Dish[];
  menuId: number | null;
  onOpenDish: (id: number) => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
}) {
  const queryClient = useQueryClient();
  const viewer = useSpaceViewer();
  const familyQuery = useQuery({
    queryKey: ["family", menuId],
    queryFn: () =>
      api.get_family(menuId != null ? { menu_id: menuId } : {}),
  });
  const weekStart = localDateStr(mondayOfDate(new Date()));
  const weekQuery = useQuery({
    queryKey: ["week-plan", menuId, weekStart],
    queryFn: () =>
      api.get_week_plan({
        start_date: weekStart,
        ...(menuId != null ? { menu_id: menuId } : {}),
      }),
  });
  const data: FamilyState | undefined = familyQuery.data;
  const isOwner = data?.is_owner ?? viewer?.you.owner ?? true;
  const [joinedName, setJoinedName] = useState<string>(() => {
    try {
      return window.localStorage.getItem("cai-dan-family-name") ?? "";
    } catch {
      return "";
    }
  });
  const myName =
    data?.my_member_name ??
    (data?.members.some((m) => m.name === joinedName) ? joinedName : "");
  const isMember = isOwner || myName !== "";
  const [joinName, setJoinName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [joinError, setJoinError] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const qrRef = useRef<HTMLDivElement>(null);

  const invalidateFamily = () =>
    void queryClient.invalidateQueries({ queryKey: ["family"] });

  const generate = useMutation({
    mutationFn: () => api.generate_invite({}),
    onSuccess: () => {
      invalidateFamily();
      setNotice("邀请码已生成，家人扫码就能加入");
    },
    onError: showError,
  });
  const revoke = useMutation({
    mutationFn: () => api.revoke_invite({}),
    onSuccess: () => {
      invalidateFamily();
      setConfirmRevoke(false);
      setNotice("邀请码已撤销，旧码不能再加入");
    },
    onError: showError,
  });
  const join = useMutation({
    mutationFn: () =>
      api.join_family({ code: joinCode.trim(), name: joinName.trim() }),
    onSuccess: (res) => {
      setJoinedName(res.member_name);
      saveSetting("cai-dan-family-name", res.member_name);
      setJoinError("");
      invalidateFamily();
      setNotice(`欢迎加入，${res.member_name}`);
    },
    onError: (e) =>
      setJoinError(e instanceof Error ? e.message : "加入失败，请重试"),
  });
  const removeMember = useMutation({
    mutationFn: (id: number) => api.remove_family_member({ id }),
    onSuccess: () => {
      invalidateFamily();
      setNotice("已移出共享");
    },
    onError: showError,
  });
  const toggleOrder = useMutation({
    mutationFn: (dishId: number) =>
      api.toggle_order({ dish_id: dishId, member_name: myName || undefined }),
    onSuccess: invalidateFamily,
    onError: showError,
  });
  const clearOrders = useMutation({
    mutationFn: () => api.clear_orders({}),
    onSuccess: () => {
      invalidateFamily();
      setNotice("点菜标记已清空");
    },
    onError: showError,
  });

  const inviteCode = data?.invite_code ?? null;
  const inviteText = inviteCode
    ? `【菜单 · 家人共享】邀请码 ${inviteCode}\n打开主人分享给你的「菜单」，到「我的 → 家人共享」输入邀请码加入，就能看菜单、点菜、看一周菜单。`
    : "";

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteText);
      setNotice("邀请已复制，发给家人吧");
    } catch {
      setNotice("复制失败，长按邀请码手动复制");
    }
  };

  const saveQrImage = () => {
    const svg = qrRef.current?.querySelector("svg");
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.onload = () => {
      const size = 720;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size + 120;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) return;
      ctx2d.fillStyle = "#ffffff";
      ctx2d.fillRect(0, 0, canvas.width, canvas.height);
      ctx2d.drawImage(img, 60, 40, size - 120, size - 120);
      ctx2d.fillStyle = "#1C1C1E";
      ctx2d.font = "bold 44px sans-serif";
      ctx2d.textAlign = "center";
      ctx2d.fillText(`邀请码 ${inviteCode ?? ""}`, size / 2, size + 60);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "菜单家人邀请码.png";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        setNotice("二维码图片已保存");
      }, "image/png");
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  };

  if (familyQuery.isPending) {
    return <p className="py-16 text-center text-sm text-[#8E8E93]">正在打开…</p>;
  }

  const orders = data?.orders ?? [];
  const ordersByDish = new Map<number, string[]>();
  for (const o of orders) {
    const list = ordersByDish.get(o.dish_id) ?? [];
    list.push(o.member_name);
    ordersByDish.set(o.dish_id, list);
  }
  const weekSlots = weekQuery.data?.slots ?? [];
  const dishNameById = new Map(dishes.map((d) => [d.id, d.name]));

  return (
    <div className="pb-4">
      <p className="-mt-1 text-sm text-[#8E8E93]">一家人共用一份菜单</p>

      {/* 成员 */}
      <section
        aria-label="家人成员"
        className="mt-4 rounded-[28px] bg-[#F5F5F7] px-5 py-2"
      >
        <div className="flex items-center gap-3 border-b border-black/[0.05] py-3">
          <span
            aria-hidden
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1C1C1E] text-[16px] font-bold text-white"
          >
            我
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">
              {isOwner ? "我" : (viewer?.you.name ?? "主人")}
            </span>
            <span className="block text-[13px] text-[#8E8E93]">主人 · 可编辑</span>
          </span>
        </div>
        {(data?.members ?? []).map((m, i, arr) => (
          <div
            key={m.id}
            className={`flex items-center gap-3 py-3 ${
              i < arr.length - 1 ? "border-b border-black/[0.05]" : ""
            }`}
          >
            <span
              aria-hidden
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-[16px] font-bold"
            >
              {m.name[0]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-semibold">
                {m.name}
                {m.name === myName && !isOwner ? "（我）" : ""}
              </span>
              <span className="block text-[13px] text-[#8E8E93]">
                家人 · 可看菜单、点菜
              </span>
            </span>
            {isOwner && (
              <button
                type="button"
                aria-label={`把${m.name}移出共享`}
                disabled={removeMember.isPending}
                onClick={() => removeMember.mutate(m.id)}
                className="flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[13px] font-medium text-[#636366] active:scale-95 disabled:opacity-40"
              >
                <X size={13} aria-hidden /> 移出
              </button>
            )}
          </div>
        ))}
        {(data?.members.length ?? 0) === 0 && (
          <p className="py-3 text-sm text-[#8E8E93]">
            还没有家人加入{isOwner ? "，生成邀请二维码发给他们" : ""}
          </p>
        )}
      </section>

      {/* 主人：邀请二维码 */}
      {isOwner && (
        <section
          aria-label="邀请家人"
          className="mt-3 rounded-[28px] bg-white/85 px-5 py-5 text-center shadow-[0_10px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl"
        >
          {inviteCode ? (
            <>
              <div
                ref={qrRef}
                className="mx-auto w-fit rounded-[20px] bg-white p-4 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.05)]"
              >
                <QRCode value={inviteText} size={176} aria-label="家人邀请二维码" />
              </div>
              <p className="mt-3 text-[13px] text-[#8E8E93]">
                家人扫码拿到邀请码，在「我的 → 家人共享」输入即可加入
              </p>
              <p className="mt-1 text-[22px] font-bold tracking-[0.18em] tabular-nums">
                {inviteCode}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  aria-label="保存二维码图片"
                  onClick={saveQrImage}
                  className="flex items-center gap-1.5 rounded-full bg-[#1C1C1E] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_6px_16px_rgba(0,0,0,0.18)] active:scale-95"
                >
                  <Download size={15} aria-hidden /> 保存二维码
                </button>
                <button
                  type="button"
                  aria-label="复制邀请"
                  onClick={() => void copyInvite()}
                  className="flex items-center gap-1.5 rounded-full bg-[#F5F5F7] px-5 py-2.5 text-sm font-semibold active:scale-95"
                >
                  <Copy size={15} aria-hidden /> 复制邀请
                </button>
                <button
                  type="button"
                  aria-label="换一个邀请码"
                  disabled={generate.isPending}
                  onClick={() => generate.mutate()}
                  className="flex items-center gap-1.5 rounded-full bg-[#F5F5F7] px-5 py-2.5 text-sm font-semibold active:scale-95 disabled:opacity-40"
                >
                  <RefreshCw size={15} aria-hidden /> 换一个码
                </button>
                {confirmRevoke ? (
                  <button
                    type="button"
                    aria-label="确认撤销邀请码"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate()}
                    className="rounded-full bg-[#1C1C1E] px-5 py-2.5 text-sm font-semibold text-white active:scale-95 disabled:opacity-40"
                  >
                    确认撤销
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="撤销邀请码"
                    onClick={() => setConfirmRevoke(true)}
                    className="rounded-full bg-[#F5F5F7] px-5 py-2.5 text-sm font-semibold text-[#636366] active:scale-95"
                  >
                    撤销
                  </button>
                )}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[#AEAEB2]">
                先把「菜单」分享给家人，他们打开后输入邀请码加入；换码或撤销后，旧码立刻失效。
              </p>
            </>
          ) : (
            <>
              <span
                aria-hidden
                className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#F5F5F7]"
              >
                <QrCode size={26} strokeWidth={1.6} />
              </span>
              <p className="mt-3 text-[16px] font-semibold">邀请家人一起看菜单</p>
              <p className="mt-1 text-sm text-[#8E8E93]">
                生成二维码，家人扫码拿到邀请码就能加入
              </p>
              <button
                type="button"
                aria-label="生成邀请二维码"
                disabled={generate.isPending}
                onClick={() => generate.mutate()}
                className="mt-4 flex items-center gap-1.5 rounded-full bg-[#1C1C1E] px-6 py-3 text-[15px] font-semibold text-white shadow-[0_8px_20px_rgba(0,0,0,0.20)] active:scale-95 disabled:opacity-40"
              >
                <UserPlus size={17} aria-hidden /> 生成邀请二维码
              </button>
            </>
          )}
        </section>
      )}

      {/* 家人未加入：凭码加入 */}
      {!isOwner && !isMember && (
        <section
          aria-label="加入家人共享"
          className="mt-3 rounded-[28px] bg-white/85 px-5 py-5 shadow-[0_10px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl"
        >
          <h2 className="text-[18px] font-bold">加入家人共享</h2>
          <p className="mt-1 text-sm text-[#8E8E93]">
            扫主人给的二维码拿到邀请码，填在这里加入
          </p>
          <input
            {...FIELDS.join_family.name}
            aria-label="你的名字"
            value={joinName}
            onChange={(e) => setJoinName(e.target.value)}
            placeholder="你的名字，比如：妈妈"
            className="mt-4 h-12 w-full rounded-full bg-[#F5F5F7] px-4 text-[15px] placeholder:text-[#AEAEB2]"
          />
          <input
            {...FIELDS.join_family.code}
            aria-label="邀请码"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="邀请码，比如 ABCD-1234"
            className="mt-2.5 h-12 w-full rounded-full bg-[#F5F5F7] px-4 text-[15px] tracking-wider placeholder:text-[#AEAEB2]"
          />
          {joinError && (
            <p role="alert" className="mt-2 px-1 text-sm text-[#C0392B]">
              {joinError}
            </p>
          )}
          <button
            type="button"
            aria-label="加入家人共享"
            disabled={join.isPending}
            onClick={() => {
              if (!joinName.trim()) {
                setJoinError("填一下你的名字，点菜时主人能认出来");
                return;
              }
              if (!joinCode.trim()) {
                setJoinError("填一下邀请码");
                return;
              }
              join.mutate();
            }}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1C1C1E] py-3.5 text-[15px] font-semibold text-white shadow-[0_8px_20px_rgba(0,0,0,0.20)] active:scale-[0.98] disabled:opacity-40"
          >
            <UserPlus size={17} aria-hidden /> 加入家人共享
          </button>
        </section>
      )}

      {/* 主人看点菜标记 */}
      {isOwner && (
        <section aria-label="家人点菜" className="mt-6">
          <div className="flex items-center justify-between">
            <h2 className="text-[19px] font-bold">家人点菜</h2>
            {orders.length > 0 && (
              <button
                type="button"
                aria-label="清空点菜标记"
                disabled={clearOrders.isPending}
                onClick={() => clearOrders.mutate()}
                className="rounded-full bg-[#F5F5F7] px-3.5 py-1.5 text-[13px] font-medium text-[#636366] active:scale-95 disabled:opacity-40"
              >
                清空标记
              </button>
            )}
          </div>
          {orders.length === 0 ? (
            <p className="mt-3 rounded-[24px] bg-[#F5F5F7] px-5 py-6 text-center text-sm text-[#8E8E93]">
              还没人点菜，家人点了这里会显示谁想吃什么
            </p>
          ) : (
            <div className="mt-3 overflow-hidden rounded-[24px] bg-[#F5F5F7]">
              {[...ordersByDish.entries()].map(([dishId, names], i, arr) => (
                <button
                  key={dishId}
                  type="button"
                  aria-label={`查看${dishNameById.get(dishId) ?? "这道菜"}`}
                  onClick={() => onOpenDish(dishId)}
                  className={`flex w-full items-center gap-3 px-5 py-4 text-left active:bg-black/[0.03] ${
                    i < arr.length - 1 ? "border-b border-black/[0.05]" : ""
                  }`}
                >
                  <Heart
                    size={17}
                    aria-hidden
                    className="shrink-0 fill-[#E4572E] text-[#E4572E]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold">
                      {dishNameById.get(dishId) ?? "已删除的菜"}
                    </span>
                    <span className="block truncate text-[13px] text-[#8E8E93]">
                      {names.join("、")} 想吃
                    </span>
                  </span>
                  <ChevronRight
                    size={16}
                    aria-hidden
                    className="shrink-0 text-[#C7C7CC]"
                  />
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 家人点菜 + 一周菜单 */}
      {!isOwner && isMember && (
        <>
          <section aria-label="点菜" className="mt-6">
            <h2 className="text-[19px] font-bold">点菜</h2>
            <p className="mt-1 text-sm text-[#8E8E93]">
              想吃什么标一下，主人能看到
            </p>
            <div className="mt-3 overflow-hidden rounded-[24px] bg-[#F5F5F7]">
              {dishes.map((dish, i) => {
                const names = ordersByDish.get(dish.id) ?? [];
                const mine = names.includes(myName);
                return (
                  <div
                    key={dish.id}
                    className={`flex items-center gap-3 px-4 py-3 ${
                      i < dishes.length - 1
                        ? "border-b border-black/[0.05]"
                        : ""
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`查看${dish.name}`}
                      onClick={() => onOpenDish(dish.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <CoverThumb dish={dish} size={44} />
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] font-semibold">
                          {dish.name}
                        </span>
                        <span className="block truncate text-[13px] text-[#8E8E93]">
                          {names.length > 0
                            ? `${names.join("、")} 想吃`
                            : [dish.type, dish.main_ingredient]
                                .filter(Boolean)
                                .join(" · ") || STATUS_LABEL[dish.status]}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={mine ? `取消点${dish.name}` : `点菜：${dish.name}`}
                      aria-pressed={mine}
                      disabled={toggleOrder.isPending}
                      onClick={() => toggleOrder.mutate(dish.id)}
                      className={`flex shrink-0 items-center gap-1 rounded-full px-4 py-2 text-sm font-semibold active:scale-95 disabled:opacity-40 ${
                        mine
                          ? "bg-white text-[#1C1C1E] shadow-[inset_0_0_0_1.5px_#1C1C1E]"
                          : "bg-[#1C1C1E] text-white"
                      }`}
                    >
                      {mine ? (
                        <>
                          <Check size={14} strokeWidth={2.6} aria-hidden /> 已点
                        </>
                      ) : (
                        "点菜"
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          <section aria-label="一周菜单" className="mt-6">
            <h2 className="text-[19px] font-bold">这周吃什么</h2>
            {weekSlots.length === 0 ? (
              <p className="mt-3 rounded-[24px] bg-[#F5F5F7] px-5 py-6 text-center text-sm text-[#8E8E93]">
                主人还没排这周的菜单
              </p>
            ) : (
              <div className="mt-3 overflow-hidden rounded-[24px] bg-[#F5F5F7]">
                {weekSlots.map((slot, i) => (
                  <div
                    key={`${slot.plan_date}-${slot.meal}`}
                    className={`flex items-center gap-3 px-5 py-3.5 ${
                      i < weekSlots.length - 1
                        ? "border-b border-black/[0.05]"
                        : ""
                    }`}
                  >
                    <span className="w-[86px] shrink-0 text-[13px] tabular-nums text-[#8E8E93]">
                      {slot.plan_date.slice(5).replace("-", "/")} {slot.meal}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">
                      {dishNameById.get(slot.dish_id) ?? "已删除的菜"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* 家人能做什么 */}
      <section aria-label="家人能做什么" className="mt-6">
        <h2 className="text-[19px] font-bold">家人能做什么</h2>
        <div className="mt-3 overflow-hidden rounded-[24px] bg-[#F5F5F7] py-1">
          {[
            {
              icon: <UtensilsCrossed size={17} strokeWidth={1.8} aria-hidden />,
              label: "看菜单",
              hint: `${dishes.length} 道菜一起看`,
            },
            {
              icon: <Heart size={17} strokeWidth={1.8} aria-hidden />,
              label: "点菜",
              hint: "想吃什么标一下",
            },
            {
              icon: <CalendarRange size={17} strokeWidth={1.8} aria-hidden />,
              label: "看一周菜单",
              hint: "这周吃什么一目了然",
            },
          ].map((row, i, arr) => (
            <div
              key={row.label}
              className="flex items-center gap-3 px-4 py-2.5"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white">
                {row.icon}
              </span>
              <span
                className={`flex min-w-0 flex-1 items-center gap-2 pb-2.5 -mb-2.5 ${
                  i < arr.length - 1 ? "border-b border-black/[0.05]" : ""
                }`}
              >
                <span className="flex-1 text-[16px] font-medium">{row.label}</span>
                <span className="shrink-0 text-[13px] tabular-nums text-[#AEAEB2]">
                  {row.hint}
                </span>
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/* ---------------- 帮助与反馈 ---------------- */

const HELP_FAQS: { q: string; a: string }[] = [
  {
    q: "怎么把抖音、小红书的菜记进来？",
    a: "在抖音或小红书点分享、复制链接，回到菜单点右上角 + 号，把链接或整段分享文案粘进来，点「识别并添加」就会自动识别菜名和分类，并把原视频、封面（图文是全部图片）下载存进当前菜单，原文删了也能看。识别失败会保留文字版，可先保存再手动补视频。也可以手动添加，填菜名和分类就行。",
  },
  {
    q: "家人怎么加入共享？",
    a: "主人先把「菜单」分享给家人，再到「我的 → 家人共享」生成邀请二维码。家人打开菜单后，在「我的 → 家人共享」输入扫码拿到的邀请码和自己的名字，就能看菜单、点菜、看一周菜单。邀请码可以随时换一个或撤销，旧码立刻失效。",
  },
  {
    q: "冰箱推荐是怎么算的？",
    a: "点选冰箱里有的食材，它会拿菜单里每道菜写的食材逐一对：齐全的排最前面并标「食材齐全」，缺的写清还差什么。盐、油、酱油这类调料不算「还差」。常用食材可以在「厨房管理」里增删。",
  },
  {
    q: "点菜之后主人能看到吗？",
    a: "能。家人在「家人共享」里给想吃的菜点「点菜」，主人打开同一页就能看到谁想吃什么；做完了主人可以一键清空标记。",
  },
  {
    q: "厨艺等级和经验怎么涨？",
    a: "记一次做菜 +10 经验，第一次做某道菜再 +20，传成品照 +5。经验够了自动升级，在「我的」等级卡或回顾页能看到进度和成就徽章。",
  },
  {
    q: "我的菜单数据存在哪里？能导出吗？",
    a: "菜品、图片和原视频都保存在这个应用里。到「我的 → 设置」可以导出 JSON 文件备份，或复制一份文本清单分享。",
  },
];

function HelpView({
  showError,
  setNotice,
}: {
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
}) {
  const queryClient = useQueryClient();
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const [content, setContent] = useState("");
  const [contentError, setContentError] = useState("");
  const feedbackQuery = useQuery({
    queryKey: ["feedback"],
    queryFn: () => api.list_feedback({}),
  });
  const submit = useMutation({
    mutationFn: () => api.submit_feedback({ content: content.trim() }),
    onSuccess: () => {
      setContent("");
      setContentError("");
      void queryClient.invalidateQueries({ queryKey: ["feedback"] });
      setNotice("反馈已提交，谢谢你");
    },
    onError: showError,
  });
  const received = feedbackQuery.data?.items ?? [];

  return (
    <div className="pb-4">
      <p className="-mt-1 text-sm text-[#8E8E93]">常见问题，或者说说你的想法</p>

      <section aria-label="常见问题" className="mt-4">
        <div className="overflow-hidden rounded-[24px] bg-[#F5F5F7]">
          {HELP_FAQS.map((faq, i) => {
            const open = openIndex === i;
            return (
              <div
                key={faq.q}
                className={i < HELP_FAQS.length - 1 ? "border-b border-black/[0.05]" : ""}
              >
                <button
                  type="button"
                  aria-label={`${open ? "收起" : "展开"}问题：${faq.q}`}
                  aria-expanded={open}
                  onClick={() => setOpenIndex(open ? null : i)}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-black/[0.03]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white">
                    <CircleHelp size={17} strokeWidth={1.8} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1 text-[15px] font-semibold">
                    {faq.q}
                  </span>
                  <ChevronDown
                    size={16}
                    aria-hidden
                    className={`shrink-0 text-[#C7C7CC] transition-transform ${
                      open ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {open && (
                  <p className="fade-in px-4 pb-4 pl-16 text-sm leading-relaxed text-[#636366]">
                    {faq.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="提交反馈" className="mt-6">
        <h2 className="text-[19px] font-bold">说说你的想法</h2>
        <div className="mt-3 rounded-[24px] bg-[#F5F5F7] px-4 py-3">
          <textarea
            {...FIELDS.submit_feedback.content}
            aria-label="反馈内容"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="哪里不好用、想要什么功能，都可以写在这里"
            rows={4}
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed placeholder:text-[#AEAEB2]"
          />
        </div>
        {contentError && (
          <p role="alert" className="mt-2 px-1 text-sm text-[#C0392B]">
            {contentError}
          </p>
        )}
        <button
          type="button"
          aria-label="提交反馈"
          disabled={submit.isPending}
          onClick={() => {
            if (!content.trim()) {
              setContentError("写点什么再提交");
              return;
            }
            submit.mutate();
          }}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1C1C1E] py-3.5 text-[15px] font-semibold text-white shadow-[0_8px_20px_rgba(0,0,0,0.20)] active:scale-[0.98] disabled:opacity-40"
        >
          <MessageCircle size={17} aria-hidden /> 提交反馈
        </button>
      </section>

      {received.length > 0 && (
        <section aria-label="收到的反馈" className="mt-6">
          <h2 className="text-[19px] font-bold">收到的反馈</h2>
          <div className="mt-3 overflow-hidden rounded-[24px] bg-[#F5F5F7]">
            {received.map((item, i) => (
              <div
                key={item.id}
                className={`px-5 py-3.5 ${
                  i < received.length - 1
                    ? "border-b border-black/[0.05]"
                    : ""
                }`}
              >
                <p className="text-[15px] leading-relaxed">{item.content}</p>
                <p className="mt-1 text-[13px] tabular-nums text-[#AEAEB2]">
                  {item.author_name || "家人"} ·{" "}
                  {new Date(item.created_at).toLocaleDateString("zh-CN")}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------------- 厨房管理 ---------------- */

function KitchenView({
  categories,
  dishes,
  onPickCategory,
  invalidate,
  showError,
  setNotice,
}: {
  categories: Category[];
  dishes: Dish[];
  onPickCategory: (dimension: VisibleDimension, name: string) => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
}) {
  const queryClient = useQueryClient();
  const ingredientsQuery = useQuery({
    queryKey: ["kitchen-ingredients"],
    queryFn: () => api.list_kitchen_ingredients({}),
  });
  const ingredients = ingredientsQuery.data?.ingredients ?? [];
  const [newIngredient, setNewIngredient] = useState("");
  const [ingredientError, setIngredientError] = useState("");

  const refreshIngredients = () =>
    void queryClient.invalidateQueries({ queryKey: ["kitchen-ingredients"] });
  const addIngredient = useMutation({
    mutationFn: (name: string) => api.add_kitchen_ingredient({ name }),
    onSuccess: () => {
      refreshIngredients();
      setNewIngredient("");
      setIngredientError("");
      setNotice("食材已添加，冰箱推荐里能点选了");
    },
    onError: (e) =>
      setIngredientError(e instanceof Error ? e.message : "添加失败，请重试"),
  });
  const deleteIngredient = useMutation({
    mutationFn: (id: number) => api.delete_kitchen_ingredient({ id }),
    onSuccess: refreshIngredients,
    onError: showError,
  });

  return (
    <div className="pb-4">
      <p className="-mt-1 text-sm text-[#8E8E93]">分类和常用食材都在这里管</p>

      <section aria-label="食材管理" className="mt-5">
        <h2 className="text-[19px] font-bold">常用食材</h2>
        <p className="mt-1 text-sm text-[#8E8E93]">
          冰箱推荐里点选的就是这些，点 × 删掉
        </p>
        <div className="mt-3 rounded-[24px] bg-[#F5F5F7] px-4 py-4">
          {ingredientsQuery.isPending ? (
            <p className="py-4 text-center text-sm text-[#8E8E93]">正在加载…</p>
          ) : ingredients.length === 0 ? (
            <p className="py-2 text-center text-sm text-[#8E8E93]">
              还没有常用食材，在下面添加
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {ingredients.map((ing) => (
                <span
                  key={ing.id}
                  className="flex items-center gap-1 rounded-full bg-white py-1.5 pl-3.5 pr-1.5 text-[14px] font-medium"
                >
                  {ing.name}
                  <button
                    type="button"
                    aria-label={`删除食材${ing.name}`}
                    disabled={deleteIngredient.isPending}
                    onClick={() => deleteIngredient.mutate(ing.id)}
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F5F5F7] text-[#8E8E93] active:scale-90 disabled:opacity-40"
                  >
                    <X size={13} aria-hidden />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="mt-4 flex items-center gap-2 rounded-full bg-white p-1.5 pl-4">
            <input
              {...FIELDS.add_kitchen_ingredient.name}
              aria-label="新增常用食材名称"
              value={newIngredient}
              onChange={(e) => setNewIngredient(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  newIngredient.trim()
                ) {
                  addIngredient.mutate(newIngredient.trim());
                }
              }}
              placeholder="加一样常用食材，比如：排骨"
              className="h-10 min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-[#AEAEB2]"
            />
            <button
              type="button"
              aria-label="添加常用食材"
              disabled={!newIngredient.trim() || addIngredient.isPending}
              onClick={() => addIngredient.mutate(newIngredient.trim())}
              className="flex shrink-0 items-center gap-1 rounded-full bg-[#1C1C1E] px-4 py-2.5 text-sm font-semibold text-white active:scale-95 disabled:opacity-40"
            >
              <Plus size={15} strokeWidth={2.4} aria-hidden /> 添加食材
            </button>
          </div>
          {ingredientError && (
            <p role="alert" className="mt-2 px-1 text-sm text-[#C0392B]">
              {ingredientError}
            </p>
          )}
        </div>
      </section>

      <section aria-label="分类管理" className="mt-6">
        <h2 className="text-[19px] font-bold">分类管理</h2>
        <p className="mt-1 text-sm text-[#8E8E93]">
          餐次、类型、主食材，点名称改名
        </p>
        <CategoriesView
          categories={categories}
          dishes={dishes}
          onPick={onPickCategory}
          invalidate={invalidate}
          showError={showError}
          setNotice={setNotice}
          embedded
        />
      </section>
    </div>
  );
}

/* ---------------- 一周菜单 / 买菜清单 / 熟练度 / 月报 ---------------- */

function mondayOfDate(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const offset = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - offset);
  return x;
}

function addDaysToStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}

const WEEKDAY_LABEL = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

function WeekPlanView({
  dishes,
  menuId,
  onOpenDish,
  showError,
  setNotice,
}: {
  dishes: Dish[];
  menuId: number | null;
  onOpenDish: (id: number) => void;
  showError: (e: unknown) => void;
  setNotice: (text: string) => void;
}) {
  const queryClient = useQueryClient();
  const [weekOffset, setWeekOffset] = useState(0);
  const monday = useMemo(() => {
    const m = mondayOfDate(new Date());
    m.setDate(m.getDate() + weekOffset * 7);
    return localDateStr(m);
  }, [weekOffset]);
  const todayStr = localDateStr(new Date());
  const [pickTarget, setPickTarget] = useState<{
    date: string;
    meal: "午餐" | "晚餐";
  } | null>(null);
  const [filling, setFilling] = useState(false);

  const planQuery = useQuery({
    queryKey: ["week-plan", menuId, monday],
    queryFn: () =>
      api.get_week_plan({
        start_date: monday,
        ...(menuId != null ? { menu_id: menuId } : {}),
      }),
  });
  const slots = planQuery.data?.slots ?? [];
  const dishById = useMemo(
    () => new Map(dishes.map((d) => [d.id, d])),
    [dishes],
  );
  const slotDish = (date: string, meal: string): Dish | null => {
    const slot = slots.find((s) => s.plan_date === date && s.meal === meal);
    return slot ? (dishById.get(slot.dish_id) ?? null) : null;
  };
  const plannedCount = slots.filter((s) => dishById.has(s.dish_id)).length;

  const setSlot = useMutation({
    mutationFn: (args: {
      plan_date: string;
      meal: "午餐" | "晚餐";
      dish_id: number | null;
    }) =>
      api.set_week_plan({
        ...args,
        ...(menuId != null ? { menu_id: menuId } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["week-plan"] });
    },
    onError: showError,
  });

  const randomDishFor = (meal: string, usedIds: Set<number>): Dish | null => {
    if (dishes.length === 0) return null;
    const suited = dishes.filter((d) => d.meals.includes(meal));
    const pool = suited.length > 0 ? suited : dishes;
    const fresh = pool.filter((d) => !usedIds.has(d.id));
    const from = fresh.length > 0 ? fresh : pool;
    return from[Math.floor(Math.random() * from.length)] ?? null;
  };

  const fillEmpty = async () => {
    if (dishes.length === 0) {
      setNotice("菜单还是空的，先添加几道菜再排");
      return;
    }
    setFilling(true);
    try {
      const used = new Set(slots.map((s) => s.dish_id));
      let filled = 0;
      for (let i = 0; i < 7; i++) {
        const date = addDaysToStr(monday, i);
        for (const meal of ["午餐", "晚餐"] as const) {
          if (slotDish(date, meal)) continue;
          const dish = randomDishFor(meal, used);
          if (!dish) continue;
          used.add(dish.id);
          await api.set_week_plan({
            plan_date: date,
            meal,
            dish_id: dish.id,
            ...(menuId != null ? { menu_id: menuId } : {}),
          });
          filled++;
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["week-plan"] });
      setNotice(filled > 0 ? `抽满了 ${filled} 个空位` : "这周已经排满啦");
    } catch (e) {
      showError(e);
    } finally {
      setFilling(false);
    }
  };

  const mondayDate = new Date(`${monday}T00:00:00`);
  const sundayDate = new Date(`${addDaysToStr(monday, 6)}T00:00:00`);
  const rangeLabel = `${mondayDate.getMonth() + 1}月${mondayDate.getDate()}日 – ${sundayDate.getMonth() + 1}月${sundayDate.getDate()}日`;

  return (
    <div className="mt-2">
      <div className="flex items-center justify-between">
        <p className="text-sm tabular-nums text-[#8E8E93]">
          {rangeLabel} · 已排 {plannedCount}/14 餐
        </p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="上一周"
            onClick={() => setWeekOffset((v) => v - 1)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7]"
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button
            type="button"
            aria-label="回到本周"
            onClick={() => setWeekOffset(0)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              weekOffset === 0 ? "bg-[#1C1C1E] text-white" : "bg-[#F5F5F7]"
            }`}
          >
            本周
          </button>
          <button
            type="button"
            aria-label="下一周"
            onClick={() => setWeekOffset((v) => v + 1)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7]"
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      </div>

      <button
        type="button"
        aria-label="抽满空位"
        disabled={filling}
        onClick={() => void fillEmpty()}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[#1C1C1E] py-3 text-[15px] font-semibold text-white active:scale-[0.99] disabled:opacity-40"
      >
        <Shuffle size={16} aria-hidden />
        {filling ? "正在抽…" : "抽满空位"}
      </button>
      <p className="mt-2 text-center text-[13px] text-[#AEAEB2]">
        点任意一餐选菜，也可以随机抽一道
      </p>

      <div className="mt-4 flex flex-col gap-3">
        {WEEKDAY_LABEL.map((label, i) => {
          const date = addDaysToStr(monday, i);
          const d = new Date(`${date}T00:00:00`);
          const isToday = date === todayStr;
          return (
            <section
              key={date}
              aria-label={`${label}的菜单`}
              className={`rounded-[24px] border bg-white/80 px-4 py-3.5 backdrop-blur-xl ${
                isToday
                  ? "border-[#1C1C1E]/20 shadow-[0_10px_32px_rgba(0,0,0,0.06)]"
                  : "border-black/[0.03]"
              }`}
            >
              <div className="flex items-baseline gap-2">
                <h2 className="text-[15px] font-semibold">{label}</h2>
                <span className="text-[13px] tabular-nums text-[#8E8E93]">
                  {d.getMonth() + 1}月{d.getDate()}日
                </span>
                {isToday && (
                  <span className="rounded-full bg-[#1C1C1E] px-2 py-0.5 text-[11px] font-medium text-white">
                    今天
                  </span>
                )}
              </div>
              <div className="mt-2.5 flex flex-col gap-2">
                {(["午餐", "晚餐"] as const).map((meal) => {
                  const dish = slotDish(date, meal);
                  return (
                    <div key={meal} className="flex items-center gap-3">
                      <span className="w-9 shrink-0 text-[13px] font-medium text-[#8E8E93]">
                        {meal}
                      </span>
                      {dish ? (
                        <>
                          <button
                            type="button"
                            aria-label={`查看${label}${meal}的${dish.name}`}
                            onClick={() => onOpenDish(dish.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl bg-[#F5F5F7] px-3 py-2 text-left active:scale-[0.99]"
                          >
                            <CoverThumb dish={dish} size={40} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[15px] font-medium">
                                {dish.name}
                              </span>
                              <span className="block truncate text-[12px] text-[#8E8E93]">
                                {[dish.type, dish.main_ingredient]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`换掉${label}${meal}`}
                            onClick={() => setPickTarget({ date, meal })}
                            className="shrink-0 rounded-full bg-[#F5F5F7] px-3 py-2 text-[13px] font-medium"
                          >
                            换
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          aria-label={`给${label}${meal}选菜`}
                          onClick={() => setPickTarget({ date, meal })}
                          className="flex flex-1 items-center gap-2 rounded-2xl border border-dashed border-black/10 px-3 py-3 text-left text-[14px] text-[#AEAEB2] active:scale-[0.99]"
                        >
                          <Plus size={15} aria-hidden />
                          还没排，点一下选菜
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {pickTarget && (
        <WeekPickSheet
          dishes={dishes}
          meal={pickTarget.meal}
          currentDishId={slotDish(pickTarget.date, pickTarget.meal)?.id ?? null}
          onClose={() => setPickTarget(null)}
          onPick={(dishId) => {
            setSlot.mutate({
              plan_date: pickTarget.date,
              meal: pickTarget.meal,
              dish_id: dishId,
            });
            setPickTarget(null);
          }}
          onRandom={() => {
            const used = new Set(slots.map((s) => s.dish_id));
            const dish = randomDishFor(pickTarget.meal, used);
            if (dish) {
              setSlot.mutate({
                plan_date: pickTarget.date,
                meal: pickTarget.meal,
                dish_id: dish.id,
              });
              setNotice(`抽中了「${dish.name}」`);
            }
            setPickTarget(null);
          }}
        />
      )}
    </div>
  );
}

function WeekPickSheet({
  dishes,
  meal,
  currentDishId,
  onClose,
  onPick,
  onRandom,
}: {
  dishes: Dish[];
  meal: "午餐" | "晚餐";
  currentDishId: number | null;
  onClose: () => void;
  onPick: (dishId: number | null) => void;
  onRandom: () => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim();
  const list = dishes.filter(
    (d) =>
      !q ||
      d.name.includes(q) ||
      (d.main_ingredient ?? "").includes(q) ||
      (d.type ?? "").includes(q),
  );
  const suited = list.filter((d) => d.meals.includes(meal));
  const others = list.filter((d) => !d.meals.includes(meal));
  const ordered = [...suited, ...others];

  return (
    <div
      className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[2px]"
      role="dialog"
      aria-label={`选一道菜当${meal}`}
      onClick={onClose}
    >
      <div
        className="sheet-up flex max-h-[86dvh] w-full max-w-xl flex-col rounded-t-[28px] bg-white px-5 pb-safe pt-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-black/15" />
        <div className="mt-4 flex items-start justify-between gap-3">
          <h2 className="text-[20px] font-bold tracking-tight">
            选一道菜当{meal}
          </h2>
          <button
            type="button"
            aria-label="关闭选菜"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F5F5F7]"
          >
            <X size={17} aria-hidden />
          </button>
        </div>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            aria-label="随机抽一道"
            onClick={onRandom}
            className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#1C1C1E] py-2.5 text-sm font-semibold text-white active:scale-[0.99]"
          >
            <Shuffle size={15} aria-hidden /> 随机抽一道
          </button>
          {currentDishId != null && (
            <button
              type="button"
              aria-label="清空这一餐"
              onClick={() => onPick(null)}
              className="rounded-full bg-[#F5F5F7] px-4 py-2.5 text-sm font-medium"
            >
              清空这一餐
            </button>
          )}
        </div>
        <label className="mt-3 flex items-center gap-2 rounded-full bg-[#F5F5F7] px-4 py-2.5">
          <Search size={16} aria-hidden className="shrink-0 text-[#AEAEB2]" />
          <input
            aria-label="搜索要排的菜"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索菜名或食材"
            className="min-w-0 flex-1 bg-transparent text-[15px]"
          />
        </label>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pb-4">
          {ordered.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#8E8E93]">
              {dishes.length === 0
                ? "菜单还是空的，先添加几道菜"
                : "没找到这道菜，换个词试试"}
            </p>
          ) : (
            ordered.map((dish) => (
              <button
                key={dish.id}
                type="button"
                aria-label={`排${dish.name}`}
                onClick={() => onPick(dish.id)}
                className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left active:bg-black/[0.03]"
              >
                <CoverThumb dish={dish} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">
                    {dish.name}
                  </span>
                  <span className="block truncate text-[12px] text-[#8E8E93]">
                    {[...dish.meals, dish.type, dish.main_ingredient]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {dish.id === currentDishId && (
                  <Check size={17} aria-hidden className="shrink-0" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function ShoppingView({
  menuId,
  showError,
  setNotice,
}: {
  menuId: number | null;
  showError: (e: unknown) => void;
  setNotice: (text: string) => void;
}) {
  const queryClient = useQueryClient();
  const [weekOffset, setWeekOffset] = useState(0);
  const monday = useMemo(() => {
    const m = mondayOfDate(new Date());
    m.setDate(m.getDate() + weekOffset * 7);
    return localDateStr(m);
  }, [weekOffset]);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState("");

  const listQuery = useQuery({
    queryKey: ["shopping", menuId],
    queryFn: () =>
      api.list_shopping(menuId != null ? { menu_id: menuId } : {}),
  });
  const items = listQuery.data?.items ?? [];
  const checkedCount = items.filter((i) => i.checked).length;

  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: ["shopping"] });

  const generate = useMutation({
    mutationFn: () =>
      api.generate_shopping({
        start_date: monday,
        ...(menuId != null ? { menu_id: menuId } : {}),
      }),
    onSuccess: (data) => {
      invalidate();
      setNotice(
        data.dish_count > 0
          ? `按这周 ${data.dish_count} 道菜合并好了`
          : "这周还没排菜，先去一周菜单排几道",
      );
    },
    onError: showError,
  });
  const addItem = useMutation({
    mutationFn: (name: string) =>
      api.add_shopping_item({
        name,
        ...(menuId != null ? { menu_id: menuId } : {}),
      }),
    onSuccess: () => {
      setDraft("");
      invalidate();
    },
    onError: showError,
  });
  const toggleItem = useMutation({
    mutationFn: (item: ShoppingItem) =>
      api.update_shopping_item({ id: item.id, checked: !item.checked }),
    onSuccess: invalidate,
    onError: showError,
  });
  const deleteItem = useMutation({
    mutationFn: (id: number) => api.delete_shopping_item({ id }),
    onSuccess: invalidate,
    onError: showError,
  });
  const clearChecked = useMutation({
    mutationFn: () =>
      api.clear_checked_shopping(menuId != null ? { menu_id: menuId } : {}),
    onSuccess: () => {
      invalidate();
      setNotice("买好的已经清掉啦");
    },
    onError: showError,
  });

  const mondayDate = new Date(`${monday}T00:00:00`);
  const weekLabel =
    weekOffset === 0
      ? "本周"
      : `${mondayDate.getMonth() + 1}月${mondayDate.getDate()}日那周`;

  return (
    <div className="mt-2">
      <p className="text-sm tabular-nums text-[#8E8E93]">
        {items.length > 0
          ? `共 ${items.length} 样 · 已买 ${checkedCount} 样`
          : "按一周菜单把食材合并成一张清单"}
      </p>

      <div className="mt-4 rounded-[24px] border border-black/[0.03] bg-white/80 px-4 py-4 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[15px] font-medium">按菜单生成</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="上一周菜单"
              onClick={() => setWeekOffset((v) => v - 1)}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7]"
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <span className="min-w-16 text-center text-sm font-medium">
              {weekLabel}
            </span>
            <button
              type="button"
              aria-label="下一周菜单"
              onClick={() => setWeekOffset((v) => v + 1)}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7]"
            >
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        </div>
        <button
          type="button"
          aria-label="按这周菜单生成买菜清单"
          disabled={generate.isPending}
          onClick={() => generate.mutate()}
          className="mt-3 w-full rounded-full bg-[#1C1C1E] py-3 text-[15px] font-semibold text-white active:scale-[0.99] disabled:opacity-40"
        >
          {generate.isPending ? "正在合并…" : "按这周菜单生成"}
        </button>
        <p className="mt-2 text-[13px] text-[#AEAEB2]">
          同名食材自动合并；已勾选和手动加的不会被冲掉
        </p>
      </div>

      <form
        className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) {
            setDraftError("先写一样要买的东西");
            return;
          }
          setDraftError("");
          addItem.mutate(draft.trim());
        }}
      >
        <div className="flex gap-2">
          <label className="flex min-w-0 flex-1 items-center rounded-full bg-[#F5F5F7] px-4 py-2.5">
            <input
              {...FIELDS.add_shopping_item.name}
              aria-label="手动添加要买的东西"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="手动加一样，比如：鸡蛋"
              className="min-w-0 flex-1 bg-transparent text-[15px]"
            />
          </label>
          <button
            type="submit"
            aria-label="添加这一样"
            disabled={addItem.isPending}
            className="shrink-0 rounded-full bg-[#1C1C1E] px-5 py-2.5 text-sm font-semibold text-white active:scale-[0.99] disabled:opacity-40"
          >
            添加
          </button>
        </div>
        {draftError && (
          <p className="mt-1.5 px-2 text-[13px] text-[#C0392B]">{draftError}</p>
        )}
      </form>

      {listQuery.isLoading ? (
        <p className="py-16 text-center text-sm text-[#8E8E93]">正在打开清单…</p>
      ) : items.length === 0 ? (
        <div className="py-16 text-center">
          <ShoppingBasket
            size={36}
            strokeWidth={1.4}
            aria-hidden
            className="mx-auto text-[#C7C7CC]"
          />
          <p className="mt-3 text-sm text-[#8E8E93]">
            清单是空的
            <br />
            排好一周菜单，点上面生成
          </p>
        </div>
      ) : (
        <>
          <div className="mt-4 overflow-hidden rounded-[24px] border border-black/[0.03] bg-white/80 px-2 py-1 backdrop-blur-xl">
            {items.map((item, i) => (
              <div
                key={item.id}
                className={`flex items-center gap-2 px-2 py-1 ${
                  i < items.length - 1 ? "border-b border-black/[0.05]" : ""
                }`}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={item.checked}
                  aria-label={`${item.checked ? "取消已买" : "标记已买"}：${item.name}`}
                  onClick={() => toggleItem.mutate(item)}
                  className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left"
                >
                  <span
                    aria-hidden
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                      item.checked
                        ? "border-[#1C1C1E] bg-[#1C1C1E] text-white"
                        : "border-black/15 text-transparent"
                    }`}
                  >
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-[15px] font-medium ${
                        item.checked ? "text-[#AEAEB2] line-through" : ""
                      }`}
                    >
                      {item.name}
                    </span>
                    {item.source && (
                      <span className="block truncate text-[12px] text-[#AEAEB2]">
                        用在：{item.source}
                      </span>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`删掉${item.name}`}
                  onClick={() => deleteItem.mutate(item.id)}
                  className="shrink-0 rounded-full p-2 text-[#C7C7CC] active:bg-black/[0.03]"
                >
                  <Trash2 size={15} aria-hidden />
                </button>
              </div>
            ))}
          </div>
          {checkedCount > 0 && (
            <button
              type="button"
              aria-label="清除已买的"
              disabled={clearChecked.isPending}
              onClick={() => clearChecked.mutate()}
              className="mt-3 w-full rounded-full bg-[#F5F5F7] py-3 text-sm font-medium active:scale-[0.99] disabled:opacity-40"
            >
              清除已买的（{checkedCount} 样）
            </button>
          )}
        </>
      )}
    </div>
  );
}

type MasteryTier = {
  key: "locked" | "unlocked" | "skilled" | "signature";
  label: string;
  border: string;
  badgeBg: string;
  badgeText: string;
};

function masteryTier(doneCount: number): MasteryTier {
  if (doneCount >= 10)
    return {
      key: "signature",
      label: "拿手菜",
      border: "#C9A86A",
      badgeBg: "#F7EFE0",
      badgeText: "#8A6D2F",
    };
  if (doneCount >= 3)
    return {
      key: "skilled",
      label: "熟练",
      border: "#B8BCC4",
      badgeBg: "#EDEEF1",
      badgeText: "#5A5E66",
    };
  if (doneCount >= 1)
    return {
      key: "unlocked",
      label: "已解锁",
      border: "#D8D8DE",
      badgeBg: "#F5F5F7",
      badgeText: "#8E8E93",
    };
  return {
    key: "locked",
    label: "未解锁",
    border: "rgba(0,0,0,0.06)",
    badgeBg: "#F5F5F7",
    badgeText: "#AEAEB2",
  };
}

function MasteryView({
  dishes,
  onOpenDish,
}: {
  dishes: Dish[];
  onOpenDish: (id: number) => void;
}) {
  const [filter, setFilter] = useState<MasteryTier["key"] | "all">("all");
  const sorted = useMemo(
    () =>
      [...dishes].sort(
        (a, b) => b.done_count - a.done_count || a.name.localeCompare(b.name),
      ),
    [dishes],
  );
  const countOf = (key: MasteryTier["key"]) =>
    dishes.filter((d) => masteryTier(d.done_count).key === key).length;
  const visible =
    filter === "all"
      ? sorted
      : sorted.filter((d) => masteryTier(d.done_count).key === filter);

  const chips: { key: MasteryTier["key"] | "all"; label: string }[] = [
    { key: "all", label: `全部 ${dishes.length}` },
    { key: "signature", label: `拿手菜 ${countOf("signature")}` },
    { key: "skilled", label: `熟练 ${countOf("skilled")}` },
    { key: "unlocked", label: `已解锁 ${countOf("unlocked")}` },
    { key: "locked", label: `未解锁 ${countOf("locked")}` },
  ];

  return (
    <div className="mt-2">
      <p className="text-sm text-[#8E8E93]">
        做 1 次解锁 · 3 次熟练 · 10 次成为拿手菜，边框从灰到银到金
      </p>
      <div
        className="no-scrollbar -mx-5 mt-4 flex gap-1.5 overflow-x-auto px-5"
        role="group"
        aria-label="按熟练度筛选"
      >
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            aria-pressed={filter === chip.key}
            aria-label={`只看${chip.label}`}
            onClick={() => setFilter(chip.key)}
            className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[15px] tabular-nums transition ${
              filter === chip.key
                ? "bg-[#1C1C1E] font-medium text-white"
                : "bg-[#F5F5F7] text-[#3A3A3C]"
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="py-16 text-center text-sm text-[#8E8E93]">
          {dishes.length === 0
            ? "菜单还是空的，先添加几道菜"
            : "这个等级还没有菜，做几次就有了"}
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-3">
          {visible.map((dish) => {
            const tier = masteryTier(dish.done_count);
            const nextAt =
              dish.done_count >= 10
                ? null
                : dish.done_count >= 3
                  ? 10
                  : dish.done_count >= 1
                    ? 3
                    : 1;
            const prevAt =
              dish.done_count >= 10 ? 10 : dish.done_count >= 3 ? 3 : dish.done_count >= 1 ? 1 : 0;
            const progress =
              nextAt == null
                ? 100
                : Math.round(
                    ((dish.done_count - prevAt) / (nextAt - prevAt)) * 100,
                  );
            return (
              <button
                key={dish.id}
                type="button"
                aria-label={`查看${dish.name}，${tier.label}，做过 ${dish.done_count} 次`}
                onClick={() => onOpenDish(dish.id)}
                className="rounded-[24px] bg-white/85 p-3 text-left backdrop-blur-xl active:scale-[0.99]"
                style={{
                  border: `${tier.key === "signature" ? 2 : 1.5}px solid ${tier.border}`,
                  boxShadow:
                    tier.key === "signature"
                      ? "0 10px 28px rgba(201,168,106,0.25)"
                      : "0 6px 20px rgba(0,0,0,0.04)",
                }}
              >
                <span className="relative block">
                  {dish.cover_url ? (
                    <img
                      src={dish.cover_url}
                      alt={`${dish.name}封面`}
                      loading="lazy"
                      decoding="async"
                      className="aspect-[4/3] w-full rounded-2xl object-cover"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="flex aspect-[4/3] w-full items-center justify-center rounded-2xl text-[28px] font-bold text-[#1C1C1E]/35"
                      style={{
                        background: `linear-gradient(135deg, ${pastelFor(dish.name)[0]}, ${pastelFor(dish.name)[1]})`,
                      }}
                    >
                      {dish.name.slice(0, 1)}
                    </span>
                  )}
                  <span
                    className="absolute left-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                    style={{ background: tier.badgeBg, color: tier.badgeText }}
                  >
                    {tier.label}
                  </span>
                </span>
                <span className="mt-2.5 block truncate text-[15px] font-semibold">
                  {dish.name}
                </span>
                <span className="mt-0.5 block text-[12px] tabular-nums text-[#8E8E93]">
                  做过 {dish.done_count} 次
                  {nextAt != null
                    ? ` · 再做 ${nextAt - dish.done_count} 次${
                        nextAt === 1
                          ? "解锁"
                          : nextAt === 3
                            ? "到熟练"
                            : "成拿手菜"
                      }`
                    : " · 已是拿手菜"}
                </span>
                <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#EDEDEF]">
                  <span
                    className="block h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.max(4, progress)}%`,
                      background: tier.border,
                    }}
                  />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MonthlyView({
  menuId,
  showError,
  setNotice,
}: {
  menuId: number | null;
  showError: (e: unknown) => void;
  setNotice: (text: string) => void;
}) {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(currentMonth);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const reportQuery = useQuery({
    queryKey: ["monthly", menuId, month],
    queryFn: () =>
      api.get_monthly_report({
        month,
        ...(menuId != null ? { menu_id: menuId } : {}),
      }),
  });
  const report = reportQuery.data ?? null;

  const shiftMonth = (delta: number) => {
    const [y = now.getFullYear(), m = 1] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
    );
  };
  const [monthYear = "", monthNum = ""] = month.split("-");
  const monthLabel = `${monthYear}年${Number(monthNum)}月`;

  useEffect(() => {
    if (!report) {
      setPosterUrl(null);
      return;
    }
    const canvas = drawMonthlyPoster(report, monthLabel);
    setPosterUrl(canvas.toDataURL("image/png"));
  }, [report, monthLabel]);

  const savePoster = () => {
    if (!report) return;
    const canvas = drawMonthlyPoster(report, monthLabel);
    canvas.toBlob((blob) => {
      if (!blob) {
        setNotice("海报生成失败，再试一次");
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `厨房月报-${month}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setNotice("海报已保存");
    }, "image/png");
  };

  const sharePoster = async () => {
    if (!report || sharing) return;
    setSharing(true);
    try {
      const canvas = drawMonthlyPoster(report, monthLabel);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("poster failed");
      const file = new File([blob], `厨房月报-${month}.png`, {
        type: "image/png",
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `${monthLabel}厨房月报` });
      } else {
        savePoster();
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      showError(e);
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="mt-2">
      <div className="flex items-center justify-between">
        <p className="text-sm tabular-nums text-[#8E8E93]">{monthLabel}的厨房成绩</p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="上个月"
            onClick={() => shiftMonth(-1)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7]"
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button
            type="button"
            aria-label="回到本月"
            onClick={() => setMonth(currentMonth)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              month === currentMonth
                ? "bg-[#1C1C1E] text-white"
                : "bg-[#F5F5F7]"
            }`}
          >
            本月
          </button>
          <button
            type="button"
            aria-label="下个月"
            disabled={month >= currentMonth}
            onClick={() => shiftMonth(1)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7] disabled:opacity-30"
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      </div>

      {reportQuery.isLoading || !report ? (
        <p className="py-16 text-center text-sm text-[#8E8E93]">正在算这个月的成绩…</p>
      ) : (
        <>
          <section
            aria-label="月报数字"
            className="mt-4 grid grid-cols-4 overflow-hidden rounded-[24px] border border-black/[0.03] bg-white/80 shadow-[0_10px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl"
          >
            {[
              { label: "做了几顿", value: report.cooks },
              { label: "开火天数", value: report.fire_days },
              { label: "新学几道", value: report.new_dishes.length },
              {
                label: "徽章",
                value: `${report.badges_unlocked}/${report.badges_total}`,
              },
            ].map((s, i) => (
              <div
                key={s.label}
                className={`flex flex-col items-center gap-1 py-4 ${
                  i > 0 ? "border-l border-black/[0.03]" : ""
                }`}
              >
                <span className="text-[24px] font-bold leading-none tabular-nums">
                  {s.value}
                </span>
                <span className="text-xs text-[#8E8E93]">{s.label}</span>
              </div>
            ))}
          </section>

          <div className="mt-3 rounded-[24px] border border-black/[0.03] bg-white/80 px-5 py-4 backdrop-blur-xl">
            <p className="text-[15px] font-medium">
              Lv{report.level} {report.level_title}
              <span className="ml-2 text-[13px] tabular-nums text-[#8E8E93]">
                累计经验 {report.exp}
              </span>
            </p>
            {report.cooks === 0 ? (
              <p className="mt-2 text-sm leading-relaxed text-[#8E8E93]">
                这个月还没开火记录。做一道菜记一次，月报就亮起来了。
              </p>
            ) : (
              <>
                {report.top_dishes.length > 0 && (
                  <div className="mt-3 border-t border-black/[0.05] pt-3">
                    <h2 className="text-[13px] font-medium text-[#8E8E93]">
                      最常做
                    </h2>
                    <ul className="mt-1.5">
                      {report.top_dishes.map((d) => (
                        <li
                          key={d.name}
                          className="flex items-baseline justify-between py-1 text-[15px]"
                        >
                          <span className="min-w-0 truncate">{d.name}</span>
                          <span className="shrink-0 tabular-nums text-[#8E8E93]">
                            {d.count} 次
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {report.new_dishes.length > 0 && (
                  <div className="mt-3 border-t border-black/[0.05] pt-3">
                    <h2 className="text-[13px] font-medium text-[#8E8E93]">
                      这个月新学的
                    </h2>
                    <p className="mt-1.5 text-[15px] leading-relaxed">
                      {report.new_dishes.join("、")}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          <h2 className="mt-6 px-1 text-[15px] font-semibold">分享海报</h2>
          {posterUrl && (
            <img
              src={posterUrl}
              alt={`${monthLabel}厨房月报海报预览`}
              className="mt-3 w-full rounded-[24px] border border-black/[0.03] shadow-[0_10px_32px_rgba(0,0,0,0.06)]"
            />
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              aria-label="保存海报图片"
              onClick={savePoster}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#1C1C1E] py-3 text-[15px] font-semibold text-white active:scale-[0.99]"
            >
              <Download size={16} aria-hidden /> 保存海报
            </button>
            <button
              type="button"
              aria-label="分享海报"
              disabled={sharing}
              onClick={() => void sharePoster()}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#F5F5F7] py-3 text-[15px] font-semibold active:scale-[0.99] disabled:opacity-40"
            >
              <Sparkles size={16} aria-hidden /> 分享
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// 月报海报：1080×1440，极光底 + 大数字，canvas 现画现存
function drawMonthlyPoster(
  report: MonthlyReport,
  monthLabel: string,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const font = (weight: number, size: number) =>
    `${weight} ${size}px -apple-system, "PingFang SC", "Hiragino Sans GB", sans-serif`;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, 1080, 1440);
  const blob = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  blob(180, 120, 620, "rgba(167,232,211,0.75)");
  blob(940, 260, 640, "rgba(205,190,248,0.75)");
  blob(540, 1380, 720, "rgba(252,205,222,0.8)");
  blob(980, 1180, 520, "rgba(253,230,190,0.8)");

  ctx.fillStyle = "#8E8E93";
  ctx.font = font(500, 34);
  ctx.textAlign = "center";
  ctx.fillText("我的厨房月报", 540, 170);
  ctx.fillStyle = "#1C1C1E";
  ctx.font = font(700, 84);
  ctx.fillText(monthLabel, 540, 272);
  ctx.fillStyle = "#8E8E93";
  ctx.font = font(500, 36);
  ctx.fillText(
    `Lv${report.level} · ${report.level_title} · 经验 ${report.exp}`,
    540,
    340,
  );

  const stats: [string, string][] = [
    [`${report.cooks}`, "做了几顿"],
    [`${report.fire_days}`, "开火天数"],
    [`${report.new_dishes.length}`, "新学几道"],
    [`${report.badges_unlocked}/${report.badges_total}`, "成就徽章"],
  ];
  stats.forEach(([value, label], i) => {
    const x = 180 + (i % 2) * 720;
    const y = 560 + Math.floor(i / 2) * 300;
    ctx.fillStyle = "#1C1C1E";
    ctx.font = font(700, 120);
    ctx.fillText(value, x, y);
    ctx.fillStyle = "#8E8E93";
    ctx.font = font(500, 36);
    ctx.fillText(label, x, y + 62);
  });

  let y = 1180;
  const top = report.top_dishes[0];
  if (top) {
    ctx.fillStyle = "#1C1C1E";
    ctx.font = font(600, 44);
    const text = `最常做：${top.name}（${top.count} 次）`;
    ctx.fillText(
      text.length > 22 ? `${text.slice(0, 22)}…` : text,
      540,
      y,
    );
    y += 76;
  }
  if (report.new_dishes.length > 0) {
    ctx.fillStyle = "#636366";
    ctx.font = font(500, 38);
    const text = `新学：${report.new_dishes.join("、")}`;
    ctx.fillText(
      text.length > 24 ? `${text.slice(0, 24)}…` : text,
      540,
      y,
    );
  }

  ctx.fillStyle = "#AEAEB2";
  ctx.font = font(500, 30);
  ctx.fillText("M E N U · 我的菜单", 540, 1360);
  return canvas;
}

/* ---------------- 回顾：等级 / 开火日历 / 徽章 ---------------- */

function ReviewView({
  dishes,
  review,
  loading,
  onRecordPick,
  onOpenDish,
  onAddDish,
  invalidate,
  showError,
  setNotice,
}: {
  dishes: Dish[];
  review: Review | null;
  loading: boolean;
  onRecordPick: () => void;
  onOpenDish: (id: number) => void;
  onAddDish: () => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
}) {
  const now = new Date();
  const [monthCursor, setMonthCursor] = useState(
    () => new Date(now.getFullYear(), now.getMonth(), 1),
  );
  const [confirmDeleteLog, setConfirmDeleteLog] = useState<number | null>(null);
  const deleteLog = useMutation({
    mutationFn: (id: number) => api.delete_cook_log({ id }),
    onSuccess: () => {
      setConfirmDeleteLog(null);
      setNotice("已删掉这条记录，经验跟着回退了");
      invalidate();
    },
    onError: showError,
  });

  if (loading || !review) {
    return <p className="py-16 text-center text-sm text-[#8E8E93]">正在打开回顾…</p>;
  }

  const favoriteCount = dishes.filter((d) => d.status === "favorite").length;
  const weeks = streakWeeks(review.calendar);
  const progressPct = review.next_level_exp
    ? Math.min(
        100,
        Math.max(
          2,
          ((review.exp - review.level_exp) /
            (review.next_level_exp - review.level_exp)) *
            100,
        ),
      )
    : 100;

  // 月历：周一开头，做了的日子黑圈亮起来
  const countByDate = new Map(review.calendar.map((c) => [c.date, c.count]));
  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const firstOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = localDateStr(now);
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth();
  const monthCooks = review.calendar
    .filter((c) => c.date.startsWith(`${year}-${String(month + 1).padStart(2, "0")}`))
    .reduce((sum, c) => sum + c.count, 0);

  return (
    <>
      {/* 等级卡 */}
      <section
        aria-label="厨艺等级"
        className="mt-5 rounded-[28px] border border-black/[0.03] bg-white/85 px-5 py-5 shadow-[0_10px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl"
      >
        <div className="flex items-center gap-4">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#F7EFE0] text-[19px] font-bold tabular-nums">
            Lv{review.level}
          </span>
          <span className="min-w-0">
            <span className="block text-[22px] font-bold leading-tight tracking-tight">
              {review.level_title}
            </span>
            <span className="mt-0.5 block text-sm tabular-nums text-[#8E8E93]">
              经验 {review.exp}
              {review.next_level_exp ? ` / ${review.next_level_exp}` : " · 已满级"}
            </span>
          </span>
        </div>
        <div
          className="mt-4 h-2.5 overflow-hidden rounded-full bg-[#EDEDEF]"
          role="progressbar"
          aria-label="升级进度"
          aria-valuenow={review.exp}
          aria-valuemax={review.next_level_exp ?? review.exp}
        >
          <div
            className="h-full rounded-full bg-[#1C1C1E] transition-all duration-700"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <p className="mt-2.5 text-[13px] tabular-nums text-[#8E8E93]">
          {review.next_level_exp
            ? `再做 ${review.new_dishes_to_next} 道新菜就升级啦（还差 ${review.exp_to_next} 经验）`
            : "家宴主理人，厨房就是你的主场"}
        </p>
      </section>

      {/* 三个大数字 */}
      <section
        aria-label="回顾统计"
        className="mt-3 grid grid-cols-3 overflow-hidden rounded-[24px] border border-black/[0.03] bg-white/80 shadow-[0_10px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl"
      >
        {[
          { value: `${favoriteCount}`, label: "收藏" },
          { value: `${review.distinct_dishes}`, label: "做过" },
          { value: `${weeks}周`, label: "连续开火" },
        ].map((s, i) => (
          <div
            key={s.label}
            className={`flex flex-col items-center gap-1 py-4 ${
              i > 0 ? "border-l border-black/[0.03]" : ""
            }`}
          >
            <span className="text-[26px] font-bold leading-none tabular-nums">
              {s.value}
            </span>
            <span className="text-xs text-[#8E8E93]">{s.label}</span>
          </div>
        ))}
      </section>

      <button
        type="button"
        aria-label="记一次做菜"
        onClick={dishes.length > 0 ? onRecordPick : onAddDish}
        className="mt-3 w-full rounded-full bg-[#1C1C1E] py-3.5 text-[16px] font-semibold text-white shadow-[0_8px_24px_rgba(0,0,0,0.16)] transition active:scale-[0.98]"
      >
        {dishes.length > 0 ? "记一次做菜" : "先添加一道菜"}
      </button>
      <p className="mt-2 text-center text-xs text-[#AEAEB2]">
        做一次 +10 经验 · 第一次做某道菜再 +20 · 传成品照 +5
      </p>

      {/* 开火日历 */}
      <section aria-label="开火日历" className="mt-7">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[17px] font-bold tracking-tight">开火日历</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="上个月"
              onClick={() => setMonthCursor(new Date(year, month - 1, 1))}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7]"
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <span className="min-w-[92px] text-center text-sm font-medium tabular-nums">
              {year}年{month + 1}月
            </span>
            <button
              type="button"
              aria-label="下个月"
              disabled={isCurrentMonth}
              onClick={() => setMonthCursor(new Date(year, month + 1, 1))}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F7] disabled:opacity-30"
            >
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        </div>
        <div className="mt-2 rounded-[28px] bg-[#F5F5F7] px-4 py-4">
          <div className="grid grid-cols-7 text-center text-[11px] text-[#AEAEB2]">
            {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
              <span key={d} className="py-1">
                {d}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: firstOffset }, (_, i) => (
              <span key={`blank-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const day = i + 1;
              const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const count = countByDate.get(dateStr) ?? 0;
              const isToday = dateStr === todayStr;
              return (
                <span
                  key={day}
                  aria-label={
                    count > 0
                      ? `${month + 1}月${day}日，做了 ${count} 次`
                      : `${month + 1}月${day}日`
                  }
                  className="flex flex-col items-center py-1"
                >
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-full text-[14px] tabular-nums ${
                      count > 0
                        ? "bg-[#1C1C1E] font-semibold text-white"
                        : isToday
                          ? "font-semibold text-[#1C1C1E] ring-1 ring-inset ring-[#1C1C1E]/30"
                          : "text-[#636366]"
                    }`}
                  >
                    {day}
                  </span>
                  <span
                    aria-hidden
                    className={`mt-0.5 h-1 w-1 rounded-full ${
                      count > 1 ? "bg-[#C9A86A]" : "bg-transparent"
                    }`}
                  />
                </span>
              );
            })}
          </div>
          <p className="mt-2 text-center text-xs tabular-nums text-[#8E8E93]">
            {monthCooks > 0
              ? `这个月开火 ${monthCooks} 次${weeks > 0 ? ` · 已连续 ${weeks} 周开火` : ""}`
              : "这个月还没开火，记一次就亮起来"}
          </p>
        </div>
      </section>

      {/* 成就徽章 */}
      <section aria-label="成就徽章" className="mt-7">
        <h2 className="px-1 text-[17px] font-bold tracking-tight">成就徽章</h2>
        <div className="mt-3 grid grid-cols-3 gap-y-5 rounded-[28px] bg-[#F5F5F7] px-3 py-5">
          {review.badges.map((badge) => {
            const secret = badge.hidden && !badge.unlocked;
            return (
              <div
                key={badge.key}
                className="flex flex-col items-center px-1 text-center"
                aria-label={
                  secret
                    ? "隐藏成就，还没解锁"
                    : `${badge.name}，${badge.desc}，${
                        badge.unlocked
                          ? "已解锁"
                          : `进度 ${badge.progress} / ${badge.goal}`
                      }`
                }
              >
                <span
                  aria-hidden
                  className={`flex h-14 w-14 items-center justify-center rounded-full text-[20px] font-bold ${
                    badge.unlocked
                      ? "bg-[#1C1C1E] text-white shadow-[0_8px_20px_rgba(0,0,0,0.18)]"
                      : "bg-white text-[#C7C7CC]"
                  }`}
                >
                  {secret ? "?" : badge.name.slice(0, 1)}
                </span>
                <span
                  className={`mt-2 text-[13px] font-medium leading-tight ${
                    badge.unlocked ? "" : "text-[#AEAEB2]"
                  }`}
                >
                  {secret ? "？？？" : badge.name}
                </span>
                <span className="mt-0.5 text-[11px] leading-tight tabular-nums text-[#AEAEB2]">
                  {secret
                    ? "隐藏成就"
                    : badge.unlocked
                      ? "已解锁"
                      : `${badge.progress} / ${badge.goal} · ${badge.desc}`}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 最近记录 */}
      <section aria-label="最近做菜记录" className="mt-7">
        <h2 className="px-1 text-[17px] font-bold tracking-tight">最近记录</h2>
        {review.recent_logs.length === 0 ? (
          <p className="mt-2 rounded-[28px] bg-[#F5F5F7] px-5 py-6 text-center text-sm text-[#8E8E93]">
            还没有记录。做一道菜，点上面「记一次做菜」，经验和日历马上亮起来。
          </p>
        ) : (
          <div className="mt-2 overflow-hidden rounded-[28px] bg-[#F5F5F7]">
            {review.recent_logs.map((log, i) => {
              const dateLabel = log.cooked_date
                ? `${Number(log.cooked_date.slice(5, 7))}月${Number(log.cooked_date.slice(8, 10))}日${
                    log.cooked_hour != null ? ` ${log.cooked_hour}点` : ""
                  }`
                : "以前做的";
              return (
                <div
                  key={log.id}
                  className={`flex items-center gap-3 px-4 py-3 ${
                    i < review.recent_logs.length - 1
                      ? "border-b border-black/[0.05]"
                      : ""
                  }`}
                >
                  {log.photo_url ? (
                    <img
                      src={log.photo_url}
                      alt={`${log.dish_name}成品照`}
                      loading="lazy"
                      decoding="async"
                      className="h-11 w-11 shrink-0 rounded-2xl object-cover"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white text-[15px] font-semibold text-[#1C1C1E]/50"
                    >
                      {log.dish_name.slice(0, 1)}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={log.dish_id == null}
                    aria-label={`查看${log.dish_name}`}
                    onClick={() => log.dish_id != null && onOpenDish(log.dish_id)}
                    className="min-w-0 flex-1 text-left disabled:opacity-100"
                  >
                    <span className="block truncate text-[15px] font-medium">
                      {log.dish_name}
                    </span>
                    <span className="mt-0.5 block text-xs tabular-nums text-[#8E8E93]">
                      {dateLabel}
                      {log.meal ? ` · ${log.meal}` : ""}
                      {log.from_draw ? " · 抽中的" : ""}
                      {log.photo_url ? " · 有成品照" : ""}
                    </span>
                  </button>
                  {confirmDeleteLog === log.id ? (
                    <span className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        aria-label={`确认删除${log.dish_name}这条记录`}
                        disabled={deleteLog.isPending}
                        onClick={() => deleteLog.mutate(log.id)}
                        className="rounded-full bg-[#1C1C1E] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                      >
                        删除
                      </button>
                      <button
                        type="button"
                        aria-label="取消删除记录"
                        onClick={() => setConfirmDeleteLog(null)}
                        className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-[#636366]"
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`删除${log.dish_name}这条记录`}
                      onClick={() => setConfirmDeleteLog(log.id)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#C7C7CC] active:bg-black/[0.04]"
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}

/* 记一次做菜弹层：日期/时间/餐次/成品照/抽中标记，经验先算给人看 */
function RecordSheet({
  dish,
  onClose,
  onRecorded,
  showError,
}: {
  dish: Dish;
  onClose: () => void;
  onRecorded: (result: RecordResult) => void;
  showError: (e: unknown) => void;
}) {
  const now = new Date();
  const [date, setDate] = useState(() => localDateStr(now));
  const [time, setTime] = useState(
    () =>
      `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
  );
  const [meal, setMeal] = useState<string>(() => {
    if (dish.meals.length === 1) return dish.meals[0] ?? "午餐";
    const h = now.getHours();
    return h < 10 ? "早餐" : h < 15 ? "午餐" : h < 21 ? "晚餐" : "加餐";
  });
  const [fromDraw, setFromDraw] = useState(() => isDrawnToday(dish.id));
  const [photo, setPhoto] = useState<{
    preview: string;
    data: { dataBase64: string; mimeType: string };
  } | null>(null);
  const [photoError, setPhotoError] = useState("");

  const expectedExp = 10 + (dish.done_count === 0 ? 20 : 0) + (photo ? 5 : 0);

  const record = useMutation({
    mutationFn: () =>
      api.record_cook({
        dish_id: dish.id,
        cooked_date: date,
        cooked_hour: Number(time.slice(0, 2)) || 0,
        meal,
        from_draw: fromDraw,
        ...(photo ? { photo: photo.data } : {}),
      }),
    onSuccess: onRecorded,
    onError: showError,
  });

  const onPhotoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPhotoError("");
    const readAsDataUrl = (blob: Blob) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(blob);
      });
    try {
      // 压成最长边 1600 的 JPEG：大图不超限，HEIC 也能转
      if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx2d = canvas.getContext("2d");
        if (ctx2d) {
          ctx2d.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, "image/jpeg", 0.85),
          );
          if (blob) {
            const preview = await readAsDataUrl(blob);
            const base64 = preview.split(",")[1] ?? "";
            bitmap.close();
            if (base64) {
              setPhoto({
                preview,
                data: { dataBase64: base64, mimeType: "image/jpeg" },
              });
              return;
            }
          }
        }
        bitmap.close();
      }
      throw new Error("decode failed");
    } catch {
      setPhotoError("这张图读不了，换一张 JPG / PNG 试试");
    }
  };

  return (
    <div
      className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[2px]"
      role="dialog"
      aria-label={`记录做过一次${dish.name}`}
      onClick={onClose}
    >
      <div
        className="sheet-up max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-[28px] bg-white px-5 pb-safe pt-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-black/15" />
        <div className="mt-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-[20px] font-bold tracking-tight">
              记一次 · {dish.name}
            </h2>
            <p className="mt-0.5 text-[13px] tabular-nums text-[#8E8E93]">
              {dish.done_count === 0
                ? "第一次做这道菜，经验翻倍"
                : `已做过 ${dish.done_count} 次`}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭记一次"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F5F5F7]"
          >
            <X size={17} aria-hidden />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <label className="rounded-2xl bg-[#F5F5F7] px-4 py-2.5">
            <span className="block text-[11px] text-[#AEAEB2]">哪天做的</span>
            <input
              type="date"
              aria-label="做菜日期"
              value={date}
              max={localDateStr(new Date())}
              onChange={(e) => setDate(e.target.value)}
              className="w-full bg-transparent text-[15px] font-medium tabular-nums"
            />
          </label>
          <label className="rounded-2xl bg-[#F5F5F7] px-4 py-2.5">
            <span className="block text-[11px] text-[#AEAEB2]">几点开火</span>
            <input
              type="time"
              aria-label="开火时间"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full bg-transparent text-[15px] font-medium tabular-nums"
            />
          </label>
        </div>

        <div
          className="mt-3 flex rounded-full bg-[#F5F5F7] p-1"
          role="tablist"
          aria-label="这一顿是"
        >
          {["早餐", "午餐", "晚餐", "加餐"].map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={meal === m}
              aria-label={`这一顿是${m}`}
              onClick={() => setMeal(m)}
              className={`flex-1 rounded-full py-2 text-sm transition ${
                meal === m
                  ? "bg-[#1C1C1E] font-semibold text-white"
                  : "text-[#636366]"
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        <div className="mt-3 flex items-center gap-3 rounded-[24px] bg-[#F5F5F7] px-4 py-3">
          {photo ? (
            <>
              <img
                src={photo.preview}
                alt="成品照预览"
                className="h-14 w-14 shrink-0 rounded-2xl object-cover"
              />
              <span className="min-w-0 flex-1 text-sm">
                成品照已选好
                <span className="block text-xs tabular-nums text-[#8E8E93]">
                  传成品照 +5 经验
                </span>
              </span>
              <button
                type="button"
                aria-label="去掉成品照"
                onClick={() => setPhoto(null)}
                className="shrink-0 rounded-full bg-white px-3.5 py-2 text-sm font-medium text-[#636366]"
              >
                去掉
              </button>
            </>
          ) : (
            <label className="flex w-full cursor-pointer items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white">
                <Camera size={19} strokeWidth={1.8} aria-hidden />
              </span>
              <span className="min-w-0 flex-1 text-sm font-medium">
                传一张成品照
                <span className="block text-xs font-normal tabular-nums text-[#8E8E93]">
                  可选，传了 +5 经验
                </span>
              </span>
              <input
                type="file"
                accept="image/*"
                aria-label="选择成品照"
                className="sr-only"
                onChange={(e) => void onPhotoFile(e)}
              />
            </label>
          )}
        </div>
        {photoError && (
          <p className="mt-2 px-1 text-[13px] text-[#B3261E]" role="alert">
            {photoError}
          </p>
        )}

        <div className="mt-3 flex items-center gap-3 px-1 py-1">
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium">
              这是抽一顿抽中的
            </span>
            <span className="mt-0.5 block text-[13px] text-[#AEAEB2]">
              抽中又真做了，攒「天选之菜」徽章
            </span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={fromDraw}
            aria-label="这是抽一顿抽中的"
            onClick={() => setFromDraw(!fromDraw)}
            className={`relative h-8 w-[52px] shrink-0 rounded-full transition ${
              fromDraw ? "bg-[#1C1C1E]" : "bg-[#E5E5EA]"
            }`}
          >
            <span
              aria-hidden
              className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${
                fromDraw ? "left-[24px]" : "left-1"
              }`}
            />
          </button>
        </div>

        <button
          type="button"
          aria-label={`确认记录，经验加 ${expectedExp}`}
          disabled={record.isPending || !date}
          onClick={() => record.mutate()}
          className="mb-4 mt-4 w-full rounded-full bg-[#1C1C1E] py-3.5 text-[16px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-40"
        >
          {record.isPending ? "记录中…" : `开火完成 · +${expectedExp} 经验`}
        </button>
      </div>
    </div>
  );
}

/* 从回顾页记一次：先选菜 */
function DishPickerSheet({
  dishes,
  onClose,
  onPick,
  onAddDish,
}: {
  dishes: Dish[];
  onClose: () => void;
  onPick: (dish: Dish) => void;
  onAddDish: () => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const visible = q
    ? dishes.filter((d) => d.name.toLowerCase().includes(q))
    : dishes;
  return (
    <div
      className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[2px]"
      role="dialog"
      aria-label="选一道菜记一次"
      onClick={onClose}
    >
      <div
        className="sheet-up flex max-h-[86dvh] w-full max-w-xl flex-col rounded-t-[28px] bg-white px-5 pb-safe pt-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-black/15" />
        <div className="mt-4 flex items-center justify-between gap-3">
          <h2 className="text-[20px] font-bold tracking-tight">这次做了哪道？</h2>
          <button
            type="button"
            aria-label="关闭选菜"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F5F5F7]"
          >
            <X size={17} aria-hidden />
          </button>
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-full bg-[#F5F5F7] px-4 py-1">
          <Search size={16} className="shrink-0 text-[#8E8E93]" aria-hidden />
          <input
            aria-label="搜索菜名"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜菜名"
            className="h-10 w-full bg-transparent text-[15px] placeholder:text-[#AEAEB2]"
          />
        </div>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pb-4">
          {visible.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-[#8E8E93]">没有找到这道菜</p>
              <button
                type="button"
                onClick={onAddDish}
                className="mt-4 rounded-full bg-[#1C1C1E] px-5 py-2.5 text-sm font-medium text-white"
              >
                添加这道菜
              </button>
            </div>
          ) : (
            visible.map((dish) => (
              <button
                key={dish.id}
                type="button"
                aria-label={`记一次${dish.name}`}
                onClick={() => onPick(dish)}
                className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left active:bg-black/[0.03]"
              >
                <CoverThumb dish={dish} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">
                    {dish.name}
                  </span>
                  <span className="mt-0.5 block text-xs tabular-nums text-[#8E8E93]">
                    {dish.done_count === 0
                      ? "还没做过 · 首次 +30 经验"
                      : `做过 ${dish.done_count} 次`}
                  </span>
                </span>
                <Plus size={18} className="shrink-0 text-[#8E8E93]" aria-hidden />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* 升级瞬间：抽一顿同款卡背翻到新等级 */
function LevelUpOverlay({
  result,
  onClose,
}: {
  result: RecordResult;
  onClose: () => void;
}) {
  return (
    <div
      className="fade-in fixed inset-0 z-[80] flex flex-col items-center justify-center bg-black/45 px-8 backdrop-blur-[3px]"
      role="dialog"
      aria-label={`升级啦，${result.level_title}`}
      onClick={onClose}
    >
      <div className="draw-scene w-[min(300px,78vw)]">
        <div className="level-flip-inner relative aspect-[20/29]">
          <div className="draw-face absolute inset-0 rounded-[32px]">
            <DrawCardBack />
          </div>
          <div className="draw-face draw-face-front absolute inset-0 rounded-[32px] bg-white p-3 shadow-[0_18px_44px_rgba(0,0,0,0.18)]">
            <div className="relative flex h-full w-full flex-col items-center overflow-hidden rounded-[24px] border border-[#C9A86A]/60 px-6 pb-6 pt-8"
              style={{
                background:
                  "linear-gradient(165deg,#CDEEE4 0%,#DCD2F5 42%,#F3D9E8 72%,#FDEBD9 100%)",
              }}
            >
              <div aria-hidden className="draw-aurora pointer-events-none absolute inset-0 opacity-80" />
              <Trophy
                size={30}
                strokeWidth={1.4}
                className="relative text-[#B08D4F]"
                aria-hidden
              />
              <p className="relative mt-4 text-[15px] font-medium tracking-[0.3em] text-[#5C6B62]">
                升级啦
              </p>
              <p className="relative mt-2 text-[44px] font-bold leading-none tabular-nums text-[#2E3B33]">
                Lv{result.level}
              </p>
              <p className="relative mt-3 text-[26px] font-bold tracking-wide text-[#2E3B33]">
                {result.level_title}
              </p>
              <p className="relative mt-2 text-sm tabular-nums text-[#5C6B62]">
                本次 +{result.gained_exp} 经验 · 累计 {result.exp}
              </p>
              {result.newly_unlocked.length > 0 && (
                <p className="relative mt-3 rounded-full bg-white/60 px-4 py-1.5 text-[13px] font-medium text-[#2E3B33]">
                  解锁徽章「{result.newly_unlocked.join("」「")}」
                </p>
              )}
              <p className="relative mt-auto text-[13px] font-medium tracking-[0.42em] text-[#B08D4F]">
                MENU
              </p>
            </div>
          </div>
        </div>
      </div>
      <button
        type="button"
        aria-label="收下新等级"
        onClick={onClose}
        className="mt-7 rounded-full bg-white px-8 py-3 text-[16px] font-semibold text-[#1C1C1E] shadow-[0_10px_28px_rgba(0,0,0,0.20)] transition active:scale-95"
      >
        太好了
      </button>
    </div>
  );
}

/* ---------------- 抽一顿 ---------------- */

// 落定星尘：26 颗金色粒子，位置/方向预先算好（渲染期不随机，不跳动）
const DRAW_PARTICLES = Array.from({ length: 26 }, (_, i) => {
  const angle = (i / 26) * Math.PI * 2 + Math.sin(i * 2.7) * 0.2;
  const dist = 96 + (i % 5) * 26;
  return {
    left: 50 + Math.cos(angle) * 38,
    top: 50 + Math.sin(angle) * 42,
    tx: Math.cos(angle) * dist,
    ty: Math.sin(angle) * dist * 0.8 - 26,
    size: 4 + (i % 4) * 2.4,
    star: i % 3 !== 2,
    delay: (i % 6) * 30,
  };
});

function DrawView({
  dishes,
  mealOptions,
  loading,
  initialOnlyWant,
  onOpenDish,
  onAddDish,
}: {
  dishes: Dish[];
  mealOptions: string[];
  loading: boolean;
  initialOnlyWant: boolean;
  onOpenDish: (id: number) => void;
  onAddDish: () => void;
}) {
  const [meal, setMeal] = useState<string>("all");
  const [onlyWant, setOnlyWant] = useState(initialOnlyWant);
  const [drawnId, setDrawnId] = useState<number | null>(null);
  // 卡面正面当前显示的菜（翻到背面时才换，避免翻卡中途跳变）
  const [frontDish, setFrontDish] = useState<Dish | null>(null);
  const [flipping, setFlipping] = useState(false);
  const [actionsVisible, setActionsVisible] = useState(false);
  // 双面卡累计转角：0 的倍数=卡背，180 的奇数倍=卡面
  const [rotation, setRotation] = useState(0);
  const [flipMs, setFlipMs] = useState(560);
  const [flipEasing, setFlipEasing] = useState("cubic-bezier(0.22,0.68,0.32,1)");
  // 特效状态（单卡）：流光 / 光环 / 星尘。卡片本身尺寸位置全程固定，不抬起不缩放
  const [sheenKey, setSheenKey] = useState(0);
  const [haloKey, setHaloKey] = useState(0);
  const [burstKey, setBurstKey] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const generation = useRef(0);

  const pool = useMemo(
    () =>
      dishes.filter(
        (d) =>
          (meal === "all" || d.meals.includes(meal)) &&
          (!onlyWant || d.status === "want"),
      ),
    [dishes, meal, onlyWant],
  );

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  const schedule = (fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  };

  useEffect(() => clearTimers, []);

  // 预加载并解码可抽菜品的成品图，翻开定格时直接显示、不闪白
  useEffect(() => {
    for (const d of pool) {
      if (d.cover_url) {
        const img = new Image();
        img.src = d.cover_url;
        img.decode?.().catch(() => {});
      }
    }
  }, [pool]);

  const draw = () => {
    if (pool.length === 0 || flipping) return;
    const candidates =
      pool.length > 1 && drawnId != null
        ? pool.filter((d) => d.id !== drawnId)
        : pool;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (!pick) return;
    const gen = generation.current;
    const alive = () => generation.current === gen;
    setFlipping(true);
    setActionsVisible(false);
    // 只预解码抽中菜的图；抽取过程不显示任何食物图，只看卡背动画
    if (pick.cover_url) {
      const img = new Image();
      img.src = pick.cover_url;
      img.decode?.().catch(() => {});
    }
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const facingFront = drawnId != null;
    const flipBy = (deg: number, ms: number, easing: string) => {
      setFlipMs(ms);
      setFlipEasing(easing);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (alive()) setRotation((r) => r + deg);
        }),
      );
    };
    const settle = () => {
      setDrawnId(pick.id);
      setFlipping(false);
      setActionsVisible(true);
      if (!reduced) {
        setBurstKey((k) => k + 1);
        setHaloKey((k) => k + 1);
      }
    };
    if (reduced) {
      // 降级：简单翻卡，无蓄势/星尘
      if (!facingFront) setFrontDish(pick);
      else schedule(() => alive() && setFrontDish(pick), 170);
      flipBy(facingFront ? 360 : 180, 320, "ease-out");
      schedule(() => alive() && settle(), 360);
      return;
    }
    // ① 蓄势：卡片原地不动，只看卡背——金色光环扩散、流光扫过
    setHaloKey((k) => k + 1);
    setSheenKey((k) => k + 1);
    if (facingFront) {
      // 再抽：先翻回卡背，翻到位（正面不可见）后才换卡面内容，再翻开定格
      flipBy(180, 440, "cubic-bezier(0.5,0,0.75,0.45)");
      schedule(() => alive() && setFrontDish(pick), 460);
      schedule(() => {
        if (!alive()) return;
        setSheenKey((k) => k + 1);
        flipBy(180, 540, "cubic-bezier(0.3,0.9,0.35,1)");
      }, 700);
      schedule(() => alive() && settle(), 700 + 560);
    } else {
      // 首次：正面朝后不可见，先把抽中菜放上卡面，蓄势后一次翻开定格
      setFrontDish(pick);
      schedule(() => {
        if (!alive()) return;
        setSheenKey((k) => k + 1);
        flipBy(180, 540, "cubic-bezier(0.3,0.9,0.35,1)");
      }, 460);
      schedule(() => alive() && settle(), 460 + 560);
    }
  };

  const changeFilter = (nextMeal: string, nextWant: boolean) => {
    generation.current += 1;
    clearTimers();
    setMeal(nextMeal);
    setOnlyWant(nextWant);
    setDrawnId(null);
    setActionsVisible(false);
    setFlipping(false);
    // 卡面朝前时翻回卡背
    if (rotation % 360 !== 0) {
      setFlipMs(480);
      setFlipEasing("cubic-bezier(0.22,0.68,0.32,1)");
      setRotation(rotation + 180);
    }
  };

  // 抽中的菜被删掉或改过：卡面同步最新数据，删了就翻回卡背重抽
  useEffect(() => {
    if (!frontDish || flipping) return;
    const current = dishes.find((d) => d.id === frontDish.id);
    if (!current) {
      generation.current += 1;
      clearTimers();
      setDrawnId(null);
      setFrontDish(null);
      setActionsVisible(false);
      if (rotation % 360 !== 0) {
        setFlipMs(480);
        setFlipEasing("cubic-bezier(0.22,0.68,0.32,1)");
        setRotation(rotation + 180);
      }
    } else if (current.updated_at !== frontDish.updated_at) {
      setFrontDish(current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dishes]);

  // 选中的餐次被改名/删除后回到全部
  useEffect(() => {
    if (meal !== "all" && mealOptions.length > 0 && !mealOptions.includes(meal)) {
      setMeal("all");
    }
  }, [meal, mealOptions]);

  const chips: { label: string; active: boolean; onClick: () => void }[] = [
    {
      label: `全部 ${onlyWant ? dishes.filter((d) => d.status === "want").length : dishes.length}`,
      active: meal === "all",
      onClick: () => changeFilter("all", onlyWant),
    },
    ...mealOptions.map((m) => ({
      label: m,
      active: meal === m,
      onClick: () => changeFilter(m, onlyWant),
    })),
    {
      label: "只抽想做",
      active: onlyWant,
      onClick: () => changeFilter(meal, !onlyWant),
    },
  ];

  return (
    <>
      <header className="pt-1">
        <h1 className="text-[32px] font-bold leading-tight tracking-tight">抽一顿</h1>
        <p className="mt-0.5 text-sm text-[#8E8E93]">不知道吃啥，就交给它</p>
      </header>

      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="抽一顿筛选">
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            aria-pressed={chip.active}
            aria-label={chip.label}
            onClick={chip.onClick}
            className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[15px] tabular-nums transition ${
              chip.active
                ? "bg-[#1C1C1E] font-medium text-white"
                : "bg-[#F5F5F7] text-[#3A3A3C]"
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="py-24 text-center text-sm text-[#8E8E93]">正在打开菜单…</p>
      ) : pool.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-20 text-center">
          <Sparkles size={38} strokeWidth={1.2} className="text-[#D1D1D6]" aria-hidden />
          <p className="mt-4 text-[15px] font-medium">
            {dishes.length === 0 ? "菜单还是空的，没得抽" : "这个范围里没有菜可抽"}
          </p>
          <p className="mt-1 text-sm text-[#8E8E93]">
            {dishes.length === 0
              ? "先收藏几道想吃的，再来抽"
              : onlyWant
                ? "没有「想做」的菜，换个筛选试试"
                : "换个餐次试试"}
          </p>
          <button
            type="button"
            onClick={
              dishes.length === 0 ? onAddDish : () => changeFilter("all", false)
            }
            className="mt-5 rounded-full bg-[#1C1C1E] px-5 py-2.5 text-sm font-medium text-white"
          >
            {dishes.length === 0 ? "添加第一道菜" : "抽全部"}
          </button>
        </div>
      ) : (
        <>
          <div
            className="draw-scene relative mx-auto mt-2.5"
            style={{
              // 约屏宽 78%、高宽比 1.45；矮屏时按可用高度收（预留标题/筛选/按钮/底栏），保证一屏完整、按钮不被底栏挡
              width:
                "min(336px, 78vw, max(180px, calc((100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 356px) / 1.45)))",
            }}
          >
            {/* 金色光环：蓄势与落定时从卡后扩散（光晕 + 双环） */}
            {haloKey > 0 && (
              <div
                key={haloKey}
                aria-hidden
                className="pointer-events-none absolute inset-0"
              >
                <div className="draw-halo absolute -inset-12 rounded-full" />
                <div className="draw-ring absolute -inset-2 rounded-[40px]" />
                <div
                  className="draw-ring absolute -inset-2 rounded-[40px]"
                  style={{ animationDelay: "180ms" }}
                />
              </div>
            )}
            {/* 卡下阴影：只变深浅，不移动 */}
            <div
              aria-hidden
              className="absolute inset-x-6 -bottom-3 h-10 rounded-[50%] bg-[#8A7B5C]/25 blur-xl transition-opacity duration-500"
              style={{ opacity: flipping ? 0.9 : 0.45 }}
            />
            {/* 单卡：尺寸/位置全程固定，只翻面，不抬起/缩放/浮动 */}
            <div className="relative">
              <div
                className="draw-flip relative aspect-[20/29]"
                style={{
                  transform: `rotateY(${rotation}deg)`,
                  transitionDuration: `${flipMs}ms`,
                  transitionTimingFunction: flipEasing,
                }}
              >
                <div
                  className="draw-face absolute inset-0 rounded-[32px] transition-shadow duration-500"
                  style={{
                    boxShadow: flipping
                      ? "0 0 0 1px rgba(201,168,106,0.55), 0 24px 54px rgba(176,141,79,0.28)"
                      : "0 0 0 1px rgba(201,168,106,0)",
                  }}
                >
                  <DrawCardBack />
                  {sheenKey > 0 && (
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[32px]"
                    >
                      <div
                        key={sheenKey}
                        className="draw-sheen-band absolute -inset-y-[12%] left-0 w-[55%]"
                      />
                    </div>
                  )}
                </div>
                <div
                  className="draw-face draw-face-front absolute inset-0 rounded-[32px] transition-shadow duration-500"
                  style={{
                    boxShadow: flipping
                      ? "0 0 0 1px rgba(201,168,106,0.55), 0 24px 54px rgba(176,141,79,0.28)"
                      : "0 0 0 1px rgba(201,168,106,0)",
                  }}
                >
                  {frontDish ? (
                    <DrawCardFront dish={frontDish} />
                  ) : (
                    <DrawCardBack />
                  )}
                  {sheenKey > 0 && (
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[32px]"
                    >
                      <div
                        key={sheenKey}
                        className="draw-sheen-band absolute -inset-y-[12%] left-0 w-[55%]"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
            {/* 落定星尘 */}
            {burstKey > 0 && (
              <div
                key={burstKey}
                aria-hidden
                className="pointer-events-none absolute inset-0"
              >
                {DRAW_PARTICLES.map((p, i) => (
                  <span
                    key={i}
                    className="draw-particle absolute"
                    style={
                      {
                        left: `${p.left}%`,
                        top: `${p.top}%`,
                        width: p.size,
                        height: p.size,
                        marginLeft: -p.size / 2,
                        marginTop: -p.size / 2,
                        background:
                          "linear-gradient(135deg,#F2D492,#C9A86A)",
                        borderRadius: p.star ? undefined : "50%",
                        clipPath: p.star
                          ? "polygon(50% 0%,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0% 50%,38% 38%)"
                          : undefined,
                        animationDelay: `${p.delay}ms`,
                        "--tx": `${p.tx}px`,
                        "--ty": `${p.ty}px`,
                      } as CSSProperties
                    }
                  />
                ))}
              </div>
            )}
          </div>

          <p className="mt-2 text-center text-xs tabular-nums text-[#AEAEB2]" aria-live="polite">
            {flipping
              ? "正在抽…"
              : actionsVisible
                ? `从 ${pool.length} 道里抽中了它`
                : `共 ${pool.length} 道可抽`}
          </p>

          {actionsVisible && frontDish ? (
            <div className="fade-in mx-auto mt-2 flex w-[min(336px,84vw)] gap-3">
              <button
                type="button"
                aria-label="再抽一张"
                disabled={flipping}
                onClick={draw}
                className="flex-1 rounded-full bg-[#F5F5F7] py-3 text-[16px] font-medium text-[#1C1C1E] transition active:scale-[0.98] disabled:opacity-60"
              >
                再抽一张
              </button>
              <button
                type="button"
                aria-label={`就它了，查看${frontDish.name}的做法`}
                disabled={flipping}
                onClick={() => {
                  // 标记抽中：之后记这道菜自动算「天选之菜」
                  saveDrawnMark(frontDish.id);
                  onOpenDish(frontDish.id);
                }}
                className="flex-1 rounded-full bg-[#1C1C1E] py-3 text-[16px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
              >
                就它了
              </button>
            </div>
          ) : (
            <div className="mx-auto mt-2 w-[min(232px,62vw)]">
              <button
                type="button"
                aria-label="抽一张"
                disabled={flipping}
                onClick={draw}
                className="w-full rounded-full bg-[#1C1C1E] py-3 text-[16px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
              >
                {flipping ? "抽取中…" : "抽一张"}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

function DrawCardBack() {
  return (
    <div className="h-full w-full rounded-[32px] bg-white p-3 shadow-[0_18px_44px_rgba(0,0,0,0.10)]">
      <div
        className="relative flex h-full w-full flex-col items-center overflow-hidden rounded-[24px] border border-[#C9A86A]/60 px-6 pb-5 pt-6"
        style={{
          background:
            "linear-gradient(165deg,#CDEEE4 0%,#DCD2F5 42%,#F3D9E8 72%,#FDEBD9 100%)",
        }}
      >
        {/* 极光缓慢流动层 */}
        <div aria-hidden className="draw-aurora pointer-events-none absolute inset-0 opacity-80" />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-2.5 rounded-[19px] border border-[#C9A86A]/45"
        />
        <Sparkles
          size={15}
          aria-hidden
          className="draw-twinkle absolute left-7 top-9 fill-[#C9A86A] text-[#C9A86A]"
        />
        <Sparkles
          size={12}
          aria-hidden
          className="draw-twinkle absolute right-8 top-20 fill-[#C9A86A] text-[#C9A86A]"
          style={{ animationDelay: "0.9s" }}
        />
        <Sparkles
          size={13}
          aria-hidden
          className="draw-twinkle absolute bottom-20 left-8 fill-[#C9A86A] text-[#C9A86A]"
          style={{ animationDelay: "1.7s" }}
        />
        <Sparkles
          size={15}
          aria-hidden
          className="draw-twinkle absolute bottom-24 right-7 fill-[#C9A86A] text-[#C9A86A]"
          style={{ animationDelay: "2.4s" }}
        />
        <span className="draw-breathe relative flex h-[5rem] w-[5rem] items-center justify-center rounded-full border border-white/70 bg-white/40">
          <UtensilsCrossed size={37} strokeWidth={1.4} className="text-[#3E5648]" aria-hidden />
        </span>
        <p className="relative mt-5 text-[26px] font-bold tracking-wide text-[#2E3B33]">
          今日吃什么
        </p>
        <p className="relative mt-2 text-[15px] text-[#5C6B62]">抽一张，交给运气</p>
        <p className="relative mt-auto text-[13px] font-medium tracking-[0.42em] text-[#B08D4F]">
          MENU
        </p>
      </div>
    </div>
  );
}

function DrawCardFront({ dish }: { dish: Dish }) {
  // 卡面只显示抽中的这一道菜：翻开即定格，过程里没有食物图切换
  const [a, b] = pastelFor(dish.name);
  const meta = [dish.meals.join(" · "), dish.type ?? "", dish.main_ingredient ?? ""]
    .filter(Boolean)
    .join("  ");
  return (
    <div className="flex h-full w-full flex-col rounded-[32px] bg-white p-3 shadow-[0_18px_44px_rgba(0,0,0,0.10)]">
      <div className="relative min-h-0 w-full flex-1 overflow-hidden rounded-[24px] bg-[#F5F5F7]">
        {dish.cover_url ? (
          <img
            src={dish.cover_url}
            alt={`${dish.name}成品图`}
            decoding="async"
            draggable={false}
            className="absolute inset-0 h-full w-full select-none object-cover"
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 flex flex-col items-center justify-center gap-2"
            style={{ background: `linear-gradient(150deg, ${a}, ${b})` }}
          >
            <span className="text-6xl font-bold text-[#1C1C1E]/40">
              {dish.name.slice(0, 1)}
            </span>
            <ChefHat
              size={26}
              strokeWidth={1.4}
              className="text-[#1C1C1E]/35"
              aria-hidden
            />
          </div>
        )}
      </div>
      {/* 菜名区固定高度：翻开后菜名分类依次淡入，高度不变不塌陷 */}
      <div className="h-[120px] shrink-0 px-2 pb-1.5 pt-3">
        <div key={dish.id}>
          <p
            className="draw-rise h-[34px] truncate text-[24px] font-bold leading-[34px] tracking-tight"
            style={{ animationDelay: "60ms" }}
          >
            {dish.name}
          </p>
          <p
            className="draw-rise mt-1 h-[22px] truncate text-[15px] leading-[22px] text-[#8E8E93]"
            style={{ animationDelay: "150ms" }}
          >
            {meta}
          </p>
          <div
            className="draw-rise mt-2.5 flex h-[32px] items-center"
            style={{ animationDelay: "240ms" }}
          >
            <span className="inline-flex h-[32px] items-center rounded-full bg-[#1C1C1E] px-4 text-[14px] font-medium text-white">
              {STATUS_LABEL[dish.status]}
            </span>
            {dish.video_url && (
              <span className="ml-2 inline-flex h-[32px] items-center gap-1 rounded-full bg-[#F5F5F7] px-3 text-[14px] text-[#636366]">
                <Play size={11} className="fill-current" aria-hidden /> 已存视频
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- 分类页 ---------------- */

function CategoriesView({
  categories,
  dishes,
  onPick,
  invalidate,
  showError,
  setNotice,
  embedded = false,
}: {
  categories: Category[];
  dishes: Dish[];
  onPick: (dimension: VisibleDimension, name: string) => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
  // 嵌进厨房管理时：不显示自己的标题，直接是管理态
  embedded?: boolean;
}) {
  const [managing, setManaging] = useState(embedded);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [addingDim, setAddingDim] = useState<Dimension | null>(null);
  const [newName, setNewName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const countFor = (dimension: Dimension, name: string) =>
    dishes.filter((d) => dishMatchesFilter(d, { dimension, name })).length;

  const addCategory = useMutation({
    mutationFn: (args: { dimension: Dimension; name: string }) => api.add_category(args),
    onSuccess: () => {
      setNewName("");
      setAddingDim(null);
      invalidate();
    },
    onError: showError,
  });
  const renameCategory = useMutation({
    mutationFn: (args: { id: number; name: string }) => api.rename_category(args),
    onSuccess: () => {
      setEditingId(null);
      invalidate();
    },
    onError: showError,
  });
  const deleteCategory = useMutation({
    mutationFn: (id: number) => api.delete_category({ id }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      setNotice("分类已删除，菜还保留着");
      invalidate();
    },
    onError: showError,
  });

  return (
    <>
      {!embedded && (
      <header className="flex items-end justify-between pt-4">
        <div>
          <h1 className="text-[34px] font-bold leading-tight tracking-tight">分类</h1>
          <p className="mt-1 text-sm text-[#8E8E93]">按餐次、类型、主食材翻菜</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setManaging(!managing);
            setEditingId(null);
            setAddingDim(null);
            setConfirmDeleteId(null);
          }}
          className="rounded-full bg-white/80 px-4 py-2 text-sm font-medium backdrop-blur"
        >
          {managing ? "完成" : "管理"}
        </button>
      </header>
      )}

      {DIMENSIONS.map((dim) => {
        const cats = categories.filter((c) => c.dimension === dim.key);
        return (
          <section
            key={dim.key}
            className={managing ? "mt-7" : "mt-4"}
            aria-label={`${dim.label}分类`}
          >
            <h2 className="px-0.5 text-[13px] font-medium text-[#8E8E93]">
              {dim.label}
            </h2>
            {!managing ? (
              /* 浏览态：两列小卡一屏看完，名称左、道数右，0 道变淡 */
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {cats.map((cat) => {
                  const count = countFor(dim.key, cat.name);
                  const empty = count === 0;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-label={`查看${dim.label}「${cat.name}」的菜`}
                      onClick={() => onPick(dim.key, cat.name)}
                      className={`flex h-[44px] items-center justify-between rounded-[18px] px-4 text-left active:opacity-70 ${
                        empty ? "bg-[#FAFAFA]" : "bg-[#F5F5F7]"
                      }`}
                    >
                      <span
                        className={`truncate text-[15px] ${
                          empty ? "text-[#AEAEB2]" : "text-[#1C1C1E]"
                        }`}
                      >
                        {cat.name}
                      </span>
                      <span
                        className={`shrink-0 pl-2 text-[13px] tabular-nums ${
                          empty ? "text-[#C7C7CC]" : "text-[#8E8E93]"
                        }`}
                      >
                        {count} 道
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
            <div className="mt-2 overflow-hidden rounded-[28px] bg-[#F5F5F7]">
              {cats.map((cat, i) => (
                <div
                  key={cat.id}
                  className={`flex items-center gap-2 px-4 ${
                    i < cats.length - 1 || managing ? "border-b border-black/[0.05]" : ""
                  }`}
                >
                  {editingId === cat.id ? (
                    <>
                      <input
                        {...FIELDS.rename_category.name}
                        aria-label={`修改${cat.name}的名称`}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing && editName.trim()) {
                            renameCategory.mutate({
                              id: cat.id,
                              name: editName.trim(),
                            });
                          }
                        }}
                        className="h-11 min-w-0 flex-1 rounded-xl bg-white px-3 text-[15px]"
                        autoFocus
                      />
                      <button
                        type="button"
                        aria-label="保存新名称"
                        disabled={!editName.trim() || renameCategory.isPending}
                        onClick={() =>
                          renameCategory.mutate({ id: cat.id, name: editName.trim() })
                        }
                        className="rounded-full bg-[#1C1C1E] px-3.5 py-1.5 text-sm font-medium text-white disabled:opacity-40"
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        aria-label="取消改名"
                        onClick={() => setEditingId(null)}
                        className="rounded-full bg-white px-3.5 py-1.5 text-sm text-[#636366]"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-label={
                          managing
                            ? `给分类${cat.name}改名`
                            : `查看${dim.label}「${cat.name}」的菜`
                        }
                        onClick={() => {
                          if (managing) {
                            setEditingId(cat.id);
                            setEditName(cat.name);
                          } else {
                            onPick(dim.key, cat.name);
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center justify-between py-3.5 text-left"
                      >
                        <span className="truncate text-[16px]">{cat.name}</span>
                        <span className="flex shrink-0 items-center gap-1 text-sm tabular-nums text-[#8E8E93]">
                          {countFor(dim.key, cat.name)} 道
                          {!managing && (
                            <ChevronRight size={16} className="text-[#C7C7CC]" aria-hidden />
                          )}
                        </span>
                      </button>
                      {managing &&
                        (confirmDeleteId === cat.id ? (
                          <>
                            <button
                              type="button"
                              aria-label={`确认删除分类${cat.name}`}
                              disabled={deleteCategory.isPending}
                              onClick={() => deleteCategory.mutate(cat.id)}
                              className="shrink-0 rounded-full bg-[#1C1C1E] px-3.5 py-1.5 text-sm font-medium text-white disabled:opacity-40"
                            >
                              确认删除
                            </button>
                            <button
                              type="button"
                              aria-label="取消删除"
                              onClick={() => setConfirmDeleteId(null)}
                              className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-sm text-[#636366]"
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              aria-label={`改名：${cat.name}`}
                              onClick={() => {
                                setEditingId(cat.id);
                                setEditName(cat.name);
                              }}
                              className="shrink-0 rounded-full bg-white p-2 text-[#636366]"
                            >
                              <Pencil size={15} aria-hidden />
                            </button>
                            <button
                              type="button"
                              aria-label={`删除分类${cat.name}`}
                              onClick={() => setConfirmDeleteId(cat.id)}
                              className="shrink-0 rounded-full bg-white p-2 text-[#636366]"
                            >
                              <Trash2 size={15} aria-hidden />
                            </button>
                          </>
                        ))}
                    </>
                  )}
                </div>
              ))}
              {managing &&
                (addingDim === dim.key ? (
                  <div className="flex items-center gap-2 px-4 py-2.5">
                    <input
                      {...FIELDS.add_category.name}
                      aria-label={`新增${dim.label}分类名称`}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing && newName.trim()) {
                          addCategory.mutate({
                            dimension: dim.key,
                            name: newName.trim(),
                          });
                        }
                      }}
                      placeholder={`新的${dim.label}，比如…`}
                      className="h-11 min-w-0 flex-1 rounded-xl bg-white px-3 text-[15px] placeholder:text-[#AEAEB2]"
                      autoFocus
                    />
                    <button
                      type="button"
                      aria-label="保存新分类"
                      disabled={!newName.trim() || addCategory.isPending}
                      onClick={() =>
                        addCategory.mutate({ dimension: dim.key, name: newName.trim() })
                      }
                      className="rounded-full bg-[#1C1C1E] px-3.5 py-1.5 text-sm font-medium text-white disabled:opacity-40"
                    >
                      添加
                    </button>
                    <button
                      type="button"
                      aria-label="取消新增分类"
                      onClick={() => setAddingDim(null)}
                      className="rounded-full bg-white px-3.5 py-1.5 text-sm text-[#636366]"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={`新增${dim.label}分类`}
                    onClick={() => {
                      setAddingDim(dim.key);
                      setNewName("");
                    }}
                    className="flex w-full items-center gap-2 px-4 py-3.5 text-left text-[15px] text-[#636366]"
                  >
                    <Plus size={16} aria-hidden /> 新增{dim.label}
                  </button>
                ))}
            </div>
            )}
          </section>
        );
      })}
      {managing && (
        <p className="mt-6 px-1 text-xs leading-relaxed text-[#AEAEB2]">
          一道菜可以同时属于多个维度。删除分类只会去掉标记，菜本身不会删。
        </p>
      )}
    </>
  );
}

/* ---------------- 详情 ---------------- */

// 多图轮播（小红书式）：全宽大图横向左滑一页一张，底部圆点 + 右上计数。
// 高度跟第一张原图比例走（钳制避免过高过扁），其余图 contain 完整显示不裁切，浅灰底。
function DishImageCarousel({
  dish,
  onOpen,
}: {
  dish: Dish;
  onOpen: (index: number) => void;
}) {
  const urls = dish.image_urls;
  const [index, setIndex] = useState(0);
  const [aspect, setAspect] = useState(0.8);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setIndex(0);
    scrollerRef.current?.scrollTo({ left: 0 });
  }, [dish.id]);

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el || el.clientWidth === 0) return;
    const next = Math.min(
      urls.length - 1,
      Math.max(0, Math.round(el.scrollLeft / el.clientWidth)),
    );
    setIndex((prev) => (prev === next ? prev : next));
  };

  const goTo = (i: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <div
      role="region"
      aria-label={`${dish.name}图片，共 ${urls.length} 张，左右滑动查看`}
      className="relative overflow-hidden rounded-[28px] bg-[#F5F5F7]"
    >
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
        style={{ aspectRatio: String(aspect) }}
      >
        {urls.map((url, i) => (
          <button
            key={`${url}-${i}`}
            type="button"
            aria-label={`查看${dish.name}第 ${i + 1} 张大图`}
            onClick={() => onOpen(i)}
            className="h-full w-full shrink-0 snap-center snap-always p-0"
          >
            <img
              src={url}
              alt={`${dish.name}图片 ${i + 1}`}
              loading={i <= 1 ? "eager" : "lazy"}
              decoding="async"
              draggable={false}
              onLoad={
                i === 0
                  ? (e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        setAspect(
                          Math.min(
                            1.6,
                            Math.max(0.7, img.naturalWidth / img.naturalHeight),
                          ),
                        );
                      }
                    }
                  : undefined
              }
              className="block h-full w-full select-none object-contain"
            />
          </button>
        ))}
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/45 px-2.5 py-1 text-xs font-medium tabular-nums text-white backdrop-blur-sm"
      >
        {index + 1}/{urls.length}
      </span>
      <div className="absolute bottom-2.5 left-1/2 flex -translate-x-1/2 items-center">
        {urls.map((url, i) => (
          <button
            key={`dot-${url}-${i}`}
            type="button"
            aria-label={`第 ${i + 1} 张图片`}
            aria-current={i === index ? "true" : undefined}
            onClick={() => goTo(i)}
            className="flex h-3 min-h-0 w-3 min-w-0 shrink-0 items-center justify-center p-0"
          >
            <span
              aria-hidden
              className={`block rounded-full shadow-[0_1px_4px_rgba(0,0,0,0.55)] transition-all duration-200 ${
                i === index
                  ? "h-[6px] w-[6px] bg-white"
                  : "h-[5px] w-[5px] bg-white/55"
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

function DetailView({
  dish,
  onClose,
  onEdit,
  onRecord,
  invalidate,
  showError,
  setNotice,
  onDeleted,
}: {
  dish: Dish;
  onClose: () => void;
  onEdit: () => void;
  onRecord: () => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
  onDeleted: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 打开详情（或换一道菜）回到顶部，先看到视频和完整标题，
  // 不继承上次滚动位置把标题裁在顶栏下面
  useLayoutEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [dish.id]);
  const viewer = useSpaceViewer();
  const isOwner = viewer?.you.owner ?? true;
  const recipeIncomplete = !dish.ingredients.trim() || !dish.steps.trim();
  const canAutoFill = recipeIncomplete && !!(dish.url || dish.video_url);
  const [extracting, setExtracting] = useState(false);
  const invalidateRef = useRef(invalidate);
  invalidateRef.current = invalidate;
  const fillRecipe = useMutation({
    mutationFn: (force: boolean) =>
      api.fill_recipe_from_video({ id: dish.id, force }),
    onSuccess: (result) => {
      setExtracting(result.started && !result.filled);
      invalidateRef.current();
    },
    onError: () => setExtracting(false),
  });
  // 食材/做法空着且有原视频/链接：打开详情就自动派后台看视频补，
  // 补好前每 5 秒静默刷新，好了直接出现在下面，不用手动点
  const autoFillTriedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isOwner || !canAutoFill) return;
    if (autoFillTriedRef.current === dish.id) return;
    autoFillTriedRef.current = dish.id;
    fillRecipe.mutate(false);
    // fillRecipe 每次渲染都是新对象，只按菜和空缺状态触发一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dish.id, isOwner, canAutoFill]);
  useEffect(() => {
    if (!extracting || !recipeIncomplete) return;
    const timer = window.setInterval(() => invalidateRef.current(), 5000);
    const stop = window.setTimeout(() => setExtracting(false), 180_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [extracting, recipeIncomplete]);
  const update = useMutation({
    mutationFn: (args: Parameters<typeof api.update_dish>[0]) => api.update_dish(args),
    onSuccess: invalidate,
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: () => api.delete_dish({ id: dish.id }),
    onSuccess: () => {
      setNotice(`已删除「${dish.name}」`);
      invalidate();
      onDeleted();
    },
    onError: showError,
  });

  const [a, b] = pastelFor(dish.name);
  const ingredientLines = dish.ingredients.split("\n").map((s) => s.trim()).filter(Boolean);
  const stepLines = dish.steps.split("\n").map((s) => s.trim()).filter(Boolean);
  const chips = [
    ...dish.meals.map((m) => ({ label: m, dim: "餐次" })),
    ...(dish.type ? [{ label: dish.type, dim: "类型" }] : []),
    ...(dish.main_ingredient ? [{ label: dish.main_ingredient, dim: "主食材" }] : []),
  ];
  // 食材/做法空着时的占位：能自动提取就显示进度和重试入口，不让人干等手动补
  const emptyRecipe = extracting || fillRecipe.isPending ? (
    <p className="flex items-center gap-2 px-4 py-3.5 text-sm text-[#8E8E93]" role="status">
      <LoaderCircle size={15} className="animate-spin" aria-hidden />
      正在从原视频里提取，好了自动补上
    </p>
  ) : isOwner && canAutoFill ? (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <p className="text-sm text-[#AEAEB2]">还没补</p>
      <button
        type="button"
        aria-label="从原视频补食材做法"
        onClick={() => fillRecipe.mutate(true)}
        className="shrink-0 rounded-full bg-[#1C1C1E] px-4 py-2 text-sm font-medium text-white active:scale-95"
      >
        从原视频补
      </button>
    </div>
  ) : (
    <p className="px-4 py-3.5 text-sm text-[#AEAEB2]">还没补，点右上角「编辑」加上</p>
  );

  return (
    <div
      ref={scrollRef}
      className="fade-in fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-white"
    >
      <div className="relative mx-auto w-full max-w-xl px-5 pb-16">
        {/* 粘性顶栏：滚动时内容从它下面过，不再被系统顶栏裁掉半行标题 */}
        <div className="sticky top-0 z-20 -mx-5 bg-white/90 px-5 pt-safe backdrop-blur-md">
          <div className="flex items-center justify-between py-3">
          <button
            type="button"
            aria-label="返回菜单"
            onClick={onClose}
            className="flex items-center gap-1 rounded-full bg-[#F5F5F7] py-2 pl-2.5 pr-4 text-sm font-medium"
          >
            <ArrowLeft size={17} aria-hidden /> 菜单
          </button>
          <button
            type="button"
            aria-label="编辑这道菜"
            onClick={onEdit}
            className="flex items-center gap-1.5 rounded-full bg-[#F5F5F7] px-4 py-2 text-sm font-medium"
          >
            <Pencil size={15} aria-hidden /> 编辑
          </button>
          </div>
        </div>

        {/* 有原视频的菜详情只放视频，不再显示图片（封面只用于列表/抽卡）；
            无视频才显示图片：多图小红书式左滑轮播一页一张，单图全宽原图比例不裁切，点开看大图 */}
        {dish.video_url ? (
          <DishVideo dish={dish} />
        ) : dish.image_urls.length > 1 ? (
          <DishImageCarousel dish={dish} onOpen={setLightbox} />
        ) : dish.image_urls.length === 1 ? (
          <button
            type="button"
            aria-label={`查看${dish.name}大图`}
            onClick={() => setLightbox(0)}
            className="block w-full overflow-hidden rounded-[28px] bg-[#F5F5F7] p-0"
          >
            <img
              src={dish.image_urls[0]}
              alt={`${dish.name}图片`}
              loading="eager"
              decoding="async"
              className="block h-auto w-full"
            />
          </button>
        ) : (
          <div
            aria-hidden
            className="flex h-44 w-full items-center justify-center rounded-[28px] text-6xl font-bold text-[#1C1C1E]/40"
            style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
          >
            {dish.name.slice(0, 1)}
          </div>
        )}

        <h2 className="mt-5 break-words text-[26px] font-bold leading-snug tracking-tight">
          {dish.name}
        </h2>
        {(dish.source !== "other" || dish.done_count > 0) && (
          <p className="mt-1.5 text-sm text-[#8E8E93]">
            {dish.source !== "other" && <>来源{SOURCE_LABEL[dish.source]}</>}
            {dish.done_count > 0 && (
              <span className="tabular-nums">
                {dish.source !== "other" ? " · " : ""}做过 {dish.done_count} 次
              </span>
            )}
          </p>
        )}

        {chips.length > 0 && (
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <span
                key={`${c.dim}-${c.label}`}
                className={
                  c.dim === "餐次"
                    ? "rounded-full bg-[#1C1C1E] px-3 py-1 text-[13px] font-medium text-white"
                    : "rounded-full bg-[#F5F5F7] px-3 py-1 text-[13px] text-[#3A3A3C]"
                }
              >
                {c.label}
              </span>
            ))}
          </div>
        )}

        {/* 状态切换 */}
        <div className="mt-6 flex rounded-full bg-[#F5F5F7] p-1" role="tablist" aria-label="这道菜的状态">
          {(["want", "done", "favorite"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={dish.status === s}
              disabled={update.isPending}
              onClick={() => update.mutate({ id: dish.id, status: s })}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-full py-2 text-sm transition ${
                dish.status === s
                  ? "bg-white font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.10)]"
                  : "text-[#8E8E93]"
              }`}
            >
              {s === "favorite" && <Heart size={14} aria-hidden />}
              {s === "done" && <Check size={14} aria-hidden />}
              {s === "want" && <Bookmark size={14} aria-hidden />}
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between rounded-[28px] bg-[#F5F5F7] px-4 py-3.5">
          <div>
            <p className="text-[15px] font-medium">做过几次</p>
            <p className="text-xs tabular-nums text-[#8E8E93]">
              已记录 {dish.done_count} 次
              {dish.done_count === 0 ? " · 首次做 +30 经验" : " · 记一次 +10 经验"}
            </p>
          </div>
          <button
            type="button"
            aria-label="记录做过一次"
            onClick={onRecord}
            className="rounded-full bg-[#1C1C1E] px-4 py-2 text-sm font-medium text-white active:scale-95"
          >
            记一次
          </button>
        </div>

        <DetailSection title="食材">
          {ingredientLines.length > 0 ? (
            <ul>
              {ingredientLines.map((line, i) => (
                <li
                  key={i}
                  className={`px-4 py-3 text-[15px] ${
                    i < ingredientLines.length - 1 ? "border-b border-black/[0.05]" : ""
                  }`}
                >
                  {line}
                </li>
              ))}
            </ul>
          ) : (
            emptyRecipe
          )}
        </DetailSection>

        <DetailSection title="做法">
          {stepLines.length > 0 ? (
            <ol>
              {stepLines.map((line, i) => (
                <li
                  key={i}
                  className={`flex gap-3 px-4 py-3 text-[15px] leading-relaxed ${
                    i < stepLines.length - 1 ? "border-b border-black/[0.05]" : ""
                  }`}
                >
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold tabular-nums text-[#636366]">
                    {i + 1}
                  </span>
                  <span>{line.replace(/^\d+[.、)）]\s*/, "")}</span>
                </li>
              ))}
            </ol>
          ) : (
            emptyRecipe
          )}
        </DetailSection>

        {dish.note.trim() && (
          <DetailSection title="备注">
            <p className="whitespace-pre-wrap px-4 py-3.5 text-[15px] leading-relaxed">
              {dish.note}
            </p>
          </DetailSection>
        )}

        {dish.url && (
          <a
            href={dish.url}
            target="_blank"
            rel="noreferrer"
            aria-label={
              dish.source === "other"
                ? "打开原文链接"
                : `打开${SOURCE_LABEL[dish.source]}原文`
            }
            className="mt-6 flex items-center justify-center gap-2 rounded-full bg-[#1C1C1E] py-3.5 text-[15px] font-medium text-white"
          >
            {dish.source === "other"
              ? "打开原文链接"
              : `打开${SOURCE_LABEL[dish.source]}原文`}
            <ExternalLink size={16} aria-hidden />
          </a>
        )}

        {confirmDelete ? (
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              aria-label="确认删除这道菜"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              className="flex-1 rounded-full bg-[#1C1C1E] py-3 text-sm font-medium text-white disabled:opacity-40"
            >
              确认删除「{dish.name}」
            </button>
            <button
              type="button"
              aria-label="取消删除"
              onClick={() => setConfirmDelete(false)}
              className="flex-1 rounded-full bg-[#F5F5F7] py-3 text-sm font-medium text-[#636366]"
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label="删除这道菜"
            onClick={() => setConfirmDelete(true)}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-full bg-[#F5F5F7] py-3 text-sm font-medium text-[#636366]"
          >
            <Trash2 size={15} aria-hidden /> 删除这道菜
          </button>
        )}
      </div>

      {/* 大图：全图不裁切，左右翻页，点背景或关闭退出 */}
      {!dish.video_url && lightbox != null && dish.image_urls[lightbox] && (
        <div
          role="dialog"
          aria-label={`${dish.name}大图`}
          className="fade-in fixed inset-0 z-[70] flex flex-col bg-black/95"
        >
          <div className="flex items-center justify-between px-5 pb-2 pt-safe">
            <span className="text-sm tabular-nums text-white/70">
              {lightbox + 1} / {dish.image_urls.length}
            </span>
            <button
              type="button"
              aria-label="关闭大图"
              onClick={() => setLightbox(null)}
              className="flex aspect-square h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white"
            >
              <X size={18} aria-hidden />
            </button>
          </div>
          <button
            type="button"
            aria-label="关闭大图"
            onClick={() => setLightbox(null)}
            className="flex min-h-0 flex-1 items-center justify-center p-0"
          >
            <img
              src={dish.image_urls[lightbox]}
              alt={`${dish.name}图片 ${lightbox + 1} 大图`}
              className="max-h-full w-full object-contain"
            />
          </button>
          {dish.image_urls.length > 1 && (
            <div className="flex items-center justify-center gap-6 px-5 pb-safe pt-2">
              <button
                type="button"
                aria-label="上一张图片"
                disabled={lightbox === 0}
                onClick={() => setLightbox(lightbox - 1)}
                className="flex aspect-square h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white disabled:opacity-30"
              >
                <ChevronLeft size={22} aria-hidden />
              </button>
              <button
                type="button"
                aria-label="下一张图片"
                disabled={lightbox >= dish.image_urls.length - 1}
                onClick={() => setLightbox(lightbox + 1)}
                className="flex aspect-square h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white disabled:opacity-30"
              >
                <ChevronRight size={22} aria-hidden />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-7" aria-label={title}>
      <h3 className="px-1 text-[13px] font-medium text-[#8E8E93]">{title}</h3>
      <div className="mt-2 overflow-hidden rounded-[28px] bg-[#F5F5F7]">{children}</div>
    </section>
  );
}

// 分享文案里的小红书/抖音链接（有链接就走服务端自动识别下载）
function supportedShareUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s，。！？、）】"']+/);
  if (!m) return null;
  const url = m[0].replace(/[.,;]+$/, "");
  return /(^|\.)(xhslink\.com|xiaohongshu\.com|rednote\.com|douyin\.com|iesdouyin\.com)(\/|$|:)/.test(
    url.replace(/^https?:\/\//, ""),
  )
    ? url
    : null;
}

/* ---------------- 添加 / 编辑抽屉 ---------------- */

function EditorSheet({
  dish,
  categories,
  menus,
  currentMenuId,
  onClose,
  invalidate,
  showError,
  setNotice,
}: {
  dish: Dish | null;
  categories: Category[];
  menus: Menu[];
  // 添加菜品默认记进当前菜单；编辑时可改到别的菜单
  currentMenuId: number | null;
  onClose: () => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
}) {
  const isEdit = dish != null;
  // 添加分自动/手动，默认自动；编辑保持全部字段
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [recognized, setRecognized] = useState(false);
  const [autoError, setAutoError] = useState("");
  // 链接加入后台识别队列中（只等入队这一下，下载识别在后台跑，不让人等）
  const [enqueueing, setEnqueueing] = useState(false);
  const lastRecognizedText = useRef("");
  const [rawText, setRawText] = useState("");
  const [name, setName] = useState(dish?.name ?? "");
  const [source, setSource] = useState<Source>(dish?.source ?? "other");
  const [url, setUrl] = useState(dish?.url ?? "");
  // 默认餐次跟实际分类走：优先午餐/晚餐，改名或删掉后用现有的前两个
  const mealNames = categories.filter((c) => c.dimension === "meal").map((c) => c.name);
  const defaultMeals = ["午餐", "晚餐"].filter((m) => mealNames.includes(m));
  const [meals, setMeals] = useState<string[]>(() => {
    if (dish) {
      return mealNames.length > 0
        ? dish.meals.filter((m) => mealNames.includes(m))
        : dish.meals;
    }
    return defaultMeals.length > 0 ? defaultMeals : mealNames.slice(0, 2);
  });
  const [type, setType] = useState<string | null>(() => {
    if (!dish?.type) return null;
    const names = categories.filter((c) => c.dimension === "type").map((c) => c.name);
    return names.length === 0 || names.includes(dish.type) ? dish.type : null;
  });
  const [ingredient, setIngredient] = useState<string | null>(() => {
    if (!dish?.main_ingredient) return null;
    const names = categories
      .filter((c) => c.dimension === "ingredient")
      .map((c) => c.name);
    return names.length === 0 || names.includes(dish.main_ingredient)
      ? dish.main_ingredient
      : null;
  });
  const [status, setStatus] = useState<Status>(dish?.status ?? "want");
  const [menuId, setMenuId] = useState<number | null>(
    dish?.menu_id ?? currentMenuId ?? menus[0]?.id ?? null,
  );
  const [ingredients, setIngredients] = useState(dish?.ingredients ?? "");
  const [steps, setSteps] = useState(dish?.steps ?? "");
  const [note, setNote] = useState(dish?.note ?? "");
  // 全部图片：已有图带 blobKey 保留、新图带 data 上传，第一张即封面
  type EditorImage = {
    preview: string;
    blobKey?: string;
    data?: { dataBase64: string; mimeType: string };
  };
  const [images, setImages] = useState<EditorImage[]>(() =>
    dish
      ? dish.image_urls.map((url, i) => ({
          preview: url,
          blobKey: dish.image_blob_keys[i],
        }))
      : [],
  );
  const removeImage = (index: number) =>
    setImages((prev) => prev.filter((_, i) => i !== index));
  const [video, setVideo] = useState<{
    dataBase64: string;
    mimeType: string;
    fileName: string;
  } | null>(null);
  const [removeVideo, setRemoveVideo] = useState(false);
  const [nameError, setNameError] = useState("");

  // 识别出的分类只保留现在还存在的（改名/删掉的不硬塞），餐次空了用默认餐次兜底
  const normalizeAnalysis = (a: ShareAnalysis): ShareAnalysis => {
    const namesOf = (dim: Dimension) =>
      categories.filter((c) => c.dimension === dim).map((c) => c.name);
    if (categories.length === 0) return a;
    const meals = a.meals.filter((m) => namesOf("meal").includes(m));
    return {
      ...a,
      meals:
        meals.length > 0
          ? meals
          : defaultMeals.length > 0
            ? defaultMeals
            : namesOf("meal").slice(0, 2),
      type: namesOf("type").includes(a.type) ? a.type : "",
      ingredient: namesOf("ingredient").includes(a.ingredient) ? a.ingredient : "",
    };
  };

  const applyAnalysis = (raw: ShareAnalysis) => {
    const a = normalizeAnalysis(raw);
    setName(a.name);
    setSource(a.source);
    setUrl(a.url ?? "");
    setMeals(a.meals);
    setType(a.type || null);
    setIngredient(a.ingredient || null);
    setNameError("");
    return a;
  };

  // 只按文字识别（无链接，或链接识别失败时保留文字版可手动补）
  const recognizeTextOnly = (text: string): boolean => {
    const a = analyzeShareText(text);
    if (!a.name) return false;
    applyAnalysis(a);
    setRecognized(true);
    lastRecognizedText.current = text;
    return true;
  };

  // 有小红书/抖音链接：加入后台识别队列就立刻关抽屉返回，不让人等下载；
  // 首页出现识别中占位卡，好了静默变成正式菜，可马上粘贴下一条排队。
  // 入队本身失败（链接不对等）才留在抽屉里提示，并退回文字识别。
  const recognize = async (textOverride?: string) => {
    const text = textOverride ?? rawText;
    if (!text.trim()) {
      setAutoError("先把抖音 / 小红书的分享文案或链接粘进来");
      return;
    }
    if (!supportedShareUrl(text)) {
      if (!recognizeTextOnly(text)) {
        setAutoError("没识别出菜名，换段文案试试，或切到手动添加");
      } else {
        setAutoError("");
      }
      return;
    }
    if (enqueueing) return;
    setEnqueueing(true);
    setAutoError("");
    try {
      const result = await api.enqueue_import({
        raw_text: text.slice(0, 4000),
        ...(menuId != null ? { menu_id: menuId } : {}),
      });
      const menuName =
        menus.find((m) => m.id === (result.job?.menu_id ?? menuId))?.name ??
        "";
      setNotice(
        result.already_exists
          ? `「${result.dish_name}」已经在菜单里了`
          : `已加入后台识别${menuName ? `（${menuName}）` : ""}，好了自动出现在列表里，可继续粘贴下一条`,
      );
      invalidate();
      onClose();
    } catch (e) {
      const message = e instanceof Error ? e.message : "加入识别队列失败";
      if (recognizeTextOnly(text)) {
        setAutoError(`${message}。已按文字识别填好，可先保存，视频之后手动补`);
      } else {
        setAutoError(`${message}。换段带标题的文案试试，或切到手动添加`);
      }
    } finally {
      setEnqueueing(false);
    }
  };

  // 点「粘贴」读剪贴板填入；读不到（权限/空剪贴板）就提示长按输入框粘贴
  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) throw new Error("empty clipboard");
      setRawText(text);
      setAutoError("");
      if (text !== lastRecognizedText.current) setRecognized(false);
      // 粘进来的带小红书/抖音链接就直接自动识别添加，不用再点按钮
      if (supportedShareUrl(text)) void recognize(text);
    } catch {
      setAutoError("没读到剪贴板，长按输入框粘贴");
    }
  };

  // 多选图片：逐张压缩后追加到图片列表（第一张作封面，详情全部显示）
  const onImagesFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    // 清空选择，删掉后重新选同一张图也能触发
    e.target.value = "";
    if (files.length === 0) return;
    const readAsDataUrl = (blob: Blob) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(blob);
      });
    const processOne = async (file: File): Promise<EditorImage | null> => {
      const ext = file.name.toLowerCase().split(".").pop() ?? "";
      const mimeType =
        file.type ||
        ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" } as Record<string, string>)[ext] ||
        "";
      try {
        // 能解码就统一压成最长边 1600 的 JPEG：大图不超限、HEIC 也能转
        if (mimeType !== "image/gif" && typeof createImageBitmap === "function") {
          try {
            const bitmap = await createImageBitmap(file);
            const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const ctx2d = canvas.getContext("2d");
            if (ctx2d) {
              ctx2d.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
              const blob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, "image/jpeg", 0.85),
              );
              if (blob) {
                const preview = await readAsDataUrl(blob);
                const base64 = preview.split(",")[1] ?? "";
                if (base64) {
                  bitmap.close();
                  return {
                    preview,
                    data: { dataBase64: base64, mimeType: "image/jpeg" },
                  };
                }
              }
            }
            bitmap.close();
          } catch {
            // 解码失败走原文件兜底
          }
        }
        if (!/^image\/(jpeg|png|webp|gif)$/.test(mimeType)) return null;
        if (file.size > 8.5 * 1024 * 1024) return null;
        const preview = await readAsDataUrl(file);
        const base64 = preview.split(",")[1] ?? "";
        if (!base64) return null;
        return { preview, data: { dataBase64: base64, mimeType } };
      } catch {
        return null;
      }
    };
    const processed: EditorImage[] = [];
    for (const file of files) {
      const item = await processOne(file);
      if (item) processed.push(item);
    }
    if (processed.length === 0) {
      setNotice("图片没读出来，换 JPG / PNG 图片试试");
      return;
    }
    if (processed.length < files.length) {
      setNotice(`有 ${files.length - processed.length} 张图读不了，已跳过`);
    }
    setImages((prev) => [...prev, ...processed].slice(0, 20));
  };

  const onVideoFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const mimeType =
      file.type ||
      (file.name.toLowerCase().endsWith(".mov")
        ? "video/quicktime"
        : file.name.toLowerCase().endsWith(".webm")
          ? "video/webm"
          : "video/mp4");
    if (!/^video\/(mp4|quicktime|webm|x-m4v)$/.test(mimeType)) {
      setNotice("视频只支持 MP4 / MOV / WebM / M4V 文件");
      return;
    }
    if (file.size > 64 * 1024 * 1024) {
      setNotice("视频太大了，最大 64 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.split(",")[1] ?? "";
      if (base64) {
        setVideo({ dataBase64: base64, mimeType, fileName: file.name });
        setRemoveVideo(false);
      }
    };
    reader.readAsDataURL(file);
  };

  type SavePayload = {
    menu_id?: number;
    name: string;
    raw_text?: string;
    source: Source;
    url: string | null;
    meals: string[];
    type: string | null;
    tags: string[];
    main_ingredient: string | null;
    ingredients: string;
    steps: string;
    note: string;
    status: Status;
    images: ({ dataBase64: string; mimeType: string } | { blob_key: string })[];
    video?: { dataBase64: string; mimeType: string; fileName: string };
  };

  const save = useMutation({
    mutationFn: async (override?: Partial<SavePayload>) => {
      const rawUrl = (override?.url !== undefined ? override.url : url) ?? "";
      const normalizedUrl = rawUrl.trim()
        ? /^https?:\/\//i.test(rawUrl.trim())
          ? rawUrl.trim()
          : `https://${rawUrl.trim()}`
        : null;
      const payload: SavePayload = {
        ...(menuId != null ? { menu_id: menuId } : {}),
        name: name.trim(),
        // 分享文案一并交给服务端补标签等推断字段（截断到服务端上限）
        ...(!isEdit && mode === "auto" && rawText.trim()
          ? { raw_text: rawText.slice(0, 4000) }
          : {}),
        source,
        url: normalizedUrl,
        meals,
        type,
        tags: dish?.tags ?? [],
        main_ingredient: ingredient,
        ingredients,
        steps,
        note,
        status,
        images: images.flatMap(
          (im): SavePayload["images"] =>
            im.data ? [im.data] : im.blobKey ? [{ blob_key: im.blobKey }] : [],
        ),
        ...(video ? { video } : {}),
        ...override,
      };
      if (isEdit) {
        return api.update_dish({
          id: dish.id,
          ...payload,
          remove_video: removeVideo,
        });
      }
      return api.add_dish(payload);
    },
    onSuccess: (_data, override) => {
      setNotice(isEdit ? "已保存" : `已记下「${(override?.name ?? name).trim()}」`);
      invalidate();
      onClose();
    },
    onError: showError,
  });

  const submit = () => {
    if (enqueueing) return;
    if (!isEdit && mode === "auto") {
      if (!rawText.trim() && !name.trim()) {
        setAutoError("先粘贴分享文案或链接，点「识别并添加」");
        return;
      }
      // 粘了链接直接点保存也自动识别下载添加，不用先点识别
      if (
        supportedShareUrl(rawText) &&
        rawText !== lastRecognizedText.current
      ) {
        void recognize();
        return;
      }
      // 粘了文案直接点保存也自动分析，不用先点识别
      const needsAnalysis = rawText.trim() !== "" && rawText !== lastRecognizedText.current;
      if (needsAnalysis) {
        const a = analyzeShareText(rawText);
        if (!a.name) {
          setAutoError("没识别出菜名，换段文案试试，或切到手动添加");
          return;
        }
        const normalized = applyAnalysis(a);
        setRecognized(true);
        lastRecognizedText.current = rawText;
        setAutoError("");
        save.mutate({
          name: normalized.name,
          source: normalized.source,
          url: normalized.url,
          meals: normalized.meals,
          type: normalized.type || null,
          tags: [],
          main_ingredient: normalized.ingredient || null,
        });
        return;
      }
      if (!name.trim()) {
        setAutoError("先粘贴分享文案或链接，点「识别并添加」");
        return;
      }
    }
    if (!name.trim()) {
      setNameError("先给这道菜起个名字");
      return;
    }
    if (meals.length === 0) {
      setNotice("至少选一个餐次，不然在餐次里找不到这道菜");
      return;
    }
    setNameError("");
    save.mutate(undefined);
  };

  const toggleIn = (list: string[], value: string, set: (v: string[]) => void) =>
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const catsOf = (dim: Dimension) => categories.filter((c) => c.dimension === dim);

  const nameField = (
    <FieldGroup title="菜名">
      <input
        {...FIELDS.add_dish.name}
        aria-label="菜名"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          if (e.target.value.trim()) setNameError("");
        }}
        placeholder="这道菜叫什么"
        className="h-12 w-full rounded-[20px] bg-[#F5F5F7] px-4 text-[16px] font-medium placeholder:font-normal placeholder:text-[#AEAEB2]"
      />
      {nameError && <p className="mt-2 px-1 text-sm text-[#B3261E]">{nameError}</p>}
    </FieldGroup>
  );

  const sourceField = (
    <FieldGroup title="来源">
      <div className="flex rounded-full bg-[#F5F5F7] p-1" role="radiogroup" aria-label="来源">
        {(["douyin", "xiaohongshu", "other"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={source === s}
            onClick={() => setSource(s)}
            className={`flex-1 rounded-full py-2 text-sm transition ${
              source === s
                ? "bg-white font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.10)]"
                : "text-[#8E8E93]"
            }`}
          >
            {SOURCE_LABEL[s]}
          </button>
        ))}
      </div>
      <input
        {...FIELDS.add_dish.url}
        aria-label="原文链接"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="原文链接（可空）"
        inputMode="url"
        className="mt-2 h-12 w-full rounded-[20px] bg-[#F5F5F7] px-4 text-[15px] placeholder:text-[#AEAEB2]"
      />
    </FieldGroup>
  );

  const mealsField = (
    <FieldGroup title="餐次" hint="可多选">
      <ChipSelect
        options={catsOf("meal").map((c) => c.name)}
        selected={meals}
        onToggle={(v) => toggleIn(meals, v, setMeals)}
        ariaLabel="餐次"
      />
    </FieldGroup>
  );

  const typeField = (
    <FieldGroup title="类型">
      <ChipSelect
        options={catsOf("type").map((c) => c.name)}
        selected={type ? [type] : []}
        onToggle={(v) => setType(type === v ? null : v)}
        ariaLabel="类型"
      />
    </FieldGroup>
  );

  const ingredientField = (
    <FieldGroup title="主食材">
      <ChipSelect
        options={catsOf("ingredient").map((c) => c.name)}
        selected={ingredient ? [ingredient] : []}
        onToggle={(v) => setIngredient(ingredient === v ? null : v)}
        ariaLabel="主食材"
      />
    </FieldGroup>
  );

  const statusField = (
    <FieldGroup title="状态">
      <div className="flex rounded-full bg-[#F5F5F7] p-1" role="radiogroup" aria-label="状态">
        {(["want", "done", "favorite"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={status === s}
            onClick={() => setStatus(s)}
            className={`flex-1 rounded-full py-2 text-sm transition ${
              status === s
                ? "bg-white font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.10)]"
                : "text-[#8E8E93]"
            }`}
          >
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
    </FieldGroup>
  );

  // 所属菜单：添加默认当前菜单，点别的菜单名就记进/移到那份菜单
  const renderMenuField = (compact: boolean) =>
    menus.length > 0 ? (
      <FieldGroup title="所属菜单" compact={compact}>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="所属菜单">
          {menus.map((menu) => {
            const active = menu.id === menuId;
            return (
              <button
                key={menu.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`记进${menu.name}`}
                onClick={() => setMenuId(menu.id)}
                className={`rounded-full text-sm transition ${
                  compact ? "px-3.5 py-1.5" : "px-4 py-2"
                } ${
                  active
                    ? "bg-[#1C1C1E] font-medium text-white"
                    : "bg-[#F5F5F7] text-[#3A3A3C]"
                }`}
              >
                {menu.name}
              </button>
            );
          })}
        </div>
      </FieldGroup>
    ) : null;

  // 全部图片：可多选、逐张删除，第一张作封面，详情页全部全图显示
  const renderImagesField = (compact: boolean) => (
    <FieldGroup
      title={images.length > 0 ? `图片 · ${images.length} 张` : "图片"}
      hint="可多选，第一张作封面，详情页全部显示"
      compact={compact}
    >
      <div className="grid grid-cols-3 gap-2.5">
        {images.map((im, i) => (
          <div key={`${im.preview.slice(0, 64)}-${i}`} className="relative">
            <img
              src={im.preview}
              alt={`第 ${i + 1} 张图片预览`}
              className="aspect-square w-full rounded-[18px] object-cover"
            />
            {i === 0 && (
              <span className="absolute bottom-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white">
                封面
              </span>
            )}
            <button
              type="button"
              aria-label={`移除第 ${i + 1} 张图片`}
              onClick={() => removeImage(i)}
              className="absolute -right-1.5 -top-1.5 flex aspect-square h-6 w-6 min-h-0 items-center justify-center rounded-full bg-black/50 p-0 text-white backdrop-blur"
            >
              <X size={12} aria-hidden />
            </button>
          </div>
        ))}
        {images.length < 20 && (
          <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-[18px] bg-[#F5F5F7] text-sm font-medium text-[#636366]">
            <ImagePlus size={20} aria-hidden />
            {images.length > 0 ? "再加图片" : "上传图片"}
            <input
              type="file"
              accept="image/*"
              multiple
              aria-label="上传图片，可多选"
              onChange={onImagesFile}
              className="hidden"
            />
          </label>
        )}
      </div>
    </FieldGroup>
  );

  // 原视频组（按原截图）：组外小标题 + 浅灰大圆角按钮居中 + 下方灰色说明；
  // 手动添加放在主食材之后、食材之前，编辑页同样式。
  const renderVideoField = (compact: boolean) => (
    <FieldGroup title="原视频" compact={compact}>
      {video ? (
        <div className="flex items-center justify-between gap-2 rounded-[24px] bg-[#F5F5F7] px-4 py-4">
          <span className="flex min-w-0 items-center gap-2 text-[15px] text-[#636366]">
            <Film size={18} className="shrink-0" aria-hidden />
            <span className="truncate">{video.fileName}</span>
          </span>
          <button
            type="button"
            aria-label="移除待保存的视频"
            onClick={() => {
              setVideo(null);
            }}
            className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-sm font-medium text-[#636366]"
          >
            移除
          </button>
        </div>
      ) : dish?.video_url && !removeVideo ? (
        <div className="flex items-center justify-between gap-2 rounded-[24px] bg-[#F5F5F7] px-4 py-4">
          <span className="flex min-w-0 items-center gap-2 text-[15px]">
            <Film size={18} className="shrink-0 text-[#636366]" aria-hidden />
            <span className="truncate">
              已存原视频{dish.video_size ? ` · ${formatSize(dish.video_size)}` : ""}
            </span>
          </span>
          <span className="flex shrink-0 gap-2">
            <label className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-sm font-medium text-[#636366]">
              替换
              <input
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.m4v"
                aria-label="替换原视频"
                onChange={onVideoFile}
                className="hidden"
              />
            </label>
            <button
              type="button"
              aria-label="删除已存的原视频"
              onClick={() => setRemoveVideo(true)}
              className="rounded-full bg-white px-3.5 py-1.5 text-sm font-medium text-[#636366]"
            >
              删除
            </button>
          </span>
        </div>
      ) : (
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-[24px] bg-[#F5F5F7] py-[22px] text-[16px] font-medium text-[#636366]">
          <Film size={20} aria-hidden />
          {removeVideo ? "已标记删除，点这里重新上传" : "上传原视频"}
          <input
            type="file"
            accept="video/mp4,video/quicktime,video/webm,.m4v"
            aria-label="上传原视频"
            onChange={onVideoFile}
            className="hidden"
          />
        </label>
      )}
      <p className="mt-2 px-1 text-[13px] text-[#AEAEB2]">
        存进菜单自己的存储，原文删了也能看；最大 64 MB
      </p>
    </FieldGroup>
  );

  const ingredientsField = (
    <FieldGroup title="食材" hint="一行一种，没核实到的先留空">
      <GrowTextarea
        {...FIELDS.add_dish.ingredients}
        aria-label="食材清单，一行一种"
        value={ingredients}
        onChange={(e) => setIngredients(e.target.value)}
        placeholder={"牛肉 200g\n番茄 2 个\n米饭 1 碗"}
        rows={4}
        className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
      />
    </FieldGroup>
  );

  const stepsField = (
    <FieldGroup title="做法" hint="一行一步">
      <GrowTextarea
        {...FIELDS.add_dish.steps}
        aria-label="做法步骤，一行一步"
        value={steps}
        onChange={(e) => setSteps(e.target.value)}
        placeholder={"牛肉切块焯水\n番茄炒出汁\n加水炖 20 分钟，浇在饭上"}
        rows={4}
        className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
      />
    </FieldGroup>
  );

  const noteField = (
    <FieldGroup title="备注">
      <GrowTextarea
        {...FIELDS.add_dish.note}
        aria-label="备注"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="比如：少放盐、孩子爱吃、下次试试加鸡蛋"
        rows={2}
        className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
      />
    </FieldGroup>
  );

  // 手动添加：菜名卡只留菜名输入（图片统一走下方多选，第一张作封面），
  // 餐次 / 类型 / 主食材 / 原视频 / 食材 / 做法 / 备注全部展开，无折叠。
  const manualHeader = (
    <div className="mt-4 rounded-[24px] bg-[#F5F5F7] p-4">
      <p className="text-[13px] text-[#8E8E93]">菜名</p>
      <input
        {...FIELDS.add_dish.name}
        aria-label="菜名"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          if (e.target.value.trim()) setNameError("");
        }}
        placeholder="这道菜叫什么"
        className="mt-0.5 w-full border-b border-black/[0.08] bg-transparent pb-2 text-[17px] font-medium placeholder:font-normal placeholder:text-[#AEAEB2] focus:border-black/25"
      />
      {nameError && <p className="mt-1.5 text-sm text-[#B3261E]">{nameError}</p>}
    </div>
  );

  const manualMealsField = (
    <FieldGroup title="餐次（可多选）" compact>
      <ChipSelect
        compact
        options={catsOf("meal").map((c) => c.name)}
        selected={meals}
        onToggle={(v) => toggleIn(meals, v, setMeals)}
        ariaLabel="餐次"
      />
    </FieldGroup>
  );

  const manualTypeField = (
    <FieldGroup title="类型" compact>
      <ChipSelect
        compact
        options={catsOf("type").map((c) => c.name)}
        selected={type ? [type] : []}
        onToggle={(v) => setType(type === v ? null : v)}
        ariaLabel="类型"
      />
    </FieldGroup>
  );

  const manualIngredientField = (
    <FieldGroup title="主食材" compact>
      <ChipSelect
        compact
        options={catsOf("ingredient").map((c) => c.name)}
        selected={ingredient ? [ingredient] : []}
        onToggle={(v) => setIngredient(ingredient === v ? null : v)}
        ariaLabel="主食材"
      />
    </FieldGroup>
  );

  const manualIngredientsField = (
    <FieldGroup title="食材" compact>
      <GrowTextarea
        {...FIELDS.add_dish.ingredients}
        aria-label="食材清单，一行一种"
        value={ingredients}
        onChange={(e) => setIngredients(e.target.value)}
        placeholder="一行一种，如：鸡腿 250克"
        rows={2}
        className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
      />
    </FieldGroup>
  );

  const manualStepsField = (
    <FieldGroup title="做法" compact>
      <GrowTextarea
        {...FIELDS.add_dish.steps}
        aria-label="做法步骤，一行一步"
        value={steps}
        onChange={(e) => setSteps(e.target.value)}
        placeholder="一步一行"
        rows={2}
        className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
      />
    </FieldGroup>
  );

  const manualNoteField = (
    <FieldGroup title="备注" compact>
      <GrowTextarea
        {...FIELDS.add_dish.note}
        aria-label="备注"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="选填"
        rows={1}
        className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
      />
    </FieldGroup>
  );

  const summaryChips = [
    ...meals,
    ...(type ? [type] : []),
    ...(ingredient ? [ingredient] : []),
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 backdrop-blur-[2px]">
      <button
        type="button"
        aria-label="关闭编辑"
        disabled={save.isPending || enqueueing}
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default"
      />
      <div
        role="dialog"
        aria-label={isEdit ? "编辑菜品" : "添加菜品"}
        className="sheet-up relative flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-[28px] bg-white shadow-2xl"
      >
        <div aria-hidden className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-[#D1D1D6]" />
        <div className="relative flex items-center justify-between px-5 py-3">
          <button
            type="button"
            aria-label="取消"
            disabled={save.isPending || enqueueing}
            onClick={onClose}
            className="rounded-full bg-[#F5F5F7] px-4 py-2 text-sm font-medium text-[#636366] disabled:opacity-40"
          >
            取消
          </button>
          <h2 className="absolute left-1/2 -translate-x-1/2 text-[16px] font-semibold">
            {isEdit ? "编辑菜品" : "添加菜品"}
          </h2>
          <button
            type="button"
            aria-label="保存菜品"
            disabled={save.isPending || enqueueing}
            onClick={submit}
            className="rounded-full bg-[#1C1C1E] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
          >
            {enqueueing ? "加入中" : save.isPending ? "保存中" : "保存"}
          </button>
        </div>

        {!isEdit && (
          <div className="px-5 pb-1">
            <div
              className="flex rounded-full bg-[#F5F5F7] p-1"
              role="tablist"
              aria-label="添加方式"
            >
              {(
                [
                  ["auto", "自动添加"],
                  ["manual", "手动添加"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  aria-label={label}
                  onClick={() => setMode(m)}
                  className={`flex-1 rounded-full py-2.5 text-[15px] transition ${
                    mode === m
                      ? "bg-white font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.10)]"
                      : "text-[#8E8E93]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          className={`overflow-y-auto overscroll-contain px-5 ${
            !isEdit && mode === "manual" ? "pb-6" : "pb-10"
          }`}
        >
          {isEdit ? (
            <>
              {nameField}
              {renderMenuField(false)}
              {sourceField}
              {mealsField}
              {typeField}
              {ingredientField}
              {statusField}
              {renderImagesField(false)}
              {renderVideoField(false)}
              {ingredientsField}
              {stepsField}
              {noteField}
            </>
          ) : mode === "auto" ? (
            <>
              <FieldGroup
                title="粘贴抖音 / 小红书分享文案或链接"
                action={
                  <button
                    type="button"
                    aria-label="粘贴剪贴板文案"
                    onClick={() => void pasteFromClipboard()}
                    className="flex min-h-0 items-center gap-1 rounded-full bg-[#F5F5F7] px-3 py-1.5 text-[13px] font-medium text-[#3A3A3C] active:opacity-70"
                  >
                    <ClipboardPaste size={14} aria-hidden />
                    粘贴
                  </button>
                }
              >
                <GrowTextarea
                  aria-label="粘贴抖音或小红书分享文案"
                  value={rawText}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    if (e.target.value.trim()) setAutoError("");
                    // 文案改了，旧的识别结果就不再算数，免得看着对不上
                    if (e.target.value !== lastRecognizedText.current) {
                      setRecognized(false);
                    }
                  }}
                  placeholder="把整段分享文案或链接粘进来，自动识别添加，原视频和封面一起存好…"
                  rows={4}
                  className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
                />
                {autoError && (
                  <p className="mt-2 px-1 text-sm text-[#B3261E]">{autoError}</p>
                )}
              </FieldGroup>
              <button
                type="button"
                aria-label="后台识别添加"
                disabled={enqueueing}
                onClick={() => void recognize()}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[#1C1C1E] py-3.5 text-[16px] font-semibold text-white active:opacity-80 disabled:opacity-60"
              >
                {enqueueing ? (
                  <LoaderCircle size={18} className="animate-spin" aria-hidden />
                ) : (
                  <Sparkles size={18} aria-hidden />
                )}
                {enqueueing ? "加入中…" : "后台识别添加"}
              </button>
              <p className="mt-3 text-center text-[13px] text-[#8E8E93]">
                点了立刻返回，视频、封面、食材、做法在后台自动识别存好，可连续粘贴多条排队
              </p>
              {renderMenuField(false)}

              {recognized && (
                <FieldGroup title="识别结果">
                  <div className="rounded-[24px] bg-[#F5F5F7] p-4">
                    <input
                      {...FIELDS.add_dish.name}
                      aria-label="识别出的菜名，可修改"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="菜名"
                      className="w-full bg-transparent text-[19px] font-bold placeholder:text-[#AEAEB2]"
                    />
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {summaryChips.map((chip, i) => (
                        <span
                          key={`${i}-${chip}`}
                          className="rounded-full bg-white px-3 py-1 text-[13px] text-[#3A3A3C]"
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                    <p className="mt-3.5 text-[13px] text-[#8E8E93]">
                      分类已自动填好，可改
                    </p>
                    <div className="[&>section]:mt-4">
                      {mealsField}
                      {typeField}
                              {ingredientField}
                    </div>
                  </div>
                </FieldGroup>
              )}
              {recognized && renderImagesField(false)}
              <p className="mt-7 text-center text-sm text-[#AEAEB2]">
                {recognized ? "不用手写，点保存就行" : "粘贴链接点后台识别，菜名分类食材做法自动填好，原视频封面一起存"}
              </p>
            </>
          ) : (
            <>
              {manualHeader}
              {renderMenuField(true)}
              {renderImagesField(true)}
              {manualMealsField}
              {manualTypeField}
              {manualIngredientField}
              {renderVideoField(true)}
              {manualIngredientsField}
              {manualStepsField}
              {manualNoteField}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// 多行输入框随内容自动增高：换行就长高，不裁字；rows 是最少行数。
function GrowTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { rows = 2, style, ...rest } = props;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [props.value]);
  return (
    <textarea
      ref={ref}
      rows={rows}
      {...rest}
      style={{
        ...style,
        // 15px 字号 × 1.5 行高 + 上下各 14px 内边距
        minHeight: rows * 22.5 + 28,
        maxHeight: "45dvh",
        overflowY: "auto",
      }}
    />
  );
}

function FieldGroup({
  title,
  hint,
  compact,
  action,
  children,
}: {
  title: string;
  hint?: string;
  compact?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={compact ? "mt-4" : "mt-6"} aria-label={title}>
      <div className="flex items-center justify-between px-1">
        <h3 className="text-[13px] font-medium text-[#8E8E93]">{title}</h3>
        {action}
      </div>
      <div className={compact ? "mt-1.5" : "mt-2"}>{children}</div>
      {hint && <p className="mt-1.5 px-1 text-xs text-[#AEAEB2]">{hint}</p>}
    </section>
  );
}

function ChipSelect({
  options,
  selected,
  onToggle,
  ariaLabel,
  compact,
}: {
  options: string[];
  selected: string[];
  onToggle: (value: string) => void;
  ariaLabel: string;
  compact?: boolean;
}) {
  if (options.length === 0) {
    return <p className="px-1 text-sm text-[#AEAEB2]">还没有分类，去「分类」页管理添加</p>;
  }
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = selected.includes(option);
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            aria-label={`${ariaLabel} ${option}`}
            onClick={() => onToggle(option)}
            className={`rounded-full text-sm transition ${
              compact ? "px-3.5 py-1.5" : "px-4 py-2"
            } ${
              active
                ? "bg-[#1C1C1E] font-medium text-white"
                : "bg-[#F5F5F7] text-[#3A3A3C]"
            }`}
          >
            {option}
          </button>
        );
      })}
    </div>
  );
}
