#!/usr/bin/env node
// Đo agy THẬT cho cả bản tin: node measure-all.mjs --brief <json> --schema <json> [--model id] [--concurrency 2] [--out report.json]
import { writeFile } from "node:fs/promises";
import { loadRenderConfig } from "../config.mjs";
import { loadApprovedBrief } from "../adapter/research-brief.mjs";
import { DEFAULT_MODEL } from "./agy.mjs";
import { buildScript } from "./build.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const cfg = await loadRenderConfig();
const brief = await loadApprovedBrief({ file: arg("brief"), schemaPath: arg("schema"), exclude: cfg.exclude });
const model = arg("model", DEFAULT_MODEL);
const t0 = Date.now();
const { script, errors, warnings } = await buildScript({ brief, format: arg("format", "long"), agy: { model, concurrency: Number(arg("concurrency", 2)), cacheTtlDays: cfg.cacheTtlDays } });
const calls = script.agy.calls;
const sum = (k) => calls.reduce((a, c) => a + c[k], 0);
const report = {
  brief: { sha256: brief.sha256, status: brief.status, topics: brief.topics.length }, model, wall_ms: Date.now() - t0,
  script_mode: script.script_mode, llm: script.topics.filter((t) => t.script_mode === "llm").length, template: script.topics.filter((t) => t.script_mode === "template").length,
  tokens: { input: sum("input_tokens"), output: sum("output_tokens"), thinking: sum("thinking_tokens") },
  errors: errors.length, warnings: warnings.length, topics: script.topics.map((t) => ({ id: t.id, mode: t.script_mode, reason: t.reason })),
  calls: calls.map((c) => ({ topic: c.topic_id, status: c.status, ms: c.ms, in: c.input_tokens, out: c.output_tokens, think: c.thinking_tokens, attempts: c.attempts.map((a) => `${a.status}${a.message ? `:${a.message}` : ""}`) })),
};
if (arg("out")) await writeFile(arg("out"), JSON.stringify({ report, script, errors, warnings }, null, 1));
console.log(JSON.stringify(report, null, 2));
