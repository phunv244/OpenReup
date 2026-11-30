"use client";
import { useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";
import { useProject, useProjectId } from "@/lib/project";
import { useStudio } from "@/lib/studio";

/**
 * Dự án không tồn tại (đã xóa / gõ sai) thì quay về danh sách dự án.
 * Chỉ kết luận "không tồn tại" khi danh sách dự án đã tải được và lượt gần nhất không lỗi:
 * /api/projects lỗi tạm thời không được đẩy người dùng ra khỏi dự án đang làm.
 */
function Guard({ children }: { children: React.ReactNode }) {
  const id = useProjectId();
  const proj = useProject();
  const { parts } = useStudio();
  const router = useRouter();
  const listOk = parts.projects.ready && !parts.projects.error;
  useEffect(() => {
    if (listOk && !proj) router.replace("/");
  }, [listOk, proj, router]);
  if (!id || !proj) return null;
  return <>{children}</>;
}

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Guard>{children}</Guard>
    </Suspense>
  );
}
