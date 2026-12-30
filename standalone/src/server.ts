// Standalone server for the menu app （菜单）.
//
// Serves the statically built client (`standalone/dist`) and dispatches
// `POST /actions` to the app's own action handlers
// (`server/src/actions.ts`) — the same code the Muse runtime runs, with
// a locally built `Ctx`:
//
// - `ctx.db` — drizzle over bun:sqlite on `DATABASE_PATH`
//   (default `./data/app.db`); migrations from `./drizzle` run on startup.
// - `ctx.blobs` — file-backed store under `data/blobs/<key>`, served at
//   `/blobs/<base64url(key)>` (same URL shape as the Muse runtime), so
//   restored covers/images/videos play standalone. Range requests work.
// - `ctx.agent` / `ctx.inference` / `ctx.tool` — stubs that throw.
//
// No secrets in this repo. `data/menu-data.json` + `data/media/` are the
// owner's exported menu data (committed on purpose); the runtime
// database `data/app.db` and blob copies `data/blobs/` stay gitignored.

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { count } from "drizzle-orm";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "../../server/src/schema";
import { Actions } from "../../server/src/actions";
import {
  createPrivilegedExecutor,
  isAction,
  z,
  type ActionDefinition,
  type AgentClient,
  type BlobClient,
  type Ctx,
  type InferenceClient,
  type SpaceDbAccessor,
  type SpaceToolClient,
} from "@hatch/space-sdk";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const DIST_DIR = resolve(REPO_ROOT, "standalone/dist");

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

/** Load KEY=VALUE files into process.env without overwriting real env vars. */
function loadEnvFile(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(join(REPO_ROOT, ".env"));
loadEnvFile(join(REPO_ROOT, ".env.local"));

const PORT = envInt("PORT", 3000);
const HOST = process.env.HOST?.trim() || "0.0.0.0";
const DATABASE_PATH = resolve(REPO_ROOT, process.env.DATABASE_PATH?.trim() || "data/app.db");

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

mkdirSync(dirname(DATABASE_PATH), { recursive: true });
const sqlite = new Database(DATABASE_PATH);
const db: BunSQLiteDatabase<typeof schema> = drizzle(sqlite, { schema });

migrate(db, { migrationsFolder: join(REPO_ROOT, "drizzle") });

async function dishCount(): Promise<number> {
  const rows = await db.select({ n: count() }).from(schema.dishes);
  return rows[0]?.n ?? 0;
}

// ---------------------------------------------------------------------------
// Action context
// ---------------------------------------------------------------------------

function unavailable(name: string): Record<string, (...args: never[]) => Promise<never>> {
  return new Proxy(
    {},
    {
      get: () =>
        async () => {
          throw new Error(`${name} is not available in standalone mode`);
        },
    },
  );
}

const BLOBS_DIR = process.env.BLOBS_PATH?.trim() ? resolve(REPO_ROOT, process.env.BLOBS_PATH.trim()) : join(dirname(DATABASE_PATH), "blobs");

function blobPath(key: string): string {
  const safe = key.replace(/\\/g, "/").split("/").filter((p) => p && p !== "." && p !== "..").join("/");
  return join(BLOBS_DIR, safe);
}

const fileBlobs = {
  async put(key: string, bytes: Uint8Array, _opts?: { contentType?: string }) {
    const fp = blobPath(key);
    mkdirSync(dirname(fp), { recursive: true });
    writeFileSync(fp, bytes);
  },
  async getUrl(key: string) {
    if (!existsSync(blobPath(key))) throw new Error(`blob not found: ${key}`);
    return `./blobs/${Buffer.from(key).toString("base64url")}`;
  },
  async delete(key: string) {
    rmSync(blobPath(key), { force: true });
  },
};

async function serveBlob(pathname: string, req: Request): Promise<Response> {
  let key: string;
  try {
    key = Buffer.from(pathname.slice("/blobs/".length), "base64url").toString();
  } catch {
    return new Response("not found", { status: 404 });
  }
  const file = Bun.file(blobPath(key));
  if (!(await file.exists())) return new Response("not found", { status: 404 });
  const range = req.headers.get("range");
  const m = range?.match(/bytes=(\d*)-(\d*)/);
  if (m) {
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Number(m[2]) : file.size - 1;
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: {
        "content-range": `bytes ${start}-${end}/${file.size}`,
        "accept-ranges": "bytes",
        "content-type": file.type || "application/octet-stream",
      },
    });
  }
  return new Response(file, { headers: { "accept-ranges": "bytes" } });
}

