"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

type Props = {
  title: string;
  onClose: () => void;
  size?: "" | "wide" | "xl";
  /** true: bấm nền không đóng (hộp thoại có dữ liệu đang sửa) */
  sticky?: boolean;
  children: React.ReactNode;
};

/** Hộp thoại: Esc / nút X / bấm nền để đóng. Đóng thì dừng mọi video bên trong. */
export function Modal({ title, onClose, size = "", sticky = false, children }: Props) {
  const close = useRef(onClose);
  close.current = onClose;
  const box = useRef<HTMLDivElement>(null);
  // Nút mở hộp: đọc lúc vẽ, trước khi autoFocus bên trong chạy.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", onKey);
    if (!box.current!.contains(document.activeElement)) box.current!.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      // Đóng hộp mà focus rơi về body: trả về nút mở → nút "Thao tác khác" của dòng → main.
      const a = document.activeElement;
      if ((a && a !== document.body) || focusIn([opener, opener?.closest(".menu, .vrow")?.querySelector("summary")])) return;
      const main = document.querySelector("main");
      if (main && !main.hasAttribute("tabindex")) {
        main.tabIndex = -1;
        main.addEventListener("blur", () => main.removeAttribute("tabindex"), { once: true });
      }
      main?.focus({ preventScroll: true });
    };
  }, [opener]);
  // Mốc chặn hai đầu: focus rời hộp qua mốc nào thì vòng về đầu kia (danh sách tính lại mỗi lần).
  const wrap = (toLast: boolean) => (e: React.FocusEvent) => {
    const b = box.current!;
    const list = [...b.querySelectorAll<HTMLElement>("a[href],button,input,select,textarea,summary,video,[tabindex]")].filter((el) => el.tabIndex >= 0);
    focusIn(toLast && b.contains(e.relatedTarget as Node) ? list.reverse() : list) || b.focus();
  };

  return createPortal(
    <div className="modal-bg" onMouseDown={(e) => !sticky && e.target === e.currentTarget && (e.preventDefault(), onClose())}>
      <span tabIndex={0} onFocus={wrap(true)} />
      <div ref={box} tabIndex={-1} className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h3 title={title}>{title}</h3>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Đóng">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
      <span tabIndex={0} onFocus={wrap(false)} />
    </div>,
    document.body
  );
}

/** Focus phần tử đầu tiên trong danh sách thực sự nhận focus (tự bỏ qua phần tử bị khóa, bị ẩn, đã gỡ). */
const focusIn = (list: (Element | null | undefined)[]) =>
  list.some((el) => el instanceof HTMLElement && el !== document.body && (el.focus(), document.activeElement === el));

export function PlayerModal({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} size="wide">
      <video className="player" src={src} controls autoPlay />
    </Modal>
  );
}
