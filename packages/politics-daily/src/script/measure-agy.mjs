#!/usr/bin/env node
// Đo agy THẬT cho một tin: node measure-agy.mjs --brief <json> --schema <json> [--visuals <json>] [--topic <id>] [--format long|short] [--out <report.json>]
import { readFile, writeFile } from "node:fs/promises";
import { loadRenderConfig } from "../config.mjs";
import { loadApprovedBrief } from "../adapter/research-brief.mjs";
import { DEFAULT_MODEL, writeTopic } from "./agy.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const cfg = await loadRenderConfig();
const brief = await loadApprovedBrief({ file: arg("brief"), schemaPath: arg("schema"), exclude: cfg.exclude }); // fail-closed: luôn áp bộ lọc từ config
const topic = arg("topic") ? brief.topics.find((t) => t.id === arg("topic")) : brief.topics[0];
if (!topic) throw new Error(`không có tin ${arg("topic")}`);
const visuals = arg("visuals") ? (JSON.parse(await readFile(arg("visuals"), "utf8"))[topic.id] ?? []) : [];
const format = arg("format", "long");

const t0 = Date.now();
const r = await writeTopic(topic, { visuals, format, model: arg("model", DEFAULT_MODEL), cacheTtlDays: cfg.cacheTtlDays, bannedTerms: cfg.exclude.bannedTerms, date: brief.date });
const report = {
  topic_id: topic.id, format, model: arg("model", DEFAULT_MODEL), wall_ms: Date.now() - t0, mode: r.mode, reason: r.reason,
  call: r.call, segments: r.segments.length, words: r.segments.reduce((a, s) => a + s.text.split(/\s+/).length, 0),
  sections: Object.fromEntries([...new Set(r.segments.map((s) => s.section))].map((k) => [k, r.segments.filter((s) => s.section === k).length])),
  visuals_used: [...new Set(r.segments.map((s) => s.visual.ref))], text: r.segments.map((s) => `[${s.section}] ${s.text}  ← ${s.visual.ref}`),
};
if (arg("out")) await writeFile(arg("out"), JSON.stringify({ ...report, segments_full: r.segments }, null, 2));
console.log(JSON.stringify(report, null, 2));
