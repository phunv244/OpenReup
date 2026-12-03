/**
 * D7: TTS thật cho bản tin → cảnh có thời lượng thật → master âm thanh (chèn đúng pad_sec im lặng) → phụ đề theo câu.
 * Luồng: script.segments → edge-tts từng câu → withSegmentDurations → toScenes → buildSceneMaster → applyTts → cues.
 */
import path from "node:path";
import { synthesizeSentences } from "../tts.mjs";
import { SAMPLE_RATE, buildSceneMaster, probeSamples } from "../video/audio.mjs";
import { PACING, PACING_EXEMPT_CARDS, applyTts } from "../video/scene-schema.mjs";
import { buildCues, cuesToAss, cuesToSrt } from "../video/subtitles.mjs";
import { FORMATS } from "../script/format.mjs";
import { splitSubtitle } from "../script/subtitle.mjs";
import { splitOverlongSegments, toScenes, validateNewsScenes, withSegmentDurations } from "./to-scenes.mjs";

/** Số giây làm tròn xuống ms: để pad (= 5 − tổng ms) luôn đủ, cảnh thật không ngắn hơn 5 s. */
const floorMs = (samples) => Math.floor((samples / SAMPLE_RATE) * 1000) / 1000;

/**
 * @param {any} script  script.json v2
 * @param {{ voice: string, rate: string, edgeBin?: string, concurrency?: number, outDir: string, maps?: object, aspect?: "16:9"|"9:16", width?: number, height?: number, synth?: Function }} o
 *   `synth` thay thế synthesizeSentences khi test (cùng chữ ký).
 */
export async function narrateScript(script, { voice, rate, edgeBin = "edge-tts", concurrency = 2, outDir, maps, aspect, width, height, synth = synthesizeSentences, validateOpts = {} }) {
  const tts = (sc) => synth(sc.segments.map((s) => ({ id: s.id, text: s.text })), { voice, rate, edgeBin, concurrency, dir: path.join(outDir, "clips") });
  let clips = await tts(script);
  const samples = new Map();
  for (const c of clips) samples.set(c.id, await probeSamples(c.file));
  let durations = Object.fromEntries([...samples].map(([id, n]) => [id, floorMs(n)]));
  // câu đơn > 8 s: tách ở ranh giới mệnh đề rồi TTS lại hai nửa (các câu khác lấy từ cache)
  const fmt = FORMATS[script.format];
  const sp = splitOverlongSegments(script, durations, { subtitle: fmt && ((t) => splitSubtitle(t, { maxChars: fmt.subtitleMaxChars, maxLines: fmt.subtitleMaxLines })) });
  const splitIds = sp.split;
  if (splitIds.length) {
    script = sp.script;
    clips = await tts(script);
    samples.clear();
    for (const c of clips) samples.set(c.id, await probeSamples(c.file));
    durations = Object.fromEntries([...samples].map(([id, n]) => [id, floorMs(n)]));
  }
  const fileOf = new Map(clips.map((c) => [c.id, c.file]));
  const doc0 = toScenes(withSegmentDurations(script, durations), { voice, maps, aspect });
  const master = await buildSceneMaster(
    doc0.scenes.map((s) => ({ id: s.id, clips: s.meta.segments.map((g) => fileOf.get(g.id)), pad_sec: s.meta.pad_sec ?? 0 })),
    path.join(outDir, "master_audio.wav"), { workDir: path.join(outDir, "work") },
  );
  const byScene = new Map(master.scenes.map((s) => [s.id, s]));
  const doc = applyTts(doc0, Object.fromEntries(master.scenes.map((s) => [s.id, s.samples / SAMPLE_RATE])));
  doc.scenes.forEach((s) => { const m = byScene.get(s.id); s.meta = { ...s.meta, audio_start: m.start, audio_end: m.end }; });

  const cues = buildCues(doc.scenes.map((s) => ({
    id: s.id, start: byScene.get(s.id).start,
    units: s.meta.segments.map((g) => ({ text: g.text, chunks: g.subtitle_chunks, sec: samples.get(g.id) / SAMPLE_RATE })),
  })));
  const frame = { width: width ?? (doc.aspect === "9:16" ? 1080 : 1920), height: height ?? (doc.aspect === "9:16" ? 1920 : 1080) };
  const check = validateNewsScenes(doc, { actualDurations: true, ...validateOpts });
  return { doc, master, cues, splitSegments: splitIds, script, srt: cuesToSrt(cues), ass: cuesToAss(cues, frame), stats: pacingStats(doc, master), validation: check };
}

/** Số đo thật từ số mẫu (không làm tròn ms): tổng phút, cảnh ngoài 5–8 s (không tính thẻ miễn), pad. */
export function pacingStats(doc, master) {
  const byScene = new Map(master.scenes.map((s) => [s.id, s]));
  const exempt = (s) => s.type === "card" && PACING_EXEMPT_CARDS.includes(s.card?.kind);
  const outside = doc.scenes.filter((s) => !exempt(s)).map((s) => ({ id: s.id, sec: byScene.get(s.id).samples / SAMPLE_RATE }))
    .filter((x) => x.sec < PACING.minSec || x.sec > PACING.maxSec);
  const secs = master.scenes.map((s) => s.samples / SAMPLE_RATE);
  return {
    scenes: doc.scenes.length, totalSec: master.totalSec, totalMin: Math.round((master.totalSec / 60) * 100) / 100,
    minSec: Math.min(...secs), maxSec: Math.max(...secs), outsidePacing: outside,
    padScenes: doc.scenes.filter((s) => s.meta.pad_sec).length, padTotalSec: Math.round(doc.scenes.reduce((a, s) => a + (s.meta.pad_sec ?? 0), 0) * 1000) / 1000,
    maxPadSec: Math.max(0, ...doc.scenes.map((s) => s.meta.pad_sec ?? 0)),
  };
}
