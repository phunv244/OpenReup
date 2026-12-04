/**
 * Lược lỗi trước khi trả qua API: bỏ traceback Python, thay thư mục home bằng "~".
 * Phạm vi bảo vệ: hàm khai `safeError` (script_to_video), nhật ký tác vụ (GET /api/task, get_task), function_logs và `e.stack`.
 * Làm theo từng dòng; mọi dòng `@@XXX {json}` (ERROR/RESULT/PROGRESS) được parse để lược từng giá trị chuỗi rồi stringify lại, nên luôn còn là JSON hợp lệ.
 */
import os from "node:os";

const TRACE = "Traceback (most recent call last):";
const MARK = "[traceback đã lược]";
const TS = /^\[\d{2}:\d{2}:\d{2}\] ?/; // nhật ký tác vụ gắn giờ ở đầu mỗi dòng, kể cả dòng của traceback
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Chỉ thay khi home là một đoạn đường dẫn trọn vẹn: sau nó là "/", khoảng trắng, dấu câu hay hết chuỗi ("/home/phuong" giữ nguyên).
const homeRe = (home) => (home.length > 1 ? new RegExp(`${escapeRe(home)}(?=[/\\s"'\`:,;)\\]}]|$)`, "g") : null);

/** Lược một chuỗi đơn (không xuống dòng hoặc đã nằm trong JSON): từ "Traceback…" tới hết chuỗi, rồi thay home. */
function cleanString(s, re) {
  const i = s.indexOf(TRACE);
  const noTrace = i >= 0 ? `${s.slice(0, i)}${MARK}` : s;
  return re ? noTrace.replace(re, "~") : noTrace;
}
const cleanValue = (v, re) => (typeof v === "string" ? cleanString(v, re) : Array.isArray(v) ? v.map((x) => cleanValue(x, re)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanValue(x, re)])) : v);

/** Dòng giao thức `@@XXX {json}` (ERROR, RESULT, PROGRESS…): lược từng giá trị chuỗi rồi stringify lại; JSON hỏng thì lược cả phần sau như chuỗi thường. */
const PROTO = /@@[A-Z_]+ /;
function cleanProtoLine(line, m, re) {
  const cut = m.index + m[0].length, head = line.slice(0, cut), body = line.slice(cut);
  try { return (re ? head.replace(re, "~") : head) + JSON.stringify(cleanValue(JSON.parse(body), re)); } catch { return cleanString(line, re); }
}

/** Lược mảng dòng nhật ký, trả mảng mới (không đổi mảng gốc). */
export function redactLines(lines, home = os.homedir()) {
  const re = homeRe(home), out = [];
  let inTrace = false;
  for (const line of lines.map(String)) {
    const body = line.replace(TS, "");
    if (inTrace) {
      // Traceback: các dòng thụt vào (File…, mã nguồn) rồi một dòng lỗi cuối không thụt; "@@…" hoặc traceback mới kết thúc/ngắt vùng lược.
      if (/^\s/.test(body)) continue;
      if (!body.startsWith("@@") && !body.startsWith(TRACE)) { inTrace = false; continue; }
      inTrace = false;
    }
    const m = PROTO.exec(line);
    if (m && body.startsWith("@@")) { out.push(cleanProtoLine(line, m, re)); continue; }
    // Chỉ là khối traceback khi dòng (sau dấu giờ) bắt đầu bằng "Traceback (most recent call last):".
    if (body.startsWith(TRACE)) { out.push(line.slice(0, line.length - body.length) + MARK); inTrace = true; continue; }
    out.push(re ? line.replace(re, "~") : line);
  }
  return out;
}

export function redactError(text, home = os.homedir()) {
  return redactLines(String(text).split("\n"), home).join("\n");
}
