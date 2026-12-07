/**
 * Dò vị trí lỗi JSON và soạn thông báo tiếng Việt. MỘT nguồn thuật toán cho server (juno-import.mjs) và giao diện (ui/juno-import.js, nạp qua
 * GET /canvas/json-locate.mjs): thuần ESM, không phụ thuộc Node/DOM.
 */
const INCOMPLETE_RE = /end of JSON input|Unterminated string/;
export const EMPTY_MESSAGE = "Tệp JSON trống. Hãy chọn tệp kịch bản Juno.";

/** Dòng/cột (đếm từ 1) của vị trí `pos` trong `text`; `pos` ngay sau "\n" là cột 1 của dòng kế. */
export const lineCol = (text, pos) => { const pre = text.slice(0, pos); return { line: pre.split("\n").length, col: pos - pre.lastIndexOf("\n") }; };

/**
 * Vị trí lỗi của JSON.parse. V8 không phải lúc nào cũng nêu vị trí ("Unexpected end of JSON input" khi tệp cụt, "Unexpected token 'x'…" khi có ký tự lạ),
 * nên khi thiếu thì dò: tiền tố ngắn nhất không còn là "chưa kết thúc" chính là nơi có ký tự lạ (chia đôi, ~20 lần parse).
 * `truncated`: lỗi nằm ở cuối tệp (chỉ còn khoảng trắng phía sau, kể cả "\n" cuối) chứ không phải ký tự sai ở giữa; khi đó `pos` = hết tệp.
 * @returns {{ pos: number, truncated: boolean }}
 */
export function jsonErrorPos(text, ex) {
  const end = text.length, endOfData = text.trimEnd().length, msg = String(ex?.message ?? "");
  if (INCOMPLETE_RE.test(msg)) return { pos: end, truncated: true };
  const m = /position (\d+)/.exec(msg);
  let pos;
  if (m) pos = Math.min(Number(m[1]), end);
  else {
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
