/** Node chưa bật ở bản chạy thử: hiện trên canvas, không chạy được (cần tài khoản/API trả phí/đăng nhập). */
export const DISABLED_NODES = [
  { id: "muse", label: "Muse / Flow", reason: "Chưa bật tài khoản Muse/Flow. Không gọi API trả phí." },
  { id: "gemini", label: "Biến thể Gemini", reason: "Chưa bật: cần API Gemini trả phí. Bản chạy thử không gọi API trả phí." },
  { id: "login", label: "Đăng nhập", reason: "Chưa bật: bản chạy thử không đăng nhập tài khoản nào." },
  { id: "publish", label: "Đăng video", reason: "Chưa bật: cần đăng nhập nền tảng. Bản chạy thử chỉ xuất MP4 cục bộ." },
  { id: "paid", label: "API trả phí", reason: "Chưa bật: không dùng API trả phí ở bản chạy thử." },
].map((n) => Object.freeze({ ...n, kind: "disabled", enabled: false }));
