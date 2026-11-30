"use client";
/**
 * Dữ liệu dùng chung toàn app: tiến trình nền (hỏi server 2,5 giây/lần) + dữ liệu dự án/video/giọng/mô hình.
 * Component nào cần thì gọi useStudio(); dữ liệu đổi là giao diện tự vẽ lại.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/Toasts";
import {
  AsrInfo, BiliVideo, ChannelMeta, DouyinVideo, Dubbed, FontInfo, Project, Source, System, TaskState, Voice, getJSON, postJSON,
} from "./api";
import { normalizeVideo } from "./douyin";
import { taskName } from "./format";
import {
  Failure, MAIN_PARTS, Outcome, PARTS, Part, Parts, failures, gateOutcomes, initialParts, initialSeqs, isTaskState, mergeOutcomes, settle,
  shouldBackgroundLoad, toastMessages,
} from "./load-state";

type Data = {
  projects: Project[];
  sources: Source[];
  dubbed: Dubbed[];
  bili: BiliVideo[];
  videos: DouyinVideo[];
  channel: ChannelMeta;
  douyinUpdatedAt: string;
  system: System;
  voices: { clones: Voice[]; presets: Voice[] };
  asr: AsrInfo;
  fonts: FontInfo[];
  systemFonts: string[]; // họ font tiếng Việt có sẵn trong máy
};

type StartResult = { ok?: boolean; error?: string; queued?: boolean; position?: number };

type Studio = Data & {
  loaded: boolean;
  /** Trạng thái tải từng phần (ready = đã từng tải được, error = lỗi của lượt gần nhất). */
  parts: Parts;
  task: TaskState | null;
  reload: () => Promise<void>;
  /** Nút "Thử lại": như reload nhưng xong khi 8 phần chính đã ghi, không chờ /api/asr-models; có `part` thì xong khi riêng phần đó đã ghi. */
  retryLoad: (part?: Part) => Promise<void>;
  /** Chỉ làm mới trạng thái GPU + danh sách mô hình nhận diện (?refresh=1), không gọi lại các API khác. */
  refreshAsr: () => Promise<boolean>;
  /** Cập nhật 1 dự án tại chỗ (sau khi lưu) mà không phải tải lại tất cả. */
  patchProject: (p: Project) => void;
  /** Gọi API bắt đầu tác vụ; tự báo "đã xếp hàng" nếu server đang bận. */
  startTask: (url: string, body: unknown, okMsg: string) => Promise<boolean>;
  stopTask: () => Promise<void>;
  unqueue: (id: number) => Promise<void>;
};

const EMPTY: Data = {
  projects: [],
  sources: [],
  dubbed: [],
  bili: [],
  videos: [],
  channel: {},
  douyinUpdatedAt: "",
  system: { free_gb: 0, total_gb: 0 },
  voices: { clones: [], presets: [] },
  asr: { gpu: {}, models: [], vads: [], vad: "" },
  fonts: [],
  systemFonts: [],
};
const StudioContext = createContext<Studio | null>(null);

const URLS: Record<Part, string> = {
  videos: "/api/videos",
  bilibili: "/api/bilibili",
  dubbed: "/api/dubbed",
  sources: "/api/sources",
  projects: "/api/projects",
  system: "/api/system",
  voices: "/api/voices",
  asr: "/api/asr-models",
  fonts: "/api/fonts",
};

/** Ghi dữ liệu 1 phần đã tải thành công (giữ cách đọc cũ, kể cả `|| []` khi thiếu trường). */
function applyPart(d: Data, part: Part, value: unknown): Data {
  switch (part) {
    case "videos": {
      const vd = value as { videos?: Omit<DouyinVideo, "_season" | "_status">[]; channel_meta?: ChannelMeta; updated_at?: string };
      return { ...d, videos: (vd.videos || []).map(normalizeVideo), channel: vd.channel_meta || {}, douyinUpdatedAt: vd.updated_at || "" };
    }
    case "bilibili":
      return { ...d, bili: (value as { videos?: BiliVideo[] }).videos || [] };
    case "dubbed":
      return { ...d, dubbed: (value as { videos?: Dubbed[] }).videos || [] };
    case "sources":
      return { ...d, sources: (value as { sources?: Source[] }).sources || [] };
    case "projects":
      return { ...d, projects: (value as { projects?: Project[] }).projects || [] };
    case "system":
      return { ...d, system: value as System };
    case "voices": {
      const v = value as { clones?: Voice[]; presets?: Voice[] };
      return { ...d, voices: { clones: v.clones || [], presets: v.presets || [] } };
    }
    case "asr": {
      const a = value as Partial<AsrInfo>;
      return { ...d, asr: { gpu: a.gpu || {}, models: a.models || [], vads: a.vads || [], vad: a.vad || "", error: "" } };
    }
    case "fonts": {
      const f = value as { fonts?: FontInfo[]; system?: string[] };
      return { ...d, fonts: f.fonts || [], systemFonts: f.system || [] };
    }
  }
}

