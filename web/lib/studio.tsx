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
import { PARTS, Part, Parts, failures, initialParts, isTaskState, mergeOutcomes, settle, toastMessages } from "./load-state";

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

  // Mỗi API một request riêng: phần lỗi giữ giá trị cũ và được báo, các phần khác vẫn cập nhật.
  const reload = useCallback(async () => {
    const results = await Promise.all(PARTS.map((p) => settle(getJSON(URLS[p]))));
    const outcomes = Object.fromEntries(PARTS.map((p, i) => [p, results[i]])) as Record<Part, (typeof results)[number]>;
    setStore((prev) => {
      const next = mergeOutcomes(prev.data, prev.parts, outcomes, applyPart);
      // asr lỗi: giữ danh sách cũ, chỉ ghi câu lỗi để trang models hiện (như refreshAsr).
      const asr = outcomes.asr;
      return asr.ok ? next : { ...next, data: { ...next.data, asr: { ...next.data.asr, error: asr.error } } };
    });
    // asr không tính: server không có .venv luôn trả lỗi ở đây, các phần khác vẫn dùng được.
    if (PARTS.some((p) => p !== "asr" && outcomes[p].ok)) setLoaded(true);
    for (const msg of toastMessages(failures(outcomes), shownErrors.current, Date.now())) toast(msg, "error");
  }, [toast]);

  const pollTask = useCallback(async () => {
    let t: TaskState;
    try {
      t = await getJSON<TaskState>("/api/task");
    } catch {
      return;
    }
    // Server trả lỗi: giữ trạng thái trước, không đụng lastEnded (nếu không, tác vụ cũ bị báo hoàn tất lại khi hồi phục).
    if (!isTaskState(t)) return;
    setTask(t);
    // Đang chạy: làm mới dữ liệu 10 giây/lần để thấy video vừa tải, % job đang dở...
    if (t.running && ++tick.current % 4 === 0) reload();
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
  }, [reload, toast]);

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
      last = Date.now();
      reload();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [reload, pollTask]);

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

  const refreshAsr = useCallback(async () => {
    try {
      const d = await getJSON<Partial<AsrInfo>>("/api/asr-models?refresh=1");
      if (d.error) {
        toast(d.error, "error");
        setStore((prev) => ({ ...prev, data: { ...prev.data, asr: { ...prev.data.asr, error: d.error } } }));
        return false;
      }
      setStore((prev) => ({
        data: { ...prev.data, asr: { gpu: d.gpu || {}, models: d.models || [], vads: d.vads || [], vad: d.vad || "", error: "" } },
        parts: { ...prev.parts, asr: { ready: true, error: "" } },
      }));
      return true;
    } catch {
      const msg = "Không kiểm tra được trạng thái GPU từ máy chủ";
      toast(msg, "error");
      setStore((prev) => ({ ...prev, data: { ...prev.data, asr: { ...prev.data.asr, error: msg } } }));
      return false;
    }
  }, [toast]);

  const patchProject = useCallback(
    (p: Project) =>
      setStore((s) => ({ ...s, data: { ...s.data, projects: s.data.projects.map((x) => (x.id === p.id ? { ...x, ...p } : x)) } })),
    []
  );

  return (
    <StudioContext.Provider value={{ ...store.data, parts: store.parts, loaded, task, reload, refreshAsr, patchProject, startTask, stopTask, unqueue }}>
      {children}
    </StudioContext.Provider>
  );
}
