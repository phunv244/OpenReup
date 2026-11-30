"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { GateFrame } from "@/components/LoadGate";
import { Topbar } from "@/components/Shell";
import { DouyinSkeleton, StudioSkeleton, VideosSkeleton } from "@/components/Skeletons";
import { guardState } from "@/lib/load-state";
import { projHref } from "@/lib/format";
import { useProject, useProjectId } from "@/lib/project";
import { useStudio } from "@/lib/studio";

/**
 * Topbar theo đường dẫn + main.content; không gọi useSearchParams để dùng được làm Suspense fallback.
 * `sk`: vẽ skeleton của trang đang mở (spec 1.3); trang chi tiết dùng lưới .studio thay cho main.content.
 */
function Frame({ pid, sk, tab, children }: { pid?: string; sk?: boolean; tab?: string | null; children?: React.ReactNode }) {
  const sub = (usePathname() || "").replace(/\/$/, "").split("/").pop();
  const video = sub === "video";
  return (
    <>
      <Topbar
        title={video ? "Video" : sub === "douyin" ? "Kho Douyin" : sub === "logs" ? "Nhật ký" : "Video & Lồng tiếng"}
        back={video ? { href: pid ? projHref(pid, "videos") : "/", label: "Video & Lồng tiếng" } : undefined}
      />
      {sk && video ? (
        <StudioSkeleton />
      ) : (
        <main className="content" aria-busy={sk}>
          {!sk ? (
            children
          ) : (
            <div className="sk-wrap" aria-hidden="true">
              {sub === "douyin" ? <DouyinSkeleton tabs batch={tab === "batch"} scan={tab === "scan"} /> : <VideosSkeleton />}
            </div>
          )}
        </main>
      )}
    </>
  );
}
const Loading = ({ pid, tab }: { pid?: string; tab?: string | null }) => <Frame pid={pid} sk tab={tab} />;

/**
 * Dự án không tồn tại (đã xóa / gõ sai) thì quay về danh sách dự án.
 * Chỉ kết luận "không tồn tại" khi danh sách dự án đã tải được và lượt gần nhất không lỗi:
 * /api/projects lỗi tạm thời không được đẩy người dùng ra khỏi dự án đang làm (khi đó hiện khối lỗi + "Thử lại").
 */
function Guard({ children }: { children: React.ReactNode }) {
  const id = useProjectId();
  const proj = useProject();
  const tab = useSearchParams().get("tab");
  const { parts, retryLoad } = useStudio();
  const router = useRouter();
  const state = guardState(Boolean(id && proj), parts.projects);
  useEffect(() => {
    if (state.view === "redirect") router.replace("/");
  }, [state.view, router]);
  return (
    <GateFrame
      state={state}
      name="Dự án"
      title="Không mở được dự án"
      loadingText={usePathname()?.includes("/video/") ? "Đang mở video…" : "Đang mở dự án…"}
      skeleton={<Loading pid={id} tab={tab} />}
      wrap={(block) => <Frame pid={id}>{block}</Frame>}
      link={
        <Link className="btn btn-quiet" href="/">
          Về danh sách dự án
        </Link>
      }
      onRetry={retryLoad}
    >
      {children}
    </GateFrame>
  );
}

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <Guard>{children}</Guard>
    </Suspense>
  );
}
