/**
 * D8: kế hoạch lớp phủ theo cảnh (thuần, không I/O). Từ `openreup.scenes/1` đã có TTS → danh sách lớp SVG theo thời gian cho Remotion.
 * Lớp dùng đúng hàm của media/cards.mjs (Designer v2): title 4 s đầu mỗi tin, steady, quote, graphic, thẻ mở đầu/kết.
 * Phụ đề theo câu nằm trong chính lớp SVG (một dòng ≤ 1556 px đo thật, đáy y 831), không dùng ASS ở bản 16:9.
 * Lõi video: chỉ import media/ và scene-schema; thông tin riêng của tin (vùng, nguồn, giờ) do bên gọi đưa qua `topicMeta`.
 */
import { MAP_INSET, MEDIA_LABEL, mapCovering, SECONDS, graphicLayer, introCards, LIMITS, outroCard, quoteLayer, rankOutlets, steadyLayer, titleLayer } from "../media/cards.mjs";
import { textWidth } from "../media/text-metrics.mjs";
import { sceneSeconds } from "./scene-schema.mjs";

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
 * Cue phụ đề trong cảnh: [{from, to}] tính bằng giây từ đầu cảnh; bỏ đoạn im lặng pad cuối.
 * Mặc định (bản tin D9) thời gian chia theo số ký tự. `timing` cho kịch bản dựng sẵn: `weigh(mảnh)` = trọng số đọc (số/ngày nở thành chữ),
 * `lead`/`tail` = im lặng đầu/cuối mỗi câu TTS (giây) không tính vào phần đọc; ranh giới giữa hai mảnh rơi ở lead + phần đọc × tỉ lệ trọng số.
 */
export function sceneCues(scene, chunk = chunkSubtitle, { weigh = (p) => [...p].length, lead = 0, tail = 0 } = {}) {
  const segs = scene.meta?.segments ?? [], cues = [];
  let t = 0;
  for (const seg of segs) {
    const pieces = chunk(seg.text), ws = pieces.map(weigh), total = ws.reduce((a, b) => a + b, 0) || 1;
    const pad = Math.min(lead + tail, seg.duration * 0.5), l = pad ? (lead / (lead + tail)) * pad : 0, span = seg.duration - pad;
    let at = t, acc = 0;
    pieces.forEach((p, i) => {
      acc += ws[i];
      // pad = 0 (đường mặc định của D9): giữ đúng vòng cộng dồn cũ `at + dur*w/total` để plan.json bit-identical; công thức lead/tail chỉ cho kịch bản dựng sẵn.
      const end = i === pieces.length - 1 ? t + seg.duration : pad ? t + l + (span * acc) / total : at + (seg.duration * ws[i]) / total;
      cues.push({ from: at, to: end, text: p }); at = end;
    });
    t += seg.duration;
  }
  return cues;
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
