"use client";
/**
 * Vùng nội dung 3 trạng thái (đang tải / lỗi + "Thử lại" / nội dung), một lúc chỉ một.
 * Mốc focus và vùng role=status đứng cố định trước nội dung, không bị gỡ khi đổi trạng thái (D2),
 * và không bọc nội dung thêm thẻ nào (`.main:has(> .studio)` cần `.studio` là con trực tiếp).
 */
import { useEffect, useRef, useState } from "react";
import { GuardView, Part, gateState, loadErrorText } from "@/lib/load-state";
import { useStudio } from "@/lib/studio";
import { Icon } from "./Icon";

/** Khối xám cố định (shimmer của .gpu-skel): ảnh, nút, ô nhập. Số là px. */
export const S = ({ w, h = 14 }: { w: number | string; h?: number }) => <i className="gpu-skel" style={{ width: w, height: h, maxWidth: "100%" }} />;
/** Dòng chữ giữ chỗ: cao đúng line-height của thẻ cha (đặt trong thẻ có class thật), nên skeleton cao bằng nội dung. */
export const T = ({ w }: { w: number | string }) => (
  <i className="gpu-skel sk" style={{ width: w }}>
    {"\u00a0"}
  </i>
);
export const times = (n: number, f: (i: number) => React.ReactNode) => [...Array(n)].map((_, i) => f(i));

type Props = {
  state: GuardView;
  /** Tên mốc focus (S1). */
  name: string;
  title: string;
  loadingText: string;
  /** Câu status khi khối lỗi chuyển sang nội dung (mặc định "Đã tải xong"), vd nội dung là thông báo lỗi 4xx. */
  doneText?: string;
  skeleton: React.ReactNode;
  /** Khung quanh khối lỗi (Guard: Topbar + main.content). */
  wrap?: (n: React.ReactNode) => React.ReactNode;
  link?: React.ReactNode;
  onRetry: () => Promise<void>;
  children: React.ReactNode;
};

export function GateFrame({ state, name, title, loadingText, doneText = "Đã tải xong", skeleton, wrap = (n) => n, link, onRetry, children }: Props) {
  const view = state.view === "redirect" ? "loading" : state.view;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const anchor = useRef<HTMLDivElement>(null);
  const err = useRef<HTMLDivElement>(null);
  const prev = useRef<[string?, boolean?]>([]);
  const lock = useRef(false); // chặn bấm đúp trước khi state kịp vẽ lại
  // Khối lỗi bị gỡ trước khi effect chạy: đánh dấu lúc vẽ, khi DOM cũ còn nguyên, xem focus có nằm trong khối không.
  const lost = useRef(false);
  // Thử lại có thể đi lỗi → khung chờ → nội dung (vd chờ dubbed): vẫn báo doneText khi tới nội dung.
  const fromErr = useRef(false);
  if (view !== "error" && err.current?.contains(document.activeElement)) lost.current = true;

  useEffect(() => {
    const [pv, pb] = prev.current;
    prev.current = [view, busy];
    if (lost.current) {
      lost.current = false;
      anchor.current?.focus({ preventScroll: true });
    }
    if (pv !== view) {
      const back = pv === "error" || fromErr.current;
      fromErr.current = back && view === "loading";
      setStatus(view === "loading" ? loadingText : back && view === "content" ? doneText : "");
    } else if (pb && !busy && state.view === "error") setStatus(`Vẫn chưa tải được. ${loadErrorText(state.error)}`);
  }, [view, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const retry = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setStatus("Đang thử lại…");
    await onRetry().catch(() => {}); // lỗi đã ghi vào trạng thái từng phần; khối lỗi tự cập nhật
    lock.current = false;
    setBusy(false);
  };

  return (
    <>
      {/* region: mốc của Guard nằm ngoài main, phải là landmark (axe region). */}
      <div ref={anchor} className="sr-only" role="region" aria-label={name} tabIndex={-1} />
      <div className="sr-only" role="status">
        {status}
      </div>
      {state.view === "error"
        ? wrap(
            <div className="empty load-err" ref={err}>
              <div className="empty-ico" aria-hidden="true">
                <Icon name="alert" size={26} />
              </div>
              <h2>{title}</h2>
              <p>{loadErrorText(state.error)}</p>
              <div className="load-err-actions">
                {/* Không dùng disabled khi đang thử lại: nút sẽ mất focus. */}
                <button className="btn btn-primary btn-retry" type="button" aria-disabled={busy || undefined} onClick={retry}>
                  <Icon name="refresh" size={16} /> {busy ? "Đang thử lại…" : "Thử lại"}
                </button>
                {link}
              </div>
            </div>,
          )
        : view === "content"
          ? children
          : skeleton}
    </>
  );
}

/** Gate cho một vùng của trang. `noun` (chữ thường): "Không tải được {noun}", "Đang tải {noun}…", mốc focus "{Noun}". */
export function LoadGate({ required, noun, skeleton, ...p }: { required: readonly Part[]; noun: string; skeleton: React.ReactNode; link?: React.ReactNode; children: React.ReactNode }) {
  const { parts, retryLoad } = useStudio();
  return (
    <GateFrame
      {...p}
      state={gateState(parts, required)}
      name={noun[0].toUpperCase() + noun.slice(1)}
      title={`Không tải được ${noun}`}
      loadingText={`Đang tải ${noun}…`}
      skeleton={
        <div className="sk-wrap" aria-busy="true" aria-hidden="true">
          {skeleton}
        </div>
      }
      onRetry={retryLoad}
    />
  );
}
