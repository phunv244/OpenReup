/**
 * script_to_video: lời đọc từng cảnh → TTS theo câu → master âm thanh → thời lượng thật gắn vào cảnh (tts_sec, meta.audio_start, meta.segments).
 * Không import news/narrate.mjs. Cảnh ngắn hơn minSec (hoặc duration_sec đặt tay) được đệm im lặng ở cuối (meta.pad_sec).
 * Lời đọc riêng: `scene.tts_text` (hoặc bảng `doc.pronunciations`) thay chữ gửi cho TTS, số câu phải bằng số câu của `narration`; phụ đề vẫn là `narration`.
 * Tag cảm xúc (speech-tags.mjs): phụ đề không có tag; giọng VieNeu đọc lời còn tag, edge-tts đọc lời đã bỏ tag.
 * `cacheTags` (chỉ Canvas): wav VieNeu đã đọc sẵn nằm dưới khoá của giọng edge + lời còn tag, nên tra cache bằng lời còn tag.
 * Nhịp: doc.timing (timing.mjs) quyết định nghỉ giữa câu, nghỉ cuối cảnh, và có lấy meta.target_sec làm độ dài tối thiểu hay không.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { stripTags, taggedSentences } from "../speech-tags.mjs";
import { synthesizeSentences } from "../tts.mjs";
import { SAMPLE_RATE, buildSceneMaster, probeSamples } from "../video/audio.mjs";
import { applyTts } from "../video/scene-schema.mjs";
import { isVieneu } from "./input.mjs";
import { synthesizeVieneu } from "./vieneu.mjs";
import { TIMING_DEFAULTS, applyPronunciations, DURATION_OVER_TOLERANCE, durationOver, fitSceneSpeech, planSceneTiming, rateFactor, targetOf } from "./timing.mjs";

const run = promisify(execFile);

const floorMs = (samples) => Math.floor((samples / SAMPLE_RATE) * 1000) / 1000;

/** Tách lời đọc thành câu theo dấu kết câu (. ! ? …), giữ dấu; không tách số thập phân hay viết tắt một chữ. */
export function splitSentences(text) {
  return String(text).replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+/u).filter(Boolean);
}

/** Đổi tốc độ một tệp lời đọc bằng ffmpeg atempo (giữ cao độ), ghi vào `dir`, tên theo (tệp, hệ số) nên dựng lại không làm lại. Hệ số 0,5–2. */
export async function tempoClip(file, factor, dir) {
  await mkdir(dir, { recursive: true });
  const out = path.join(dir, `${createHash("sha1").update(`${file}|${factor.toFixed(4)}`).digest("hex").slice(0, 16)}.wav`);
  if (existsSync(out)) return out;
  const tmp = `${out}.${process.pid}.tmp.wav`; // ghi tệp tạm rồi rename nguyên tử: tiến trình chết giữa chừng không để lại wav dở trong cache
  try {
    await run("ffmpeg", ["-y", "-v", "error", "-i", file, "-af", `atempo=${factor.toFixed(4)}`, "-ar", String(SAMPLE_RATE), "-ac", "1", tmp], { maxBuffer: 1 << 26 });
    await rename(tmp, out);
  } finally { await rm(tmp, { force: true }); }
  return out;
}

/**
 * @param {object} doc  đã chuẩn hoá (input.mjs)
 * @param {{ voice: string, rate: string, edgeBin?: string, concurrency?: number, outDir: string, minSec: number, synth?: Function }} o
 * Tự khớp tốc độ đọc (timing.fit_speech, duration_mode "script"): sau TTS, mỗi cảnh nhận hệ số atempo từ fitSceneSpeech; meta.speech_fit ghi hệ số/tốc độ;
 * cảnh vẫn im lặng cuối > max_tail_sec (trừ cảnh cuối) → warnings[{ code: "tail_silence" }]; cảnh dài hơn độ dài đích > 5 % sau khi khớp → warnings[{ code: "duration_over" }]; không lỗi cứng.
 * @returns {Promise<{ doc: object, master: object, masterFile: string, warnings: object[] }>}
 */
