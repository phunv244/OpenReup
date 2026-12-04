// Luật nội dung cho gói chạy thử bản tin: trạng thái dữ kiện, thương vong, lời đọc, ảnh bị chặn.
export const STATUSES = ["XAC_NHAN", "THEO_BEN", "MAU_THUAN", "CAN_KIEM"];
export const CASUALTY_RE = /thiệt mạng|người chết|\bchết\b|bị thương|tử vong|thương vong|thủy thủ/i;
const WORD_L = "(?<![\\p{L}\\p{N}])";
const WORD_R = "(?![\\p{L}\\p{N}])";
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Câu đã nêu bên công bố: có "theo <tên>" hoặc có tên một nguồn/bên thật (outlets). Không dựa vào động từ ("nói", "báo"…). */
export function isAttributed(sentence, outlets = []) {
  if (new RegExp(`${WORD_L}theo\\s+\\S`, "iu").test(sentence)) return true;
  return outlets.some((o) => o && new RegExp(`${WORD_L}${escRe(o)}${WORD_R}`, "iu").test(sentence));
}
export const STATUS_TAG_RE = /\[(XÁC NHẬN|THEO[^\]]*|MÂU THUẪN|CẦN KIỂM)\]/;
// Ghi chú biên tập của Research (hướng dẫn người đọc) — không được lọt vào lời đọc.
export const NOTE_RE = /^(Khi đọc|Khi nói|Lưu ý|Không được|Không có nguồn|Không nên|Tốt nhất|Kịch bản phải)/i;
export const NOTE_ANYWHERE_RE = /Khi đọc|Không được đọc|Lưu ý cách đếm|tốt nhất không đọc|Kịch bản phải/i;

