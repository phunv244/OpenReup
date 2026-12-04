// Chuyển gói nội dung Research (markdown) → fixture nội bộ theo chủ đề. Hàm thuần, không I/O.
import { CASUALTY_RE, NOTE_RE, STATUS_TAG_RE, hasHidden, hiddenTerms, imageBlockReason, scrubNarrative, sentences } from "./rules.mjs";

export const SCHEMA_VERSION = 2;
const STRENGTH = ["XAC_NHAN", "THEO_BEN", "MAU_THUAN", "CAN_KIEM"]; // càng về sau càng chặt
const TAGS = [
  [/^XÁC NHẬN$/i, "XAC_NHAN"], [/^THEO\b/i, "THEO_BEN"], [/^MÂU THUẪN$/i, "MAU_THUAN"], [/^CẦN KIỂM$/i, "CAN_KIEM"],
];
const SECTIONS = [
  ["summary", /^Tóm tắt/], ["context", /^Bối cảnh/], ["parties", /^Các bên/], ["timeline", /^Mốc thời gian/],
  ["facts", /^Dữ kiện chính/], ["quotes", /^Phát ngôn/], ["sources", /^Nguồn/], ["images", /^Ảnh/], ["watch", /^Cần theo dõi/],
];
export const MIN_MATCH = 20;

const strip = (s) => s.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isSep = (line) => /^\|?\s*:?-{2,}/.test(line.trim().replace(/^\|/, "").trim());

// ---------- ngày/giờ ----------
/** "2026-12-04" → {y, m, d}. Lỗi nếu md không có ngày của gói. */
export function parsePackDate(md) {
  const m = md.match(/^date:\s*(\d{4})-(\d{2})-(\d{2})\s*$/m);
  if (!m) throw new Error("Gói Research thiếu `date: YYYY-MM-DD` ở front-matter");
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}
/** Tin có tháng lớn hơn tháng của gói thì thuộc năm trước (qua ranh giới năm). */
export const yearFor = (month, pack) => (month > pack.m ? pack.y - 1 : pack.y);
const pad = (n) => String(n).padStart(2, "0");

