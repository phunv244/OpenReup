import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { loadRenderConfig } from "../src/config.mjs";
import { breakCopied } from "../src/script/template.mjs";
import { buildScript } from "../src/script/build.mjs";
import { findCopied, ngramSet } from "../src/script/validate.mjs";

test("breakCopied: tách câu trùng chuỗi 8 từ với nguồn, giữ nguyên chữ, các đoạn không còn trùng", () => {
  const corpus = ngramSet(["một hai ba bốn năm sáu bảy tám chín"]);
  const items = [{ text: "Câu mở một hai ba bốn năm sáu bảy tám chín kết thúc", section: "body" }, { text: "Câu khác hoàn toàn", section: "body" }];
  const out = breakCopied(items, corpus);
  assert.ok(out.length > 2);
  assert.equal(out.slice(0, -1).map((x) => x.text).join(" "), items[0].text);
  assert.ok(out.every((x) => findCopied(x.text, corpus).length === 0));
  assert.equal(out.at(-1).text, "Câu khác hoàn toàn");
});

const RES = process.env.RESEARCH_DIR;
test("template (agy tắt) trên bản tin thật 03/12 sau lọc NASAMS: 0 lỗi validate, không có NASAMS", { skip: !RES || !existsSync(`${RES}/03-reports/politics-daily/2026-12-03.json`) }, async () => {
  const cfg = await loadRenderConfig();
  const brief = await loadApprovedBrief({ date: "2026-12-03", briefDir: cfg.briefDir, schemaPath: cfg.briefSchemaPath, exclude: cfg.exclude });
  for (const format of ["long", "short"]) {
    const { script, errors } = await buildScript({ brief, format });
    assert.deepEqual(errors, [], `${format}: ${errors.slice(0, 3).map((e) => e.message).join("; ")}`);
    assert.equal(script.script_mode, "template");
    assert.ok(!/nasams/i.test(JSON.stringify(script)));
  }
});