// Hãng/ảnh bị cấm dùng (Research: không dùng ảnh Reuters, AP, AFP, Getty, TTXVN).
const BLOCKED_HOSTS = [
  "reuters.com", "reutersmedia.net", "ap.org", "apnews.com", "apimages.com", "afp.com", "afpforum.com",
  "gettyimages.com", "gettyimages.co.uk", "getty.edu", "ttxvn.vn", "ttxvn.org.vn", "vnanet.vn", "vnagency.com.vn",
];
// Khớp dạng chứa chuỗi ("Reuters/Jane Doe", "Getty Images", "AP Photo/X"); "AP"/"AFP" viết hoa đứng riêng như một từ.
const BLOCKED_AUTHOR = /reuters|associated press|agence france|getty|ttxvn|vnanet|th[ôo]ng t[ấa]n x[ãa] vi[ệe]t nam/i;
const BLOCKED_AUTHOR_CAPS = /(?<![\p{L}\p{N}])(AP|AFP)(?![\p{L}\p{N}])/u;
// Ảnh chỉ lấy từ Wikimedia/Wikipedia (Research: chỉ Commons, kiểm giấy phép).
const ALLOWED_IMAGE_HOSTS = ["wikimedia.org", "wikipedia.org"];
export function isAllowedImageHost(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return ALLOWED_IMAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export function isBlockedHost(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return BLOCKED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Trả lý do chặn (string) hoặc null nếu ảnh được phép. */
export function imageBlockReason(img) {
  for (const key of ["page_url", "file_url"]) if (isBlockedHost(img[key])) return `domain bị chặn (${key})`;
  if (BLOCKED_AUTHOR.test(img.author ?? "") || BLOCKED_AUTHOR_CAPS.test(img.author ?? "")) return "tác giả thuộc hãng bị chặn";
  return null;
}

export const sentences = (s) => s.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ỵ"“\[])/).map((x) => x.trim()).filter(Boolean);
export const hasHidden = (text, terms) => terms.some((t) => text.toLowerCase().includes(t.toLowerCase()));
export const hiddenTerms = (topic) => topic.facts.filter((f) => f.status === "CAN_KIEM").flatMap((f) => f.hidden_terms ?? []);

/** Dữ kiện chỉ được đọc/hiện khi không phải CẦN KIỂM. */
export const isSpeakable = (fact) => fact.status !== "CAN_KIEM" && fact.speakable !== false;
export const speakableFacts = (topic) => topic.facts.filter(isSpeakable);

/**
 * Câu dùng cho lời đọc. CAN_KIEM không bao giờ ra; THEO_BEN và mọi dữ kiện thương vong
 * luôn kèm bên công bố (không phụ thuộc text); MAU_THUAN nêu từng con số kèm nguồn.
 */
export function renderFact(fact) {
  if (!isSpeakable(fact)) return null;
  if (fact.status === "MAU_THUAN") {
    const v = (fact.variants ?? []).map((x) => `${x.value} (theo ${x.outlets.join(", ")})`).join("; ");
    return `${fact.text}: ${v}`;
  }
  if (fact.status === "THEO_BEN" || fact.casualty) return `Theo ${fact.party}: ${fact.text}`;
  return fact.text;
}

/** Ảnh có chú thích/tên/tác giả chứa từ khóa của dữ kiện CẦN KIỂM. */
export const imageHasHidden = (img, terms) => hasHidden([img.caption, img.title, img.attribution_text, img.author].filter(Boolean).join(" "), terms);

/** Ảnh phải ghi công khi hiển thị. Ảnh bị loại thì không có dòng ghi công. */
export function imageCredit(img) {
  return img.excluded ? null : img.attribution_text;
}

/**
 * Cho summary[] và timeline_vn[] đi qua luật: bỏ câu chứa dữ kiện CAN_KIEM (hidden_terms),
 * áp redactions, bỏ nhãn thô, thương vong luôn kèm bên. Trả bản mới + danh sách đã loại.
 */
export function scrubNarrative(topic) {
  const terms = hiddenTerms(topic);
  const redactions = topic.facts.flatMap((f) => f.redactions ?? []);
  const removed = [];
  const redact = (s) => redactions.reduce((a, r) => a.split(r.find).join(r.replace), s);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Bỏ nhãn thô; nếu câu (đã bỏ nhãn) chưa nêu "theo <bên>" thì thay bằng "(theo <bên>)" để không mất bên công bố.
  const detag = (s) => {
    const bare = s.replace(/\s*\[(THEO [^\]]+|XÁC NHẬN|MÂU THUẪN)\]/g, "");
    return s.replace(/\s*\[THEO ([^\]]+)\]/g, (_, p) => (new RegExp(`theo ${esc(p)}`, "i").test(bare) ? "" : ` (theo ${p})`))
      .replace(/\s*\[(XÁC NHẬN|MÂU THUẪN)\]/g, "");
  };
  const outlets = topic.sources.map((x) => x.outlet);
  const clean = (s) => s.replace(/\s+([.,;:])/g, "$1").replace(/:\s*(?=[.;]|$)/g, "").replace(/\s+/g, " ").trim();

  const summary = [];
  for (const item of topic.summary) {
    const keep = [];
    for (const s of sentences(redact(item))) {
      if (STATUS_TAG_RE.test(s) && /\[CẦN KIỂM\]/.test(s)) { removed.push({ where: "summary", text: s, reason: "nhãn CẦN KIỂM" }); continue; }
      if (hasHidden(s, terms)) { removed.push({ where: "summary", text: s, reason: "chứa dữ kiện CAN_KIEM" }); continue; }
      const out = clean(detag(s));
      // Summary không có cột nguồn: câu thương vong không nêu bên thì bỏ (ghi vào removed).
      if (CASUALTY_RE.test(out) && !isAttributed(out, outlets)) { removed.push({ where: "summary", text: s, reason: "thương vong không nêu bên công bố" }); continue; }
      keep.push(out);
    }
    if (keep.length) summary.push(keep.join(" "));
  }

  const timeline = [];
  for (const row of topic.timeline_vn) {
    const keep = [];
    for (const s of sentences(redact(row.event))) {
      if (/\[CẦN KIỂM\]/.test(s)) { removed.push({ where: "timeline", time_vn: row.time_vn, text: s, reason: "nhãn CẦN KIỂM" }); continue; }
      if (hasHidden(s, terms)) { removed.push({ where: "timeline", time_vn: row.time_vn, text: s, reason: "chứa dữ kiện CAN_KIEM" }); continue; }
      let out = clean(detag(s));
      if (CASUALTY_RE.test(out) && !isAttributed(out, outlets) && row.source_refs.length) out = out.replace(/[.]?$/, ` (theo ${row.source_refs.join(", ")}).`);
      keep.push(out);
    }
    if (keep.length) timeline.push({ ...row, event: keep.join(" ") });
  }
  return { summary, timeline_vn: timeline, removed };
}

const intArr = (a) => a === null || (Array.isArray(a) && a.every(Number.isInteger));