export async function narrateScenes(doc, { voice, rate, edgeBin = "edge-tts", concurrency = 1, outDir, clipsDir = path.join(outDir, "clips"), minSec, cacheTags = false, synth = isVieneu(voice) ? synthesizeVieneu : synthesizeSentences, tempo = tempoClip }) {
  const keepTags = cacheTags || isVieneu(voice);
  const timing = { ...TIMING_DEFAULTS, ...doc.timing };
  const sentences = doc.scenes.flatMap((s) => {
    const own = taggedSentences(s.narration), spoken = taggedSentences(s.tts_text ?? applyPronunciations(s.narration, doc.pronunciations));
    return own.map((c, i) => {
      const say = (spoken.length === own.length ? spoken[i] : c).say;
      return { id: `${s.id}#${i}`, scene: s.id, text: c.text, say: keepTags ? say : stripTags(say) };
    });
  });
  const clips = await synth(sentences.map(({ id, say }) => (cacheTags && !isVieneu(voice) ? { id, text: stripTags(say), keyText: say } : { id, text: say })), { voice, rate, edgeBin, concurrency, dir: clipsDir });
  const fileOf = new Map(clips.map((c) => [c.id, c.file])), samples = new Map();
  for (const c of clips) samples.set(c.id, await probeSamples(c.file));
  const warnings = [], baseTempo = rateFactor(rate), fits = new Map();
  for (const [si, s] of doc.scenes.entries()) {
    const own = sentences.filter((x) => x.scene === s.id);
    const fit = fitSceneSpeech({ sentenceSecs: own.map((x) => floorMs(samples.get(x.id))), targetSec: targetOf(s, timing), timing, baseTempo, isLast: si === doc.scenes.length - 1 });
    fits.set(s.id, fit);
    if (fit.factor === 1) continue;
    for (const x of own) { const file = await tempo(fileOf.get(x.id), fit.factor, path.join(clipsDir, "fit")); fileOf.set(x.id, file); samples.set(x.id, await probeSamples(file)); }
  }
  const withSeg = doc.scenes.map((s, si) => {
    const own = sentences.filter((x) => x.scene === s.id);
    const isLast = si === doc.scenes.length - 1, fit = fits.get(s.id);
    const plan = planSceneTiming({ sentenceSecs: own.map((x) => floorMs(samples.get(x.id))), targetSec: targetOf(s, timing), minSec, timing, isLast });
    if (timing.fit_speech && timing.duration_mode === "script" && !isLast && plan.padSec > timing.max_tail_sec + 1e-6) {
      warnings.push({ code: "tail_silence", scene_id: s.id, message: `cảnh ${s.id}: im lặng sau tiếng cuối ${plan.padSec} s > ${timing.max_tail_sec} s (tốc độ đọc đã ${fit.clamped ? "chạm giới hạn" : "ở"} ${Math.round((fit.tempo - 1) * 100)} %): rút ngắn duration_sec của cảnh hoặc thêm lời` });
    }
    const over = timing.duration_mode === "script" ? durationOver({ totalSec: plan.totalSec, targetSec: targetOf(s, timing) }) : null;
    if (over != null) {
      warnings.push({ code: "duration_over", scene_id: s.id, message: `cảnh ${s.id}: dài ${plan.totalSec} s, vượt độ dài đích ${targetOf(s, timing)} s thêm ${over} s (> ${Math.round(DURATION_OVER_TOLERANCE * 100)} %) dù tốc độ đọc đã ${fit.clamped ? "chạm giới hạn" : "ở"} ${Math.round((fit.tempo - 1) * 100)} %: tăng duration_sec của cảnh hoặc rút lời` });
    }
    const segs = own.map((x, i) => ({ id: x.id, text: x.text, ...(x.say !== x.text ? { say: x.say } : {}), duration: samples.get(x.id) / SAMPLE_RATE, ...(plan.gaps[i] ? { gap: plan.gaps[i] } : {}) }));
    return { ...s, meta: { ...s.meta, segments: segs, pad_sec: plan.padSec, ...(fit.reason !== "off" ? { speech_fit: { factor: fit.factor, tempo: fit.tempo, reason: fit.reason, clamped: fit.clamped } } : {}) } };
  });
  const masterFile = path.join(outDir, "master_audio.wav");
  const master = await buildSceneMaster(withSeg.map((s) => ({ id: s.id, clips: s.meta.segments.map((g) => fileOf.get(g.id)), gaps_sec: s.meta.segments.map((g) => g.gap ?? 0), pad_sec: s.meta.pad_sec })), masterFile, { workDir: path.join(outDir, "work") });
  const byScene = new Map(master.scenes.map((s) => [s.id, s]));
  const timed = applyTts({ ...doc, scenes: withSeg }, Object.fromEntries(master.scenes.map((s) => [s.id, s.samples / SAMPLE_RATE])));
  timed.scenes.forEach((s) => { const m = byScene.get(s.id); s.meta = { ...s.meta, audio_start: m.start, audio_end: m.end }; });
  return { doc: timed, master, masterFile, warnings };
}
