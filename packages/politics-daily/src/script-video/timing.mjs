/**
 * script_to_video: nhịp đọc, khoảng nghỉ, mờ đầu/cuối và lời đọc riêng (thuần, không I/O). Mọi giá trị mặc định = hành vi cũ
 * (không nghỉ thêm, không mờ, bỏ qua `duration_sec` trừ khi đặt tay) nên tài liệu cũ chạy y nguyên.
 */

/** Mặc định của lõi: tắt hết. Bản nạp JSON Juno (juno-import.mjs) đặt JUNO_TIMING bên dưới. */
export const TIMING_DEFAULTS = Object.freeze({
  duration_mode: "natural", // "natural": cảnh dài đúng lời đọc (+ nghỉ); "script": duration_sec của cảnh là độ dài tối thiểu
  scene_gap_sec: 0, // nghỉ im lặng cuối mỗi cảnh (ranh giới giữa hai tin)
  sentence_gap_sec: 0, // nghỉ thêm giữa hai câu liền nhau trong một cảnh
  max_sentence_gap_sec: 0, // trần nghỉ giữa câu khi chia phần thời lượng còn dư (duration_mode "script"); phần dư còn lại thành đuôi im lặng
  fade_in_sec: 0, // mờ từ đen ở đầu video (cả hình)
  fade_out_sec: 0, // mờ về đen ở cuối video (hình + tiếng); cảnh cuối luôn có đuôi im lặng ≥ giá trị này
  subtitle_min_sec: 0, // mọi khối phụ đề phải ≥ giá trị này (gộp vào khối kề, rồi kéo vào khoảng nghỉ kề; kể cả làm tròn khung hình); 0 = tắt
});

/** Giá trị bản tin Juno dùng khi JSON không ghi `timing` (đo từ lỗi bản chạy thử 04/12/2026: nghỉ cảnh 0,23–0,30 s, cắt cuối 0,13 s, đọc 4,3 tiếng/giây). */
export const JUNO_TIMING = Object.freeze({
  duration_mode: "script", scene_gap_sec: 0.8, sentence_gap_sec: 0.2, max_sentence_gap_sec: 0.8, fade_in_sec: 0.4, fade_out_sec: 1, subtitle_min_sec: 1,
});
/** Tốc độ đọc mặc định của bản tin Juno (VieNeu đọc nhanh): làm chậm 10 %, áp dụng bằng atempo ở pipeline/canvas_tts.py. */
export const JUNO_RATE = "-10%";

const NUM_KEYS = ["scene_gap_sec", "sentence_gap_sec", "max_sentence_gap_sec", "fade_in_sec", "fade_out_sec", "subtitle_min_sec"];
const NUM_MAX = { scene_gap_sec: 5, sentence_gap_sec: 3, max_sentence_gap_sec: 5, fade_in_sec: 3, fade_out_sec: 5, subtitle_min_sec: 5 };
export const DURATION_MODES = Object.freeze(["natural", "script"]);

/**
 * Hợp nhất `timing` của tài liệu với giá trị mặc định; trả { timing, errors } (errors là chuỗi có vị trí, rỗng nếu hợp lệ).
 * @param {object|undefined|null} raw
 * @param {object} [base]  mặc định (TIMING_DEFAULTS hoặc JUNO_TIMING)
 */
export function resolveTiming(raw, base = TIMING_DEFAULTS, at = "timing") {
  const errors = [], out = { ...base };
  if (raw == null) return { timing: out, errors };
  if (typeof raw !== "object" || Array.isArray(raw)) return { timing: out, errors: [`${at}: phải là đối tượng`] };
  for (const [k, v] of Object.entries(raw)) {
    if (k === "duration_mode") {
      if (DURATION_MODES.includes(v)) out[k] = v; else errors.push(`${at}.${k}: phải thuộc ${DURATION_MODES.join("|")}`);
    } else if (NUM_KEYS.includes(k)) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= NUM_MAX[k]) out[k] = v; else errors.push(`${at}.${k}: phải là số từ 0 đến ${NUM_MAX[k]}`);
    } // khoá lạ được bỏ qua (tương thích về sau)
  }
  return { timing: out, errors };
}

