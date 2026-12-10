/**
 * script_to_video: kịch bản cảnh (openreup.scenes/1, history|video, 16:9) → video.mp4.
 * Thứ tự: chuẩn hoá đầu vào → kiểm sớm (nguồn/credit, trước khi tải) → media (tải/chuyển clip/vẽ bản đồ) → TTS + master → renderScenesVideo(planSceneOverlays).
 * Đầu ra: <outRoot>/<kind>/<date>-<jobId>/{video.mp4, build-report.json, credits.json}. Việc tạm nằm ở <outRoot>/_s2v/<jobId> (xoá khi xong), cache dùng chung ở <outRoot>/_s2v/cache.
 */
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadRenderConfig } from "../config.mjs";
import { outDirOf, renderScenesVideo, sampleTreeMem } from "../video/render.mjs";
import { planSceneOverlays } from "../video/overlay-generic.mjs";
import { validateScenes } from "../video/validate.mjs";
import { taggedSentences } from "../speech-tags.mjs";
import { ScriptVideoError, isVieneu, normalizeInput } from "./input.mjs";
import { checkVieneuVoice } from "./vieneu.mjs";
import { prepareMedia } from "./media.mjs";
import { validateMapSpec } from "../media/map.mjs";
import { narrateScenes } from "./narrate.mjs";
import { TIMING_DEFAULTS, targetOf } from "./timing.mjs";

const sec = (t) => +((performance.now() - t) / 1000).toFixed(1);

const WIDTH_CODES = new Set(["E_CAPTION_LONG", "E_CREDIT_LONG", "E_SUBTITLE_LONG", "E_TITLE_LONG", "E_MAP_COVER"]);

/** meta.speech_fit từng cảnh → [{ scene_id, factor, tempo, reason, clamped, pad_sec }] cho build-report.json (cảnh không khớp tốc độ thì bỏ). */
export const speechFitOf = (doc) => doc.scenes.filter((s) => s.meta?.speech_fit).map((s) => ({ scene_id: s.id, ...s.meta.speech_fit, pad_sec: s.meta.pad_sec ?? null }));


/**
 * Bản probe: meta.segments giả (tách câu như narrate.mjs, thời lượng chia đều theo nhịp tối thiểu) để planSceneOverlays bắt lỗi chiều rộng
 * trước khi tải media/TTS. Chiều rộng chữ không phụ thuộc thời lượng nên số giây giả không làm lệch kết quả.
 */
function probeOverlays(doc, { minSec }) {
  let at = 0;
  const scenes = doc.scenes.map((s) => {
    const sents = taggedSentences(s.narration).map((c) => c.text), total = Math.max(minSec, typeof s.duration_sec === "number" ? s.duration_sec : 0), each = total / Math.max(sents.length, 1);
    const out = { ...s, tts_sec: total, meta: { ...s.meta, audio_start: at, segments: sents.map((text, i) => ({ id: `${s.id}#${i}`, text, duration: each })) } };
    at += total;
    return out;
  });
  return planSceneOverlays({ ...doc, scenes }).errors.filter((e) => WIDTH_CODES.has(e.code));
}

const isUrl = (v) => /^https?:\/\//i.test(String(v));
const exists = (f) => access(f).then(() => true, () => false);

/**
 * Tệp ảnh/clip cục bộ phải có mặt TRƯỚC khi tốn TTS: cảnh image/video có `image` không phải URL, cảnh map có `map.file` mà không có `map.spec`. `file` của cảnh image/video không kiểm: prepareMedia ghi đè bằng tệp lấy từ `image`.
 * @returns {Promise<{ code: "E_FILE", scene_id: string, field: string, message: string }[]>}
 */
