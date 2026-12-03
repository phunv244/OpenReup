/**
 * Chuyển kịch bản tin v2 ("openreup.politics-script/2", mỗi câu một hình) sang danh sách cảnh "openreup.scenes/1".
 * Gộp các câu liền nhau cùng tin + cùng hình thành một cảnh (cùng quy tắc `buildScenes` của script/validate).
 * Trường riêng của tin để trong `meta` và ở gốc (brief, topics); lõi video bỏ qua chúng.
 */
import { PACING, PACING_EXEMPT_CARDS, SCENES_SCHEMA, applyTts } from "../video/scene-schema.mjs";
import { validateScenes } from "../video/validate.mjs";
import { MAX_SCENES_PER_VISUAL } from "../script/format.mjs";

const KIND_TYPE = { image: "image", video: "video", graphic: "card" };
/** Mục kịch bản có thẻ riêng; mục còn lại dùng thẻ đồ họa thay hình. */
const CARD_KIND_BY_SECTION = { intro: "intro", headlines: "headlines", outro: "outro", title: "title" };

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
 * Chia lại các câu của một tin theo thời lượng TTS thật để mỗi cảnh nằm trong 5–8 s (quy hoạch động): gộp câu ngắn liền nhau, tách câu dài ở ranh giới câu.
 * Phạt nhẹ khi một cảnh gộp nhiều hình khác nhau (cảnh dùng hình của câu đầu). Một câu đơn dài hơn 8 s không tách được ở đây: validateScenes vẫn báo E_PACING.
 * @param {any[]} segs  các câu liền nhau cùng tin, đều có `duration` > 0
 * @returns {{ topic_id: any, section: string, ref: string, segs: any[] }[]}
 */
export function rebalanceBlock(segs, { minSec = PACING.minSec, maxSec = PACING.maxSec } = {}) {
  const n = segs.length, dp = Array(n + 1).fill(Infinity), cut = Array(n + 1).fill(0);
  dp[0] = 0;
  for (let i = 1; i <= n; i++) {
    let sum = 0;
    const refs = new Set();
    for (let j = i; j >= 1; j--) {
      sum += segs[j - 1].duration; refs.add(segs[j - 1].visual?.ref);
      if (sum > maxSec * 2 && j < i) break;
      const c = dp[j - 1] + (sum < minSec ? (minSec - sum) * 2 : sum > maxSec ? (sum - maxSec) * 3 : 0) + (refs.size - 1) * 0.5 + 0.01;
      if (c < dp[i]) { dp[i] = c; cut[i] = j - 1; }
    }
  }
  const groups = [];
  for (let i = n; i > 0; i = cut[i]) { const g = segs.slice(cut[i], i); groups.unshift({ topic_id: g[0].topic_id, section: g[0].section, ref: g[0].visual?.ref, segs: g }); }
  return groups;
}

/** Nhóm cảnh theo TTS thật: thẻ mở đầu/liệt kê/kết giữ nguyên, các phần còn lại chia lại 5–8 s theo từng tin. */
function groupWithDurations(segments) {
  const groups = [];
  for (let i = 0; i < segments.length;) {
    const s = segments[i], exempt = PACING_EXEMPT_CARDS.includes(s.section);
    let j = i + 1;
    while (j < segments.length && segments[j].topic_id === s.topic_id && (s.topic_id !== null || segments[j].section === s.section) && PACING_EXEMPT_CARDS.includes(segments[j].section) === exempt) j++;
    const block = segments.slice(i, j);
    if (exempt) groups.push(...groupSegments(block)); else groups.push(...rebalanceBlock(block));
    i = j;
  }
  return groups;
}

/**
 * @param {any} script  script.json v2 (segments có `duration` thật nếu đã qua TTS)
 * @param {{ voice: string, kind?: "news", sampleLabel?: string|null, aspect?: "16:9"|"9:16", rebalance?: boolean }} opts   rebalance: với TTS thật, chia lại cảnh 5–8 s (mặc định bật)
 */
export function toScenes(script, { voice, kind = "news", sampleLabel = null, aspect, rebalance = true } = {}) {
  const visuals = new Map(script.visuals.map((v) => [v.id, v]));
  const topicOf = new Map(script.topics.map((t) => [t.id, t]));
  const real = script.segments.every((s) => typeof s.duration === "number" && s.duration > 0);
  const scenes = (rebalance && real ? groupWithDurations(script.segments) : groupSegments(script.segments)).map((g, i) => {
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
    if (type === "card") scene.card = { kind: CARD_KIND_BY_SECTION[g.section] ?? "graphic", ref: v.id };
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
