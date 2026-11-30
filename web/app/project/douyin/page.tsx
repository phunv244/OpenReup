"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BatchTab } from "@/components/douyin/BatchTab";
import { ListTab } from "@/components/douyin/ListTab";
import { ScanTab } from "@/components/douyin/ScanTab";
import { Icon } from "@/components/Icon";
import { LoadGate } from "@/components/LoadGate";
import { DouyinSkeleton } from "@/components/Skeletons";
import { Topbar } from "@/components/Shell";
import { ProgressBar } from "@/components/TaskCard";
import { projHref, taskName } from "@/lib/format";
import { useProjectId } from "@/lib/project";
import { useStudio } from "@/lib/studio";

const TABS = [
  ["list", "Danh sách video", "Xem, lọc và đánh dấu trạng thái từng tập"],
  ["batch", "Tải theo tập", "Tải file MP4 gốc theo phần và khoảng tập"],
  ["scan", "Quét kênh", "Lấy danh sách video và link tải từ Douyin Web"],
] as const;

export default function DouyinPage() {
  const pid = useProjectId();
  const params = useSearchParams();
  const { task, parts, videos } = useStudio();
  // Kho rỗng thì mở thẳng "Quét kênh" (việc duy nhất làm được); có video rồi, hoặc tải lỗi, thì ở "Danh sách video".
  const want = params.get("tab") || (parts.videos.ready && !videos.length ? "scan" : "list");
  const tab = TABS.find((t) => t[0] === want) || TABS[0];
  const busy = task?.running && (task.task_type === "scan_web" || task.task_type === "download");
  return (
    <>
      <Topbar title="Kho Douyin" />
      <main className="content">
        <nav className="page-tabs" aria-label="Kho Douyin">
          {TABS.map(([k, label, desc]) => (
            <Link key={k} href={projHref(pid, "douyin", `&tab=${k}`)} title={desc} className={k === tab[0] ? "active" : ""}>
              {label}
            </Link>
          ))}
        </nav>
        {busy && task && (
          <div className="inline-task">
            <b>
              <Icon name="download" size={16} /> {taskName(task.task_type)}
            </b>
            <ProgressBar task={task} />
          </div>
        )}
        {/* Chưa tải xong dữ liệu thì không hiện "chưa quét kênh" / danh sách rỗng sớm. Quét kênh không cần dữ liệu. */}
        {tab[0] !== "scan" && (
          <LoadGate
            key={tab[0]}
            required={["videos"]}
            noun="kho Douyin"
            skeleton={<DouyinSkeleton batch={tab[0] === "batch"} />}
            link={
              <Link className="btn btn-quiet" href={projHref(pid, "douyin", "&tab=scan")}>
                Sang Quét kênh
              </Link>
            }
          >
            {tab[0] === "list" ? <ListTab pid={pid} /> : <BatchTab pid={pid} />}
          </LoadGate>
        )}
        {tab[0] === "scan" && <ScanTab />}
      </main>
    </>
  );
}
