/**
 * Cắt phụ đề: theo câu trước, rồi theo mệnh đề (dấu phẩy/chấm phẩy/hai chấm, "nhưng", "trong khi"…).
 * Một chunk không bao giờ vắt qua 2 câu. Mỗi chunk xuống dòng tối đa `maxLines` dòng, mỗi dòng ≤ `maxChars` ký tự.
 */
const SENTENCE_SPLIT = /(?<=[.!?…]["”')\]]?)\s+(?=\p{Lu}|["“(\d])/u;
const CLAUSE_MARK = "\u0001";

const norm = (s) => String(s).replace(/\s+/g, " ").trim();

/** Tách thành các câu. */
export const splitSentences = (text) => norm(text).split(SENTENCE_SPLIT).map((s) => s.trim()).filter(Boolean);

/** Tách thành các mệnh đề nhỏ nhất (giữ nguyên dấu câu ở cuối mệnh đề). */
export function splitClauses(sentence) {
  return norm(sentence)
    .replace(/([,;:])\s+/g, `$1${CLAUSE_MARK}`)
    .replace(/\s+(?=(?:nhưng|trong khi|tuy nhiên|song|còn|đồng thời|để|khiến|theo đó)\s)/giu, CLAUSE_MARK)
    .split(CLAUSE_MARK).map((s) => s.trim()).filter(Boolean);
}

/** Xuống dòng theo từ (tham lam). Từ dài hơn maxChars đứng một dòng riêng (vi phạm sẽ được `validateChunk` báo). */
export function wrapLines(text, maxChars) {
  const lines = [];
  let cur = "";
  for (const w of norm(text).split(" ")) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ` ${w}`;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

const fits = (text, maxChars, maxLines) => { const l = wrapLines(text, maxChars); return l.length <= maxLines && l.every((x) => x.length <= maxChars); };

/** Cắt một đoạn quá dài không có dấu mệnh đề: chia theo từ sao cho mỗi phần vừa khung. */
function splitByWords(text, maxChars, maxLines) {
  const out = [];
  let cur = [];
  for (const w of norm(text).split(" ")) {
    const next = [...cur, w].join(" ");
    if (cur.length && !fits(next, maxChars, maxLines)) { out.push(cur.join(" ")); cur = [w]; } else cur.push(w);
  }
  if (cur.length) out.push(cur.join(" "));
  return out;
}

/**
 * Cắt `text` thành các chunk phụ đề.
 * @param {string} text  một hoặc nhiều câu
 * @param {{ maxChars: number, maxLines?: number }} o
 * @returns {string[]}
 */
export function splitSubtitle(text, { maxChars, maxLines = 2 }) {
  const chunks = [];
  for (const sentence of splitSentences(text)) {
    if (fits(sentence, maxChars, maxLines)) { chunks.push(sentence); continue; }
    let cur = "";
    const flush = () => { if (cur) { chunks.push(cur); cur = ""; } };
    for (const clause of splitClauses(sentence)) {
      const joined = cur ? `${cur} ${clause}` : clause;
      if (fits(joined, maxChars, maxLines)) { cur = joined; continue; }
      flush();
      if (fits(clause, maxChars, maxLines)) cur = clause;
      else { const parts = splitByWords(clause, maxChars, maxLines); chunks.push(...parts.slice(0, -1)); cur = parts.at(-1); }
    }
    flush();
  }
  return chunks;
}

/** Kiểm các chunk của một câu: ghép lại đúng nguyên văn, không vắt câu, vừa khung. Trả danh sách lỗi. */
export function validateChunks(text, chunks, { maxChars, maxLines = 2 }) {
  const errs = [];
  if (!Array.isArray(chunks) || chunks.length === 0 || !chunks.every((c) => typeof c === "string" && c.trim())) return ["subtitle_chunks rỗng hoặc không phải mảng chuỗi"];
  if (norm(chunks.join(" ")) !== norm(text)) errs.push("subtitle_chunks ghép lại không khớp text");
  chunks.forEach((c, i) => {
    const lines = wrapLines(c, maxChars);
    if (lines.length > maxLines) errs.push(`chunk ${i + 1}: ${lines.length} dòng (tối đa ${maxLines})`);
    else if (lines.some((l) => l.length > maxChars)) errs.push(`chunk ${i + 1}: có dòng dài quá ${maxChars} ký tự`);
    if (splitSentences(c).length > 1) errs.push(`chunk ${i + 1}: vắt qua nhiều câu`);
  });
  // Mệnh đề của cùng một câu có thể nằm ở nhiều chunk, nhưng chunk không được chứa đuôi câu này + đầu câu sau (đã kiểm ở trên).
  return errs;
}
