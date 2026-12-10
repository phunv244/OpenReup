/**
 * D8: kế hoạch lớp phủ theo cảnh (thuần, không I/O). Từ `openreup.scenes/1` đã có TTS → danh sách lớp SVG theo thời gian cho Remotion.
 * Lớp dùng đúng hàm của media/cards.mjs (Designer v2): title 4 s đầu mỗi tin, steady, quote, graphic, thẻ mở đầu/kết.
 * Phụ đề theo câu nằm trong chính lớp SVG (một dòng ≤ 1556 px đo thật, đáy y 831), không dùng ASS ở bản 16:9.
 * Lõi video: chỉ import media/ và scene-schema; thông tin riêng của tin (vùng, nguồn, giờ) do bên gọi đưa qua `topicMeta`.
 */
import { stripTags } from "../speech-tags.mjs";
import { MAP_INSET, MEDIA_LABEL, mapCovering, SECONDS, graphicLayer, introCards, LIMITS, outroCard, quoteLayer, rankOutlets, steadyLayer, titleLayer } from "../media/cards.mjs";
import { textWidth } from "../media/text-metrics.mjs";
import { sceneSeconds } from "./scene-schema.mjs";
import { spokenWeights } from "./spoken-weights.mjs";

export const FPS = 30;
const frames = (sec) => Math.round(sec * FPS);

/** Bề rộng tối đa của phụ đề một dòng (px): textWidth(64/600) + 56 ≤ 1556, cùng luật với cards.mjs. */
export const SUBTITLE_MAX_W = 1556;
const subW = (s) => textWidth(s, 64, 600) + 56;
export const subtitleWidth = subW;

