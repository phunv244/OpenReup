#!/usr/bin/env node
// Dùng: node src/pack/build.mjs [--src <md>] [--out <dir>] [--expect-sha <hex>]
// Đọc md Research (không sửa), ghi T<n>.json vào --out; thoát mã 1 nếu fixture không hợp lệ.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePack } from "./parse-md.mjs";
import { validateTopic } from "./rules.mjs";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_SRC = "/var/www/html/Research/03-reports/2026-12-04_goi-noi-dung-chay-thu-ban-tin-chinh-tri.md";
export const DEFAULT_OUT = join(pkg, "config/pack/2026-12-04");

export function buildPack({ src = DEFAULT_SRC, out = DEFAULT_OUT, expectSha, overridesFile = join(pkg, "config/pack/overrides.json") } = {}) {
  const buf = readFileSync(src);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  if (expectSha && expectSha !== sha256) throw new Error(`sha256 lệch: có ${sha256}, mong ${expectSha}`);
  const overrides = JSON.parse(readFileSync(overridesFile, "utf8"));
  const topics = parsePack(buf.toString("utf8"), { sha256, sourceFile: src, overrides });
  const errors = topics.flatMap(validateTopic);
  if (errors.length) throw new Error(`Fixture không hợp lệ:\n- ${errors.join("\n- ")}`);
  mkdirSync(out, { recursive: true });
  for (const t of topics) writeFileSync(join(out, `${t.topic_id}.json`), `${JSON.stringify(t, null, 2)}\n`);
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