export function useStudio() {
  const s = useContext(StudioContext);
  if (!s) throw new Error("useStudio phải nằm trong <StudioProvider>");
  return s;
}

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  // Dữ liệu và trạng thái từng phần chung 1 state để không lệch nhau.
  const [store, setStore] = useState<{ data: Data; parts: Parts }>(() => ({ data: EMPTY, parts: initialParts() }));
  const [loaded, setLoaded] = useState(false);
  const shownErrors = useRef(new Map<string, number>()); // phần + lỗi -> lần toast gần nhất (tối đa 1 lần / 30 s)
  const [task, setTask] = useState<TaskState | null>(null);
  const lastEnded = useRef<number | null>(null); // ended_at của tác vụ xong gần nhất đã báo
  const tick = useRef(0);
  // Đánh số lượt tải (lấy lúc bắt đầu) để kết quả cũ về muộn không ghi đè kết quả mới hơn của cùng phần.
  const loadSeq = useRef(0);
  const seqs = useRef(initialSeqs());
  const lastLoadAt = useRef(0);
  const inflight = useRef(new Map<number, number>()); // lượt đang chạy -> lúc bắt đầu
  const pollSeq = useRef(0);
  const pollApplied = useRef(0);

  const report = useCallback(
    (fs: Failure[]) => {
      for (const msg of toastMessages(fs, shownErrors.current, Date.now())) toast(msg, "error");
    },
    [toast]
  );

  /** Ghi kết quả của lượt `seq` (đã lọc theo số thứ tự từng phần) và báo lỗi; có `fs` thì gom lỗi vào đó để báo sau (một toast cho cả nhóm). */
  const commit = useCallback(
    (seq: number, outcomes: Partial<Record<Part, Outcome>>, fs?: Failure[]) => {
      const accepted = gateOutcomes(seqs.current, seq, outcomes);
      if (!Object.keys(accepted).length) return;
      setStore((prev) => {
        const next = mergeOutcomes(prev.data, prev.parts, accepted, applyPart);
        // Trang models đọc lỗi ở data.asr.error: luôn chép từ parts.asr.error. Lỗi thì giữ danh sách cũ;
        // dữ liệu cũ về muộn sau một lỗi mới hơn (keepError) vẫn giữ câu lỗi đó (K2b).
        if (!accepted.asr) return next;
        return { ...next, data: { ...next.data, asr: { ...next.data.asr, error: next.parts.asr.error || undefined } } };
      });
      // asr không tính: server không có .venv luôn trả lỗi ở đây, các phần khác vẫn dùng được.
      if (MAIN_PARTS.some((p) => accepted[p]?.ok)) setLoaded(true);
      if (fs) fs.push(...failures(accepted));
      else report(failures(accepted));
    },
    [report]
  );

  /**
   * Lượt tải bắt buộc: bắt đầu ngay (được chạy chồng). Gửi cả 9 request cùng lúc, ghi từng phần ngay khi về
   * (một API chậm không giữ các phần khác ở trạng thái đang tải, vd. Guard chờ `projects` không phải chờ /api/sources).
   * Lỗi nhóm chính gom lại, báo một lần khi cả nhóm xong. `main` xong khi nhóm chính đã ghi, `all` khi cả asr cũng xong,
   * `done[i]` khi riêng phần MAIN_PARTS[i] đã ghi.
   */
  const startLoad = useCallback(() => {
    const seq = ++loadSeq.current;
    const now = Date.now();
    lastLoadAt.current = now;
    inflight.current.set(seq, now);
    const req = Object.fromEntries(PARTS.map((p) => [p, settle(getJSON(URLS[p]))])) as Record<Part, Promise<Outcome>>;
    const fs: Failure[] = [];
    const done = MAIN_PARTS.map((p) => req[p].then((o) => commit(seq, { [p]: o }, fs)));
    const main = Promise.all(done).then(() => report(fs));
    const all = Promise.all([main, req.asr.then((o) => commit(seq, { asr: o }))])
      .then(() => {})
      .finally(() => inflight.current.delete(seq));
    return { main, all, done };
  }, [commit, report]);

  const reload = useCallback(() => startLoad().all, [startLoad]);
  const retryLoad = useCallback((part?: Part) => {
    const { main, all, done } = startLoad();
    all.catch(() => {}); // phần còn lại vẫn chạy nền; lỗi (nếu có) không thành promise bị từ chối mà không ai bắt
    return (part && done[(MAIN_PARTS as Part[]).indexOf(part)]) || main;
  }, [startLoad]);

  /** Lượt tải nền (poll định kỳ, quay lại tab): bỏ qua nếu vừa tải < 2 s hoặc còn lượt đang chạy < 10 s. Trả true nếu đã tải. */
  const reloadInBackground = useCallback(() => {
    if (!shouldBackgroundLoad(Date.now(), lastLoadAt.current, inflight.current.values())) return false;
    reload();
    return true;
  }, [reload]);

  const pollTask = useCallback(async () => {
    const seq = ++pollSeq.current;
    let t: TaskState;
    try {
      t = await getJSON<TaskState>("/api/task");
    } catch {
      return;
    }
    // Server trả lỗi: giữ trạng thái trước, không đụng lastEnded (nếu không, tác vụ cũ bị báo hoàn tất lại khi hồi phục).
    if (!isTaskState(t)) return;
    // Poll bắt đầu trước phản hồi đã ghi thì bỏ: tránh lastEnded lùi và báo hoàn tất lặp.
    if (seq < pollApplied.current) return;
    pollApplied.current = seq;
    setTask(t);
    // Đang chạy: làm mới dữ liệu 10 giây/lần để thấy video vừa tải, % job đang dở...
    if (t.running && ++tick.current % 4 === 0) reloadInBackground();
    // Báo từng tác vụ vừa xong (hàng đợi chạy tiếp ngay nên không dựa vào running chuyển sang false).
    const hist = t.history || [];
    if (lastEnded.current !== null) {
      const done = hist.filter((h) => h.ended_at > (lastEnded.current as number)).reverse();
      if (done.length) reload();
      for (const h of done) {
        const name = taskName(h.type);
        if (h.exit_code === 0) toast(`${name}: hoàn tất`, "success");
        else if (h.exit_code === 130 || h.exit_code == null) toast(`${name}: đã dừng, tiến độ được lưu lại`);
        else toast(`${name}: gặp lỗi — mở Nhật ký để xem chi tiết`, "error");
      }
    }
    lastEnded.current = hist[0]?.ended_at || 0;
  }, [reload, reloadInBackground, toast]);

  useEffect(() => {
    reload();
    pollTask();
    // Hỏi trạng thái tác vụ mỗi 2,5 s, nhưng bỏ qua khi tab đang ẩn; quay lại tab thì hỏi ngay.
    const id = setInterval(() => document.visibilityState === "visible" && pollTask(), 2500);
    // Tự làm mới khi quay lại tab/cửa sổ (thay nút "Làm mới"): file có thể đã đổi ngoài app. Tối đa 1 lần / 5 giây.
    let last = Date.now();
    const onBack = () => {
      if (document.visibilityState !== "visible") return;
      pollTask();
      if (Date.now() - last < 5000) return;
      // Chỉ ghi mốc 5 s khi thật sự tải.
      if (reloadInBackground()) last = Date.now();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [reload, reloadInBackground, pollTask]);

  const startTask = useCallback(
    async (url: string, body: unknown, okMsg: string) => {
      const d = await postJSON<StartResult>(url, body);
      if (!d.ok) {
        toast(d.error || "Không thể bắt đầu tiến trình", "error");
        return false;
      }
      toast(d.queued ? `Đã thêm vào hàng đợi (thứ ${d.position})` : okMsg, "success");
      await pollTask();
      return true;
    },
    [pollTask, toast]
  );

  const stopTask = useCallback(async () => {
    await postJSON("/api/task/stop");
    toast("Đang dừng tiến trình...");
    pollTask();
  }, [pollTask, toast]);

  const unqueue = useCallback(
    async (id: number) => {
      await postJSON("/api/task/queue/remove", { id });
      pollTask();
    },
    [pollTask]
  );

  // Số thứ tự lấy lúc bắt đầu, cùng luật với reload: kết quả cũ về muộn không ghi đè danh sách mô hình mới hơn.
  const refreshAsr = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const d = await getJSON<Partial<AsrInfo>>("/api/asr-models?refresh=1");
      if (d.error) {
        toast(d.error, "error");
        commit(seq, { asr: { ok: false, error: d.error } });
        return false;
      }
      commit(seq, { asr: { ok: true, value: d } });
      return true;
    } catch {
      const msg = "Không kiểm tra được trạng thái GPU từ máy chủ";
      toast(msg, "error");
      commit(seq, { asr: { ok: false, error: msg } });
      return false;
    }
  }, [commit, toast]);

  const patchProject = useCallback(
    (p: Project) =>
      setStore((s) => ({ ...s, data: { ...s.data, projects: s.data.projects.map((x) => (x.id === p.id ? { ...x, ...p } : x)) } })),
    []
  );

  return (
    <StudioContext.Provider value={{ ...store.data, parts: store.parts, loaded, task, reload, retryLoad, refreshAsr, patchProject, startTask, stopTask, unqueue }}>
      {children}
    </StudioContext.Provider>
  );
}
