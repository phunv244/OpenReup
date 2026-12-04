/** Lược lỗi trước khi trả qua API: bỏ traceback Python, thay thư mục home bằng "~". Dùng cho hàm khai `safeError`. */
import os from "node:os";

export function redactError(text, home = os.homedir()) {
  // Traceback dạng dòng thô (tới hết đoạn) hoặc nằm trong chuỗi JSON của @@ERROR (tới `","details"`).
  const noTrace = String(text).replace(/Traceback \(most recent call last\):[\s\S]*?(?=",\s*"details"|$)/g, "[traceback đã lược]");
  return home.length > 1 ? noTrace.replaceAll(home, "~") : noTrace;
}