/** Chia phụ đề theo bề rộng đo thật (không theo số ký tự), theo từ, cân đều giữa các mảnh. */
export function chunkSubtitle(text, maxW = SUBTITLE_MAX_W) {
  const words = String(text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const total = subW(words.join(" "));
  for (let parts = Math.max(1, Math.ceil(total / maxW)); parts <= words.length; parts++) {
    const target = total / parts, out = [];
    let cur = [];
    for (const w of words) {
      const next = subW([...cur, w].join(" "));
      if (cur.length && (next > maxW || (next > target * 1.12 && out.length < parts - 1))) { out.push(cur.join(" ")); cur = [w]; } else cur.push(w);
    }
    if (cur.length) out.push(cur.join(" "));
    if (out.every((c) => subW(c) <= maxW)) return out;
  }
  return words;
}

/**
 * Gộp khối phụ đề ngắn hơn `minSec` vào khối kề cùng câu (trước ưu tiên khối ngắn hơn) nếu chữ gộp vẫn vừa một dòng (`maxW`); không gộp được thì giữ nguyên.
 * Thuần: nhận và trả cue { from, to, text, seg } (seg = chỉ số câu), thứ tự theo thời gian.
 */
export function mergeShortCues(cues, minSec, maxW = SUBTITLE_MAX_W) {
  if (!(minSec > 0)) return cues;
  const out = cues.map((c) => ({ ...c }));
  const same = (j, k) => j >= 0 && k < out.length && out[j].seg === out[k].seg;
  for (;;) {
    const i = out.findIndex((c, k) => !c.locked && c.to - c.from < minSec - 1e-9 && (same(k - 1, k) || same(k, k + 1)));
    if (i < 0) break;
    const prev = same(i - 1, i) ? i - 1 : -1, next = same(i, i + 1) ? i + 1 : -1;
    const fits = (j) => j >= 0 && subW(j < i ? `${out[j].text} ${out[i].text}` : `${out[i].text} ${out[j].text}`) <= maxW;
    const pick = [prev, next].filter(fits).sort((x, y) => (out[x].to - out[x].from) - (out[y].to - out[y].from))[0];
    if (pick === undefined) { out[i].locked = true; continue; }
    const [x, y] = pick < i ? [pick, i] : [i, pick];
    out.splice(x, 2, { from: out[x].from, to: out[y].to, text: `${out[x].text} ${out[y].text}`, seg: out[x].seg });
  }
  return out.map(({ locked, ...c }) => c);
}

/**
 * Mượn thời gian của khối kề CÙNG CÂU cho khối ngắn hơn `minSec`: dời mốc ngắt tối đa `maxShift` giây (phụ đề lệch tiếng không quá `maxShift`),
 * chỉ lấy phần dư của khối kề (dài hơn minSec), không làm khối kề ngắn đi dưới minSec. Thuần; không đổi thứ tự, không đổi chữ.
 */
export function borrowShortCues(cues, minSec, maxShift = 0.3) {
  if (!(minSec > 0)) return cues;
  const out = cues.map((c) => ({ ...c }));
  out.forEach((c, i) => {
    let need = Math.min(minSec - (c.to - c.from), maxShift);
    if (need <= 1e-9) return;
    const spare = (j) => (j >= 0 && j < out.length && out[j].seg === c.seg ? Math.max(0, out[j].to - out[j].from - minSec) : 0);
    // trước lấy từ khối kề có phần dư lớn hơn; mỗi bên một lần
    for (const j of [i - 1, i + 1].sort((a, b) => spare(b) - spare(a))) {
      const take = Math.min(need, spare(j));
      if (take <= 1e-9) continue;
      if (j < i) { out[j].to -= take; c.from -= take; } else { out[j].from += take; c.to += take; }
      need -= take;
    }
  });
  return out;
}

/**
 * Kéo dài khối phụ đề ngắn hơn `minSec` (đã tính cả làm tròn khung hình: gọi với minSec + 1/FPS) vào khoảng nghỉ kề nó, không chồng khối khác:
 * trước hết kéo đuôi (to) đến khối sau hoặc `end` (hết cảnh), còn thiếu thì kéo đầu (from) về sau khối trước. Thuần; không đổi thứ tự.
 * Khối vẫn ngắn hơn minSec vì cảnh không đủ chỗ → ghi vào `log` { index, text, sec, reason: "no_room" }.
 */
export function stretchShortCues(cues, minSec, end = Infinity, log = []) {
  if (!(minSec > 0)) return cues;
  const out = cues.map((c) => ({ ...c }));
  out.forEach((c, i) => {
    let need = minSec - (c.to - c.from);
    if (need <= 1e-9) return;
    const after = Math.max(0, Math.min(i + 1 < out.length ? out[i + 1].from : end, end) - c.to);
    const add = Math.min(need, after); c.to += add; need -= add;
    if (need > 1e-9) { const before = Math.max(0, c.from - (i > 0 ? out[i - 1].to : 0)); const sub = Math.min(need, before); c.from -= sub; need -= sub; }
    if (need > 1e-9) log.push({ index: i, text: c.text, sec: +(c.to - c.from).toFixed(3), reason: "no_room" });
  });
  return out;
}

/**
 * Cảnh báo `subtitle_short` cho một khối trong `log` của stretchShortCues, hoặc null nếu khối đạt `minSec` sau khi làm tròn khung hình.
 * Ngưỡng kéo dài là minSec + 1/FPS (để làm tròn không đẩy khối xuống dưới minSec), nên khối 1,026 s (31 khung = 1,033 s) với minSec = 1 là ĐẠT:
 * chỉ cảnh báo khi số khung thật < minSec, và câu chữ nêu đúng số khung đó.
 * @param {{ text: string, sec: number }} l  @param {number} minSec  @returns {string|null}
 */
export function subtitleShortMessage(l, minSec) {
  if (!(minSec > 0) || Math.round(l.sec * FPS) / FPS >= minSec - 1e-9) return null;
  return `khối phụ đề "${l.text}" chỉ ${Math.round(l.sec * FPS)} khung (${(Math.round(l.sec * FPS) / FPS).toFixed(2)} s) < ${minSec} s: cảnh không đủ chỗ để kéo dài`;
}

/**
 * Cue phụ đề trong cảnh: [{from, to, text}] tính bằng giây từ đầu cảnh, thời gian chia theo số ký tự (D9) hoặc âm tiết lời đọc khi `opts.minCueSec` > 0; bỏ đoạn im lặng pad cuối.
 * `seg.gap` (nghỉ sau câu, giây) được cộng vào mốc câu kế tiếp; cue của câu kéo dài đến hết lời đọc, không phủ khoảng nghỉ.
 * `opts.minCueSec` > 0: mọi khối phải dài ≥ minCueSec tính bằng khung nguyên (mốc cue làm tròn về khung; minCueSec = 1 → ≥ 30 khung): gộp khối ngắn vào khối kề cùng câu
 * (mergeShortCues), còn ngắn thì kéo vào khoảng nghỉ kề (stretchShortCues; không quá `scene.tts_sec`). Không đủ chỗ → `opts.log.push({...})`.
 */
export function sceneCues(scene, chunk = chunkSubtitle, opts = {}) {
  const segs = scene.meta?.segments ?? [], cues = [];
  let t = 0;
  segs.forEach((seg, si) => {
    // minCueSec bật (chỉ Canvas): chia thời gian theo âm tiết lời đọc thay vì ký tự, rồi mượn thời gian của khối kề (borrowShortCues).
    const timed = opts.minCueSec > 0;
    const pieces = chunk(seg.text);
    const weights = timed ? spokenWeights(pieces, stripTags(seg.say)) : pieces.map((p) => [...p].length);
    const total = weights.reduce((a, w) => a + w, 0) || 1;
    let at = t;
    pieces.forEach((p, i) => { const end = i === pieces.length - 1 ? t + seg.duration : at + (seg.duration * weights[i]) / total; cues.push({ from: at, to: end, text: p, seg: si }); at = end; });
    t += seg.duration + (seg.gap ?? 0);
  });
  if (!(opts.minCueSec > 0)) return stretchShortCues(mergeShortCues(cues, 0).map(({ seg, ...c }) => c), 0, Number.isFinite(scene.tts_sec) ? scene.tts_sec : Infinity, opts.log);
  // Canvas: ngưỡng = minCueSec (30 khung với 1 s), rồi mốc làm tròn về khung nguyên: hiệu hai mốc làm tròn ≥ hiệu gốc đã làm tròn xuống, nên khối ≥ 30 khung vẫn ≥ 30 khung.
  const min = opts.minCueSec;
  const merged = mergeShortCues(borrowShortCues(cues, min), min).map(({ seg, ...c }) => c);
  const snap = (x) => Math.round(x * FPS) / FPS;
  return stretchShortCues(merged, min, Number.isFinite(scene.tts_sec) ? scene.tts_sec : Infinity, opts.log)
    .map((c) => ({ ...c, from: snap(c.from), to: snap(c.to) })).filter((c) => c.to > c.from);
}

const label = (scene) => (scene.type === "card" ? MEDIA_LABEL.graphic : MEDIA_LABEL[scene.type]);
const hhmm = (iso) => { const m = /T(\d{2}:\d{2})/.exec(iso ?? ""); return m ? m[1] : null; };

/**
 * @param {object} doc  openreup.scenes/1 có tts_sec, meta.audio_start
 * @param {{ topics: Record<string, { index: number, region: string, title: string, shortTitle?: string, outlets: string[], updatedAt: string, sourceOutlets?: Record<string,string> }>, date: string, outroSources?: string[] (đã xếp hạng; thiếu thì lấy từ topics.outlets: nguồn có nhiều tin nhất trước, bằng nhau theo chữ cái), introTitles?: string[] }} ctx  date "03/12/2026"
 * @returns {{ fps: number, totalFrames: number, scenes: object[], errors: object[] }}
 */
export function planOverlays(doc, ctx) {
  const errors = [], plan = [];
  if (!ctx?.topics || typeof ctx.topics !== "object" || !Object.keys(ctx.topics).length) {
    return { fps: FPS, totalFrames: 0, scenes: [], errors: [{ scene_id: null, code: "E_PLAN", field: "topics", message: "ctx.topics rỗng: cần ít nhất một tin để dựng thẻ mở đầu/kết và lớp phủ" }] };
  }
  const bad = Object.entries(ctx.topics).filter(([, t]) => !t || typeof t !== "object" || Array.isArray(t));
  if (bad.length) return { fps: FPS, totalFrames: 0, scenes: [], errors: bad.map(([id]) => ({ scene_id: null, code: "E_PLAN", field: `topics.${id}`, message: `ctx.topics["${id}"] phải là đối tượng tin, nhận null/giá trị không hợp lệ` })) };
  const order = Object.values(ctx.topics).sort((a, b) => a.index - b.index);
  const intro = introCards({ titles: ctx.introTitles ?? order.map((t) => t.shortTitle ?? t.title), date: ctx.date });
  // Lỗi thẻ mở đầu/kết gắn vào cảnh đầu tiên dùng chúng, để chỉ tính khi cảnh đó nằm trong phạm vi dựng.
  const firstOf = (k) => doc.scenes.find((s) => s.card?.kind === k)?.id ?? null;
  intro.errors.forEach((e) => errors.push({ scene_id: firstOf("intro"), ...e }));
  const outro = outroCard({ sources: ctx.outroSources ?? rankOutlets(order.map((t) => t.outlets)) });
  outro.errors.forEach((e) => errors.push({ scene_id: firstOf("outro"), ...e }));
  const startOf = (s) => frames(s.meta?.audio_start ?? 0);
  const headlinesIdx = doc.scenes.filter((s) => s.card?.kind === "headlines");

  doc.scenes.forEach((s, i) => {
    const from = startOf(s), to = i + 1 < doc.scenes.length ? startOf(doc.scenes[i + 1]) : frames((s.meta?.audio_start ?? 0) + sceneSeconds(s));
    const dur = (to - from) / FPS, layers = [];
    const push = (svg, a, b, extra = {}) => { if (b > a) layers.push({ from: frames(a), to: frames(b), svg, ...extra }); };
    const check = (r, at) => {
      (r.errors ?? []).forEach((e) => errors.push({ scene_id: s.id, ...e, at: e.at ?? at }));
      // Cảnh bản đồ: thẻ tiêu đề/trích che vùng bản đồ (y 240–870) làm mất nhãn → chặn, không tự dời.
      if (s.type === "map" && mapCovering(r.boxes ?? []).length) errors.push({ scene_id: s.id, code: "E_MAP_COVER", at, message: `lớp "${at}" che vùng bản đồ (y 240–870); đặt tiêu đề/trích dẫn trên cảnh ảnh/đồ họa, không trên cảnh bản đồ` });
    };
    const t = ctx.topics[s.meta?.topic_id];
    const kind = s.card?.kind;

    if (kind === "intro" || kind === "headlines") {
      const k = kind === "intro" ? 0 : headlinesIdx.indexOf(s), pageNo = Math.min(intro.pages.length - 1, Math.floor((k * intro.pages.length) / Math.max(headlinesIdx.length, 1)));
      push(intro.pages[kind === "intro" ? Math.min(i, intro.pages.length - 1) : pageNo].svg, 0, dur, { fadeIn: 8, fadeOut: 0 });
    } else if (kind === "outro") {
      push(outro.svg, 0, dur, { fadeIn: 8, fadeOut: 0 });
    } else if (t) {
      const sources = (s.meta.source_ids ?? []).map((id) => t.sourceOutlets?.[id]).filter(Boolean);
      const names = [...new Set(sources.length ? sources : t.outlets)];
      const base = { index: t.index, region: t.region, sources: names, time: hhmm(t.updatedAt), creditText: s.credit?.credit_text ?? "Đồ họa: OpenReup", label: label(s), ...(s.type === "map" ? { inset: MAP_INSET } : {}) };
      const isTitle = s.meta.section === "title", titleEnd = isTitle ? Math.min(SECONDS.title, dur) : 0;
      const cues = sceneCues(s);
      if (isTitle) { const r = titleLayer({ ...base, title: t.title }); check(r, "title"); push(r.svg, 0, titleEnd, { fadeIn: 8, fadeOut: 6, slide: 40 }); }
      const quote = s.overlay?.type === "quote" && s.overlay.quote ? { quote: s.overlay.quote, speaker: s.overlay.speaker, quoteSource: s.overlay.quoteSource, quoteTime: s.overlay.quoteTime } : null;
      const stable = (opts) => (kind === "graphic" ? graphicLayer({ ...opts, bigText: t.region }) : quote ? quoteLayer({ ...opts, ...quote }) : steadyLayer(opts));
      const idle = stable(base); check(idle, "steady");
      let cursor = titleEnd;
      const fresh = titleEnd ? 6 : 0;
      for (const c of cues) {
        const a = Math.max(c.from, titleEnd), b = Math.min(c.to, dur);
        if (b <= a) continue;
        if (a > cursor) push(idle.svg, cursor, a, cursor === 0 ? { fadeIn: 8 } : {});
        if (quote) { push(idle.svg, a, b, a === 0 ? { fadeIn: 8 } : {}); } else {
          const r = stable({ ...base, subtitle: c.text }); check(r, "steady+subtitle");
          push(r.svg, a, b, a === 0 ? { fadeIn: 8 } : a === titleEnd && fresh ? { fadeIn: fresh } : {});
        }
        cursor = b;
      }
      if (cursor < dur) push(idle.svg, cursor, dur, cursor === 0 ? { fadeIn: 8 } : {});
    }
    plan.push({
      id: s.id, type: s.type, from, frames: to - from,
      file: s.file ?? s.map?.file ?? null, motion: s.type === "map" ? "still" : (s.motion ?? "still"), focus: s.focus ?? [0.5, 0.5], cardKind: kind ?? null,
      layers: layers.map((l) => ({ ...l, to: Math.min(l.to, to - from) })).filter((l) => l.to > l.from),
    });
  });
  return { fps: FPS, totalFrames: plan.reduce((a, p) => a + p.frames, 0), scenes: plan, errors };
}
