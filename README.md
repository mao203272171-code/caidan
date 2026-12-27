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

数据库文件、个人菜品数据、图片视频、密钥、`node_modules`、构建产物
不入库：克隆后按上面步骤即可完整复现，个人数据只存在自己机器的
`data/` 里。应用图标 `icon.webp` 为二进制文件未入库（不影响运行）。

## License

MIT，见 `LICENSE`。