function toIso(s, pack) {
  const m = s.match(/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return null;
  const [day, mon] = [Number(m[1]), Number(m[2])];
  if (mon < 1 || mon > 12 || day < 1 || day > 31) return null;
  return `${yearFor(mon, pack)}-${pad(mon)}-${pad(day)}T${m[3]}:${m[4]}:00Z`; // cột nguồn ghi giờ UTC
}

/** "04/12 14:39" → "2026-12-04 14:39"; chỉ đổi dd/mm đứng đầu, không đụng mm/yyyy hay dd/mm/yyyy. */
export function normalizeTimeVn(s, pack) {
  const m = s.match(/^(\d{2})\/(\d{2})(?![\d/])/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return s;
  return `${yearFor(Number(m[2]), pack)}-${m[2]}-${m[1]}${s.slice(m[0].length)}`;
}

// ---------- khung md ----------
export function splitTopics(md) {
  const out = [];
  let cur = null;
  for (const line of md.split("\n")) {
    const m = line.match(/^## CHỦ ĐỀ (\d+)\s+[—-]\s+(.+)$/);
    if (m) { cur = { n: Number(m[1]), title: m[2].trim(), lines: [] }; out.push(cur); continue; }
    if (/^## /.test(line) || /^---\s*$/.test(line)) { cur = null; continue; }
    cur?.lines.push(line);
  }
  return out;
}

function splitSections(lines) {
  const secs = {};
  let key = null;
  for (const line of lines) {
    const h = line.match(/^\*\*([^*]+)\*\*\s*$/);
    if (h) {
      const name = h[1].trim().replace(/:$/, "");
      key = SECTIONS.find(([, re]) => re.test(name))?.[0] ?? null;
      if (key) secs[key] = [];
      continue;
    }
    if (key) secs[key].push(line);
  }
  return secs;
}

/** Bullet cấp 1 + các bullet con (thụt lề). */
function bullets(lines) {
  const out = [];
  for (const line of lines) {
    const top = line.match(/^- (.*)$/);
    const sub = line.match(/^\s+- (.*)$/);
    if (top) out.push({ text: top[1], children: [] });
    else if (sub && out.length) out.at(-1).children.push(sub[1]);
  }
  return out;
}
const table = (lines) => lines.filter((l) => l.trim().startsWith("|")).filter((l, i) => i > 0 && !isSep(l)).map(cells);

// ---------- dữ kiện ----------
function parseTags(raw) {
  const found = [];
  for (const m of raw.replace(/\*\*/g, "").matchAll(/\[([^\]]+)\]/g)) {
    const t = TAGS.find(([re]) => re.test(m[1].trim()));
    if (t) found.push({ status: t[1], label: m[1].trim() });
  }
  return found;
}

/** Tên outlet (nằm trong sources[] của chủ đề) xuất hiện trong chuỗi nguồn kiểu "BBC; tiêu đề AP; Tuổi Trẻ dẫn X". */
export function refsFrom(str, outlets) {
  const sorted = [...outlets].sort((a, b) => b.length - a.length);
  const refs = [];
  for (const tok of str.split(/[;,]/)) {
    const t = tok.trim().replace(/^tiêu đề\s+/i, "");
    const hit = sorted.find((o) => t.startsWith(o));
    if (hit && !refs.includes(hit)) refs.push(hit);
  }
  return refs;
}

const tidy = (s) => s.replace(/\s+([:;.,])/g, "$1").replace(/:\s*(?=[.;]|$)/g, "").replace(/([.;,])\s*[.;,]/g, "$1").replace(/\s+/g, " ").replace(/:$/, "").trim();

/** Một bullet "Dữ kiện chính" → dữ kiện nội bộ. Ghi chú biên tập tách sang read_note, nguồn tách sang source_refs. */
export function parseFact(rawLine, outlets = []) {
  const raw = strip(rawLine);
  const tags = parseTags(raw);
  const body = [];
  const notes = [];
  const refs = [];
  for (const sent of sentences(raw)) {
    if (NOTE_RE.test(sent) || /^\[CẦN KIỂM\]/.test(sent)) { notes.push(tidy(sent.replace(STATUS_TAG_RE, ""))); continue; }
    const noParen = sent.replace(/\(([^()]*)\)/g, (m, inner) => {
      const r = refsFrom(inner, outlets);
      if (!r.length) return m;
      for (const x of r) if (!refs.includes(x)) refs.push(x);
      return "";
    });
    body.push(tidy(noParen.replace(/\[[^\]]+\]/g, "")));
  }
  const text = body.filter(Boolean).join(" ");
  const strongest = tags.length ? tags.map((t) => t.status).reduce((a, b) => (STRENGTH.indexOf(b) > STRENGTH.indexOf(a) ? b : a)) : "CAN_KIEM";
  const parties = [...new Set(tags.filter((t) => t.status === "THEO_BEN").map((t) => t.label.replace(/^THEO\s+/i, "").trim()).filter(Boolean))];
  const fact = {
    text, status: strongest, party: parties.length ? parties.join(" và ") : null, casualty: null,
    casualty_suspect: CASUALTY_RE.test(text), source_refs: refs,
  };
  if (notes.length) fact.read_note = notes.join(" ");
  if (!tags.length) fact.status_inferred = true;
  fact.raw = raw;
  return finalizeFact(fact);
}

/** Tính cờ từ status sau khi override. XAC_NHAN có thương vong mà chưa có bên → dùng bên đã đăng tin. */
function finalizeFact(f) {
  if (f.casualty && !f.party && f.source_refs?.length) f.party = f.source_refs.join(", ");
  f.unverified = f.status === "CAN_KIEM";
  f.speakable = f.status !== "CAN_KIEM";
  return f;
}

/**
 * Áp overrides.json cho một chủ đề. Mỗi mục: {topic, match (≥20 ký tự, tiền tố duy nhất của text đã làm sạch),
 * decided_by, reason, set | replace}. Mục không khớp đúng 1 dữ kiện → lỗi.
 */
export function applyFactOverrides(facts, entries, topicId) {
  let out = facts.map((f) => ({ ...f }));
  const used = new Set();
  const errs = [];
  for (const [i, e] of entries.entries()) {
    const id = `overrides ${topicId}[${i}] "${String(e.match).slice(0, 40)}"`;
    if (!e.decided_by || !e.reason) errs.push(`${id}: thiếu decided_by/reason`);
    if (typeof e.match !== "string" || e.match.length < MIN_MATCH) { errs.push(`${id}: match phải ≥${MIN_MATCH} ký tự`); continue; }
    if (!e.set === !e.replace) { errs.push(`${id}: cần đúng một trong set/replace`); continue; }
    const hits = out.map((f, idx) => (f.text.startsWith(e.match) && !f.override ? idx : -1)).filter((x) => x >= 0);
    if (hits.length !== 1) { errs.push(`${id}: khớp ${hits.length} dữ kiện (cần đúng 1)`); continue; }
    const meta = { match: e.match, decided_by: e.decided_by, reason: e.reason };
    const base = out[hits[0]];
    used.add(hits[0]);
    const items = e.set
      ? [finalizeFact({ ...base, ...e.set, override: meta })]
      : e.replace.map((r) => finalizeFact({
        text: "", status: "XAC_NHAN", party: null, casualty: null, casualty_suspect: false,
        source_refs: base.source_refs, raw: base.raw, ...r, override: meta,
      }));
    out = [...out.slice(0, hits[0]), ...items, ...out.slice(hits[0] + 1)];
  }
  if (errs.length) throw new Error(`Overrides không hợp lệ:\n- ${errs.join("\n- ")}`);
  return out;
}

// ---------- các bên, phát ngôn ----------
function partyMap(lines) {
  const entries = []; // {name, party}
  for (const b of bullets(lines)) {
    const g = b.text.match(/^\*\*([^*]+?):?\*\*:?\s*(.*)$/);
    const group = strip(g ? g[1] : b.text).replace(/:$/, "");
    const items = [g?.[2] ?? "", ...b.children].map(strip).filter(Boolean);
    entries.push({ name: group, party: group });
    for (const it of items) {
      const c = it.match(/^([^:]{2,30}):\s*(.+)$/);
      if (c) entries.push({ name: c[2], party: c[1].trim() });
      else entries.push({ name: it, party: group });
    }
  }
  return entries;
}

function partyOf(speaker, map) {
  const s = speaker.toLowerCase().replace(/^(tns|ông|bà)\s+/, "");
  const last = s.split(/\s+/).at(-1);
  const hit = map.find((e) => e.name.toLowerCase().includes(s)) ??
    map.filter((e) => e.name !== e.party).find((e) => e.name.toLowerCase().split(/[\s,()]+/).includes(last)) ??
    map.find((e) => new RegExp(`(^|\\s)${e.party.toLowerCase()}(\\s|$)`).test(s));
  return hit?.party ?? "";
}

/** Nguồn của MỘT lời trích: ngoặc "(…)" gần nhất đứng sau lời trích đó; chỉ nhận khi có tên một nguồn thật của chủ đề. */
export function viaOfQuote(body, endIdx, outlets) {
  const m = body.slice(endIdx).match(/\((?:Nguồn:\s*)?([^()"]+?)\.?\)/);
  return m && refsFrom(m[1], outlets.length ? outlets : [""]).length ? m[1].trim() : undefined;
}

/**
 * speakers: {"Tên người nói": {party, via?, decided_by, reason}}; `used` ghi lại mục đã dùng.
 * Mỗi lời trích lấy `via` từ ngoặc nguồn gần nhất sau chính nó; không xác định được nguồn thì không có reported_by.
 */
export function parseQuotes(lines, map, speakers = {}, used = new Set(), outlets = []) {
  const out = [];
  for (const b of bullets(lines)) {
    const m = b.text.match(/^\*\*([^*]+?):?\*\*\s*(\([^)]*\))?:?\s*(.*)$/);
    if (!m) continue;
    const speaker = m[1].trim().replace(/:$/, "");
    const ov = speakers[speaker];
    if (ov) used.add(speaker);
    const party = ov?.party ?? partyOf(speaker, map);
    const body = [m[3], ...b.children].join(" ");
    for (const q of body.matchAll(/"([^"]+)"/g)) {
      const outlet = ov?.via ?? viaOfQuote(body, q.index + q[0].length, outlets);
      out.push({ speaker, party, text: q[1].trim(), ...(m[2] ? { speaker_note: m[2].slice(1, -1) } : {}), ...(outlet ? { reported_by: outlet } : {}), ...(ov ? { override: { decided_by: ov.decided_by, reason: ov.reason } } : {}) });
    }
  }
  return out;
}

/** Sửa riêng từng lời trích: {topic, match (đoạn text ≥10 ký tự, khớp đúng 1 lời), set:{speaker?,party?,reported_by?}, decided_by, reason}. */
export function applyQuoteOverrides(quotes, entries, topicId) {
  const out = quotes.map((q) => ({ ...q }));
  const errs = [];
  for (const [i, e] of entries.entries()) {
    const id = `quote override ${topicId}[${i}] "${String(e.match).slice(0, 30)}"`;
    if (!e.decided_by || !e.reason || !e.set) errs.push(`${id}: thiếu decided_by/reason/set`);
    if (typeof e.match !== "string" || e.match.length < 10) { errs.push(`${id}: match phải ≥10 ký tự`); continue; }
    const hits = out.filter((q) => q.text.includes(e.match));
    if (hits.length !== 1) { errs.push(`${id}: khớp ${hits.length} lời trích (cần đúng 1)`); continue; }
    Object.assign(hits[0], e.set, { override: { decided_by: e.decided_by, reason: e.reason } });
  }
  if (errs.length) throw new Error(`Override lời trích không hợp lệ:\n- ${errs.join("\n- ")}`);
  return out;
}

export function parseSources(lines, pack) {
  return table(lines).map(([name, tier, when, link]) => {
    const [outlet, ...rest] = name.split(" — ");
    const url = link.match(/https?:\/\/\S+/)?.[0] ?? null;
    return {
      outlet: outlet.replace(/\s*\(chỉ tiêu đề\)/, "").trim(), title: rest.join(" — ").trim(), tier: Number(tier.match(/\d/)?.[0]),
      published_at: toIso(when, pack), published_at_note: when, url, ...(url ? {} : { title_only: true, via: link }),
    };
  });
}

const mdLink = (c) => c.match(/\[([^\]]*)\]\(([^)]+)\)/);
export function parseImages(lines, excludes = {}) {
  return table(lines).map(([id, caption, page, file, author, lic]) => {
    const license = lic.replace(/\s*\(\[link\].*$/, "").trim();
    const license_url = lic.match(/\]\(([^)]+)\)/)?.[1] ?? (/public domain/i.test(license) ? "https://creativecommons.org/publicdomain/mark/1.0/" : null);
    const img = {
      id, caption, title: mdLink(page)?.[1] ?? "", page_url: mdLink(page)?.[2] ?? "", file_url: mdLink(file)?.[2] ?? "",
      author, license, license_url, is_archive: /^Ảnh tư liệu:/.test(caption),
      attribution_text: `Ảnh: ${author} · ${license} · Wikimedia Commons`,
      excluded: false, exclude_reason: null,
    };
    const reason = excludes[id] ?? (/\[CẦN KIỂM\]/.test(caption) ? "Danh tính chưa kiểm chứng ([CẦN KIỂM] trong gói Research)" : null) ?? null;
    // Ảnh bị chặn (domain/tác giả) mà gói không loại thì KHÔNG tự loại: để validator báo lỗi build.
    if (reason) Object.assign(img, { excluded: true, exclude_reason: reason });
    return img;
  });
}

export function parseTimeline(lines, outlets, pack) {
  return table(lines).map(([time_vn, event, sources]) => ({
    time_vn: normalizeTimeVn(strip(time_vn), pack), event: strip(event), sources: strip(sources), source_refs: refsFrom(strip(sources), outlets),
  }));
}

const numbered = (lines) => lines.map((l) => l.match(/^\d+\.\s+(.*)$/)?.[1]).filter(Boolean).map(strip);

export function parsePack(md, { sha256, sourceFile, overrides = {} }) {
  const pack = parsePackDate(md);
  const entries = overrides.entries ?? [];
  const speakers = overrides.speakers ?? {};
  const topics = splitTopics(md);
  const known = new Set(topics.map((t) => `T${t.n}`));
  const titles = overrides.titles ?? {};
  const imageOv = overrides.images ?? [];
  const mdImageIds = new Set(topics.flatMap((t) => splitSections(t.lines).images ?? []).map((l) => l.match(/^\|\s*(T\d+-\d+)\s*\|/)?.[1]).filter(Boolean));
  for (const e of imageOv) {
    if (!e.id || !e.exclude_reason || !e.decided_by || !e.reason) throw new Error(`Override ảnh ${e.id} thiếu id/exclude_reason/decided_by/reason`);
    if (!mdImageIds.has(e.id)) throw new Error(`Override ảnh trỏ tới ảnh không tồn tại: ${e.id}`);
  }
  for (const e of [...entries, ...(overrides.quotes ?? []), ...Object.keys(speakers).map((k) => ({ topic: k.split("|")[0] })), ...Object.keys(titles).map((k) => ({ topic: k }))]) {
    if (!known.has(e.topic)) throw new Error(`Override trỏ tới chủ đề không tồn tại: ${e.topic}`);
  }
  return topics.map((t) => {
    const id = `T${t.n}`;
    const s = splitSections(t.lines);
    const sources = parseSources(s.sources ?? [], pack);
    const imgEx = Object.fromEntries(imageOv.filter((e) => e.id.startsWith(`${id}-`)).map((e) => [e.id, e.exclude_reason]));
    const outlets = [...new Set(sources.map((x) => x.outlet))];
    const map = partyMap(s.parties ?? []);
    const facts = applyFactOverrides(bullets(s.facts ?? []).map((b) => parseFact(b.text, outlets)), entries.filter((e) => e.topic === id), id);
    const mySpeakers = Object.fromEntries(Object.entries(speakers).filter(([k]) => k.startsWith(`${id}|`)).map(([k, v]) => [k.slice(id.length + 1), v]));
    for (const [k, v] of Object.entries(mySpeakers)) if (!v.party || !v.decided_by || !v.reason) throw new Error(`Override người nói ${id}|${k} thiếu party/decided_by/reason`);
    const usedSpeakers = new Set();
    const quotesAll = applyQuoteOverrides(parseQuotes(s.quotes ?? [], map, mySpeakers, usedSpeakers, outlets), (overrides.quotes ?? []).filter((e) => e.topic === id), id);
    for (const k of Object.keys(mySpeakers)) if (!usedSpeakers.has(k)) throw new Error(`Override người nói không khớp: ${id}|${k}`);

    const tov = titles[id];
    if (tov && !(tov.title && tov.decided_by && tov.reason)) throw new Error(`Override tiêu đề ${id} thiếu title/decided_by/reason`);
    const topic = {
      schema_version: SCHEMA_VERSION, topic_id: id, title: tov?.title ?? t.title, ...(tov ? { title_original: t.title, title_override: { decided_by: tov.decided_by, reason: tov.reason } } : {}),
      summary: numbered(s.summary ?? []), context: bullets(s.context ?? []).map((b) => strip(b.text)),
      parties: bullets(s.parties ?? []).map((b) => strip([b.text, ...b.children].join(" "))),
      timeline_vn: parseTimeline(s.timeline ?? [], outlets, pack), facts, quotes: quotesAll, sources,
      images: parseImages(s.images ?? [], imgEx), watch: bullets(s.watch ?? []).map((b) => strip(b.text)),
      pack_date: `${pack.y}-${pad(pack.m)}-${pad(pack.d)}`, source_file: sourceFile, source_sha256: sha256,
    };
    // Luật nội dung áp cho phần tường thuật và phát ngôn, không chỉ facts[].
    const scrub = scrubNarrative(topic);
    const terms = hiddenTerms(topic);
    const dropReason = (q) => (hasHidden(q.text, terms) ? "chứa dữ kiện CAN_KIEM" : !q.reported_by ? "không rõ nguồn của lời trích" : null);
    for (const im of topic.images) { const o = imageOv.find((e) => e.id === im.id); if (o) im.override = { decided_by: o.decided_by, reason: o.reason }; }
    const quotes = topic.quotes.filter((q) => !dropReason(q));
    topic.narrative_removed = [
      ...scrub.removed,
      ...topic.quotes.filter((q) => dropReason(q)).map((q) => ({ where: "quotes", speaker: q.speaker, text: q.text, reason: dropReason(q) })),
    ];
    return { ...topic, summary: scrub.summary, timeline_vn: scrub.timeline_vn, quotes };
  });
}