/** Danh sách lỗi (rỗng = hợp lệ). */
export function validateTopic(t) {
  const errs = [];
  const need = (cond, msg) => { if (!cond) errs.push(`${t.topic_id}: ${msg}`); };
  for (const k of ["topic_id", "title", "source_sha256"]) need(t[k], `thiếu ${k}`);
  need(Array.isArray(t.summary) && t.summary.length >= 3 && t.summary.length <= 5, `summary phải 3–5 ý (có ${t.summary?.length})`);
  need(Array.isArray(t.timeline_vn) && t.timeline_vn.length > 0, "thiếu mốc giờ VN");
  const terms = hiddenTerms(t);
  const outletNames = t.sources.map((x) => x.outlet);
  t.facts.forEach((f, i) => {
    const id = `facts[${i}]`;
    need(STATUSES.includes(f.status), `${id} status sai: ${f.status}`);
    need(f.text, `${id} thiếu text`);
    need(!NOTE_ANYWHERE_RE.test(f.text ?? "") && !STATUS_TAG_RE.test(f.text ?? ""), `${id} text còn ghi chú biên tập/nhãn thô: ${f.text?.slice(0, 60)}`);
    if (f.casualty) {
      const c = f.casualty;
      need(intArr(c.killed) && intArr(c.injured) && c.scope && (c.killed !== null || c.injured !== null), `${id} casualty sai dạng {killed[],injured[],scope}`);
      need(f.party && f.party.trim(), `${id} thương vong thiếu party: ${f.text?.slice(0, 60)}`);
    } else need(!f.casualty_suspect || f.override, `${id} có dấu hiệu thương vong nhưng chưa khai báo casualty (overrides.json): ${f.text?.slice(0, 60)}`);
    if (f.status === "THEO_BEN") need(f.party && f.party.trim(), `${id} THEO_BEN thiếu party`);
    if (f.status === "MAU_THUAN") need((f.variants ?? []).length >= 2 && f.variants.every((v) => v.value && v.outlets?.length), `${id} MAU_THUAN cần ≥2 variants kèm nguồn`);
    if (f.status === "CAN_KIEM") {
      need(f.unverified === true && f.speakable === false, `${id} CAN_KIEM phải unverified + không speakable`);
      need(Array.isArray(f.hidden_terms), `${id} CAN_KIEM phải khai báo hidden_terms (có thể rỗng)`);
    }
    if (f.override) need(f.override.decided_by && f.override.reason, `${id} override thiếu decided_by/reason`);
  });
  t.quotes.forEach((q, i) => need(q.speaker && q.party && q.text, `quotes[${i}] thiếu speaker/party/text`));
  t.sources.forEach((s, i) => {
    need(s.outlet, `sources[${i}] thiếu outlet`);
    need(s.url || s.title_only, `sources[${i}] thiếu url (chỉ cho phép khi title_only)`);
    need(s.published_at, `sources[${i}] thiếu published_at`);
  });
  const narrative = [...t.summary.map((s) => ["summary", s]), ...t.timeline_vn.map((r) => ["timeline", r.event])];
  for (const [where, text] of narrative) {
    need(!STATUS_TAG_RE.test(text), `${where} còn nhãn thô: ${text.slice(0, 60)}`);
    need(!hasHidden(text, terms), `${where} chứa dữ kiện CAN_KIEM: ${text.slice(0, 60)}`);
    need(!NOTE_ANYWHERE_RE.test(text), `${where} còn ghi chú biên tập: ${text.slice(0, 60)}`);
    for (const sent of sentences(text)) need(!CASUALTY_RE.test(sent) || isAttributed(sent, outletNames), `${where} thương vong không kèm bên công bố: ${sent.slice(0, 80)}`);
  }
  need(!hasHidden(t.title ?? "", terms), `tiêu đề chứa dữ kiện CAN_KIEM: ${t.title}`);
  t.images.forEach((im, i) => {
    const id = `images[${i}] ${im.id}`;
    const block = imageBlockReason(im);
    if (block) need(im.excluded === true, `${id} bị chặn (${block}) nhưng chưa excluded`);
    if (im.excluded) { need(im.exclude_reason, `${id} excluded thiếu exclude_reason`); return; }
    need(!imageHasHidden(im, terms), `${id} chú thích/ghi công chứa dữ kiện CAN_KIEM (phải excluded): ${im.caption?.slice(0, 60)}`);
    for (const key of ["page_url", "file_url"]) need(isAllowedImageHost(im[key]), `${id} ${key} không thuộc wikimedia.org/wikipedia.org: ${im[key]}`);
    need(im.page_url && im.file_url && im.author && im.license, `${id} thiếu page_url/file_url/author/license`);
    need(im.attribution_text && im.attribution_text.includes(im.author) && im.attribution_text.includes(im.license), `${id} attribution_text thiếu tác giả/giấy phép`);
    need(!im.is_archive || /^Ảnh tư liệu:/.test(im.caption), `${id} is_archive nhưng caption không bắt đầu "Ảnh tư liệu:"`);
  });
  return errs;
}
