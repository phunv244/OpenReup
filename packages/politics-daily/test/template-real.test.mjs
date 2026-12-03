import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { loadRenderConfig } from "../src/config.mjs";
import { buildScript } from "../src/script/build.mjs";

const RES = process.env.RESEARCH_DIR;
const skip = !RES || !existsSync(`${RES}/03-reports/politics-daily/2026-12-03.json`);
const load = async () => { const cfg = await loadRenderConfig(); return loadApprovedBrief({ date: "2026-12-03", briefDir: cfg.briefDir, schemaPath: cfg.briefSchemaPath, exclude: cfg.exclude }); };

test("template (agy tắt) trên bản tin thật 03/12: không dup8, không NASAMS, không câu bị cắt giữa từ", { skip }, async () => {
  const brief = await load();
  for (const format of ["long", "short"]) {
    const { script, errors, report } = await buildScript({ brief, format });
    assert.deepEqual(errors.filter((e) => e.code === "dup8" || e.code === "banned"), [], format);
    assert.equal(script.script_mode, "template");
    assert.ok(!/nasams/i.test(JSON.stringify(script)));
    // Không đoạn nào kết thúc bằng từ nối/giới từ (dấu hiệu cắt ngang cụm từ).
    for (const s of script.segments) assert.doesNotMatch(s.text, /\s(và|của|ở|tại|với|để|cho|trong|từ|khi|bị|được|đã|sẽ|đang)$/i, `${s.id}: ${s.text}`);
    // không cắt giữa ngoặc/ngoặc kép, không kết thúc bằng loại từ hoặc tên riêng dở
    for (const s of script.segments) {
      assert.equal((s.text.match(/\(/g) ?? []).length, (s.text.match(/\)/g) ?? []).length, `${s.id}: ${s.text}`);
      assert.equal((s.text.match(/["“”]/g) ?? []).length % 2, 0, `${s.id}: ${s.text}`);
      assert.doesNotMatch(s.text, /\s(chuyến|cuộc|vụ|việc|Tuổi)$/, `${s.id}: ${s.text}`);
    }
    assert.ok(Array.isArray(report.dup8_dropped) && Array.isArray(report.quote_exempt));
  }
});

// Chưa đạt: hai bên (Trung Quốc, Triều Tiên) của tin kim-jong-un-china-state-visit có lập trường Research viết gần nguyên văn
// tiêu đề VnExpress nên bị bỏ nguyên câu, làm thiếu bên trong parties. Cần Research viết lại.
// Cờ `todo` KHÔNG làm lượt chạy fail (test fail vẫn tính là todo). Khi Research sửa xong phải TỰ BỎ cờ `todo` để test thành bắt buộc.
test("template trên bản tin thật 03/12: 0 lỗi validate (long và short)", { skip, todo: "chờ Research viết lại lập trường 2 bên ở tin kim-jong-un-china-state-visit" }, async () => {
  const brief = await load();
  for (const format of ["long", "short"]) assert.deepEqual((await buildScript({ brief, format })).errors, [], format);
});
