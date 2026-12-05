/**
 * script_to_video: lời đọc từng cảnh → TTS theo câu → master âm thanh → thời lượng thật gắn vào cảnh (tts_sec, meta.audio_start, meta.segments).
 * Không import news/narrate.mjs. Cảnh ngắn hơn minSec (hoặc duration_sec đặt tay) được đệm im lặng ở cuối (meta.pad_sec).
 * Lời đọc riêng: `scene.tts_text` (hoặc bảng `doc.pronunciations`) thay chữ gửi cho TTS, số câu phải bằng số câu của `narration`; phụ đề vẫn là `narration`.
 * Nhịp: doc.timing (timing.mjs) quyết định nghỉ giữa câu, nghỉ cuối cảnh, và có lấy meta.target_sec làm độ dài tối thiểu hay không.
 */
import path from "node:path";
import { synthesizeSentences } from "../tts.mjs";
import { SAMPLE_RATE, buildSceneMaster, probeSamples } from "../video/audio.mjs";
import { applyTts } from "../video/scene-schema.mjs";
import { TIMING_DEFAULTS, applyPronunciations, planSceneTiming, targetOf } from "./timing.mjs";

const floorMs = (samples) => Math.floor((samples / SAMPLE_RATE) * 1000) / 1000;

/** Tách lời đọc thành câu theo dấu kết câu (. ! ? …), giữ dấu; không tách số thập phân hay viết tắt một chữ. */
export function splitSentences(text) {
  return String(text).replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+/u).filter(Boolean);
}

/**
 * @param {object} doc  đã chuẩn hoá (input.mjs)
 * @param {{ voice: string, rate: string, edgeBin?: string, concurrency?: number, outDir: string, minSec: number, synth?: Function }} o
 * @returns {Promise<{ doc: object, master: object, masterFile: string }>}
 */
export async function narrateScenes(doc, { voice, rate, edgeBin = "edge-tts", concurrency = 1, outDir, clipsDir = path.join(outDir, "clips"), minSec, synth = synthesizeSentences }) {
  const timing = { ...TIMING_DEFAULTS, ...doc.timing };
  const sentences = doc.scenes.flatMap((s) => {
    const spoken = splitSentences(s.tts_text ?? applyPronunciations(s.narration, doc.pronunciations));
    return splitSentences(s.narration).map((text, i) => ({ id: `${s.id}#${i}`, scene: s.id, text, say: spoken.length === splitSentences(s.narration).length ? spoken[i] : text }));
  });
  const clips = await synth(sentences.map(({ id, say }) => ({ id, text: say })), { voice, rate, edgeBin, concurrency, dir: clipsDir });
  const fileOf = new Map(clips.map((c) => [c.id, c.file])), samples = new Map();
  for (const c of clips) samples.set(c.id, await probeSamples(c.file));
  const withSeg = doc.scenes.map((s, si) => {
    const own = sentences.filter((x) => x.scene === s.id);
    const plan = planSceneTiming({ sentenceSecs: own.map((x) => floorMs(samples.get(x.id))), targetSec: targetOf(s, timing), minSec, timing, isLast: si === doc.scenes.length - 1 });
    const segs = own.map((x, i) => ({ id: x.id, text: x.text, duration: samples.get(x.id) / SAMPLE_RATE, ...(plan.gaps[i] ? { gap: plan.gaps[i] } : {}) }));
    return { ...s, meta: { ...s.meta, segments: segs, pad_sec: plan.padSec } };
  });
  const masterFile = path.join(outDir, "master_audio.wav");
  const master = await buildSceneMaster(withSeg.map((s) => ({ id: s.id, clips: s.meta.segments.map((g) => fileOf.get(g.id)), gaps_sec: s.meta.segments.map((g) => g.gap ?? 0), pad_sec: s.meta.pad_sec })), masterFile, { workDir: path.join(outDir, "work") });
  const byScene = new Map(master.scenes.map((s) => [s.id, s]));
  const timed = applyTts({ ...doc, scenes: withSeg }, Object.fromEntries(master.scenes.map((s) => [s.id, s.samples / SAMPLE_RATE])));
  timed.scenes.forEach((s) => { const m = byScene.get(s.id); s.meta = { ...s.meta, audio_start: m.start, audio_end: m.end }; });
  return { doc: timed, master, masterFile };
}
