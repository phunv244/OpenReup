/**
 * Chuyển kịch bản tin v2 ("openreup.politics-script/2", mỗi câu một hình) sang danh sách cảnh "openreup.scenes/1".
 * Gộp các câu liền nhau cùng tin + cùng hình thành một cảnh (cùng quy tắc `buildScenes` của script/validate).
 * Trường riêng của tin để trong `meta` và ở gốc (brief, topics); lõi video bỏ qua chúng.
 */
import { PACING, PACING_EXEMPT_CARDS, SCENES_SCHEMA, applyTts } from "../video/scene-schema.mjs";
import { validateScenes } from "../video/validate.mjs";
import { MAX_SCENES_PER_VISUAL, graphicVisual } from "../script/format.mjs";

/** Khoảng lặng cuối cảnh tối đa (s); cảnh có lời ngắn hơn (5 − PAD_MAX_SEC) s thì gộp vào cảnh liền kề cùng phần. */
export const PAD_MAX_SEC = 2.5;
/** Phạt khi đổi cảnh giữa một câu (≈ 2 s lệch khỏi khung cảnh); nhỏ hơn mọi vi phạm khung 5–8 s nên không làm cảnh vượt 8 s. */
const MID_SENTENCE_CUT = 6;
/** Đoạn có chữ mà không kết bằng dấu kết câu (. ! ? …): cắt cảnh ngay sau nó là cắt giữa câu. */
const midSentence = (text) => typeof text === "string" && text.trim() !== "" && !/[.!?…]["”')\]]?$/.test(text.trim());

const KIND_TYPE = { image: "image", video: "video", graphic: "card", map: "map" };
/** Mục kịch bản có thẻ riêng; mục còn lại dùng thẻ đồ họa thay hình. */
const CARD_KIND_BY_SECTION = { intro: "intro", headlines: "headlines", outro: "outro", title: "title" };

/** Nhóm các câu liền nhau cùng tin + cùng hình. */
function groupSegments(segments) {
  const groups = [];
  for (const s of segments) {
    const last = groups.at(-1);
    // không gộp qua ranh giới section (title/body/…) để scene.meta.section đúng và kiểm source_ids theo đúng phần
    const same = last && last.topic_id === s.topic_id && last.ref === s.visual?.ref && last.section === s.section;
    if (same) last.segs.push(s); else groups.push({ topic_id: s.topic_id, section: s.section, ref: s.visual?.ref, segs: [s] });
  }
  return groups;
}

/**
 * Chia lại các câu CÙNG tin + CÙNG phần + CÙNG hình theo thời lượng TTS thật (quy hoạch động): chỉ TÁCH run quá 8 s ở ranh giới câu.
 * KHÔNG gộp câu khác hình (gộp làm mất hình và lệch lời–hình). Run ngắn hơn 5 s đứng riêng; `toScenes` kéo thời lượng cảnh tới mức tối thiểu bằng khoảng lặng (meta.pad_sec).
 * Một câu đơn dài hơn 8 s không tách được ở đây: validateScenes vẫn báo E_PACING.
 * @param {any[]} segs  các câu liền nhau cùng tin/phần/hình, đều có `duration` > 0
 * @returns {{ topic_id: any, section: string, ref: string, segs: any[] }[]}
 */
export function splitTextAtClause(text) {
  const w = text.trim().split(/\s+/);
  if (w.length < 6) return null;
  // ranh giới ưu tiên: sau dấu phẩy/chấm phẩy/hai chấm gần giữa nhất (mỗi nửa ≥ 3 từ); không có thì giữa câu theo từ
  let best = -1;
  for (let i = 2; i < w.length - 2; i++) if (/[,;:]$/.test(w[i]) && (best < 0 || Math.abs(i + 1 - w.length / 2) < Math.abs(best + 1 - w.length / 2))) best = i;
  const k = (best >= 0 ? best : Math.floor(w.length / 2) - 1) + 1;
  const a = w.slice(0, k).join(" "), b = w.slice(k).join(" ");
  return [a.replace(/[,;:]$/, ","), b];
}

/**
 * Câu đơn có TTS thật > `maxSec` (không miễn): tách đôi ở ranh giới mệnh đề gần giữa nhất (sau dấu phẩy), không đổi chữ; hai nửa dùng chung hình/nguồn/lớp phủ.
 * @returns {{ script: any, split: {id: string, ids: string[]}[] }}  script mới (id nửa: `${id}a`, `${id}b`), cần TTS lại cho các nửa
 */
export function splitOverlongSegments(script, durations, { maxSec = PACING.maxSec, subtitle } = {}) {
  const split = [], segments = [];
  for (const s of script.segments) {
    const over = !PACING_EXEMPT_CARDS.includes(s.section) && (durations[s.id] ?? 0) > maxSec;
    const parts = over ? splitTextAtClause(s.text) : null;
    if (!parts) { segments.push(s); continue; }
    const ids = [`${s.id}a`, `${s.id}b`];
    parts.forEach((t, i) => segments.push({ ...s, id: ids[i], text: t, ...(subtitle ? { subtitle_chunks: subtitle(t) } : {}) }));
    split.push({ id: s.id, ids });
  }
  return { script: { ...script, segments }, split };
}

export function rebalanceBlock(segs, { minSec = PACING.minSec, maxSec = PACING.maxSec } = {}) {
  const n = segs.length, dp = Array(n + 1).fill(Infinity), cut = Array(n + 1).fill(0);
  dp[0] = 0;
  for (let i = 1; i <= n; i++) {
    let sum = 0;
    for (let j = i; j >= 1; j--) {
      sum += segs[j - 1].duration;
      if (sum > maxSec * 2 && j < i) break;
      // đổi cảnh/hình ngay sau đoạn chưa kết câu (giữa câu) bị phạt nhẹ: chỉ cắt khi cần để đủ khung 5–8 s
      const c = dp[j - 1] + (sum < minSec ? (minSec - sum) * 1 : sum > maxSec ? 1000 + (sum - maxSec) * 10 : 0) + 0.01 + (j > 1 && midSentence(segs[j - 2].text) ? MID_SENTENCE_CUT : 0);
      if (c < dp[i]) { dp[i] = c; cut[i] = j - 1; }
    }
  }
  const groups = [];
  for (let i = n; i > 0; i = cut[i]) { const g = segs.slice(cut[i], i); groups.unshift({ topic_id: g[0].topic_id, section: g[0].section, ref: g[0].visual?.ref, segs: g }); }
  return groups;
}

/** Nhóm cảnh theo TTS thật: thẻ mở đầu/liệt kê/kết giữ nguyên; các phần còn lại tách run quá dài thành cảnh 5–8 s (không gộp khác hình, không qua ranh giới phần). */
function groupWithDurations(segments) {
  const groups = [];
  for (let i = 0; i < segments.length;) {
    const s = segments[i], exempt = PACING_EXEMPT_CARDS.includes(s.section);
    let j = i + 1;
    while (j < segments.length && segments[j].topic_id === s.topic_id && (s.topic_id !== null || segments[j].section === s.section) && PACING_EXEMPT_CARDS.includes(segments[j].section) === exempt) j++;
    const block = segments.slice(i, j);
    if (exempt) groups.push(...groupSegments(block)); else for (const run of groupSegments(block)) groups.push(...rebalanceBlock(run.segs));
    i = j;
  }
  return groups;
}

const sumDur = (g) => g.segs.reduce((a, s) => a + s.duration, 0);
const tokens = (t) => new Set(String(t).normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));

