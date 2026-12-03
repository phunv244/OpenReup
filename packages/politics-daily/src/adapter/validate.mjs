/**
 * Bộ kiểm JSON Schema tối thiểu (không phụ thuộc thư viện), đủ cho politics-daily-brief.schema.json:
 * type, const, enum, required, properties, additionalProperties:false, items, minItems/maxItems,
 * minimum/maximum, maxLength, pattern, format (date, date-time, uri), $ref nội bộ, if/then.
 * Trả danh sách lỗi dạng { path, message }; rỗng nghĩa là hợp lệ.
 */
const FORMATS = {
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)),
  "date-time": (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)),
  uri: (v) => { try { return Boolean(new URL(v).protocol); } catch { return false; } },
};

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v, t) => (t === "number" ? typeof v === "number" : t === "integer" ? Number.isInteger(v) : typeOf(v) === t);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function resolveRef(root, ref) {
  if (!ref.startsWith("#/")) throw new Error(`$ref không hỗ trợ: ${ref}`);
  return ref.slice(2).split("/").reduce((o, k) => o?.[k], root);
}

export function validateSchema(data, schema, root = schema, at = "$") {
  const errors = [];
  const err = (message, path = at) => errors.push({ path, message });
  if (schema.$ref) return validateSchema(data, resolveRef(root, schema.$ref), root, at);

  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((t) => isType(data, t))) return [{ path: at, message: `cần kiểu ${types.join("|")}, nhận ${typeOf(data)}` }];
  }
  if ("const" in schema && !same(data, schema.const)) err(`phải bằng ${JSON.stringify(schema.const)}, nhận ${JSON.stringify(data)}`);
  if (schema.enum && !schema.enum.some((e) => same(e, data))) err(`phải thuộc ${JSON.stringify(schema.enum)}, nhận ${JSON.stringify(data)}`);

  if (typeof data === "string") {
    if (schema.maxLength != null && [...data].length > schema.maxLength) err(`dài quá ${schema.maxLength} ký tự`);
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(data)) err(`không khớp mẫu ${schema.pattern}`);
    if (schema.format && FORMATS[schema.format] && !FORMATS[schema.format](data)) err(`không đúng định dạng ${schema.format}`);
  }
  if (typeof data === "number") {
    if (schema.minimum != null && data < schema.minimum) err(`nhỏ hơn ${schema.minimum}`);
    if (schema.maximum != null && data > schema.maximum) err(`lớn hơn ${schema.maximum}`);
  }
  if (Array.isArray(data)) {
    if (schema.minItems != null && data.length < schema.minItems) err(`cần ≥ ${schema.minItems} phần tử, có ${data.length}`);
    if (schema.maxItems != null && data.length > schema.maxItems) err(`cần ≤ ${schema.maxItems} phần tử, có ${data.length}`);
    if (schema.items) data.forEach((item, i) => errors.push(...validateSchema(item, schema.items, root, `${at}[${i}]`)));
  }
  if (typeOf(data) === "object") {
    for (const k of schema.required ?? []) if (!(k in data)) err(`thiếu trường "${k}"`, `${at}.${k}`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(data)) {
      if (k in props) errors.push(...validateSchema(v, props[k], root, `${at}.${k}`));
      else if (schema.additionalProperties === false) err(`trường lạ "${k}" (schema không cho phép)`, `${at}.${k}`);
    }
    if (schema.if && validateSchema(data, schema.if, root, at).length === 0 && schema.then) errors.push(...validateSchema(data, schema.then, root, at));
  }
  return errors;
}