/** Độ dài đích của cảnh: `duration_sec` đặt tay (luôn tôn trọng, như trước), không thì `meta.target_sec` (độ dài kịch bản) khi duration_mode = "script". */
export const targetOf = (scene, timing = TIMING_DEFAULTS) => (typeof scene.duration_sec === "number" ? scene.duration_sec : timing.duration_mode === "script" && typeof scene.meta?.target_sec === "number" ? scene.meta.target_sec : null);

const ms = (x) => Math.round(x * 1000) / 1000;

/**
 * Kế hoạch thời gian một cảnh: khoảng nghỉ sau từng câu + đuôi im lặng cuối cảnh.
 * Tổng = Σ câu + Σ nghỉ + đuôi, và ≥ max(minSec, targetSec). Phần thời lượng còn dư chia đều cho các khoảng nghỉ giữa câu
 * (mỗi khoảng tối đa max_sentence_gap_sec), còn lại thành đuôi im lặng. Không bao giờ cắt lời đọc.
 * @param {{ sentenceSecs: number[], targetSec?: number|null, minSec?: number, timing?: object, isLast?: boolean }} o
 * @returns {{ gaps: number[], padSec: number, totalSec: number, voiceSec: number, slackSec: number }}  gaps[i] = nghỉ sau câu i (câu cuối = 0); slackSec = phần dư đã đổ vào đuôi vượt nghỉ cảnh
 */
export function planSceneTiming({ sentenceSecs, targetSec = null, minSec = 0, timing = TIMING_DEFAULTS, isLast = false }) {
  const t = { ...TIMING_DEFAULTS, ...timing }, n = sentenceSecs.length;
  const voiceSec = sentenceSecs.reduce((a, b) => a + b, 0);
  const gaps = sentenceSecs.map((_, i) => (i < n - 1 ? t.sentence_gap_sec : 0));
  const endGap = Math.max(t.scene_gap_sec, isLast ? t.fade_out_sec : 0);
  const want = Math.max(minSec, Number.isFinite(targetSec) ? targetSec : 0);
  let slack = want - (voiceSec + gaps.reduce((a, b) => a + b, 0) + endGap);
  if (slack > 0 && n > 1 && t.max_sentence_gap_sec > 0) {
    const room = gaps.slice(0, -1).map((g) => Math.max(0, t.max_sentence_gap_sec - g));
    const per = Math.min(slack / (n - 1), Math.max(...room));
    for (let i = 0; i < n - 1; i++) { const add = Math.min(per, room[i]); gaps[i] += add; slack -= add; }
  }
  const padSec = ms(endGap + Math.max(0, slack));
  const outGaps = gaps.map(ms);
  return { gaps: outGaps, padSec, totalSec: ms(voiceSec + outGaps.reduce((a, b) => a + b, 0) + padSec), voiceSec: ms(voiceSec), slackSec: ms(Math.max(0, slack)) };
}

/** Thay cách đọc theo bảng `pronunciations` { "Ukrenergo": "U-cren-ner-gô" }: khớp nguyên từ (không phân biệt hoa/thường), dài trước; không đổi chữ phụ đề. */
export function applyPronunciations(text, map) {
  const keys = Object.keys(map ?? {}).filter((k) => k.trim() && typeof map[k] === "string").sort((a, b) => b.length - a.length);
  if (!keys.length) return text;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${keys.map(esc).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const lower = new Map(keys.map((k) => [k.toLowerCase(), map[k]]));
  return text.replace(re, (m) => lower.get(m.toLowerCase()) ?? m);
}

/** Giới hạn tốc độ đọc của canvas/Juno (±%): dùng chung cho nạp JSON và PUT settings. */
export const RATE_LIMIT = 50;
/** Kiểm `rate` dạng "+5%"/"-10%" trong ±RATE_LIMIT; trả thông báo lỗi hoặc null nếu hợp lệ. */
export function checkRate(rate, limit = RATE_LIMIT) {
  if (typeof rate !== "string" || !/^[+-]\d{1,3}%$/.test(rate)) return `phải dạng "-10%" hoặc "+5%"`;
  return Math.abs(Number(rate.slice(0, -1))) > limit ? `phải trong ±${limit}%` : null;
}

/** Số tỉ lệ của `rate` dạng "+10%"/"-12%" → hệ số tốc độ (atempo): "-10%" → 0,9. */
export const rateFactor = (rate) => { const m = /^([+-]\d{1,3})%$/.exec(String(rate ?? "")); return m ? 1 + Number(m[1]) / 100 : 1; };
