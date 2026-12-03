/** TTS bằng edge-tts (mỗi câu một tệp), đo thời lượng bằng ffprobe, ghép thành master 48kHz mono. */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
// edge-tts trong .venv của OpenReup (7.4.x) chạy được; bản ở ~/.local/bin (7.2.8) bị Microsoft trả 403.
const VENV_EDGE = "/var/www/html/myTool/OpenReup/.venv/bin/edge-tts";
const EDGE = process.env.EDGE_TTS_BIN || (existsSync(VENV_EDGE) ? VENV_EDGE : "edge-tts");

export async function probeDuration(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim());
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

/** @returns {Promise<{id:number,file:string,dur:number}[]>} */
export async function synthesizeSentences(sentences, { voice, dir, concurrency = 2, rate = "+0%" }) {
  await mkdir(dir, { recursive: true });
  return pool(sentences, concurrency, async (s) => {
    // Cache theo nội dung (giọng+tốc độ+văn bản) để chạy lại không gọi lại dịch vụ.
    const key = createHash("sha1").update(`${voice}|${rate}|${s.text}`).digest("hex").slice(0, 16);
    const wav = path.join(dir, `${key}.wav`), mp3 = path.join(dir, `${key}.mp3`);
    if (!existsSync(wav)) {
      for (let attempt = 1; ; attempt++) {
        try { await run(EDGE, ["--voice", voice, `--rate=${rate}`, "--text", s.text, "--write-media", mp3], { timeout: 60_000 }); break; }
        catch (e) { if (attempt >= 5) throw new Error(`edge-tts lỗi câu ${s.id}: ${e.message}`); await new Promise((r) => setTimeout(r, 2500 * attempt)); }
      }
      await run("ffmpeg", ["-y", "-v", "error", "-i", mp3, "-ar", "48000", "-ac", "1", wav]);
    }
    return { id: s.id, file: wav, dur: await probeDuration(wav) };
  });
}

/** Ghép các câu với khoảng nghỉ; trả mốc thời gian từng câu. gap = giây sau câu (dài hơn khi hết chủ đề). */
export async function mixMaster(clips, gaps, outFile) {
  const timeline = []; let t = 0;
  clips.forEach((c, i) => { timeline.push({ id: c.id, start: t, end: t + c.dur }); t += c.dur + gaps[i]; });
  const args = ["-y", "-v", "error"];
  clips.forEach((c) => args.push("-i", c.file));
  const parts = clips.map((_, i) => `[${i}:a]apad=pad_dur=${gaps[i]}[a${i}]`);
  const fc = `${parts.join(";")};${clips.map((_, i) => `[a${i}]`).join("")}concat=n=${clips.length}:v=0:a=1,loudnorm=I=-14:TP=-1.5:LRA=11[out]`;
  args.push("-filter_complex", fc, "-map", "[out]", "-ar", "48000", "-ac", "1", outFile);
  await run("ffmpeg", args, { maxBuffer: 1 << 24 });
  return { timeline, total: t, durationFile: await probeDuration(outFile) };
}