async function missingLocalFiles(doc) {
  const refs = doc.scenes.flatMap((s, i) => {
    if (!s || typeof s !== "object") return [];
    const at = `scenes[${i}]`, out = [];
    if ((s.type === "image" || s.type === "video") && typeof s.image === "string" && s.image.trim() && !isUrl(s.image)) out.push([s.image, `${at}.image`]);
    if (s.type === "map" && typeof s.map?.file === "string" && s.map.file.trim() && !s.map.spec) out.push([s.map.file, `${at}.map.file`]);
    return out.map(([f, field]) => ({ f: path.resolve(f), field, scene_id: s.id }));
  });
  const found = await Promise.all(refs.map((r) => exists(r.f)));
  return refs.filter((_, k) => !found[k]).map((r) => ({ code: "E_FILE", scene_id: r.scene_id, field: r.field, message: `cảnh ${r.scene_id}: không thấy tệp ${path.basename(r.f)} (${r.field})` }));
}

/** Kiểm sớm trước khi tải/TTS: mọi luật của validateScenes trừ phần chỉ có sau media (tệp bản đồ) và sau TTS (nhịp thật). */
async function precheck(doc, { allowedDirs, pacing }) {
  // Độ dài đích vượt trần nhịp → lỗi trước TTS (và trước khi dựng đoạn im lặng khổng lồ).
  const timing = { ...TIMING_DEFAULTS, ...doc.timing };
  const over = doc.scenes.map((s) => ({ id: s?.id, t: s && typeof s === "object" ? targetOf(s, timing) : null })).filter((x) => x.t != null && x.t > pacing.maxSec);
  if (over.length) throw new ScriptVideoError("E_PACING", `độ dài đích vượt nhịp ${pacing.maxSec} s: ${over.slice(0, 5).map((x) => `${x.id} ${x.t} s`).join("; ")}`, over.map((x) => ({ code: "E_PACING", scene_id: x.id, message: `độ dài đích ${x.t} s > ${pacing.maxSec} s` })));
  const placeholder = path.join(allowedDirs[0], "_precheck.png");
  const probe = { ...doc, scenes: doc.scenes.map((s) => (s?.type === "map" ? { ...s, map: { ...s.map, file: placeholder }, credit: { license: "Natural Earth (public domain)", ...(s.credit ?? {}) } } : s)) };
  const r = validateScenes(probe, { allowedDirs, pacing });
  if (r.errors.length) throw new ScriptVideoError(r.errors.some((e) => e.code === "E_SOURCE_BLOCKED") ? "E_SOURCE_BLOCKED" : r.errors.some((e) => e.code === "E_CREDIT_MISSING") ? "E_CREDIT_MISSING" : "E_DOC", `tài liệu cảnh lỗi: ${r.errors.slice(0, 5).map((e) => `${e.scene_id ?? "-"} ${e.code} ${e.message}`).join("; ")}`, r.errors);
  const mapErrors = doc.scenes.flatMap((s) => (s?.type === "map" && s.map?.spec && typeof s.map.spec === "object" ? validateMapSpec(s.map.spec).map((e) => ({ ...e, scene_id: s.id })) : []));
  if (mapErrors.length) throw new ScriptVideoError("E_MAP", `toạ độ bản đồ không hợp lệ: ${mapErrors.slice(0, 5).map((e) => `${e.scene_id} ${e.message}`).join("; ")}`, mapErrors);
  const noFile = await missingLocalFiles(doc);
  if (noFile.length) throw new ScriptVideoError("E_FILE", `thiếu tệp cục bộ: ${noFile.slice(0, 5).map((e) => `${e.scene_id} ${e.field}`).join("; ")}`, noFile);
  const plan = probeOverlays(probe, pacing);
  if (plan.length) throw new ScriptVideoError("E_PLAN", `lớp phủ không vừa khung: ${plan.slice(0, 5).map((e) => `${e.scene_id ?? "-"} ${e.code} ${e.message}`).join("; ")}`, plan);
  return r.warnings;
}

/**
 * @param {object} raw  đầu vào script_to_video (xem input.mjs)
 * @param {{ outRoot: string, allowedDirs?: string[], edgeBin?: string, geoVnmDir?: string, keepWork?: boolean, deps?: object }} o
 */
