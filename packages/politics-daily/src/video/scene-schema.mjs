/**
 * Định dạng cảnh "openreup.scenes/1": lõi dựng video dùng chung cho news/history/video.
 * Lõi (src/video, src/media, render/, tts.mjs) KHÔNG import adapter/, script/, news/; trường riêng của tin nằm trong `meta` và ở gốc.
 *
 * @typedef {{ author?: string, license?: string, source_page?: string, credit_text?: string }} SceneCredit
 * @typedef {{ type: string, lines?: string[] }} SceneOverlay
 * @typedef {{ id: string, type: "image"|"video"|"map"|"card", narration: string, image?: string, file?: string, map?: object, card?: object,
 *   duration_sec: number|null, tts_sec?: number|null, caption?: string|null, archival?: boolean, credit?: SceneCredit, motion?: string, focus?: [number, number],
 *   overlay?: SceneOverlay, meta?: object }} Scene
 * @typedef {{ schema: string, aspect: "16:9"|"9:16", voice: string, sample_label?: string|null, kind: "news"|"history"|"video", scenes: Scene[] }} SceneDoc
 */

export const SCENES_SCHEMA = "openreup.scenes/1";
export const ASPECTS = ["16:9", "9:16"];
export const KINDS = ["news", "history", "video"];
export const SCENE_TYPES = ["image", "video", "map", "card"];
/** Loại thẻ chữ. Chỉ intro/headlines/outro được miễn nhịp 5–8 s (Boss chốt 03/12); thẻ khác phải 5–8 s. */
export const CARD_KINDS = ["intro", "headlines", "outro", "title", "quote", "graphic"];
export const PACING_EXEMPT_CARDS = ["intro", "headlines", "outro"];
export const MOTIONS = ["zoom_in", "zoom_out", "pan_l", "pan_r", "still"];
export const OVERLAY_TYPES = ["none", "lower_third", "quote", "fact", "map", "headlines"];

/** Nhịp cảnh B1-05 (giây) và giới hạn chú thích. */
export const PACING = { minSec: 5, maxSec: 8, tolerance: 0.05 }; // tolerance chỉ dùng cho cảnh báo ước tính; với TTS thật (actualDurations) không có dung sai;
export const CAPTION_MAX = 40;

/** Mã lỗi chặn; mỗi lỗi kèm `scene_id` (hoặc null nếu lỗi ở gốc). */
export const ERR = {
  SCHEMA: "E_SCHEMA", SHAPE: "E_SHAPE", SCENE_ID: "E_SCENE_ID", NARRATION: "E_NARRATION", FIELD: "E_FIELD",
  SOURCE_BLOCKED: "E_SOURCE_BLOCKED", CREDIT_MISSING: "E_CREDIT_MISSING", DURATION_SHORT: "E_DURATION_SHORT",
  PACING: "E_PACING", CAPTION_LONG: "E_CAPTION_LONG",
};

/** Giấy phép không bắt buộc ghi tác giả. */
export const NO_ATTRIBUTION = /^(public domain|pd\b|cc0|tự tạo)/i;
export const needsAuthor = (license) => !NO_ATTRIBUTION.test(String(license ?? "").trim());

/** Chỉ số giây hợp lệ: hữu hạn và > 0 (loại NaN, Infinity, 0, âm). */
export const validSec = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;

/** Thời lượng cuối của cảnh: giá trị đặt tay nếu hợp lệ, không thì thời lượng TTS thật; null nếu chưa biết. */
export const sceneSeconds = (s) => (validSec(s.duration_sec) ? s.duration_sec : validSec(s.tts_sec) ? s.tts_sec : null);

/**
 * Gắn thời lượng TTS thật vào cảnh (không đổi bản gốc). `ttsByScene`: { [scene_id]: giây }.
 * `duration_sec` rỗng → lấy từ TTS; giá trị đặt tay được giữ nguyên (validate sẽ kiểm ≥ TTS).
 */
export function applyTts(doc, ttsByScene) {
  return { ...doc, scenes: doc.scenes.map((s) => {
    const tts = ttsByScene[s.id];
    if (!validSec(tts)) return { ...s };
    return { ...s, tts_sec: tts, duration_sec: s.duration_sec ?? Math.round(tts * 1000) / 1000 };
  }) };
}
