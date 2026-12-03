/**
 * Chuyển kịch bản tin v2 ("openreup.politics-script/2", mỗi câu một hình) sang danh sách cảnh "openreup.scenes/1".
 * Gộp các câu liền nhau cùng tin + cùng hình thành một cảnh (cùng quy tắc `buildScenes` của script/validate).
 * Trường riêng của tin để trong `meta` và ở gốc (brief, topics); lõi video bỏ qua chúng.
 */
import { SCENES_SCHEMA, applyTts } from "../video/scene-schema.mjs";
import { validateScenes } from "../video/validate.mjs";
import { MAX_SCENES_PER_VISUAL } from "../script/format.mjs";

const KIND_TYPE = { image: "image", video: "video", graphic: "card" };

/** Nhóm các câu liền nhau cùng tin + cùng hình. */
function groupSegments(segments) {
  const groups = [];
  for (const s of segments) {
    const last = groups.at(-1);
    const same = last && last.topic_id === s.topic_id && last.ref === s.visual?.ref && (s.topic_id !== null || last.section === s.section);
    if (same) last.segs.push(s); else groups.push({ topic_id: s.topic_id, section: s.section, ref: s.visual?.ref, segs: [s] });
  }
  return groups;
}

/**
 * @param {any} script  script.json v2 (segments có `duration` thật nếu đã qua TTS)
 * @param {{ voice: string, kind?: "news", sampleLabel?: string|null, aspect?: "16:9"|"9:16" }} opts
 */
export function toScenes(script, { voice, kind = "news", sampleLabel = null, aspect } = {}) {
  const visuals = new Map(script.visuals.map((v) => [v.id, v]));
  const topicOf = new Map(script.topics.map((t) => [t.id, t]));
  const scenes = groupSegments(script.segments).map((g, i) => {
    const v = visuals.get(g.ref);
    if (!v) throw new Error(`hình "${g.ref}" không có trong visuals[]`);
    const first = g.segs[0];
    const tts = g.segs.every((s) => typeof s.duration === "number" && s.duration > 0) ? Math.round(g.segs.reduce((a, s) => a + s.duration, 0) * 1000) / 1000 : null;
    const overlay = g.segs.map((s) => s.overlay).find((o) => o && o.type !== "none") ?? { type: "none" };
    const type = KIND_TYPE[v.kind];
    const scene = {
      id: `s${String(i + 1).padStart(3, "0")}`, type,
      narration: g.segs.map((s) => s.text).join(" "),
      duration_sec: null, tts_sec: tts,
      caption: v.depicts && v.depicts.length <= 40 ? v.depicts : null,
      motion: first.visual.motion, ...(first.visual.focus ? { focus: first.visual.focus } : {}),
      overlay: { type: overlay.type, ...(overlay.lines ? { lines: overlay.lines } : {}) },
      meta: {
        topic_id: g.topic_id, section: g.section, visual_ref: g.ref, party: overlay.party ?? null,
        source_ids: [...new Set(g.segs.flatMap((s) => s.source_ids ?? []))],
        segments: g.segs.map((s) => ({ id: s.id, text: s.text, subtitle_chunks: s.subtitle_chunks, duration: s.duration ?? null, overlay: s.overlay })),
        illustration: !!v.illustration,
      },
    };
    if (type === "card") scene.card = { kind: "graphic", ref: v.id };
    else {
      scene.image = v.source_page ?? v.file;
      if (v.file) scene.file = v.file;
      scene.credit = { author: v.author, license: v.license, source_page: v.source_page ?? undefined, credit_text: v.credit_text };
    }
    return scene;
  });
  return {
    schema: SCENES_SCHEMA, aspect: aspect ?? (script.format === "short" ? "9:16" : "16:9"), voice, sample_label: sampleLabel, kind,
    // trường riêng của tin (lõi bỏ qua)
    format: script.format, date: script.date, topics: script.topics, scenes,
  };
}

/** Gắn thời lượng TTS thật theo từng câu rồi tính lại thời lượng cảnh. `durations`: { [segment_id]: giây }. */
export function withSegmentDurations(script, durations) {
  return { ...script, segments: script.segments.map((s) => (typeof durations[s.id] === "number" ? { ...s, duration: durations[s.id] } : s)) };
}

/**
 * Luật riêng của tin, thêm vào luật lõi: mỗi hình tối đa 2 cảnh/tin; cảnh thuộc tin phải có nguồn (source_ids) ở phần nêu sự kiện.
 * @returns {{ errors: object[], warnings: object[] }}
 */
export function validateNewsScenes(doc, opts = {}) {
  const core = validateScenes(doc, opts);
  const errors = [...core.errors], warnings = [...core.warnings];
  const used = new Map();
  for (const s of doc.scenes) {
    const m = s.meta ?? {};
    if (m.topic_id && s.type !== "card") {
      const k = `${m.topic_id}|${m.visual_ref}`, n = (used.get(k) ?? 0) + 1;
      used.set(k, n);
      if (n === MAX_SCENES_PER_VISUAL + 1) errors.push({ code: "E_VISUAL_REUSE", scene_id: s.id, at: `scene:${s.id}`, message: `hình "${m.visual_ref}" dùng quá ${MAX_SCENES_PER_VISUAL} cảnh trong tin ${m.topic_id}` });
    }
    if (["body", "background", "parties", "analysis"].includes(m.section) && !(m.source_ids?.length)) errors.push({ code: "E_SOURCE_IDS", scene_id: s.id, at: `scene:${s.id}`, message: `phần "${m.section}" thiếu source_ids` });
  }
  return { errors, warnings };
}

export { applyTts };