export async function scriptToVideo(raw, { outRoot, allowedDirs = [], edgeBin, geoVnmDir, keepWork = false, deps = {} }) {
  if (!outRoot) throw new ScriptVideoError("E_ARG", "thiếu outRoot");
  const t0 = performance.now(), mem = (deps.sampleMem ?? sampleTreeMem)(250);
  try {
    const { doc, opts } = await normalizeInput(raw, { allowedDirs });
    if (isVieneu(opts.voice)) await (deps.checkVoice ?? checkVieneuVoice)(opts.voice); // giọng không có thật: lỗi ngay, trước media/TTS
    const cfg = deps.config ?? await loadRenderConfig().catch(() => ({}));
    const root = path.join(path.resolve(outRoot), "_s2v"), workDir = path.join(root, opts.jobId), cacheDir = path.join(root, "cache");
    const dirs = [path.join(workDir, "media"), ...allowedDirs.map((d) => path.resolve(d))];
    const outDir = outDirOf(outRoot, doc.kind, doc.date, opts.jobId);
    if (await access(outDir).then(() => true, () => false)) throw new ScriptVideoError("E_ARG", `thư mục ra đã tồn tại, không ghi đè: ${outDir}; đổi job_id`); // kiểm trước TTS/media/bundle
    const warnings = (await precheck(doc, { allowedDirs: dirs, pacing: opts.pacing })).map((w) => ({ code: w.code, scene_id: w.scene_id, message: w.message }));
    await mkdir(workDir, { recursive: true });
    try {
      const media = await prepareMedia(doc, { workDir, cacheDir, allowedDirs, geoVnmDir: geoVnmDir ?? cfg.geoVnmDir, deps });
      warnings.push(...media.warnings);
      let t = performance.now();
      const nar = await (deps.narrate ?? narrateScenes)(media.doc, { voice: opts.voice, rate: opts.rate, edgeBin: edgeBin ?? cfg.edgeTtsBin ?? "edge-tts", concurrency: opts.concurrency, outDir: path.join(workDir, "audio"), clipsDir: path.join(cacheDir, "tts"), minSec: opts.pacing.minSec, cacheTags: opts.cacheTags });
      const tts = sec(t);
      warnings.push(...(nar.warnings ?? []));
      const report = await (deps.render ?? renderScenesVideo)(nar.doc, {}, { audio: nar.masterFile, outRoot, jobId: opts.jobId, concurrency: opts.concurrency, memSampler: mem, allowedDirs: media.allowedDirs, validateOpts: { pacing: opts.pacing }, planner: planSceneOverlays, keepWork, fade: nar.doc.timing && (nar.doc.timing.fade_in_sec || nar.doc.timing.fade_out_sec) ? { inSec: nar.doc.timing.fade_in_sec, outSec: nar.doc.timing.fade_out_sec } : null });
      const peak = await mem.stop();
      if (peak.warning) warnings.push({ code: "mem_unmeasured", scene_id: null, message: peak.warning });
      const video = report.probe.streams.find((s) => s.codec_name === "h264") ?? report.probe.streams[0];
      const timings = { tts, media: media.timings.media, map: media.timings.map, ...report.timings, total: sec(t0) };
      const result = {
        mp4: report.mp4, voice: opts.voice, out_dir: report.outDir, duration_sec: report.seconds, width: video.width, height: video.height, credits: media.credits, speech_fit: speechFitOf(nar.doc), warnings: [...warnings, ...report.warnings],
        timings, mem: { peak_tree_rss_mb: peak.rssMB, peak_tree_rss_swap_mb: peak.rssSwapMB, swap_used_delta_mb: peak.swapDeltaMB }, build_report: path.join(report.outDir, "build-report.json"),
      };
      await writeFile(path.join(report.outDir, "credits.json"), JSON.stringify(media.credits, null, 2));
      await writeFile(result.build_report, JSON.stringify({ ...report, s2v: result }, null, 2));
      return result;
    } finally { if (!keepWork) await rm(workDir, { recursive: true, force: true }); }
  } finally { await mem.stop(); }
}
