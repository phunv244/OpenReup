/**
 * Dò vị trí lỗi JSON và soạn thông báo tiếng Việt. MỘT nguồn thuật toán cho server (juno-import.mjs) và giao diện (ui/juno-import.js, nạp qua
 * GET /canvas/json-locate.mjs): thuần ESM, không phụ thuộc Node/DOM.
 */
// V8: "end of JSON input", "Unterminated string"; Firefox: "end of data", "unterminated string"; Safari: "Unexpected EOF".
const INCOMPLETE_RE = /end of JSON input|end of data|unterminated string|Unexpected EOF/i;
// Mẩu giá trị dở dang ở cuối tệp (nul, tru, fals, -, 1e, 1., "\u00): Firefox chỉ báo vị trí đầu mẩu, không nói là hết dữ liệu.
const CUT_TAIL_RE = /(?<![A-Za-z0-9_])(?:n|nu|nul|t|tr|tru|f|fa|fal|fals)$|-$|\d(?:\.|(?:\.\d+)?[eE][+-]?)$|\\u[0-9a-fA-F]{0,3}$/;
export const EMPTY_MESSAGE = "Tệp JSON trống. Hãy chọn tệp kịch bản Juno.";

/** Dòng/cột (đếm từ 1) của vị trí `pos` trong `text`; `pos` ngay sau "\n" là cột 1 của dòng kế. */
export const lineCol = (text, pos) => { const pre = text.slice(0, pos); return { line: pre.split("\n").length, col: pos - pre.lastIndexOf("\n") }; };

/** Vị trí ký tự của "line L column C" (Firefox đếm \r\n, \r, \n đều là một lần xuống dòng). */
function offsetOf(text, line, col) {
  const eol = /\r\n|\r|\n/g;
  let start = 0;
  for (let i = 1; i < line && eol.exec(text); i += 1) start = eol.lastIndex;
  return Math.min(start + col - 1, text.length);
}

/**
 * Vị trí lỗi của JSON.parse. Firefox nêu "line L column C". V8 không phải lúc nào cũng nêu vị trí ("Unexpected end of JSON input" khi tệp cụt, "Unexpected token 'x'…" khi có ký tự lạ),
 * nên khi thiếu thì dò: tiền tố ngắn nhất không còn là "chưa kết thúc" chính là nơi có ký tự lạ (chia đôi, ~20 lần parse).
 * `truncated`: lỗi nằm ở cuối tệp (chỉ còn khoảng trắng phía sau, kể cả "\n" cuối) chứ không phải ký tự sai ở giữa; khi đó `pos` = hết tệp.
 * @returns {{ pos: number, truncated: boolean }}
 */
export function jsonErrorPos(text, ex) {
  const end = text.length, endOfData = text.trimEnd().length, msg = String(ex?.message ?? "");
  if (INCOMPLETE_RE.test(msg)) return { pos: end, truncated: true };
  const m = /position (\d+)/.exec(msg), lc = m ? null : /line (\d+) column (\d+)/.exec(msg);
  let pos;
  if (m) pos = Math.min(Number(m[1]), end);
  else if (lc) {
    pos = offsetOf(text, Number(lc[1]), Number(lc[2]));
    const cut = /after JSON data/.test(msg) ? null : CUT_TAIL_RE.exec(text.slice(0, endOfData));
    if (cut && pos >= cut.index) return { pos: end, truncated: true };
  } else {
    let lo = 1, hi = end; // hi luôn là tiền tố đã lỗi thật (toàn bộ văn bản)
    // Tiền tố "chưa kết thúc" = V8 kêu hết đầu vào, hoặc báo lỗi đúng ở cuối tiền tố (còn thiếu ký tự tiếp theo).
    const bad = (n) => { try { JSON.parse(text.slice(0, n)); return false; } catch (e) { const em = String(e?.message), q = /position (\d+)/.exec(em); return !INCOMPLETE_RE.test(em) && !(q && Number(q[1]) >= n); } };
    while (lo < hi) { const mid = (lo + hi) >> 1; if (bad(mid)) hi = mid; else lo = mid + 1; }
    pos = Math.max(0, lo - 1);
  }
  return pos >= endOfData ? { pos: end, truncated: true } : { pos, truncated: false };
}

/** Thông báo tiếng Việt cho JSON hỏng, luôn kèm dòng/cột (tệp cụt: nơi hết tệp). `near`: thêm đoạn chữ quanh chỗ lỗi (giao diện). */
export function describeJsonError(text, ex, { near = false } = {}) {
  text = String(text);
  if (!text.trim()) return EMPTY_MESSAGE;
  const { pos, truncated } = jsonErrorPos(text, ex), { line, col } = lineCol(text, pos);
  if (truncated) return `Tệp JSON bị cụt ở dòng ${line}, cột ${col}.`;
  const ctx = near ? ` Gần: "${text.slice(Math.max(0, pos - 20), pos + 20).replace(/\s+/g, " ")}". Kiểm tra dấu phẩy, ngoặc, dấu nháy kép.` : "";
  return `Tệp không phải JSON hợp lệ. Lỗi ở dòng ${line}, cột ${col}.${ctx}`;
}
