/**
 * script_to_video: kế hoạch lớp phủ theo cảnh cho kind history|video (thuần, không I/O). Không cần `topics` như planOverlays của bản tin.
 * Mỗi cảnh: phụ đề theo câu (chunkSubtitlePhrases/sceneCues), chú thích `caption`, dòng ghi công luôn hiện trên cảnh ảnh/clip; nhãn "ẢNH/VIDEO TƯ LIỆU" chỉ khi cảnh có `archival: true`.
 * Cảnh bản đồ: credit/nhãn đã nướng trong PNG; chỉ còn phụ đề + chú thích, không lớp nào che MAP_SAFE.
 * Hiện chỉ 1920×1080 (M1); khung dọc là M2.
 */
import { MAP_INSET, MEDIA_LABEL, genericLayer, mapCovering, textCardLayer } from "../media/cards.mjs";
import { FPS, sceneCues, subtitleShortMessage } from "./overlay-plan.mjs";
import { chunkSubtitlePhrases } from "./subtitle-phrase.mjs";
import { sceneSeconds } from "./scene-schema.mjs";

const frames = (sec) => Math.round(sec * FPS);
const PREFIX = { image: "Ảnh", video: "Video" };

/** Chữ phụ đề hiện trên hình: dấu ";" cuối khối (chỉ để giọng đọc nghỉ) đổi thành "," cho khỏi giống lỗi gõ. Lời đọc và `narration` không đổi. */
export const shownSubtitle = (text) => String(text).replace(/\s*;$/, ",");

/** Dòng ghi công: `credit_text` nếu có, không thì "Ảnh: Tác giả · Giấy phép" (bỏ phần thiếu). */
export function creditTextOf(scene) {
  const c = scene.credit ?? {};
  if (c.credit_text) return c.credit_text;
  const parts = [c.author, c.license].filter(Boolean);
  return parts.length ? `${PREFIX[scene.type] ?? "Ảnh"}: ${parts.join(" · ")}` : null;
}

/**
 * Nhãn loại tư liệu trên dòng ghi công: chỉ khi cảnh đánh dấu `archival: true` (ảnh/clip tư liệu thật). Không đánh dấu → chỉ có dòng ghi công, không nhãn.
 * Thẻ chữ luôn là "ĐỒ HỌA MINH HỌA"; bản đồ giữ nhãn đã nướng trong PNG.
 */
export function labelOf(scene) {
  if (scene.type === "card") return MEDIA_LABEL.graphic;
  if (scene.type === "map") return MEDIA_LABEL.map;
  if (scene.credit?.label) return scene.credit.label; // nhãn riêng của từng ảnh (Juno image.label) thắng nhãn mặc định
  return scene.archival === true ? MEDIA_LABEL[scene.type] : null;
}

/**
 * @param {object} doc  openreup.scenes/1 có tts_sec, meta.audio_start, meta.segments
 * @param {{ width?: number, height?: number }} [o]
 * @returns {{ fps: number, totalFrames: number, scenes: object[], errors: object[] }}
 */
export function planSceneOverlays(doc, { width = 1920, height = 1080 } = {}) {
  if (width !== 1920 || height !== 1080) return { fps: FPS, totalFrames: 0, scenes: [], errors: [{ scene_id: null, code: "E_PLAN", field: "size", message: `chỉ hỗ trợ 1920×1080, nhận ${width}×${height}` }] };
  const errors = [], warnings = [], plan = [];
  const startOf = (s) => frames(s.meta?.audio_start ?? 0);
  doc.scenes.forEach((s, i) => {
    const from = startOf(s), to = i + 1 < doc.scenes.length ? startOf(doc.scenes[i + 1]) : frames((s.meta?.audio_start ?? 0) + sceneSeconds(s));
    const dur = (to - from) / FPS, layers = [];
    const push = (svg, a, b, extra = {}) => { if (b > a) layers.push({ from: frames(a), to: frames(b), svg, ...extra }); };
    const isMap = s.type === "map", isCard = s.type === "card";
    const creditText = creditTextOf(s);
    if (!isMap && !isCard && !creditText) errors.push({ scene_id: s.id, code: "E_CREDIT_MISSING", at: "credit", message: "cảnh ảnh/clip thiếu credit để hiện dòng ghi công" });
    const base = { creditText: creditText ?? "", label: labelOf(s), caption: s.caption || null, inset: isMap ? MAP_INSET : undefined };
    const build = (sub) => {
      const r = isCard ? textCardLayer({ title: s.card?.title ?? s.caption ?? "", subtitle: sub }) : genericLayer({ ...base, subtitle: sub });
      r.errors.forEach((e) => errors.push({ scene_id: s.id, ...e }));
      if (isMap && mapCovering(r.boxes).length) errors.push({ scene_id: s.id, code: "E_MAP_COVER", at: "layer", message: "lớp phủ che vùng bản đồ (y 240–870)" });
      return r.svg;
    };
    const idle = build(null);
    let cursor = 0;
    const cues = sceneCues(s, chunkSubtitlePhrases, { minCueSec: doc.timing?.subtitle_min_sec });
    const subLayers = []; // lớp phụ đề của cảnh, để đếm số khung THẬT sau khi cắt theo cảnh
    for (const c of cues) {
      const a = Math.max(c.from, 0), b = Math.min(c.to, dur);
      if (b <= a) continue;
      if (a > cursor) push(idle, cursor, a, cursor === 0 ? { fadeIn: 8 } : {});
      push(build(shownSubtitle(c.text)), a, b, a === 0 ? { fadeIn: 8 } : {});
      if (b > a) subLayers.push({ text: c.text, layer: layers.at(-1) });
      cursor = b;
    }
    if (cursor < dur) push(idle, cursor, dur, cursor === 0 ? { fadeIn: 8 } : {});
    // cảnh báo lấy số khung từ chính lớp phụ đề sẽ dựng (sau cắt theo cảnh), nên khớp khung dựng
    subLayers.forEach(({ text, layer }) => { const n = Math.min(layer.to, to - from) - layer.from, message = subtitleShortMessage({ text, sec: n / FPS }, doc.timing?.subtitle_min_sec); if (message) warnings.push({ code: "subtitle_short", scene_id: s.id, message }); });
    plan.push({
      id: s.id, type: s.type, from, frames: to - from,
      file: s.file ?? s.map?.file ?? null, motion: isMap ? "still" : (s.motion ?? "still"), focus: s.focus ?? [0.5, 0.5], cardKind: s.card?.kind ?? null,
      layers: layers.map((l) => ({ ...l, to: Math.min(l.to, to - from) })).filter((l) => l.to > l.from),
    });
  });
  return { fps: FPS, totalFrames: plan.reduce((a, p) => a + p.frames, 0), scenes: plan, errors, warnings };
}
