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
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Heart,
  ImagePlus,
  Film,
  Layers,
  LayoutGrid,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  UserRound,
  UtensilsCrossed,
  X,
} from "lucide-react";

const FIELDS = actionFields<typeof Actions>();

type Dish = ApiResponse<typeof api, "list_dishes">["dishes"][number];
type Category = ApiResponse<typeof api, "list_categories">["categories"][number];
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

// 自动分析分享文案：菜名 + 来源 + 链接 + 餐次/类型/主食材全部推断好。
function analyzeShareText(raw: string): ShareAnalysis {
  const text = raw.trim();
  const urlMatch = text.match(/https?:\/\/[^\s，。！？、）】"']+/);
  const url = urlMatch ? urlMatch[0].replace(/[.,;]+$/, "") : null;
  let source: Source = "other";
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

  return { name, url, source, meals, type, ingredient };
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
  const dishesQuery = useQuery({
    queryKey: ["dishes"],
    queryFn: () => api.list_dishes({}),
  });
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.list_categories({}),
  });

  const [tab, setTab] = useState<Tab>(() => readDefaultTab());
  const [defaultTab, setDefaultTab] = useState<Tab>(() => readDefaultTab());
  const [drawOnlyWant, setDrawOnlyWant] = useState<boolean>(() =>
    readDrawOnlyWant(),
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<Status | "all">("all");
  // 餐次是一级入口：全部 / 早餐 / 午餐 / 晚餐 / 加餐
  const [mealFilter, setMealFilter] = useState<string>("all");
  const [subFilters, setSubFilters] = useState<SubFilters>({});
  const [detailId, setDetailId] = useState<number | null>(null);
  const [editor, setEditor] = useState<{ dish: Dish | null } | null>(null);
  const [notice, setNotice] = useState("");

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["dishes"] });
    void queryClient.invalidateQueries({ queryKey: ["categories"] });
  };
  const showError = (e: unknown) =>
    setNotice(e instanceof Error ? e.message : "操作失败，请重试");

  const dishes = dishesQuery.data?.dishes ?? [];
  const categories = categoriesQuery.data?.categories ?? [];
  const detailDish = detailId != null ? dishes.find((d) => d.id === detailId) : undefined;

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
  const overlayOpen = editor != null || detailDish != null;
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
    name === "all" ? dishes.length : dishes.filter((d) => d.meals.includes(name)).length;
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dishes.filter((d) => {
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
  }, [dishes, search, statusFilter, mealFilter, subFilters]);

  // 切到分类页时回到顶部，先看到第一组餐次
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);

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
                <h1 className="text-[34px] font-bold leading-tight tracking-tight">菜单</h1>
                <p className="mt-1 text-sm text-[#8E8E93]">
                  {dishes.length > 0
                    ? `收藏了 ${dishes.length} 道好吃的饭`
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
              ) : dishes.length === 0 ? (
                <EmptyState
                  title="还没有收藏的菜"
                  hint="在抖音或小红书看到想吃的，复制分享文案粘进来"
                  actionLabel="添加第一道菜"
                  onAction={() => setEditor({ dish: null })}
                />
              ) : visible.length === 0 ? (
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
                  {visible.map((dish, i) => (
                    <DishRow
                      key={dish.id}
                      dish={dish}
                      last={i === visible.length - 1}
                      onOpen={() => setDetailId(dish.id)}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        ) : tab === "draw" ? (
          <DrawView
            dishes={dishes}
            mealOptions={mealOptions}
            loading={loading}
            initialOnlyWant={drawOnlyWant}
            onOpenDish={(id) => setDetailId(id)}
            onAddDish={() => setEditor({ dish: null })}
          />
        ) : tab === "mine" ? (
          <MineView
            dishes={dishes}
            categories={categories}
            loading={loading}
            loadFailed={!!loadError}
            onRetry={() => {
              void dishesQuery.refetch();
              void categoriesQuery.refetch();
            }}
            onOpenDish={(id) => setDetailId(id)}
            onGoStatus={(st) => {
              setSearch("");
              setMealFilter("all");
              setSubFilters({});
              setStatusFilter(st);
              setTab("home");
            }}
            onGoCategories={() => setTab("categories")}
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
          />
        ) : (
          <CategoriesView
            categories={categories}
            dishes={dishes}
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
              setTab("home");
            }}
            invalidate={invalidate}
            showError={showError}
            setNotice={setNotice}
          />
        )}
      </main>

      {/* 毛玻璃悬浮小底栏 */}
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 flex justify-center pb-safe"
      >
        <div className="mb-3 flex items-center gap-1 rounded-full border border-black/[0.04] bg-white/70 px-2 py-1.5 shadow-[0_8px_28px_rgba(0,0,0,0.10)] backdrop-blur-xl">
          <TabButton
            label="菜单"
            active={tab === "home" && detailId == null}
            onClick={() => {
              setTab("home");
              setDetailId(null);
            }}
            icon={<UtensilsCrossed size={20} strokeWidth={1.8} aria-hidden />}
          />
          <TabButton
            label="分类"
            active={tab === "categories"}
            onClick={() => {
              setTab("categories");
              setDetailId(null);
            }}
            icon={<LayoutGrid size={20} strokeWidth={1.8} aria-hidden />}
          />
          <TabButton
            label="抽一顿"
            active={tab === "draw"}
            onClick={() => {
              setTab("draw");
              setDetailId(null);
            }}
            icon={<Layers size={20} strokeWidth={1.8} aria-hidden />}
          />
          <TabButton
            label="我的"
            active={tab === "mine"}
            onClick={() => {
              setTab("mine");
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

      {detailDish && (
        <DetailView
          dish={detailDish}
          onClose={() => setDetailId(null)}
          onEdit={() => setEditor({ dish: detailDish })}
          invalidate={invalidate}
          showError={showError}
          setNotice={setNotice}
          onDeleted={() => setDetailId(null)}
        />
      )}

      {editor && (
        <EditorSheet
          dish={editor.dish}
          categories={categories}
          onClose={() => setEditor(null)}
          invalidate={invalidate}
          showError={showError}
          setNotice={setNotice}
        />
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
      className={`flex w-[3.4rem] flex-col items-center gap-0.5 rounded-full px-2 py-1.5 transition ${
        active ? "bg-[#EDEDEF] text-[#1C1C1E]" : "text-[#8E8E93]"
      }`}
    >
      {icon}
      <span className="text-[9.5px] leading-none">{label}</span>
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

function DishRow({
  dish,
  last,
  onOpen,
}: {
  dish: Dish;
  last: boolean;
  onOpen: () => void;
}) {
  const chips = [
    ...(dish.type ? [dish.type] : []),
    ...(dish.main_ingredient ? [dish.main_ingredient] : []),
  ];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`查看${dish.name}`}
      className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left active:bg-black/[0.03]"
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
      <ChevronRight size={17} className="shrink-0 text-[#C7C7CC]" aria-hidden />
    </button>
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
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F5F5F7] text-[#1C1C1E]">
        {icon}
      </span>
      <span
        className={`-mb-2 flex min-w-0 flex-1 items-center gap-2 pb-2 ${
          last ? "" : "border-b border-black/[0.05]"
        }`}
      >
        <span className="flex-1 truncate text-[15px] font-medium">{label}</span>
        {hint && (
          <span className="shrink-0 text-[13px] tabular-nums text-[#8E8E93]">
            {hint}
          </span>
        )}
        <ChevronRight size={16} aria-hidden className="shrink-0 text-[#C7C7CC]" />
      </span>
    </button>
  );
}

function MineView({
  dishes,
  categories,
  loading,
  loadFailed,
  onRetry,
  onOpenDish,
  onGoStatus,
  onGoCategories,
  onAddDish,
  setNotice,
  defaultTab,
  onDefaultTabChange,
  drawOnlyWant,
  onDrawOnlyWantChange,
}: {
  dishes: Dish[];
  categories: Category[];
  loading: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  onOpenDish: (id: number) => void;
  onGoStatus: (status: Status | "all") => void;
  onGoCategories: () => void;
  onAddDish: () => void;
  setNotice: (text: string) => void;
  defaultTab: Tab;
  onDefaultTabChange: (tab: Tab) => void;
  drawOnlyWant: boolean;
  onDrawOnlyWantChange: (value: boolean) => void;
}) {
  // 设置 / 导出单独开页面，不在「我的」页展开
  const [subPage, setSubPage] = useState<"settings" | "export" | null>(null);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [subPage]);
  const countOf = (st: Status) => dishes.filter((d) => d.status === st).length;
  const doneTimes = dishes.reduce((sum, d) => sum + d.done_count, 0);
  const videoCount = dishes.filter((d) => d.video_url).length;
  const imageCount = dishes.reduce((sum, d) => sum + d.image_urls.length, 0);
  const visibleCategories = categories.filter((c) => c.dimension !== "tag");
  const recent = dishes.slice(0, 5);

  const stats: { label: string; value: number; status: Status | "all" }[] = [
    { label: "全部", value: dishes.length, status: "all" },
    { label: "想做", value: countOf("want"), status: "want" },
    { label: "做过", value: countOf("done"), status: "done" },
    { label: "收藏", value: countOf("favorite"), status: "favorite" },
  ];

  const exportMenu = () => {
    if (dishes.length === 0) {
      setNotice("菜单还是空的，先添加一道菜再导出");
      return;
    }
    const payload = {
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
    a.download = `菜单-${stamp}.json`;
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
    const lines = [`我的菜单 · 共 ${dishes.length} 道`];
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
        onClick={() => setSubPage(null)}
        className="flex items-center gap-1 rounded-full bg-[#F5F5F7] py-2 pl-2.5 pr-4 text-sm font-medium"
      >
        <ArrowLeft size={17} aria-hidden /> 我的
      </button>
      <h1 className="mt-4 text-[34px] font-bold leading-tight tracking-tight">
        {title}
      </h1>
    </header>
  );

  if (subPage === "settings") {
    return (
      <div className="fade-in">
        {subPageHeader("设置")}

        <section aria-label="通用设置" className="mt-6">
          <div className="rounded-[28px] bg-[#F5F5F7] px-5 py-5">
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
            <div className="mt-5 flex items-center gap-3 border-t border-black/[0.05] pt-5">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">
                  抽一顿默认只抽想做
                </span>
                <span className="mt-0.5 block text-[13px] text-[#AEAEB2]">
                  打开抽一顿时自动带上「只抽想做」
                </span>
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

        <section aria-label="数据统计" className="mt-5">
          <h2 className="px-1 text-[13px] font-medium text-[#8E8E93]">
            数据统计
          </h2>
          <div className="mt-2 rounded-[28px] bg-[#F5F5F7] px-5 py-3">
            <dl className="text-sm tabular-nums">
              {[
                ["菜品总数", `${dishes.length} 道`],
                [
                  "想做 / 做过 / 收藏",
                  `${countOf("want")} / ${countOf("done")} / ${countOf("favorite")}`,
                ],
                ["一共做过", `${doneTimes} 次`],
                ["分类", `${visibleCategories.length} 个`],
                ["已存原视频", `${videoCount} 道`],
                ["图片", `${imageCount} 张`],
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

        <section aria-label="关于菜单" className="mt-5">
          <h2 className="px-1 text-[13px] font-medium text-[#8E8E93]">
            关于菜单
          </h2>
          <p className="mt-2 px-1 text-sm leading-relaxed text-[#8E8E93]">
            记录在抖音、小红书看到的好吃的饭，按餐次、类型、主食材分类，想吃时抽一顿。菜品、图片和原视频都保存在这个应用里。
          </p>
        </section>
      </div>
    );
  }

  if (subPage === "export") {
    return (
      <div className="fade-in">
        {subPageHeader("导出菜单")}
        <p className="mt-0.5 text-[13px] tabular-nums text-[#8E8E93]">
          {dishes.length > 0
            ? `共 ${dishes.length} 道菜，选一种方式带走`
            : "菜单还是空的，先添加一道菜再导出"}
        </p>
        <div className="mt-6 flex flex-col gap-3">
          <button
            type="button"
            aria-label="导出菜单 JSON 文件"
            onClick={exportMenu}
            className="flex items-center gap-4 rounded-[28px] bg-[#1C1C1E] px-5 py-5 text-left text-white active:scale-[0.99]"
          >
            <Download size={22} strokeWidth={1.8} aria-hidden className="shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">JSON 文件</span>
              <span className="mt-0.5 block text-[13px] text-white/60">
                含分类、食材和做法，适合备份
              </span>
            </span>
            <ChevronRight size={17} aria-hidden className="shrink-0 text-white/40" />
          </button>
          <button
            type="button"
            aria-label="复制菜单文本清单"
            onClick={() => void copyMenuList()}
            className="flex items-center gap-4 rounded-[28px] bg-[#F5F5F7] px-5 py-5 text-left active:scale-[0.99]"
          >
            <Copy size={22} strokeWidth={1.8} aria-hidden className="shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">文本清单</span>
              <span className="mt-0.5 block text-[13px] text-[#8E8E93]">
                按想做 / 做过 / 收藏复制到剪贴板
              </span>
            </span>
            <ChevronRight size={17} aria-hidden className="shrink-0 text-[#C7C7CC]" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <header className="flex flex-col items-center pt-5 text-center">
        <span
          aria-hidden
          className="flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full bg-white/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_10px_28px_rgba(0,0,0,0.07)] backdrop-blur-xl"
        >
          <ChefHat size={34} strokeWidth={1.3} className="text-[#1C1C1E]/75" />
        </span>
        <h1 className="mt-3 text-[28px] font-bold leading-tight tracking-tight">
          我的菜单
        </h1>
        <p className="mt-1 text-sm tabular-nums text-[#8E8E93]">
          {loading
            ? "正在打开菜单…"
            : dishes.length > 0
              ? `收藏了 ${dishes.length} 道好吃的饭`
              : "把抖音、小红书看到的好吃的记下来"}
        </p>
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
          {/* 统计卡：点任意一格去菜单页看对应状态 */}
          <section
            aria-label="菜单统计"
            className="mt-5 grid grid-cols-4 overflow-hidden rounded-[24px] border border-black/[0.03] bg-white/80 shadow-[0_10px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl"
          >
            {stats.map((s, i) => (
              <button
                key={s.label}
                type="button"
                aria-label={`查看${s.label}的菜，共 ${s.value} 道`}
                onClick={() => onGoStatus(s.status)}
                className={`flex flex-col items-center gap-1 py-4 active:bg-black/[0.03] ${
                  i > 0 ? "border-l border-black/[0.03]" : ""
                }`}
              >
                <span className="text-[26px] font-bold leading-none tabular-nums">
                  {loading ? "–" : s.value}
                </span>
                <span className="text-xs text-[#8E8E93]">{s.label}</span>
              </button>
            ))}
          </section>

          {/* 收藏 / 做过 / 最近添加 */}
          <div className="mt-3">
            <MineRow
              icon={<Heart size={17} strokeWidth={1.8} aria-hidden />}
              label="我的收藏"
              hint={`${countOf("favorite")} 道`}
              onClick={() => onGoStatus("favorite")}
            />
            <MineRow
              icon={<Check size={17} strokeWidth={1.8} aria-hidden />}
              label="做过的菜"
              hint={`${countOf("done")} 道`}
              onClick={() => onGoStatus("done")}
            />
            <MineRow
              icon={<Clock size={17} strokeWidth={1.8} aria-hidden />}
              label="最近添加"
              hint={recent[0]?.name ?? "还没有"}
              last
              onClick={() => {
                const latest = recent[0];
                if (latest) onOpenDish(latest.id);
                else onAddDish();
              }}
            />
          </div>

          {/* 添加 / 分类 / 导出 / 设置 */}
          <div className="mt-4">
            <MineRow
              icon={<Plus size={17} strokeWidth={1.8} aria-hidden />}
              label="添加菜品"
              onClick={onAddDish}
            />
            <MineRow
              icon={<LayoutGrid size={17} strokeWidth={1.8} aria-hidden />}
              label="分类管理"
              hint={`${visibleCategories.length} 个分类`}
              onClick={onGoCategories}
            />
            <MineRow
              icon={<Download size={17} strokeWidth={1.8} aria-hidden />}
              label="导出菜单"
              onClick={() => setSubPage("export")}
            />
            <MineRow
              icon={<Settings size={17} strokeWidth={1.8} aria-hidden />}
              label="设置"
              last
              onClick={() => setSubPage("settings")}
            />
          </div>
        </>
      )}
    </>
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
      label: `全部 ${dishes.length}`,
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
                onClick={() => onOpenDish(frontDish.id)}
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
}: {
  categories: Category[];
  dishes: Dish[];
  onPick: (dimension: VisibleDimension, name: string) => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
}) {
  const [managing, setManaging] = useState(false);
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
      <header className="flex items-end justify-between pt-6">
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
          className="rounded-full bg-[#F5F5F7] px-4 py-2 text-sm font-medium"
        >
          {managing ? "完成" : "管理"}
        </button>
      </header>

      {DIMENSIONS.map((dim) => {
        const cats = categories.filter((c) => c.dimension === dim.key);
        return (
          <section key={dim.key} className="mt-7" aria-label={`${dim.label}分类`}>
            <h2
              className={
                dim.key === "meal"
                  ? "px-1 text-[15px] font-semibold text-[#1C1C1E]"
                  : "px-1 text-[13px] font-medium text-[#8E8E93]"
              }
            >
              {dim.label}
            </h2>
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
                              aria-label={`给分类${cat.name}改名`}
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
          </section>
        );
      })}
      <p className="mt-6 px-1 text-xs leading-relaxed text-[#AEAEB2]">
        一道菜可以同时属于多个维度。删除分类只会去掉标记，菜本身不会删。
      </p>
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
  invalidate,
  showError,
  setNotice,
  onDeleted,
}: {
  dish: Dish;
  onClose: () => void;
  onEdit: () => void;
  invalidate: () => void;
  showError: (e: unknown) => void;
  setNotice: (s: string) => void;
  onDeleted: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const update = useMutation({
    mutationFn: (args: Parameters<typeof api.update_dish>[0]) => api.update_dish(args),
    onSuccess: invalidate,
    onError: showError,
  });
  const recordDone = useMutation({
    mutationFn: () => api.record_done({ id: dish.id }),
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

  return (
    <div className="fade-in fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-white">
      <div className="relative mx-auto w-full max-w-xl px-5 pb-16 pt-safe">
        <div className="flex items-center justify-between py-4">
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

        {dish.video_url && <DishVideo dish={dish} />}
        {/* 多图小红书式左滑轮播一页一张；单图全宽原图比例，不裁切；点开看大图 */}
        {dish.image_urls.length > 1 ? (
          <div className={dish.video_url ? "mt-3" : ""}>
            <DishImageCarousel dish={dish} onOpen={setLightbox} />
          </div>
        ) : dish.image_urls.length === 1 ? (
          <button
            type="button"
            aria-label={`查看${dish.name}大图`}
            onClick={() => setLightbox(0)}
            className={`block w-full overflow-hidden rounded-[28px] bg-[#F5F5F7] p-0 ${
              dish.video_url ? "mt-3" : ""
            }`}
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
          !dish.video_url && (
            <div
              aria-hidden
              className="flex h-44 w-full items-center justify-center rounded-[28px] text-6xl font-bold text-[#1C1C1E]/40"
              style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
            >
              {dish.name.slice(0, 1)}
            </div>
          )
        )}

        <h2 className="mt-5 text-[26px] font-bold leading-snug tracking-tight">{dish.name}</h2>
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
            <p className="text-xs tabular-nums text-[#8E8E93]">已记录 {dish.done_count} 次</p>
          </div>
          <button
            type="button"
            aria-label="记录做过一次"
            disabled={recordDone.isPending}
            onClick={() => recordDone.mutate()}
            className="rounded-full bg-[#1C1C1E] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
          >
            做过一次 +1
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
            <p className="px-4 py-3.5 text-sm text-[#AEAEB2]">还没补，点右上角「编辑」加上</p>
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
            <p className="px-4 py-3.5 text-sm text-[#AEAEB2]">还没补，点右上角「编辑」加上</p>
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
      {lightbox != null && dish.image_urls[lightbox] && (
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

/* ---------------- 添加 / 编辑抽屉 ---------------- */

function EditorSheet({
  dish,
  categories,
  onClose,
  invalidate,
  showError,
  setNotice,
}: {
  dish: Dish | null;
  categories: Category[];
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

  const recognize = () => {
    if (!rawText.trim()) {
      setAutoError("先把抖音 / 小红书的分享文案粘进来");
      return;
    }
    const a = analyzeShareText(rawText);
    if (!a.name) {
      setAutoError("没识别出菜名，换段文案试试，或切到手动添加");
      return;
    }
    applyAnalysis(a);
    setRecognized(true);
    lastRecognizedText.current = rawText;
    setAutoError("");
  };

  // 点「粘贴」读剪贴板填入；读不到（权限/空剪贴板）就提示长按输入框粘贴
  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) throw new Error("empty clipboard");
      setRawText(text);
      setAutoError("");
      if (text !== lastRecognizedText.current) setRecognized(false);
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
    if (!isEdit && mode === "auto") {
      if (!rawText.trim() && !name.trim()) {
        setAutoError("先粘贴分享文案，点「识别并填好」");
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
        setAutoError("先粘贴分享文案，点「识别并填好」");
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
        disabled={save.isPending}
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
            disabled={save.isPending}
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
            disabled={save.isPending}
            onClick={submit}
            className="rounded-full bg-[#1C1C1E] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
          >
            {save.isPending ? "保存中" : "保存"}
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
                title="粘贴抖音 / 小红书分享文案"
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
                  placeholder="把整段分享文案粘进来…"
                  rows={4}
                  className="block w-full resize-none rounded-[18px] bg-[#F5F5F7] px-5 py-[14px] text-[15px] leading-[1.5] placeholder:text-[#AEAEB2]"
                />
                {autoError && (
                  <p className="mt-2 px-1 text-sm text-[#B3261E]">{autoError}</p>
                )}
              </FieldGroup>
              <button
                type="button"
                aria-label="识别并填好"
                onClick={recognize}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[#1C1C1E] py-3.5 text-[16px] font-semibold text-white active:opacity-80"
              >
                <Sparkles size={18} aria-hidden />
                识别并填好
              </button>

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
                {recognized ? "不用手写，点保存就行" : "粘贴后点识别，菜名和分类自动填好"}
              </p>
            </>
          ) : (
            <>
              {manualHeader}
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
