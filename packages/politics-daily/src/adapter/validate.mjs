/**
 * Bộ kiểm JSON Schema tối thiểu, không phụ thuộc thư viện, FAIL-CLOSED: gặp từ khóa schema chưa hỗ trợ
 * (hoặc `format` lạ, `pattern` hỏng, `$ref` ngoài tài liệu) thì báo lỗi thay vì lặng lẽ bỏ qua — nếu không,
 * Research thêm ràng buộc mới vào schema mà adapter vẫn cho qua.
 *
 * Hỗ trợ: type, const, enum, required, properties, additionalProperties (false | true | schema), items (schema),
 * minItems/maxItems, uniqueItems, minLength/maxLength, pattern, minimum/maximum, format (date, date-time, uri),
 * allOf, anyOf, oneOf, not, if/then/else, $ref (nội bộ "#/..."), $defs/definitions.
 * Từ khóa chú thích (title, description, $schema, $id, $comment, default, examples, deprecated) được bỏ qua.
 * Trả danh sách lỗi { path, message }; rỗng nghĩa là hợp lệ.
 */
const ANNOTATIONS = new Set(["$schema", "$id", "$comment", "title", "description", "default", "examples", "deprecated", "readOnly", "writeOnly"]);
const APPLICATORS = new Set([
  "$ref", "$defs", "definitions", "type", "const", "enum", "required", "properties", "additionalProperties", "items",
  "minItems", "maxItems", "uniqueItems", "minLength", "maxLength", "pattern", "minimum", "maximum", "format",
  "allOf", "anyOf", "oneOf", "not", "if", "then", "else",
]);

const FORMATS = {
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)),
  "date-time": (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)),
  uri: (v) => { try { return Boolean(new URL(v).protocol); } catch { return false; } },
};

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v, t) => (t === "number" ? typeof v === "number" : t === "integer" ? Number.isInteger(v) : typeOf(v) === t);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** So sánh sâu, không phụ thuộc thứ tự khóa. */
function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObject(a)) return isObject(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => k in b && same(a[k], b[k]));
  return false;
}

function resolveRef(root, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#")) return undefined;
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) return undefined;
  return ref.slice(2).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")).reduce((o, k) => o?.[k], root);
}

/** Duyệt cấu trúc schema, trả các từ khóa chưa hỗ trợ (đường dẫn trong schema). Không nhầm tên thuộc tính với từ khóa. */
export function findUnsupportedKeywords(schema, root = schema, at = "#", seen = new Set()) {
  if (schema === true || schema === false) return [];
  if (!isObject(schema)) return [`${at}: schema con phải là object hoặc boolean`];
  if (seen.has(schema)) return [];
  seen.add(schema);
  const out = [];
  for (const k of Object.keys(schema)) if (!ANNOTATIONS.has(k) && !APPLICATORS.has(k)) out.push(`${at}: từ khóa "${k}" chưa hỗ trợ`);
  if (schema.format !== undefined && !FORMATS[schema.format]) out.push(`${at}: format "${schema.format}" chưa hỗ trợ`);
  if (typeof schema.pattern === "string") { try { new RegExp(schema.pattern, "u"); } catch { out.push(`${at}: pattern không biên dịch được`); } }
  if (schema.$ref !== undefined) {
    if (resolveRef(root, schema.$ref) === undefined) out.push(`${at}: $ref "${schema.$ref}" không phân giải được (chỉ hỗ trợ "#/..." nội bộ)`);
    else out.push(...findUnsupportedKeywords(resolveRef(root, schema.$ref), root, `${at}/$ref`, seen));
  }
  for (const [k, sub] of Object.entries(schema.properties ?? {})) out.push(...findUnsupportedKeywords(sub, root, `${at}/properties/${k}`, seen));
  for (const key of ["$defs", "definitions"]) for (const [k, sub] of Object.entries(schema[key] ?? {})) out.push(...findUnsupportedKeywords(sub, root, `${at}/${key}/${k}`, seen));
  for (const key of ["allOf", "anyOf", "oneOf"]) {
    if (schema[key] === undefined) continue;
    if (!Array.isArray(schema[key])) out.push(`${at}: ${key} phải là mảng`);
    else schema[key].forEach((sub, i) => out.push(...findUnsupportedKeywords(sub, root, `${at}/${key}/${i}`, seen)));
  }
  for (const key of ["items", "additionalProperties", "not", "if", "then", "else"]) if (schema[key] !== undefined) out.push(...findUnsupportedKeywords(schema[key], root, `${at}/${key}`, seen));
  return out;
}

