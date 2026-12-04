import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { loadRenderConfig } from "../src/config.mjs";
import { buildScript } from "../src/script/build.mjs";
import { toScenes, withSegmentDurations } from "../src/news/to-scenes.mjs";
import { buildRenderContext } from "../src/video/build-context.mjs";
import { planOverlays } from "../src/video/overlay-plan.mjs";

const RES = process.env.RESEARCH_DIR;
const skip = !RES || !existsSync(`${RES}/03-reports/politics-daily/2026-12-03.json`);

// Hợp đồng dữ liệu thật: bản tin 03/12 (long và short) qua buildRenderContext → planOverlays.
// E_TITLE_LONG phải 0 (thẻ tiêu đề dùng shortTitle). E_CREDIT_LONG là lỗi dữ liệu của Research: chỉ liệt kê, không assert 0.
test("bản tin thật 03/12 (long, short): buildRenderContext + planOverlays → 0 E_TITLE_LONG; liệt kê credit dài", { skip }, async (t) => {
  const cfg = await loadRenderConfig();
  const brief = await loadApprovedBrief({ date: "2026-12-03", briefDir: cfg.briefDir, schemaPath: cfg.briefSchemaPath, exclude: cfg.exclude });
  for (const format of ["long", "short"]) {
    const { script } = await buildScript({ brief, format });
    const dur = Object.fromEntries(script.segments.map((s) => [s.id, 6]));
    const doc = toScenes(withSegmentDurations(script, dur), { voice: "v" });
    let at = 0;
    doc.scenes.forEach((s) => { s.meta = { ...s.meta, audio_start: at }; at += s.tts_sec ?? s.duration_sec ?? 6; });
    const { ctx } = await buildRenderContext(doc, { topics: brief.topics, date: "03/12/2026" }, { mediaDirs: ["/không/có"], allowMissing: true });
    const plan = planOverlays(doc, ctx);
    assert.deepEqual(plan.errors.filter((e) => e.code === "E_TITLE_LONG"), [], `${format}: E_TITLE_LONG`);
    assert.deepEqual(plan.errors.filter((e) => e.code === "E_PLAN"), [], `${format}: E_PLAN`);
    const long = [...new Map(plan.errors.filter((e) => e.code === "E_CREDIT_LONG").map((e) => [e.message, e])).values()];
    t.diagnostic(`${format}: ${plan.errors.length} lỗi tổng; E_CREDIT_LONG ${long.length}: ${long.map((e) => e.message).join(" | ")}`);
  }
});