/**
 * Sau khi đã chia/gộp cảnh theo TTS thật: (1) gộp cảnh có lời < 5 − PAD_MAX_SEC s vào cảnh liền kề cùng tin + cùng phần nếu tổng ≤ 8 s
 * và không làm mất hình nào khỏi video; (2) gán lại hình THEO CẢNH sao cho mỗi hình ≤ MAX_SCENES_PER_VISUAL cảnh/tin: giữ hình cũ ở 2 lần dùng đầu,
 * các cảnh dư lấy hình khác của cùng tin (ưu tiên hình chưa dùng, rồi hợp nội dung); hết hình thì dùng thẻ đồ họa riêng.
 * Không đổi thứ tự câu; tập hình ảnh/video của mỗi tin giữ nguyên.
 * @returns {{ groups: any[], graphics: any[], fallbackTopics: Record<string, number>, merged: number }}
 */
/** Bản đồ truyền vào phải đủ png/title/labels; thiếu thì lỗi có mã E_FIELD thay vì TypeError ở chỗ dùng. */
function checkMap(tid, m) {
  const bad = (m === null || typeof m !== "object") ? "không phải object"
    : typeof m.png !== "string" || !m.png.trim() ? "thiếu png"
    : typeof m.title !== "string" || !m.title.trim() ? "thiếu title"
    : !Array.isArray(m.labels) || m.labels.some((x) => typeof x !== "string") ? "labels phải là mảng chuỗi" : null;
  if (bad) throw Object.assign(new Error(`maps["${tid}"]: ${bad}`), { code: "E_FIELD" });
}

