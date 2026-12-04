// Xuất fixture nội bộ → đúng schema Juno (ban-tin-schema-v1.json, additionalProperties:false).
// Trường kiểm toán (unverified, speakable, raw, override, source_sha256…) đi vào *.audit.json, không vào file Juno.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const JUNO_SCHEMA_FILE = join(pkg, "config/pack/ban-tin-schema-v1.json");
const omitNil = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export function toJunoTopic(t) {
  return {
    topic_id: t.topic_id,
    title: t.title,
    summary: t.summary,
    timeline: t.timeline_vn.map((r) => ({ time_vn: r.time_vn, event: r.event, source_refs: r.source_refs })),
    facts: t.facts.map((f) => omitNil({
      text: f.text, status: f.status,
      party: f.party ?? undefined,
      casualty: f.casualty ?? undefined,
      variants: f.variants,
      source_refs: f.source_refs?.length ? f.source_refs : undefined,
    })),
    quotes: t.quotes.map((q) => omitNil({ speaker: q.speaker, party: q.party, text: q.text, via: q.reported_by })),
    sources: t.sources.map((s) => omitNil({
      outlet: s.outlet, url: s.url, published_at: s.published_at, headline: s.title || undefined, tier: s.tier,
      headline_only: s.title_only ? true : undefined,
    })),
    images: t.images.map((i) => ({
      image_id: i.id, page_url: i.page_url, file_url: i.file_url, author: i.author, license: i.license, license_url: i.license_url,
      is_archive: i.is_archive, caption: i.caption, attribution_text: i.attribution_text, excluded: i.excluded, excluded_reason: i.exclude_reason,
    })),
    watch: t.watch,
  };
}

/** Phần chỉ phục vụ kiểm toán: toàn bộ fixture nội bộ. */
export const toAudit = (t) => t;

/** Trả danh sách lỗi theo schema Juno. Dùng ajv trong repo (bản 6 chỉ đọc draft-07; schema không dùng tính năng riêng của 2020-12, nên bỏ $schema khi biên dịch). */
export function validateJuno(obj) {
  const Ajv = createRequire(import.meta.url)("ajv");
  const { $schema, ...schema } = JSON.parse(readFileSync(JUNO_SCHEMA_FILE, "utf8"));
  const validate = new Ajv({ allErrors: true }).compile(schema);
  return validate(obj) ? [] : validate.errors.map((e) => `${e.dataPath || "/"} ${e.message}`);
}
