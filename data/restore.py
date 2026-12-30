#!/usr/bin/env python3
"""克隆仓库后恢复菜单数据：python3 data/restore.py [--force]

- 按 drizzle/ 迁移建库（默认 data/app.db，与 standalone 一致）
- 导入 data/menu-data.json：菜单/分类/菜品/做菜记录/一周菜单/
  买菜清单/家人/反馈/常用食材，保留原 id
- 媒体入库形式为 base64 分片文本 data/media-b64/（每文件一个子目录
  part-000.b64.txt…，清单 data/media-manifest.json 含大小与 sha256）；
  恢复时先拼回 data/media/ 并逐文件校验 sha256，再复制到
  data/blobs/<原 blob key>，standalone 按 key 提供 /blobs/ 播放与图片。
  本地已有 data/media/ 原文件时直接用、同样校验。
已有 data/app.db 时默认拒绝覆盖，加 --force 才重建。
"""
import base64
import hashlib
import json
import pathlib
import shutil
import sqlite3
import sys
from datetime import datetime

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DB = DATA / "app.db"


def ts(v):
    if not v:
        return int(datetime.now().timestamp() * 1000)
    return int(datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp() * 1000)


def main():
    force = "--force" in sys.argv
    if DB.exists() and not force:
        print("data/app.db 已存在；确认重建请加 --force")
        return 1
    if DB.exists():
        DB.unlink()
    data = json.loads((DATA / "menu-data.json").read_text())
    # base64 分片拼回媒体并校验 sha256
    manifest_path = DATA / "media-manifest.json"
    restored = 0
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())
        for entry in manifest.get("files", []):
            dest = ROOT / entry["path"]
            if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == entry["sha256"]:
                continue
            parts = entry.get("b64_parts") or []
            if not parts:
                print(f"警告：{entry['path']} 无分片，跳过")
                continue
            raw = b"".join(base64.b64decode((ROOT / p).read_text().strip()) for p in parts)
            if len(raw) != entry["bytes"] or hashlib.sha256(raw).hexdigest() != entry["sha256"]:
                print(f"错误：{entry['path']} 分片拼回校验失败")
                return 1
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw)
            restored += 1
        print(f"媒体分片拼回 {restored} 个文件，sha256 校验通过")
    con = sqlite3.connect(DB)
    for sql in sorted((ROOT / "drizzle").glob("*.sql")):
        con.executescript(sql.read_text().replace("--> statement-breakpoint", ";"))
    # 记录迁移已应用，standalone 启动时 drizzle 不会重复建表
    journal = json.loads((ROOT / "drizzle/meta/_journal.json").read_text())
    con.execute("CREATE TABLE IF NOT EXISTS __drizzle_migrations "
                "(id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, created_at INTEGER)")
    for e in journal["entries"]:
        sql = (ROOT / f"drizzle/{e['tag']}.sql").read_bytes()
        con.execute("INSERT INTO __drizzle_migrations(hash,created_at) VALUES(?,?)",
                    (hashlib.sha256(sql).hexdigest(), e["when"]))
    cur = con.cursor()
    for m in data.get("menus", []):
        cur.execute("INSERT OR REPLACE INTO menus(id,name,sort,created_at) VALUES(?,?,?,?)",
                    (m["id"], m["name"], m.get("sort", 0), ts(None)))
    for c in data.get("categories", []):
        cur.execute("INSERT OR REPLACE INTO categories(id,dimension,name,sort,created_at) VALUES(?,?,?,?,?)",
                    (c["id"], c["dimension"], c["name"], c.get("sort", 0), ts(None)))
    blobs = DATA / "blobs"
    copied = 0
    for d in data.get("dishes", []):
        cur.execute(
            "INSERT OR REPLACE INTO dishes(id,menu_id,name,source,url,meals,dish_type,tags,"
            "main_ingredient,ingredients,steps,note,status,done_count,rating,cover_blob_key,"
            "image_blob_keys,video_blob_key,video_mime_type,video_size,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (d["id"], d.get("menu_id", 1), d["name"], d.get("source", "other"), d.get("url"),
             json.dumps(d.get("meals") or [], ensure_ascii=False), d.get("type"),
             json.dumps(d.get("tags") or [], ensure_ascii=False), d.get("main_ingredient"),
             d.get("ingredients", ""), d.get("steps", ""), d.get("note", ""),
             d.get("status", "want"), d.get("done_count", 0), d.get("rating"),
             d.get("cover_blob_key"),
             json.dumps(d.get("image_blob_keys") or [], ensure_ascii=False),
             d.get("video_blob_key"), d.get("video_mime_type"), d.get("video_size"),
             ts(d.get("created_at")), ts(d.get("updated_at"))))
        # 媒体落到 blob key 路径
        pairs = []
        if d.get("media_video") and d.get("video_blob_key"):
            pairs.append((d["media_video"], d["video_blob_key"]))
        for rel, key in zip(d.get("media_images") or [], d.get("image_blob_keys") or []):
            pairs.append((rel, key))
        if d.get("media_cover") and d.get("cover_blob_key") and \
                (d["media_cover"], d["cover_blob_key"]) not in pairs:
            pairs.append((d["media_cover"], d["cover_blob_key"]))
        for rel, key in pairs:
            src = ROOT / rel
            if src.exists():
                dest = blobs / key
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dest)
                copied += 1
    review = data.get("review") or {}
    logs = []
    if isinstance(review, dict):
        for mid, r in review.items():
            for log in (r or {}).get("recent_logs", []):
                logs.append((int(mid), log))
    seen = set()
    for mid, log in logs:
        if log["id"] in seen:
            continue
        seen.add(log["id"])
        cur.execute(
            "INSERT OR REPLACE INTO cook_logs(id,menu_id,dish_id,dish_name,main_ingredient,meals,"
            "meal,cooked_date,cooked_hour,photo_blob_key,from_draw,legacy,created_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (log["id"], mid, log.get("dish_id"), log["dish_name"], log.get("main_ingredient"),
             json.dumps(log.get("meals") or [], ensure_ascii=False), log.get("meal"),
             log.get("cooked_date"), log.get("cooked_hour"), None,
             1 if log.get("from_draw") else 0, 1 if log.get("legacy") else 0,
             ts(log.get("created_at"))))
    for mid, slots in (data.get("week_plan") or {}).items():
        for s in slots or []:
            cur.execute("INSERT OR IGNORE INTO week_plan(menu_id,plan_date,meal,dish_id,created_at) "
                        "VALUES(?,?,?,?,?)",
                        (int(mid), s.get("plan_date") or s.get("date"), s.get("meal"),
                         s.get("dish_id"), ts(None)))
    for mid, items in (data.get("shopping") or {}).items():
        for it in items or []:
            cur.execute("INSERT OR IGNORE INTO shopping_items(menu_id,name,source,auto,checked,created_at) "
                        "VALUES(?,?,?,?,?,?)",
                        (int(mid), it["name"], it.get("source", ""), 1 if it.get("auto") else 0,
                         1 if it.get("checked") else 0, ts(None)))
    fam = data.get("family") or {}
    for mb in fam.get("members", []) if isinstance(fam, dict) else []:
        cur.execute("INSERT OR IGNORE INTO family_members(name,muse_id,created_at) VALUES(?,?,?)",
                    (mb.get("name", ""), None, ts(None)))
    for o in fam.get("orders", []) if isinstance(fam, dict) else []:
        cur.execute("INSERT OR IGNORE INTO dish_orders(dish_id,member_name,muse_id,created_at) VALUES(?,?,?,?)",
                    (o.get("dish_id"), o.get("member_name", ""), None, ts(None)))
    for f in data.get("feedback", []):
        cur.execute("INSERT OR IGNORE INTO feedback(content,author_name,created_at) VALUES(?,?,?)",
                    (f.get("content", ""), f.get("author_name", ""), ts(f.get("created_at"))))
    for i, ing in enumerate(data.get("kitchen_ingredients", [])):
        cur.execute("INSERT OR REPLACE INTO kitchen_ingredients(id,name,sort,created_at) VALUES(?,?,?,?)",
                    (ing["id"], ing["name"], i, ts(None)))
    con.commit()
    n = cur.execute("SELECT COUNT(*) FROM dishes").fetchone()[0]
    con.close()
    print(f"恢复完成：菜 {n} 道，媒体文件 {copied} 个 -> {DB}")
    print("启动：cd standalone && bun install --frozen-lockfile && bun run start")
    return 0


if __name__ == "__main__":
    sys.exit(main())