export function allocateSceneVisuals(groups, visuals, { maps = {} } = {}) {
  const exempt = (g) => g.topic_id === null || PACING_EXEMPT_CARDS.includes(g.section);
  const out = [...groups];
  const refCount = (tid, ref, skip) => out.filter((g) => g !== skip && g.topic_id === tid && g.ref === ref).length;
  let merged = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) {
      const g = out[i];
      if (exempt(g) || sumDur(g) >= PACING.minSec - PAD_MAX_SEC) continue;
      const cands = [i - 1, i + 1].map((k) => out[k]).filter((n) => n && !exempt(n) && n.topic_id === g.topic_id && n.section === g.section && sumDur(n) + sumDur(g) <= PACING.maxSec
        && (visuals.get(g.ref)?.kind === "graphic" || g.ref === n.ref || refCount(g.topic_id, g.ref, g) >= 1));
      if (!cands.length) continue;
      cands.sort((a, b) => Math.abs(sumDur(a) + sumDur(g) - 6.5) - Math.abs(sumDur(b) + sumDur(g) - 6.5));
      const n = cands[0], at = out.indexOf(n);
      n.segs = at < i ? [...n.segs, ...g.segs] : [...g.segs, ...n.segs];
      out.splice(i, 1); merged++; changed = true;
    }
  }
  const graphics = [], fallbackTopics = {}, mapScenes = {};
  const byTopic = new Map();
  for (const g of out) if (!exempt(g)) byTopic.set(g.topic_id, [...(byTopic.get(g.topic_id) ?? []), g]);
  for (const [tid, gs] of byTopic) {
    const pool = [...new Set(gs.map((g) => g.ref).filter((r) => visuals.get(r)?.kind !== "graphic"))];
    const use = new Map(), todo = [];
    for (const g of gs) {
      const real = visuals.get(g.ref)?.kind !== "graphic";
      if (real && (use.get(g.ref) ?? 0) < MAX_SCENES_PER_VISUAL) use.set(g.ref, (use.get(g.ref) ?? 0) + 1); else todo.push(g);
    }
    let gi = 0;
    const fb = [];
    for (const g of todo) {
      const text = tokens(g.segs.map((s) => s.text).join(" "));
      const idx = gs.indexOf(g), near = [gs[idx - 1]?.ref, gs[idx + 1]?.ref];
      let best = null, bestScore = -Infinity;
      for (const r of pool) {
        const u = use.get(r) ?? 0;
        if (u >= MAX_SCENES_PER_VISUAL) continue;
        const score = [...tokens(visuals.get(r).depicts ?? "")].filter((w) => text.has(w)).length - u * 2 - (near.includes(r) ? 1 : 0);
        if (score > bestScore) { best = r; bestScore = score; }
      }
      if (best) { g.ref = best; use.set(best, (use.get(best) ?? 0) + 1); continue; }
      const id = `g-${tid}-${++gi}`;
      let gid = id;
      while (visuals.has(gid)) gid = `${id}x`;
      const v = graphicVisual(gid, `Đồ họa nền cảnh ${gi} của tin ${tid}`);
      visuals.set(gid, v); graphics.push(v); g.ref = gid;
      fallbackTopics[tid] = (fallbackTopics[tid] ?? 0) + 1;
      fb.push(g);
    }
    // tin có bản đồ dựng được: cảnh thay thế hợp nhất nội dung với địa danh của bản đồ dùng thẻ bản đồ (tối đa MAX_SCENES_PER_VISUAL cảnh) thay vì thẻ đồ họa
    const map = maps[tid];
    if (map) checkMap(tid, map);
    if (map && fb.length) {
      const mv = { id: `map-${tid}`, kind: "map", file: map.png, match: "context", author: "OpenReup", license: map.license, credit_text: map.credit_text, source_page: null, illustration: true, depicts: map.title, map: { title: map.title, labels: map.labels } };
      visuals.set(mv.id, mv);
      const mt = tokens([map.title, ...map.labels].join(" "));
      const ranked = fb.map((g, i) => ({ g, i, score: [...tokens(g.segs.map((x) => x.text).join(" "))].filter((w) => mt.has(w)).length })).sort((a, b) => b.score - a.score || a.i - b.i);
      for (const { g } of ranked.slice(0, MAX_SCENES_PER_VISUAL)) { // cảnh nhắc địa danh của bản đồ trước, rồi theo thứ tự xuất hiện
        const gv = graphics.findIndex((x) => x.id === g.ref);
        if (gv >= 0) graphics.splice(gv, 1);
        visuals.delete(g.ref); g.ref = mv.id; fallbackTopics[tid]--; mapScenes[tid] = (mapScenes[tid] ?? 0) + 1;
      }
      if (!fallbackTopics[tid]) delete fallbackTopics[tid];
    }
  }
  return { groups: out, graphics, fallbackTopics, mapScenes, merged };
}

