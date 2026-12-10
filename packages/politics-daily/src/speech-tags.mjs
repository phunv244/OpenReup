/**
 * Tag cảm xúc của VieNeu trong lời đọc: giữ trong lời gửi VieNeu, bỏ khỏi phụ đề và khỏi lời gửi edge-tts.
 * Chỉ đúng 3 tag dưới đây (nhận mọi kiểu hoa/thường và NFD); ngoặc vuông khác là chữ thường. Thuần, không import gì.
 */
export const EMOTION_TAGS = Object.freeze(["[cười]", "[thở dài]", "[hắng giọng]"]);
const TAG = "\\[(?:cười|thở dài|hắng giọng)\\]";
const HAS_TAG = new RegExp(TAG, "iu");
const ALL_TAGS = new RegExp(TAG, "giu");
const TAG_RUN = new RegExp(`(?:\\s*${TAG})+\\s*`, "giu");
const GLUED_TAG = new RegExp(`([.!?…])(?=${TAG})`, "giu");

export const hasTags = (text) => typeof text === "string" && HAS_TAG.test(text.normalize("NFC"));

/** Tag về dạng chuẩn (chữ thường, NFC). Chuỗi không có tag trả nguyên. */
export const canonTags = (text) => (hasTags(text) ? text.normalize("NFC").replace(ALL_TAGS, (m) => m.toLowerCase()) : text);

/** Bỏ tag, không để khoảng trắng thừa hay khoảng trắng trước dấu câu. Chuỗi không có tag trả nguyên. */
export function stripTags(text) {
  if (!hasTags(text)) return text;
  return text.normalize("NFC")
    .replace(TAG_RUN, (m, offset, all) => {
      const next = all.slice(offset + m.length);
      return offset === 0 || !next || /^[.!?…,;:)\]}”’»]/u.test(next) ? "" : " ";
    })
    .replace(/\s+/g, " ").trim();
}

const splitPlain = (t) => String(t).replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+/u).filter(Boolean);

/**
 * Tách câu (cùng luật splitSentences) cho lời có thể chứa tag: [{ text: phụ đề (không tag), say: lời đọc (còn tag) }].
 * "Câu" chỉ gồm tag không thành câu riêng: tag nối vào cuối câu trước, hoặc đầu câu sau nếu là câu đầu.
 * Lời chỉ có tag → [].
 */
export function taggedSentences(text) {
  if (!hasTags(String(text))) return splitPlain(text).map((t) => ({ text: t, say: t }));
  const out = [];
  let lead = [];
  for (const piece of splitPlain(canonTags(String(text)).replace(GLUED_TAG, "$1 "))) {
    const tags = piece.match(ALL_TAGS), clean = stripTags(piece);
    if (tags && !/[\p{L}\p{N}]/u.test(clean)) {
      if (out.length) out[out.length - 1].say += ` ${tags.join(" ")}`;
      else lead.push(...tags);
      continue;
    }
    out.push({ text: clean, say: lead.length ? `${lead.join(" ")} ${piece}` : piece });
    lead = [];
  }
  return out;
}
