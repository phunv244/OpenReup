// Xuất fixture nội bộ → đúng schema Juno (ban-tin-schema-v1.json, additionalProperties:false).
// Trường kiểm toán (unverified, speakable, raw, override, source_sha256…) đi vào *.audit.json, không vào file Juno.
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

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v, t) => typeOf(v) === t || (t === "number" && typeof v === "number");

/** Bộ kiểm JSON Schema tối giản (đủ các từ khóa schema Juno dùng), không cần cài ajv; trả danh sách lỗi. */
export function checkSchema(value, schema, path = "") {
  const errs = [];
  const types = schema.type === undefined ? null : [].concat(schema.type);
  if (types && !types.some((t) => isType(value, t))) return [`${path || "/"} sai kiểu (cần ${types.join("|")}, có ${typeOf(value)})`];
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${path || "/"} ngoài enum`);
  if ("const" in schema && value !== schema.const) errs.push(`${path || "/"} khác const`);
  if (typeof value === "string" && schema.pattern && !new RegExp(schema.pattern).test(value)) errs.push(`${path || "/"} không khớp pattern ${schema.pattern}`);
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errs.push(`${path || "/"} ít hơn ${schema.minItems} phần tử`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errs.push(`${path || "/"} nhiều hơn ${schema.maxItems} phần tử`);
    if (schema.items) value.forEach((v, i) => errs.push(...checkSchema(v, schema.items, `${path}/${i}`)));
  }
  if (typeOf(value) === "object") {
    for (const k of schema.required ?? []) if (!(k in value)) errs.push(`${path || "/"} thiếu ${k}`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) errs.push(...checkSchema(v, props[k], `${path}/${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}/${k} không được phép (additionalProperties:false)`);
    }
  }
  for (const c of schema.allOf ?? []) {
    if (!c.if || checkSchema(value, c.if, path).length === 0) if (c.then) errs.push(...checkSchema(value, c.then, path));
  }
  return errs;
}

/** Trả danh sách lỗi theo schema Juno (config/pack/ban-tin-schema-v1.json). */
export function validateJuno(obj) {
  return checkSchema(obj, JSON.parse(readFileSync(JUNO_SCHEMA_FILE, "utf8")));
}
