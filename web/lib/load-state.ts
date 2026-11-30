/**
 * Trạng thái tải theo từng phần dữ liệu của StudioProvider (reload gọi 9 API).
 * Logic thuần, không import, chỉ dùng cú pháp kiểu xóa được: server/test chạy trực tiếp bằng Node (không cần gói web).
 */

export const PARTS = ["videos", "bilibili", "dubbed", "sources", "projects", "system", "voices", "asr", "fonts"] as const;
export type Part = (typeof PARTS)[number];

/** ready: đã từng tải được; error: lỗi của kết quả mới nhất ("" nếu tốt). */
export type PartState = { ready: boolean; error: string };
export type Parts = Record<Part, PartState>;
export type PartStatus = "ready" | "error" | "loading";

/** Kết quả 1 request: dữ liệu, hoặc câu lỗi. */
export type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
export type Failure = { part: Part; error: string };

export const NETWORK_ERROR = "Không tải được dữ liệu từ máy chủ";
export const BAD_DATA_ERROR = "Máy chủ trả dữ liệu không đọc được";
export const TOAST_WINDOW_MS = 30_000;

const LABELS: Record<Part, string> = {
  videos: "video Douyin",
  bilibili: "video Bilibili",
  dubbed: "bản lồng tiếng",
  sources: "video nguồn",
  projects: "dự án",
  system: "thông tin máy",
  voices: "giọng đọc",
  asr: "mô hình nhận diện",
  fonts: "font chữ",
};

export function initialParts(): Parts {
  const parts = {} as Parts;
  for (const p of PARTS) parts[p] = { ready: false, error: "" };
  return parts;
}

/** Đã có dữ liệu thì luôn "ready" (lỗi nền không gỡ nội dung đang hiện); chưa có mà lỗi thì "error"; còn lại "loading". */
export function partStatus(s: PartState): PartStatus {
  if (s.ready) return "ready";
  return s.error ? "error" : "loading";
}

/** Chờ 1 request getJSON: object có `error` (HTTP lỗi), lỗi mạng hoặc JSON hỏng -> thất bại. */
export async function settle(request: Promise<unknown>): Promise<Outcome> {
  let value: unknown;
  try {
    value = await request;
  } catch (e) {
    return { ok: false, error: e instanceof SyntaxError ? BAD_DATA_ERROR : NETWORK_ERROR };
  }
  if (!value || typeof value !== "object") return { ok: false, error: BAD_DATA_ERROR };
  const err = (value as { error?: unknown }).error;
  if (err) return { ok: false, error: String(err) };
  return { ok: true, value };
}

/** Gộp kết quả 1 lượt tải vào dữ liệu cũ: phần thành công ghi qua `apply`, phần lỗi giữ nguyên giá trị cũ và ghi `error`. */
export function mergeOutcomes<D>(
  data: D,
  parts: Parts,
  outcomes: Partial<Record<Part, Outcome>>,
  apply: (data: D, part: Part, value: unknown) => D
): { data: D; parts: Parts } {
  let next = data;
  const nextParts = { ...parts };
  for (const part of PARTS) {
    const o = outcomes[part];
    if (!o) continue;
    if (o.ok) {
      next = apply(next, part, o.value);
      nextParts[part] = { ready: true, error: "" };
    } else {
      nextParts[part] = { ready: parts[part].ready, error: o.error };
    }
  }
  return { data: next, parts: nextParts };
}

export function failures(outcomes: Partial<Record<Part, Outcome>>): Failure[] {
  const out: Failure[] = [];
  for (const part of PARTS) {
    const o = outcomes[part];
    if (o && !o.ok) out.push({ part, error: o.error });
  }
  return out;
}

/**
 * Câu toast cho các phần lỗi: gom phần cùng lỗi thành 1 câu; mỗi cặp phần + lỗi báo tối đa 1 lần / windowMs
 * (kể cả khi hồi phục rồi lỗi lại). `shown` lưu lần báo gần nhất, được cập nhật tại chỗ. `asr` không báo (trang models tự hiện lỗi).
 */
export function toastMessages(failed: Failure[], shown: Map<string, number>, now: number, windowMs = TOAST_WINDOW_MS): string[] {
  for (const [k, at] of shown) if (now - at >= windowMs) shown.delete(k);
  const byError = new Map<string, Part[]>();
  for (const { part, error } of failed) {
    if (part === "asr") continue;
    const key = `${part}\u0000${error}`;
    if (shown.has(key)) continue;
    shown.set(key, now);
    byError.set(error, [...(byError.get(error) || []), part]);
  }
  return [...byError].map(([error, ps]) => (error === NETWORK_ERROR ? NETWORK_ERROR : `Không tải được ${ps.map((p) => LABELS[p]).join(", ")}: ${error}`));
}

/** Phản hồi /api/task dùng được: không có `error` và có `running` kiểu boolean. */
export function isTaskState(t: unknown): boolean {
  return !!t && typeof t === "object" && !(t as { error?: unknown }).error && typeof (t as { running?: unknown }).running === "boolean";
}