/**
 * @param {any} script  script.json v2 (segments có `duration` thật nếu đã qua TTS)
 * @param {{ voice: string, kind?: "news", sampleLabel?: string|null, aspect?: "16:9"|"9:16", rebalance?: boolean }} opts   rebalance: với TTS thật, chia lại cảnh 5–8 s (mặc định bật); maps: { [topic_id]: { png, title, labels, license, credit_text } } bản đồ đã dựng, ưu tiên hơn thẻ đồ họa
 */
export function toScenes(script, { voice, kind = "news", sampleLabel = null, aspect, rebalance = true, maps } = {}) {
  const visuals = new Map(script.visuals.map((v) => [v.id, v]));
  const topicOf = new Map(script.topics.map((t) => [t.id, t]));
  const real = script.segments.every((s) => typeof s.duration === "number" && s.duration > 0);
  let groups, extra = {};
  if (rebalance && real) {
    const r = allocateSceneVisuals(groupWithDurations(script.segments), visuals, { maps });
    groups = r.groups; extra = { graphics: r.graphics, graphic_fallback: r.fallbackTopics, map_scenes: r.mapScenes, merged_short_scenes: r.merged };
  } else groups = groupSegments(script.segments);
  const scenes = groups.map((g, i) => {
    const v = visuals.get(g.ref);
    if (!v) throw new Error(`hình "${g.ref}" không có trong visuals[]`);
    const first = g.segs[0];
    const voiced = g.segs.every((s) => typeof s.duration === "number" && s.duration > 0) ? Math.round(g.segs.reduce((a, s) => a + s.duration, 0) * 1000) / 1000 : null;
    // cảnh ngắn hơn 5 s (câu ngắn khác hình đứng riêng): kéo tới mức tối thiểu bằng khoảng lặng cuối cảnh; D7 phải chèn đúng pad_sec
    const exempt = PACING_EXEMPT_CARDS.includes(g.section);
    const pad = voiced !== null && real && rebalance && !exempt && voiced < PACING.minSec ? Math.round((PACING.minSec - voiced) * 1000) / 1000 : 0;
    const tts = voiced === null ? null : Math.round((voiced + pad) * 1000) / 1000;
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
        ...(pad > 0 ? { pad_sec: pad, voice_sec: voiced } : {}),
      },
    };
    if (type === "map") { scene.map = { ref: v.id, file: v.file, title: v.map.title, labels: v.map.labels }; scene.credit = { author: v.author, license: v.license, credit_text: v.credit_text }; }
    else if (type === "card") scene.card = { kind: CARD_KIND_BY_SECTION[g.section] ?? "graphic", ref: v.id };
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
    format: script.format, date: script.date, topics: script.topics, ...extra, scenes,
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
