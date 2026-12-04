// Luật nội dung cho gói chạy thử bản tin: trạng thái dữ kiện, thương vong, ảnh bị chặn.
export const STATUSES = ["XAC_NHAN", "THEO_BEN", "MAU_THUAN", "CAN_KIEM"];

// Hãng/ảnh bị cấm dùng (Research: không dùng ảnh Reuters, AP, AFP, Getty, TTXVN).
const BLOCKED_HOSTS = [
  "reuters.com", "reutersmedia.net", "ap.org", "apnews.com", "apimages.com", "afp.com", "afpforum.com",
  "gettyimages.com", "gettyimages.co.uk", "getty.edu", "ttxvn.vn", "ttxvn.org.vn", "vnanet.vn", "vnagency.com.vn",
];
const BLOCKED_AUTHOR = /reuters|associated press|\bAP (photo|images)\b|\bAFP\b|agence france|getty|ttxvn|vnanet|th[ôo]ng t[ấa]n x[ãa] vi[ệe]t nam/i;

export function isBlockedHost(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return BLOCKED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Trả lý do chặn (string) hoặc null nếu ảnh được phép. */
export function imageBlockReason(img) {
  for (const key of ["page_url", "file_url"]) if (isBlockedHost(img[key])) return `domain bị chặn (${key})`;
  if (BLOCKED_AUTHOR.test(img.author ?? "")) return "tác giả thuộc hãng bị chặn";
  return null;
}

/** Dữ kiện chỉ được đọc/hiện khi đã có xác nhận hoặc gắn rõ bên; CAN_KIEM luôn ẩn. */
export const isSpeakable = (fact) => fact.status !== "CAN_KIEM" && fact.speakable !== false;
export const speakableFacts = (topic) => topic.facts.filter(isSpeakable);

/** Câu dùng cho lời đọc: THEO_BEN/MAU_THUAN luôn kèm tên bên; CAN_KIEM không bao giờ ra. */
export function renderFact(fact) {
  if (!isSpeakable(fact)) return null;
  if (fact.status === "THEO_BEN") return `Theo ${fact.party}: ${fact.text}`;
  if (fact.status === "MAU_THUAN") return `Các nguồn đưa khác nhau (${fact.party}): ${fact.text}`;
  return fact.text;
}

/** Ảnh phải ghi nguồn khi hiển thị. Ảnh bị loại thì không có. */
export function imageCredit(img) {
  if (img.excluded) return null;
  return img.attribution_text;
}

/** Danh sách lỗi (rỗng = hợp lệ). */
export function validateTopic(t) {
  const errs = [];
  const need = (cond, msg) => { if (!cond) errs.push(`${t.topic_id}: ${msg}`); };
  for (const k of ["topic_id", "title", "source_sha256"]) need(t[k], `thiếu ${k}`);
  need(Array.isArray(t.summary) && t.summary.length > 0, "thiếu tóm tắt");
  need(Array.isArray(t.timeline_vn) && t.timeline_vn.length > 0, "thiếu mốc giờ VN");
  t.facts.forEach((f, i) => {
    const id = `facts[${i}]`;
    need(STATUSES.includes(f.status), `${id} status sai: ${f.status}`);
    need(f.text, `${id} thiếu text`);
    if (f.casualty) need(f.party && f.party.trim(), `${id} thương vong thiếu party: ${f.text?.slice(0, 60)}`);
    if (f.status === "THEO_BEN") need(f.party && f.party.trim(), `${id} THEO_BEN thiếu party`);
    if (f.status === "CAN_KIEM") need(f.unverified === true && f.speakable === false, `${id} CAN_KIEM phải unverified + không speakable`);
  });
  t.quotes.forEach((q, i) => need(q.speaker && q.party && q.text, `quotes[${i}] thiếu speaker/party/text`));
  t.sources.forEach((s, i) => {
    need(s.outlet, `sources[${i}] thiếu outlet`);
    need(s.url || s.title_only, `sources[${i}] thiếu url (chỉ cho phép khi title_only)`);
    need(s.published_at, `sources[${i}] thiếu published_at`);
  });
  t.images.forEach((im, i) => {
    const id = `images[${i}] ${im.id}`;
    const block = imageBlockReason(im);
    if (block) need(im.excluded === true, `${id} bị chặn (${block}) nhưng chưa excluded`);
    if (im.excluded) { need(im.exclude_reason, `${id} excluded thiếu exclude_reason`); return; }
    need(im.page_url && im.file_url && im.author && im.license, `${id} thiếu page_url/file_url/author/license`);
    need(im.attribution_text && im.attribution_text.includes(im.author) && im.attribution_text.includes(im.license), `${id} attribution_text thiếu tác giả/giấy phép`);
    need(!im.is_archive || /^Ảnh tư liệu:/.test(im.caption), `${id} is_archive nhưng caption không bắt đầu "Ảnh tư liệu:"`);
  });
  return errs;
}