function check(data, schema, root, at, errors) {
  const err = (message, path = at) => errors.push({ path, message });
  if (schema === true) return;
  if (schema === false) return err("schema cấm mọi giá trị ở đây");

  if (schema.$ref !== undefined) {
    const target = resolveRef(root, schema.$ref);
    if (target === undefined) return err(`$ref không phân giải được: ${schema.$ref}`);
    check(data, target, root, at, errors);
  }
  if (schema.type !== undefined) {
    const types = [].concat(schema.type);
    if (!types.some((t) => isType(data, t))) return err(`cần kiểu ${types.join("|")}, nhận ${typeOf(data)}`);
  }
  if ("const" in schema && !same(data, schema.const)) err(`phải bằng ${JSON.stringify(schema.const)}, nhận ${JSON.stringify(data)}`);
  if (schema.enum && !schema.enum.some((e) => same(e, data))) err(`phải thuộc ${JSON.stringify(schema.enum)}, nhận ${JSON.stringify(data)}`);

  if (typeof data === "string") {
    const len = [...data].length;
    if (schema.minLength != null && len < schema.minLength) err(`ngắn hơn ${schema.minLength} ký tự`);
    if (schema.maxLength != null && len > schema.maxLength) err(`dài quá ${schema.maxLength} ký tự`);
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(data)) err(`không khớp mẫu ${schema.pattern}`);
    if (schema.format && !FORMATS[schema.format]?.(data)) err(`không đúng định dạng ${schema.format}`);
  }
  if (typeof data === "number") {
    if (schema.minimum != null && data < schema.minimum) err(`nhỏ hơn ${schema.minimum}`);
    if (schema.maximum != null && data > schema.maximum) err(`lớn hơn ${schema.maximum}`);
  }
  if (Array.isArray(data)) {
    if (schema.minItems != null && data.length < schema.minItems) err(`cần ≥ ${schema.minItems} phần tử, có ${data.length}`);
    if (schema.maxItems != null && data.length > schema.maxItems) err(`cần ≤ ${schema.maxItems} phần tử, có ${data.length}`);
    if (schema.uniqueItems === true) {
      const dupAt = data.findIndex((x, i) => data.findIndex((y) => same(x, y)) !== i);
      if (dupAt >= 0) err(`phần tử [${dupAt}] bị trùng (uniqueItems)`);
    }
    if (schema.items !== undefined) data.forEach((item, i) => check(item, schema.items, root, `${at}[${i}]`, errors));
  }
  if (isObject(data)) {
    for (const k of schema.required ?? []) if (!(k in data)) err(`thiếu trường "${k}"`, `${at}.${k}`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(data)) {
      if (k in props) check(v, props[k], root, `${at}.${k}`, errors);
      else if (schema.additionalProperties === false) err(`trường lạ "${k}" (schema không cho phép)`, `${at}.${k}`);
      else if (isObject(schema.additionalProperties)) check(v, schema.additionalProperties, root, `${at}.${k}`, errors);
    }
  }

  // Kết hợp. Mỗi nhánh kiểm vào mảng riêng để biết nhánh nào khớp.
  const passes = (sub) => { const e = []; check(data, sub, root, at, e); return e; };
  if (schema.allOf) schema.allOf.forEach((sub) => check(data, sub, root, at, errors));
  if (schema.anyOf && !schema.anyOf.some((sub) => passes(sub).length === 0)) err("không khớp nhánh nào của anyOf");
  if (schema.oneOf) {
    const n = schema.oneOf.filter((sub) => passes(sub).length === 0).length;
    if (n !== 1) err(`phải khớp đúng 1 nhánh oneOf, khớp ${n}`);
  }
  if (schema.not !== undefined && passes(schema.not).length === 0) err("khớp schema `not` (bị cấm)");
  if (schema.if !== undefined) {
    if (passes(schema.if).length === 0) { if (schema.then !== undefined) check(data, schema.then, root, at, errors); }
    else if (schema.else !== undefined) check(data, schema.else, root, at, errors);
  }
}

export function validateSchema(data, schema, root = schema, at = "$") {
  const errors = findUnsupportedKeywords(schema, root).map((message) => ({ path: "$schema", message: `schema không kiểm được: ${message}` }));
  if (errors.length) return errors; // fail-closed: không kiểm dữ liệu bằng schema chỉ hiểu một phần
  check(data, schema, root, at, errors);
  return errors;
}
