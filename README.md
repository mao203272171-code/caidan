# 菜单 Menu

记录抖音、小红书看到的好吃的饭并分类：粘贴分享文案自动识别添加、
手动添加、餐次/类型/主食材分类、搜索筛选、抽一顿随机抽卡、
菜品详情（多图左滑、原视频保存播放、食材做法、原文链接）、
想做/做过/收藏状态。

## 独立运行（不用 Muse）

前置：Bun 1.x（https://bun.sh）。

```bash
git clone https://github.com/mao203272171-code/caidan.git
cd caidan/standalone
bun install --frozen-lockfile
bun run start
```

打开 http://localhost:3000 。首次启动自动按 `drizzle/` 迁移建空库
（默认 `data/app.db`）并写入默认分类（餐次/类型/主食材），
菜品为空，自己添加。健康检查：`/healthz`。

## 恢复主人数据（菜单 + 视频图片）

仓库 `data/` 带主人全部菜单数据：`menu-data.json`（菜单/分类/菜品/
做菜记录/一周菜单/买菜清单/家人/反馈/常用食材）、`dishes.md` 可读版、
`media-b64/` 视频与图片的 base64 分片文本（每文件一个子目录，
`part-000.b64.txt`…）、`media-manifest.json` 清单（大小+sha256+分片表）。
克隆后先恢复再启动：

```bash
python3 data/restore.py          # 分片拼回媒体校验 sha256，建 data/app.db 并把媒体放进 data/blobs/
cd standalone && bun install --frozen-lockfile && bun run start
```

`restore.py --force` 可重建覆盖。恢复后日常/减脂两份菜单、菜品、
封面多图与原视频都在，视频走 `/blobs/` 本地播放（支持拖动进度）。
家人邀请码不入库，恢复后需重新生成。

配置（可选）：复制 `.env.example` 为 `.env`，可改 `PORT` / `HOST` /
`DATABASE_PATH`。没有密钥配置。

## Docker

```bash
docker compose up -d --build
```

打开 http://localhost:3000 ，数据持久化在 `./data`。

## 目录

- `client/` 前端源码（React + Tailwind）
- `server/` 服务端 actions 与表结构
- `drizzle/` 数据库迁移（空库建表）
- `standalone/` 独立运行层（本地 / Docker 共用，含 SDK 兼容垫片）
- `bun.lock` / `standalone/bun.lock` 依赖锁定

主人菜单数据与媒体按主人要求入库（`data/menu-data.json`、
`data/media-b64/` base64 分片），克隆即可复刻应用+数据。
运行数据库 `data/app.db`、blob 副本 `data/blobs/`、拼回的 `data/media/`、
密钥、`node_modules`、构建产物不入库。应用图标 `icon.webp` 为二进制
文件未入库（不影响运行）。

## License

MIT，见 `LICENSE`。
