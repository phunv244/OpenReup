/**
 * D9: ghép đầu vào dựng chính thức cho một bản tin: gắn tệp thật vào cảnh (attachSceneFiles), lấy tiêu đề thẻ mở đầu VÀ thẻ tiêu đề tin
 * từ `shortTitle` (thiếu mới dùng `title`; không tự cắt chữ, quá dài thì planOverlays báo E_TITLE_LONG đúng tin đó) và nguồn thẻ kết
 * theo quy tắc xếp hạng (rankOutlets: nhiều tin nhất trước, bằng nhau theo chữ cái).
 * Thuần dữ liệu, không gọi mạng/Remotion; không import adapter/, script/, news/ (lõi media độc lập).
 * `brief.topics` ở dạng đã map (id, rank, title, shortTitle, region, sources[{id,outlet}], updatedAt).
 */
import { rankOutlets } from "../media/cards.mjs";
import { attachSceneFiles } from "./scene-files.mjs";

const err = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const str = (v) => typeof v === "string" && v.trim() !== "";

/** Kiểm brief: id/rank bắt buộc (E_FIELD), id không trùng (E_DOC). Trả lỗi đầu tiên dưới dạng ném. */
function checkTopics(topics) {
  const seen = new Set();
  topics.forEach((t, i) => {
    if (!t || typeof t !== "object") throw err("E_FIELD", `build-context: topics[${i}] không phải đối tượng`, { field: `topics[${i}]` });
    if (!str(t.id)) throw err("E_FIELD", `build-context: topics[${i}] thiếu id`, { field: `topics[${i}].id` });
    if (!Number.isFinite(t.rank)) throw err("E_FIELD", `build-context: tin "${t.id}" thiếu rank (số)`, { field: `topics[${i}].rank` });
    if (!str(t.title)) throw err("E_FIELD", `build-context: tin "${t.id}" thiếu title`, { field: `topics[${i}].title` });
    if (seen.has(t.id)) throw err("E_DOC", `build-context: id tin bị trùng "${t.id}"`, { field: `topics[${i}].id` });
    seen.add(t.id);
  });
  const ranks = topics.map((t) => t.rank);
  if (new Set(ranks).size !== ranks.length) throw err("E_DOC", "build-context: rank bị trùng giữa các tin", { field: "topics.rank" });
}

/**
 * @param {object} doc  openreup.scenes/1
 * @param {{ topics: object[], date: string }} brief  date "03/12/2026"
 * @param {{ mediaDirs: string[], allowMissing?: boolean }} opts  thiếu tệp: mặc định lỗi E_MEDIA (không dựng thiếu hình); allowMissing=true thì chỉ báo trong `missing`
 * @returns {Promise<{ doc: object, ctx: object, attached: number, missing: object[] }>}  ctx dùng cho planOverlays/renderScenesVideo
 */
export async function buildRenderContext(doc, brief, { mediaDirs, allowMissing = false }) {
  if (!Array.isArray(brief?.topics) || !brief.topics.length) throw err("E_ARG", "build-context: brief.topics rỗng");
  if (typeof brief.date !== "string" || !/^\d{2}\/\d{2}\/\d{4}$/.test(brief.date)) throw err("E_ARG", `build-context: date phải dạng dd/mm/yyyy, nhận "${brief.date}"`);
  checkTopics(brief.topics);
  const ids = new Set(brief.topics.map((t) => t.id));
  const stray = [...new Set(doc.scenes.map((s) => s.meta?.topic_id).filter((id) => id != null && !ids.has(id)))];
  if (stray.length) throw err("E_DOC", `build-context: cảnh có topic_id không có trong brief: ${stray.join(", ")}`, { field: "scenes.meta.topic_id", topic_ids: stray });
  const attachedDoc = await attachSceneFiles(doc, { mediaDirs });
  if (attachedDoc.missing.length && !allowMissing) {
    throw err("E_MEDIA", `build-context: ${attachedDoc.missing.length} cảnh thiếu tệp: ${attachedDoc.missing.map((m) => `${m.scene_id}(${m.ref ?? "?"})`).join(", ")}`, { missing: attachedDoc.missing });
  }
  const sorted = [...brief.topics].sort((a, b) => a.rank - b.rank);
  const topics = Object.fromEntries(sorted.map((t, i) => {
    const sources = t.sources ?? [], short = str(t.shortTitle) ? t.shortTitle : t.title;
    return [t.id, {
      index: i + 1, region: t.region, title: short, shortTitle: short, updatedAt: t.updatedAt,
      outlets: [...new Set(sources.map((s) => s.outlet))], sourceOutlets: Object.fromEntries(sources.map((s) => [s.id, s.outlet])),
    }];
  }));
  const ordered = Object.values(topics);
  return {
    doc: attachedDoc.doc, attached: attachedDoc.attached, missing: attachedDoc.missing,
    ctx: { topics, date: brief.date, introTitles: ordered.map((t) => t.shortTitle), outroSources: rankOutlets(ordered.map((t) => t.outlets)) },
  };
}