function makeCtx<Req extends z.ZodType, Res extends z.ZodType>(
  def: ActionDefinition<Ctx, Req, Res>,
): Ctx {
  const executor = createPrivilegedExecutor(def.privileged ?? [], async () => { throw new Error("privileged handlers are not available in standalone mode"); });
  const ctx = {
    slug: "cai-dan",
    invocationId: crypto.randomUUID(),
    spaceDir: REPO_ROOT,
    db: (() => db) as unknown as SpaceDbAccessor,
    blobs: fileBlobs as unknown as BlobClient,
    agent: unavailable("agent") as unknown as AgentClient,
    inference: unavailable("inference") as unknown as InferenceClient,
    tool: unavailable("tool") as unknown as SpaceToolClient,
    emit: () => {},
    invalidateQueries: () => {},
    ...executor,
  };
  return ctx as unknown as Ctx;
}

// ---------------------------------------------------------------------------
// Action dispatch (same wire protocol as the Muse client)
// ---------------------------------------------------------------------------

function jsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function handleAction(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid args: request body is not valid JSON", retrySafe: true }, 400);
  }
  const record = body as Record<string, unknown> | null;
  if (!record || typeof record.action !== "string") {
    return jsonResponse({ error: "invalid args: expected {action, args}", retrySafe: true }, 400);
  }
  const name = record.action;
  const def = (Actions as Record<string, unknown>)[name];
  if (!def || !isAction(def)) {
    return jsonResponse({ error: `unknown action: ${name}` }, 404);
  }
  let args: unknown;
  try {
    args = def.request.parse(record.args ?? {});
  } catch (err) {
    if (err instanceof z.ZodError) {
      return jsonResponse({ error: `invalid args: ${JSON.stringify(err.issues)}`, retrySafe: true }, 400);
    }
    throw err;
  }
  try {
    const result = await def.handler(makeCtx(def), args);
    const data = def.response.parse(result);
    return jsonResponse({ data }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[actions] ${name} failed: ${message}`);
    return jsonResponse({ error: message }, 500);
  }
}

// ---------------------------------------------------------------------------
// Static client
// ---------------------------------------------------------------------------

async function serveStatic(pathname: string): Promise<Response> {
  if (pathname.includes("..")) return new Response("not found", { status: 404 });
  const safe = pathname === "/" ? "/index.html" : pathname;
  const file = Bun.file(join(DIST_DIR, safe));
  if (await file.exists()) return new Response(file);
  if (safe.startsWith("/assets/")) return new Response("not found", { status: 404 });
  const index = Bun.file(join(DIST_DIR, "index.html"));
  if (await index.exists()) return new Response(index);
  return new Response("client not built — run `bun run build` in standalone/ first", { status: 503 });
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

const startedAt = Date.now();

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") {
      return Response.json({
        ok: true,
        dishes: await dishCount(),
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      });
    }
    if (url.pathname === "/actions" && req.method === "POST") return handleAction(req);
    if (url.pathname.startsWith("/blobs/") && (req.method === "GET" || req.method === "HEAD")) return serveBlob(url.pathname, req);
    if (req.method === "GET") return serveStatic(url.pathname);
    return new Response("not found", { status: 404 });
  },
});

const hasDist = existsSync(join(DIST_DIR, "index.html"));
console.log(`[standalone] listening on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${server.port}`);
console.log(`[standalone] database: ${DATABASE_PATH}`);
console.log(`[standalone] client bundle: ${hasDist ? DIST_DIR : "NOT BUILT — run `bun run build` in standalone/"}`);

void (async () => { console.log(`[standalone] stored dishes: ${await dishCount()}`); })();

process.on("SIGINT", () => {
  sqlite.close();
  server.stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  sqlite.close();
  server.stop();
  process.exit(0);
});
