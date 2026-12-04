/**
 * script_to_video: ước lượng "độ dài đọc" của một đoạn chữ tiếng Việt (thuần, không I/O) để chia thời gian cue phụ đề trong một câu.
 * Chia theo số ký tự sai khi câu có số/ngày/đơn vị ("20/7/1936" chỉ 9 ký tự nhưng đọc 14 âm tiết); ở đây số, ngày, % và đơn vị
 * được nở thành dạng đọc rồi đếm âm tiết. edge-tts 7.4.2 có WordBoundary (mốc theo từng từ), nhưng pipeline hiện chỉ lấy mốc theo câu từ tệp mp3,
 * nên thời điểm cue giữa câu là ước lượng. SPOKEN_TIMING (lead/tail) hiệu chỉnh theo mốc prefix + silencedetect, trễ khoảng 0,12–0,15 s so với WordBoundary
 * (backlog: hiệu chỉnh lại theo WordBoundary).
 */

const DIGIT = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const GROUPS = ["", "nghìn", "triệu", "tỷ"];

/** Đọc nhóm 3 chữ số (0–999). `full`: nhóm không phải nhóm đầu nên "không trăm" / "lẻ" phải đọc. */
function readTriple(n, full) {
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), u = n % 10, out = [];
  if (h || full) out.push(DIGIT[h], "trăm");
  if (t > 1) out.push(DIGIT[t], "mươi");
  else if (t === 1) out.push("mười");
  else if (u && (h || full)) out.push("lẻ");
  if (u) out.push(t > 1 && u === 1 ? "mốt" : t > 0 && u === 5 ? "lăm" : DIGIT[u]);
  return out;
}

/** Đọc số nguyên không âm bằng chữ (mảng âm tiết). Số quá lớn (> 12 chữ số) đọc từng chữ số. */
export function readInteger(digits) {
  const s = String(digits).replace(/^0+(?=\d)/, "");
  if (s.length > 12) return [...s].map((d) => DIGIT[+d]);
  let n = Number(s);
  if (n === 0) return [DIGIT[0]];
  const triples = [];
  while (n > 0) { triples.unshift(n % 1000); n = Math.floor(n / 1000); }
  const out = [];
  triples.forEach((v, i) => {
    if (!v) return;
    const g = triples.length - 1 - i;
    out.push(...readTriple(v, i > 0), ...(GROUPS[g] ? [GROUPS[g]] : []));
  });
  return out;
}

const UNIT_WORDS = { "%": ["phần", "trăm"], km: ["ki", "lô", "mét"], "km/h": ["ki", "lô", "mét", "trên", "giờ"], kg: ["ki", "lô", "gam"], m: ["mét"], cm: ["xen", "ti", "mét"], mm: ["mi", "li", "mét"], usd: ["đô", "la"], "°c": ["độ", "xê"] };

/** Mảng âm tiết đọc của một token có chữ số (đã bỏ dấu câu ở hai đầu). */
function readNumeric(core) {
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(core);
  if (m) return [...readInteger(m[1]), "tháng", ...readInteger(m[2]), "năm", ...readInteger(m[3])];
  m = /^(\d{1,2})\/(\d{4})$/.exec(core);
  if (m) return [...readInteger(m[1]), "năm", ...readInteger(m[2])];
  m = /^(\d{1,3}(?:\.\d{3})+)(%|[a-z/°]+)?$/iu.exec(core);
  if (m) return [...readInteger(m[1].replaceAll(".", "")), ...(UNIT_WORDS[(m[2] ?? "").toLowerCase()] ?? (m[2] ? [m[2]] : []))];
  m = /^(\d+)[.,](\d+)(%|[a-z/°]+)?$/iu.exec(core);
  if (m) return [...readInteger(m[1]), "phẩy", ...[...m[2]].map((d) => DIGIT[+d]), ...(UNIT_WORDS[(m[3] ?? "").toLowerCase()] ?? (m[3] ? [m[3]] : []))];
  m = /^(\d+)(%|[a-z/°]+)?$/iu.exec(core);
  if (m) return [...readInteger(m[1]), ...(UNIT_WORDS[(m[2] ?? "").toLowerCase()] ?? (m[2] ? [m[2]] : []))];
  return [...core.replace(/\D/g, "")].map((d) => DIGIT[+d]);
}

/** Số âm tiết của từ không có chữ số: từ có dấu/chữ riêng tiếng Việt = 1; từ ASCII (tên nước ngoài) = số cụm nguyên âm. */
function syllables(word) {
  if (!word) return 0;
  if (/[^\x00-\x7F]/.test(word)) return word.length > 10 ? Math.ceil(word.length / 3) : 1;
  const groups = word.toLowerCase().match(/[aeiouy]+/g);
  return Math.max(1, groups?.length ?? 1);
}

/** Dạng đọc nở của một chuỗi: mảng token đã tách, mỗi token là một âm tiết (hoặc nhiều, với tên ngoại). */
export function spokenSyllables(text) {
  let afterNumber = false;
  return String(text).normalize("NFC").split(/\s+/).filter(Boolean).flatMap((tok) => {
    const core = tok.replace(/^[("“'[]+|[)"”'\].,;:!?…]+$/gu, "");
    const unit = afterNumber ? UNIT_WORDS[core.toLowerCase()] : null; // "3,5 km": đơn vị tách khỏi số
    afterNumber = /\d/.test(core);
    if (unit) return unit;
    return /\d/.test(core) ? readNumeric(core) : Array.from({ length: syllables(core) }, () => "·");
  });
}

/** Mỗi dấu ngắt hơi (, ; : . ! ? …) cuối từ cộng thêm bấy nhiêu "âm tiết" thời gian nghỉ. */
export const PAUSE_WEIGHT = 1.5;

/** Trọng số thời gian đọc của một mảnh phụ đề: số âm tiết đọc + nghỉ ở dấu câu. Luôn > 0 với chuỗi không rỗng. */
export function spokenWeight(text) {
  const syl = spokenSyllables(text).length;
  const pauses = (String(text).match(/[,;:.!?…](?=\s|$)/gu) ?? []).length;
  return Math.max(syl + pauses * PAUSE_WEIGHT, 1e-6);
}

/**
 * Tham số `sceneCues` cho cue phụ đề kịch bản: trọng số đọc + im lặng đầu/cuối mỗi câu của giọng vi-VN Edge (đo 0,37 s đầu / 0,86 s cuối trên câu thật;
 * dùng 0,3 / 0,6 để không phóng đại với câu ngắn). Hiệu chuẩn trên Bosphorus (21 điểm, lệch tối đa 0,24 s so với giọng thật).
 */
export const SPOKEN_TIMING = Object.freeze({ weigh: spokenWeight, lead: 0.3, tail: 0.6 });
