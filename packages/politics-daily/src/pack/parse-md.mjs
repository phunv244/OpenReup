// Chuyển gói nội dung Research (markdown) → fixture JSON theo chủ đề. Hàm thuần, không I/O.
import { imageBlockReason } from "./rules.mjs";

export const SCHEMA_VERSION = 1;
const YEAR = 2026;
const STRENGTH = ["XAC_NHAN", "THEO_BEN", "MAU_THUAN", "CAN_KIEM"]; // càng về sau càng chặt
const TAGS = [
  [/^XÁC NHẬN$/i, "XAC_NHAN"], [/^THEO\b/i, "THEO_BEN"], [/^MÂU THUẪN$/i, "MAU_THUAN"], [/^CẦN KIỂM$/i, "CAN_KIEM"],
];
const CASUALTY_RE = /thiệt mạng|người chết|\bchết\b|bị thương|tử vong|thương vong|thủy thủ/i;
const SECTIONS = [
  ["summary", /^Tóm tắt/], ["context", /^Bối cảnh/], ["parties", /^Các bên/], ["timeline", /^Mốc thời gian/],
  ["facts", /^Dữ kiện chính/], ["quotes", /^Phát ngôn/], ["sources", /^Nguồn/], ["images", /^Ảnh/], ["watch", /^Cần theo dõi/],
];

const strip = (s) => s.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isSep = (line) => /^\|?\s*:?-{2,}/.test(line.trim().replace(/^\|/, "").trim());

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

function parseTags(raw) {
  const found = [];
  for (const m of raw.replace(/\*\*/g, "").matchAll(/\[([^\]]+)\]/g)) {
    const t = TAGS.find(([re]) => re.test(m[1].trim()));
    if (t) found.push({ status: t[1], label: m[1].trim() });
  }
  return found;
}

function parentheticals(raw) {
  return [...raw.replace(/\*\*/g, "").matchAll(/\(([^()]*)\)/g)].map((m) => m[1]).filter((p) => !/^link$/i.test(p));
}

export function parseFact(rawLine, overrides = {}) {
  const raw = strip(rawLine);
  const tags = parseTags(raw);
  const strongest = (list) => list.reduce((a, b) => (STRENGTH.indexOf(b) > STRENGTH.indexOf(a) ? b : a));
  const theo = tags.find((t) => t.status === "THEO_BEN");
  const text = raw.replace(/\[[^\]]+\]/g, "").replace(/\s+([:;.,])/g, "$1").replace(/([.:;])\s*:/g, "$1").replace(/:\s*(?=[.;])/g, "").replace(/\s+/g, " ").trim();
  const fact = {
    text,
    status: tags.length ? strongest(tags.map((t) => t.status)) : "CAN_KIEM", // không gắn nhãn → coi là CẦN KIỂM
    party: theo ? theo.label.replace(/^THEO\s+/i, "").trim() : parentheticals(raw).join("; "),
    casualty: CASUALTY_RE.test(text),
  };
  if (!tags.length) fact.status_inferred = true;
  // Override là quyết định của người duyệt (ghi trong overrides.json), luôn đánh dấu để truy vết.
  const ov = Object.entries(overrides).find(([prefix]) => text.startsWith(prefix));
  if (ov) Object.assign(fact, ov[1], { override: true });
  fact.unverified = fact.status === "CAN_KIEM";
  fact.speakable = fact.status !== "CAN_KIEM";
  fact.raw = raw;
  return fact;
}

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

function partyOf(speaker, map, overrides) {
  if (overrides[speaker]) return overrides[speaker];
  const s = speaker.toLowerCase().replace(/^(tns|ông|bà)\s+/, "");
  const last = s.split(/\s+/).at(-1);
  const hit = map.find((e) => e.name.toLowerCase().includes(s)) ??
    map.filter((e) => e.name !== e.party).find((e) => e.name.toLowerCase().split(/[\s,()]+/).includes(last)) ??
    map.find((e) => new RegExp(`(^|\\s)${e.party.toLowerCase()}(\\s|$)`).test(s));
  return hit?.party ?? "";
}

export function parseQuotes(lines, map, overrides = {}) {
  const out = [];
  for (const b of bullets(lines)) {
    const m = b.text.match(/^\*\*([^*]+?):?\*\*\s*(\([^)]*\))?:?\s*(.*)$/);
    if (!m) continue;
    const speaker = m[1].trim().replace(/:$/, "");
    const party = partyOf(speaker, map, overrides);
    const body = [m[3], ...b.children].join(" ");
    const outlet = body.match(/\((?:Nguồn: )?([^()"]+?)\.?\)\.?\s*$/)?.[1];
    for (const q of body.matchAll(/"([^"]+)"/g)) {
      out.push({ speaker, party, text: q[1].trim(), ...(m[2] ? { speaker_note: m[2].slice(1, -1) } : {}), ...(outlet ? { reported_by: outlet } : {}) });
    }
  }
  return out;
}

const toIso = (s) => {
  const m = s.match(/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/);
  return m ? `${YEAR}-${m[2]}-${m[1]}T${m[3]}:${m[4]}:00Z` : null;
};

export function parseSources(lines) {
  return table(lines).map(([name, tier, when, link]) => {
    const [outlet, ...rest] = name.split(" — ");
    const url = link.match(/https?:\/\/\S+/)?.[0] ?? null;
    return {
      outlet: outlet.replace(/\s*\(chỉ tiêu đề\)/, "").trim(), title: rest.join(" — ").trim(), tier: Number(tier.match(/\d/)?.[0]),
      published_at: toIso(when), published_at_note: when, url, ...(url ? {} : { title_only: true, via: link }),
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
    const block = imageBlockReason(img);
    if (reason || block) Object.assign(img, { excluded: true, exclude_reason: reason ?? block });
    return img;
  });
}

export function parseTimeline(lines) {
  return table(lines).map(([time_vn, event, sources]) => ({ time_vn: strip(time_vn), event: strip(event), sources: strip(sources) }));
}

const numbered = (lines) => lines.map((l) => l.match(/^\d+\.\s+(.*)$/)?.[1]).filter(Boolean).map(strip);

export function parsePack(md, { sha256, sourceFile, overrides = {} }) {
  return splitTopics(md).map((t) => {
    const s = splitSections(t.lines);
    const ov = overrides[`T${t.n}`] ?? {};
    const map = partyMap(s.parties ?? []);
    return {
      schema_version: SCHEMA_VERSION,
      topic_id: `T${t.n}`,
      title: t.title,
      summary: numbered(s.summary ?? []),
      context: bullets(s.context ?? []).map((b) => strip(b.text)),
      parties: bullets(s.parties ?? []).map((b) => strip([b.text, ...b.children].join(" "))),
      timeline_vn: parseTimeline(s.timeline ?? []),
      facts: bullets(s.facts ?? []).map((b) => parseFact(b.text, ov.facts)),
      quotes: parseQuotes(s.quotes ?? [], map, ov.speakers),
      sources: parseSources(s.sources ?? []),
      images: parseImages(s.images ?? [], ov.exclude_images),
      watch: bullets(s.watch ?? []).map((b) => strip(b.text)),
      source_file: sourceFile,
      source_sha256: sha256,
    };
  });
}
