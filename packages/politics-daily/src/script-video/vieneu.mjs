/**
 * Giọng VieNeu cho script_to_video: kiểm giọng (pipeline/s2v_voice_check.py) và đọc câu (pipeline/canvas_tts.py, dùng lại nguyên trạng).
 * Python chạy tiến trình riêng và thoát trước bước Remotion, nên model được nhả khỏi RAM/VRAM.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { probeDuration } from "../tts.mjs";
import { ScriptVideoError } from "./input.mjs";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const pythonBin = () => process.env.REUP_PYTHON || path.join(ROOT, ".venv", "bin", "python");

/** Phần đọc câu chiếm 1–30 % thanh tiến độ của tác vụ. */
function forward(line) {
  if (line.startsWith("@@RESULT ")) return;
  if (!line.startsWith("@@PROGRESS ")) return console.log(line);
  try {
    const p = JSON.parse(line.slice(11));
    console.log(`@@PROGRESS ${JSON.stringify({ ...p, pct: 1 + Math.round(p.pct * 0.29) })}`);
  } catch { /* dòng tiến độ hỏng: bỏ */ }
}

/** Chạy một script trong pipeline/; dòng `@@ERROR` của nó thành ScriptVideoError cùng mã. */
export function runPipeline(script, args, { python = pythonBin(), onLine = forward } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [path.join(ROOT, "pipeline", script), ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let failure = null, tail = "";
    createInterface({ input: child.stdout }).on("line", onLine);
    createInterface({ input: child.stderr }).on("line", (line) => {
      if (line.startsWith("@@ERROR ")) {
        try { failure = JSON.parse(line.slice(8)); return; } catch { /* in như dòng thường */ }
      }
      if (line.trim()) tail = line.trim();
      console.error(line);
    });
    child.on("error", (e) => reject(new ScriptVideoError("E_TTS_ENGINE", `không chạy được Python của VieNeu (${e.code ?? e.message})`)));
    child.on("close", (code) => {
      if (code === 0) return resolve();
      reject(new ScriptVideoError(failure?.code ?? "E_TTS_ENGINE", failure?.message ?? `VieNeu dừng với mã ${code}: ${tail.slice(0, 300)}`));
    });
  });
}

export const checkVieneuVoice = (voice, deps) => runPipeline("s2v_voice_check.py", [voice], deps);

/** Cùng khoá với canvas_tts.py và tts.mjs: sha1("<voice>|<rate>|<lời>")[:16]. */
export const cacheKey = (voice, rate, text) => createHash("sha1").update(`${voice}|${rate}|${text}`).digest("hex").slice(0, 16);

/** Như synthesizeSentences (tts.mjs) nhưng đọc bằng VieNeu; câu đã có trong cache không đọc lại, đủ cache thì không nạp model. */
export async function synthesizeVieneu(sentences, { voice, dir, rate = "+0%", run = runPipeline }) {
  await mkdir(dir, { recursive: true });
  const fileOf = (s) => path.join(dir, `${cacheKey(voice, rate, s.text)}.wav`);
  const missing = new Map();
  for (const s of sentences) if (!existsSync(fileOf(s)) && !missing.has(fileOf(s))) missing.set(fileOf(s), { id: s.id, text: s.text });
  if (missing.size) {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "s2v-vieneu-"));
    try {
      const list = path.join(tmp, "sentences.json");
      await writeFile(list, JSON.stringify([...missing.values()]));
      await run("canvas_tts.py", [list, dir, voice, rate]);
    } finally { await rm(tmp, { recursive: true, force: true }); }
  }
  const out = [];
  for (const s of sentences) {
    if (!existsSync(fileOf(s))) throw new ScriptVideoError("E_TTS_EMPTY", `VieNeu không tạo được âm thanh cho câu ${s.id}`);
    out.push({ id: s.id, file: fileOf(s), dur: await probeDuration(fileOf(s)) });
  }
  return out;
}
