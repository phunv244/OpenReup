#!/usr/bin/env node
// Dùng: node src/pack/build.mjs [--src <md>] [--out <dir>] [--expect-sha <hex>]
// Đọc md Research (không sửa). Bắt buộc khớp sha256: mặc định lấy từ config/pack/source.json, --expect-sha ghi đè.
// Ghi T<n>.json (schema Juno), T<n>.audit.json (nội bộ + kiểm toán); thoát mã 1 nếu không hợp lệ.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { toJunoTopic, validateJuno } from "./juno.mjs";
import { parsePack } from "./parse-md.mjs";
import { validateTopic } from "./rules.mjs";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CONFIG = JSON.parse(readFileSync(join(pkg, "config/pack/source.json"), "utf8"));
export const DEFAULT_SRC = CONFIG.file;
export const DEFAULT_SHA = CONFIG.sha256;
export const DEFAULT_OUT = join(pkg, `config/pack/${CONFIG.date}`);
const norm = (s) => String(s ?? "").trim().toLowerCase();

export function buildPack({ src = DEFAULT_SRC, out = DEFAULT_OUT, expectSha = DEFAULT_SHA, overridesFile = join(pkg, "config/pack/overrides.json") } = {}) {
  const buf = readFileSync(src);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  if (!norm(expectSha)) throw new Error("Thiếu sha256 mong đợi (--expect-sha hoặc config/pack/source.json)");
  if (norm(expectSha) !== sha256) throw new Error(`sha256 lệch: có ${sha256}, mong ${norm(expectSha)}`);
  const overrides = JSON.parse(readFileSync(overridesFile, "utf8"));
  const topics = parsePack(buf.toString("utf8"), { sha256, sourceFile: src, overrides });
  const errors = topics.flatMap((t) => [...validateTopic(t), ...validateJuno(toJunoTopic(t)).map((e) => `${t.topic_id}: schema Juno ${e}`)]);
  if (errors.length) throw new Error(`Fixture không hợp lệ:\n- ${errors.join("\n- ")}`);
  mkdirSync(out, { recursive: true });
  for (const t of topics) {
    writeFileSync(join(out, `${t.topic_id}.json`), `${JSON.stringify(toJunoTopic(t), null, 2)}\n`);
    writeFileSync(join(out, `${t.topic_id}.audit.json`), `${JSON.stringify(t, null, 2)}\n`);
  }
  return { sha256, topics };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  try {
    const { sha256, topics } = buildPack({ src: arg("--src"), out: arg("--out"), expectSha: arg("--expect-sha") });
    console.log(`sha256 ${sha256}`);
    for (const t of topics) console.log(`${t.topic_id}: facts=${t.facts.length} quotes=${t.quotes.length} sources=${t.sources.length} images=${t.images.length}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
