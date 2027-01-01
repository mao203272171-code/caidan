// Privileged (host-capable) handlers: 从原视频抽帧 + 抽字幕轨。
// 菜谱视频的食材/做法大多只写在画面字幕里，正文里没有；服务端
// 动作本身跑不了 ffmpeg，所以抽帧放在这里，帧图回给动作后由
// ctx.inference 视觉模型逐帧读字幕整理，和发给 Muse 识别同一标准。
// 只允许下载小红书/抖音媒体 CDN 的视频，避免被当成任意抓取入口。

import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";

const execFileAsync = promisify(execFile);

export const privileged = definePrivilegedContracts({
  extractVideoFrames: {
    request: z.object({
      video_url: z.string().min(1).max(4000),
      referer: z.string().min(1).max(200),
      max_frames: z.number().int().min(4).max(24),
    }),
    response: z.object({
      ok: z.boolean(),
      detail: z.string(),
      duration_secs: z.number(),
      // JPEG 帧图 base64，按时间顺序
      frames: z.array(z.string()),
      // 内嵌字幕轨文本（没有字幕轨时为空）
      subtitle_text: z.string(),
    }),
    timeoutMs: 150_000,
  },
});

const MEDIA_SUFFIXES = [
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
const MAX_VIDEO_BYTES = 64 * 1024 * 1024;
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function mediaHostOk(host: string): boolean {
  const h = host.toLowerCase();
  return MEDIA_SUFFIXES.some((s) => h.endsWith(s));
}

async function downloadVideo(rawUrl: string, referer: string): Promise<Uint8Array> {
  let current = rawUrl.replace(/^http:\/\//i, "https://");
  for (let hop = 0; hop < 5; hop++) {
    const parsed = new URL(current);
    if (!mediaHostOk(parsed.hostname)) {
      throw new Error("视频地址不在平台 CDN，已跳过");
    }
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(90_000),
      headers: { "User-Agent": UA, Referer: referer },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new Error("视频跳转失败");
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) throw new Error(`视频下载失败（${res.status}）`);
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_VIDEO_BYTES) throw new Error("视频太大了");
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) throw new Error("视频文件是空的");
    if (buf.byteLength > MAX_VIDEO_BYTES) throw new Error("视频太大了");
    return new Uint8Array(buf);
  }
  throw new Error("视频跳转太多次");
}

type FramesRequest = z.infer<typeof privileged.extractVideoFrames.request>;

async function extractVideoFramesImpl(req: FramesRequest) {
  const dir = await mkdtemp(join(tmpdir(), "cai-dan-frames-"));
  try {
    const bytes = await downloadVideo(req.video_url, req.referer);
    const videoPath = join(dir, "video.mp4");
    await writeFile(videoPath, bytes);

    // 时长：决定抽帧间隔，整段视频均匀覆盖
    let duration = 0;
    try {
      const { stdout } = await execFileAsync(
        "ffprobe",
        [
          "-v", "error",
          "-show_entries", "format=duration",
          "-of", "default=noprint_wrappers=1:nokey=1",
          videoPath,
        ],
        { timeout: 30_000 },
      );
      duration = Number.parseFloat(stdout.trim()) || 0;
    } catch {
      duration = 0;
    }

    // 内嵌字幕轨（有就直接拿文本，比读画面准）；没有就跳过
    let subtitleText = "";
    try {
      const subPath = join(dir, "subs.srt");
      await execFileAsync(
        "ffmpeg",
        ["-v", "error", "-y", "-i", videoPath, "-map", "0:s:0", subPath],
        { timeout: 30_000 },
      );
      const raw = await readFile(subPath, "utf8").catch(() => "");
      subtitleText = raw
        .split("\n")
        .map((line) => line.trim())
        .filter(
          (line) =>
            line &&
            !/^\d+$/.test(line) &&
            !/^\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(line),
        )
        .join("\n")
        .slice(0, 8000);
    } catch {
      subtitleText = "";
    }

    // 抽帧：均匀取 max_frames 张，缩到 480 宽，字幕文字仍可读
    const interval =
      duration > 0 ? Math.max(0.8, duration / req.max_frames) : 2;
    await execFileAsync(
      "ffmpeg",
      [
        "-v", "error", "-y",
        "-i", videoPath,
        "-vf", `fps=1/${interval.toFixed(2)},scale=720:-2`,
        "-frames:v", String(req.max_frames),
        "-q:v", "5",
        join(dir, "frame-%03d.jpg"),
      ],
      { timeout: 90_000 },
    );
    const names = (await readdir(dir))
      .filter((name) => name.startsWith("frame-") && name.endsWith(".jpg"))
      .sort();
    const frames: string[] = [];
    for (const name of names) {
      const frame = await readFile(join(dir, name));
      if (frame.length > 0) frames.push(frame.toString("base64"));
    }
    if (frames.length === 0 && !subtitleText) {
      return {
        ok: false,
        detail: "视频里没抽到帧",
        duration_secs: duration,
        frames: [],
        subtitle_text: "",
      };
    }
    return {
      ok: true,
      detail: `抽了 ${frames.length} 帧${subtitleText ? "，带字幕轨" : ""}`,
      duration_secs: duration,
      frames,
      subtitle_text: subtitleText,
    };
  } catch (e) {
    return {
      ok: false,
      detail: e instanceof Error ? e.message : "抽帧失败",
      duration_secs: 0,
      frames: [],
      subtitle_text: "",
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async extractVideoFrames(req) {
    return extractVideoFramesImpl(req);
  },
});
