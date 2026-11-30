/**
 * Cô lập dữ liệu cho test không dùng setupApp: đặt REUP_DATA_DIR / REUP_MEDIA_ROOT / AGY_BIN ra thư mục tạm
 * NGAY khi được nạp. Phải là dòng import ĐẦU TIÊN của file test: import tĩnh chạy trước thân file,
 * nên gán process.env bên dưới các import là quá muộn (config.mjs đã đọc biến lúc nạp).
 * Chỉ import node:* để không kéo mã server vào trước khi biến môi trường được đặt.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ISOLATED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "reup-iso-"));

Object.assign(process.env, {
  REUP_DATA_DIR: ISOLATED_DIR,
  REUP_MEDIA_ROOT: ISOLATED_DIR,
  AGY_BIN: path.join(ISOLATED_DIR, "khong-co-agy"),
});

process.on("exit", () => fs.rmSync(ISOLATED_DIR, { recursive: true, force: true }));
