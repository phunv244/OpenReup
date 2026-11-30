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

/** Kết quả 1 request: dữ liệu, hoặc câu lỗi. keepError: dữ liệu ghi được nhưng đã có lỗi mới hơn, giữ câu lỗi đó. */
export type Outcome = { ok: true; value: unknown; keepError?: boolean } | { ok: false; error: string };
export type Failure = { part: Part; error: string };

export const NETWORK_ERROR = "Không tải được dữ liệu từ máy chủ";
export const BAD_DATA_ERROR = "Máy chủ trả dữ liệu không đọc được";
export const TOAST_WINDOW_MS = 30_000;
/** Lượt tải nền bỏ qua nếu lượt gần nhất bắt đầu chưa đủ 2 s, hoặc còn lượt đang chạy chưa quá 10 s (TechLead đặt). */
export const BG_MIN_GAP_MS = 2_000;
export const BG_STALL_MS = 10_000;
/** 8 phần chính; `asr` ghi riêng vì /api/asr-models có thể chạy asr.py lâu. */
export const MAIN_PARTS = PARTS.filter((p) => p !== "asr");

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
      nextParts[part] = { ready: true, error: o.keepError ? parts[part].error : "" };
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
 * Câu toast cho các phần lỗi: gom phần cùng lỗi thành 1 câu; mỗi cặp phần + lỗi (lỗi mạng: mọi phần chung) báo tối đa 1 lần / windowMs
 * (kể cả khi hồi phục rồi lỗi lại). `shown` lưu lần báo gần nhất, được cập nhật tại chỗ. `asr` không báo (trang models tự hiện lỗi).
 */
export function toastMessages(failed: Failure[], shown: Map<string, number>, now: number, windowMs = TOAST_WINDOW_MS): string[] {
  for (const [k, at] of shown) if (now - at >= windowMs) shown.delete(k);
  const byError = new Map<string, Part[]>();
  for (const { part, error } of failed) {
    if (part === "asr") continue;
    // Lỗi mạng báo cùng một câu cho mọi phần, nên dùng chung một khóa: phần khác lỗi mạng trong 30 s không báo lặp.
    const key = error === NETWORK_ERROR ? error : `${part}\u0000${error}`;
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

/** Số thứ tự đã xử lý của từng phần: ok = lần thành công gần nhất đã ghi; done = kết quả gần nhất đã xử lý (thành công hay lỗi). */
export type Seqs = Record<Part, { ok: number; done: number }>;

export function initialSeqs(): Seqs {
  const seqs = {} as Seqs;
  for (const p of PARTS) seqs[p] = { ok: 0, done: 0 };
  return seqs;
}

/**
 * Lọc kết quả của lượt `seq` (số tăng dần, lấy lúc BẮT ĐẦU lượt), cập nhật `seqs` tại chỗ:
 * - thành công chỉ ghi nếu mới hơn lần thành công gần nhất của phần đó; nếu cũ hơn một lỗi đã xử lý thì ghi dữ liệu nhưng giữ câu lỗi;
 * - lỗi chỉ đổi trạng thái nếu mới hơn kết quả gần nhất đã xử lý. Kết quả bị loại không có trong output (nên không gây toast).
 */
export function gateOutcomes(seqs: Seqs, seq: number, outcomes: Partial<Record<Part, Outcome>>): Partial<Record<Part, Outcome>> {
  const out: Partial<Record<Part, Outcome>> = {};
  for (const part of PARTS) {
    const o = outcomes[part];
    if (!o) continue;
    const s = seqs[part];
    if (seq <= (o.ok ? s.ok : s.done)) continue;
    out[part] = o.ok && seq < s.done ? { ...o, keepError: true } : o;
    if (o.ok) s.ok = seq;
    if (seq > s.done) s.done = seq; // lỗi đã qua kiểm tra trên nên luôn vào đây
  }
  return out;
}

/** Có nên chạy lượt tải nền lúc `now` không. `inflight`: thời điểm bắt đầu của các lượt đang chạy. */
export function shouldBackgroundLoad(now: number, lastStartAt: number, inflight: Iterable<number>, minGap = BG_MIN_GAP_MS, stall = BG_STALL_MS): boolean {
  if (now - lastStartAt < minGap) return false;
  for (const at of inflight) if (now - at < stall) return false;
  return true;
}

/** Vùng nội dung có LoadGate: lỗi (phần bắt buộc chưa từng tải được mà lỗi), đang tải, hoặc nội dung. */
export type GateView = { view: "error"; error: string } | { view: "loading" } | { view: "content" };
export type GuardView = GateView | { view: "redirect" };

/** Duyệt theo thứ tự `required`: phần lỗi đầu tiên thắng; không lỗi mà còn phần chưa tải thì đang tải. */
export function gateState(parts: Parts, required: readonly Part[]): GateView {
  let loading = false;
  for (const p of required) {
    const s = partStatus(parts[p]);
    if (s === "error") return { view: "error", error: parts[p].error };
    if (s === "loading") loading = true;
  }
  return loading ? { view: "loading" } : { view: "content" };
}

/**
 * Guard các trang dự án. Có dự án thì luôn hiện nội dung (lỗi nền chỉ toast). Không có dự án: lỗi thì báo lỗi
 * (kể cả đã ready, vd. tải lại lỗi ngay sau khi tạo dự án); danh sách tốt mà `stale` (có từ trước khi mở id này,
 * đang tải lại) thì đang tải; danh sách tốt và mới thì về "/" (K1b-16b); còn lại đang tải.
 */
export function guardState(hasProject: boolean, projects: PartState, stale?: boolean): GuardView {
  if (hasProject) return { view: "content" };
  if (projects.error) return { view: "error", error: projects.error };
  return projects.ready && !stale ? { view: "redirect" } : { view: "loading" };
}

/** Câu lỗi trong khối lỗi: không hiện mã HTTP trần (câu dự phòng của api.ts). */
export function loadErrorText(error: string): string {
  const again = "Bấm Thử lại sau ít giây.";
  if (error === NETWORK_ERROR) return "Không kết nối được máy chủ OpenReup. Kiểm tra máy chủ đã chạy rồi bấm Thử lại.";
  if (error === BAD_DATA_ERROR) return `${BAD_DATA_ERROR}. ${again}`;
  if (/^Lỗi máy chủ \(HTTP \d+\)$/.test(error)) return `Máy chủ gặp lỗi. ${again}`;
  return `Máy chủ báo lỗi: ${error.replace(/[\s.]+$/, "")}. ${again}`;
}
