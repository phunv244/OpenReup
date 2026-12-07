/** Đường dẫn và hằng số dùng chung của server. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LOCAL_BIN = path.join(ROOT, ".local", "bin");
const VENV_BIN = path.join(ROOT, ".venv", "bin");

const prependPath = (dir) => {
  if (!fs.existsSync(dir)) return;
  const parts = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  if (parts[0] === dir) return;
  process.env.PATH = [dir, ...parts.filter((p) => p !== dir)].join(path.delimiter);
};
// Thứ tự ưu tiên trên PATH: .local/bin (FFmpeg NVENC cô lập) → .venv/bin → PATH hệ thống.
prependPath(VENV_BIN);
prependPath(LOCAL_BIN);

// Tự nạp thư mục nvidia/*/lib trong .venv vào LD_LIBRARY_PATH cho các script Python/CT2 con.
try {
  const libDir = path.join(ROOT, ".venv", "lib");
  if (fs.existsSync(libDir)) {
    const nvLibs = [];
    for (const py of fs.readdirSync(libDir)) {
      if (!py.startsWith("python")) continue;
      const nvRoot = path.join(libDir, py, "site-packages", "nvidia");
      if (!fs.existsSync(nvRoot)) continue;
      for (const pkg of fs.readdirSync(nvRoot)) {
        const d = path.join(nvRoot, pkg, "lib");
        if (fs.existsSync(d)) nvLibs.push(d);
      }
    }
    if (nvLibs.length) {
      const cur = (process.env.LD_LIBRARY_PATH || "").split(path.delimiter).filter(Boolean);
      const merged = [...nvLibs, ...cur.filter((p) => !nvLibs.includes(p))];
      process.env.LD_LIBRARY_PATH = merged.join(path.delimiter);
    }
  }
} catch {}

export function resolveBin(name, envKey = "") {
  const override = envKey ? String(process.env[envKey] || "").trim() : "";
  if (override) return override;
  const local = path.join(LOCAL_BIN, name);
  if (fs.existsSync(local)) return local;
  return name;
}

export const FFMPEG_BIN = resolveBin("ffmpeg", "REUP_FFMPEG");
export const FFPROBE_BIN = resolveBin("ffprobe", "REUP_FFPROBE");
// REUP_DATA_DIR: thư mục dữ liệu (DB + JSON). Test dùng thư mục tạm; unit systemd đặt qua ~/.config/openreup/openreup.env. Mặc định data/ trong repo.
export const DATA_DIR = process.env.REUP_DATA_DIR ? path.resolve(process.env.REUP_DATA_DIR) : path.join(ROOT, "data");
export const DATA_JSON = path.join(DATA_DIR, "videos.json");
export const BILIBILI_JSON = path.join(DATA_DIR, "bilibili.json");
export const DUBBED_JSON = path.join(DATA_DIR, "dubbed.json");
export const DUB_PROJECTS_DIR = path.join(DATA_DIR, "dub_projects");
export const VIDEO_PROJECTS_JSON = path.join(DATA_DIR, "video_projects.json"); // {rel_path: project_id}
export const VOICES_JSON = path.join(DATA_DIR, "voices.json");
/** Cờ ẩn giọng VieNeu có sẵn khỏi danh sách chọn: {"enabled": bool, "hidden": ["vieneu:<tên>"]}. Chỉ ẩn khỏi danh sách, mô hình/dự án cũ vẫn dùng được. */
export const VOICE_VISIBILITY_JSON = path.join(DATA_DIR, "voice-visibility.json");
export const VOICES_DIR = path.join(DATA_DIR, "voices");
export const VOICE_TMP_DIR = path.join(VOICES_DIR, "_tmp");
export const VOICE_PREVIEW_DIR = path.join(VOICES_DIR, "_preview");
export const DB_PATH = path.join(DATA_DIR, "openreup.db");
export const DUB_WORK_DIR = path.join(DATA_DIR, "dub_work");
export const STORY_PROJECTS_DIR = path.join(DATA_DIR, "projects");
export const THUMBS_DIR = path.join(DATA_DIR, "thumbs");
export const MEDIA_CACHE_JSON = path.join(DATA_DIR, "media_cache.json");
// Bố cục mới: mỗi video một thư mục data/videos/<video_key>/ (docs/video-folder-layout.md). Cố ý không có biến môi trường riêng (8.1).
export const VIDEOS_DIR = path.join(DATA_DIR, "videos");
export const TASK_LOG = path.join(DATA_DIR, "last_task.log");
// REUP_MEDIA_ROOT: thư mục chứa downloads/ (video tải về + bản xuất downloads/dubbed); đặt qua env như REUP_DATA_DIR, mặc định là repo.
// Đường dẫn tương đối "downloads/..." (khóa trong video_projects.json, rel_path của API) luôn tính từ MEDIA_ROOT.
export const MEDIA_ROOT = process.env.REUP_MEDIA_ROOT ? path.resolve(process.env.REUP_MEDIA_ROOT) : ROOT;
export const DOWNLOADS_DIR = path.join(MEDIA_ROOT, "downloads");
export const BILIBILI_DIR = path.join(DOWNLOADS_DIR, "bilibili");
export const DUBBED_DIR = path.join(DOWNLOADS_DIR, "dubbed");
export const THREADS_DIR = path.join(DOWNLOADS_DIR, "threads");
export const THREADS_CLI = process.env.REUP_THREADS_CLI || path.join(ROOT, "packages", "threads", "dist", "cli.js");
// REUP_PYTHON: chỉ dùng cho test (thay python bằng script giả), mặc định là .venv của repo.
export const VENV_PYTHON = process.env.REUP_PYTHON || path.join(ROOT, ".venv", "bin", "python");
// Script Python mà server gọi — chỗ duy nhất khai đường dẫn (pipeline/ của DevAI đổi ở đây, không sửa module).
export const PY_SCRIPTS = Object.freeze({
  dub: path.join(ROOT, "pipeline", "dub_video.py"),
  asr: path.join(ROOT, "pipeline", "asr.py"),
  subtitles: path.join(ROOT, "pipeline", "subtitles.py"),
  voice: path.join(ROOT, "pipeline", "voice_tool.py"),
});
export const WEB_OUT_DIR = path.join(ROOT, "web", "out"); // bản build của giao diện Next.js
export const PORT = Number(process.env.PORT || 3456);
export const HOST = process.env.HOST || "127.0.0.1";
// Bắt buộc khi mở server ra ngoài máy (HOST khác localhost): mọi request ghi vào /api/ phải gửi "Authorization: Bearer <token>".
export const API_TOKEN = String(process.env.REUP_API_TOKEN || "").trim();
export const LOCAL_ONLY = ["127.0.0.1", "localhost", "::1"].includes(HOST);

export const DEFAULT_CHANNEL_URL =
  "https://www.douyin.com/user/MS4wLjABAAAAShPDui4jT63haBEolNbHB-ZRj1_3MWuzuPdvB7m66MWNQP5W31lbn1lbR08KawBd";
export const DEFAULT_VOICE = "vieneu:Thiện Minh";
