"use client";
/**
 * Skeleton các trang trong dự án (spec 1.3): dùng đúng class của nội dung thật để cao bằng nội dung (lệch ≤ 2 px ở 1440 / 390).
 * Guard (project/layout) và từng trang dùng chung, nên khi đổi bố cục thật phải sửa cả ở đây.
 */
import { S, T, times } from "./LoadGate";

/** Câu chữ giả (trong suốt, nền xám từng dòng): xuống dòng như câu thật cùng độ dài. */
const X = ({ n }: { n: number }) => <span className="sk-x">{"xxxxxxx ".repeat(n)}</span>;

/** Danh sách video (.vlist .vrow): 4 hàng, 3 ở ≤ 640 px. Không vẽ chip: hàng chưa lồng không có chip, thêm vào thì cao hơn ở 390 px. */
export const VideoRows = () => (
  <div className="vlist skel-3">
    {times(4, (i) => (
      <div key={i} className="vrow skel-card">
        <i className="gpu-skel vrow-thumb" />
        <div className="vrow-main">
          <div className="vrow-title">
            <T w="55%" />
          </div>
          <div className="vrow-meta">
            <T w="35%" />
          </div>
        </div>
        <div className="vrow-actions">
          <i className="gpu-skel gpu-skel-btn" />
        </div>
      </div>
    ))}
  </div>
);

/** Kho Douyin, tab danh sách: thanh lọc + "Hiển thị …" + lưới .vgrid 8 thẻ (4 ở ≤ 640 px). */
const DouyinList = () => (
  <>
    {/* Cùng kích thước các ô thật (Phần phim, tìm, 2 ô chọn, kiểu xem) để xuống dòng giống nhau. */}
    <div className="toolbar">
      <S w={435} h={40} />
      <i className="gpu-skel" style={{ flex: 1, minWidth: 200, height: 42 }} />
      <S w={241} h={41} />
      <S w={143} h={41} />
      <S w={88} h={34} />
    </div>
    <div className="list-meta">
      <T w="30%" />
    </div>
    <div className="vgrid skel-4">
      {times(8, (i) => (
        <div key={i} className="vcard skel-card">
          <i className="gpu-skel vthumb" />
          <div className="vbody">
            {/* 2 dòng × 1,45 = đúng min-height 2,9em: cao bằng tiêu đề 1 dòng, lệch 2,8 px với tiêu đề 2 dòng. */}
            <div className="vtitle" style={{ lineHeight: 1.45 }}>
              <T w="100%" /> <T w="70%" />
            </div>
            <S w="40%" h={22.6} />
          </div>
        </div>
      ))}
    </div>
  </>
);

/** S2: thẻ "Tải hàng loạt theo tập" (không vẽ thẻ "Đã tải về máy"). Có ô Callout vì thẻ thật luôn có. */
const Batch = () => (
  <section className="card skel-card">
    <div className="card-head">
      <T w={180} />
      <span className="hint">
        <T w={260} />
      </span>
    </div>
    <div className="card-body">
      <div className="form-grid cols-3">
        {times(3, (i) => (
          <div key={i} className="field">
            <label>
              <T w="50%" />
            </label>
            <S w="100%" h={41.7} />
          </div>
        ))}
      </div>
      {/* Ô 16 × 16 như checkbox thật: giữ đường chân chữ, nên dòng chứa .check cao bằng thật. */}
      <div className="check">
        <S w={16} h={16} />
        <T w={150} />
      </div>
      <div className="callout" style={{ background: "var(--fill)" }}>
        <S w={17} h={17} />
        <div>
          {/* 11 đơn vị (~607 px) vừa 1 dòng như câu thật ở 1024/768; 12 đơn vị xuống 2 dòng làm card cao thêm ~21 px (K1b-12). */}
          <X n={11} />
        </div>
      </div>
    </div>
    <div className="card-foot">
      <S w={138} h={36} />
      <span>
        <X n={11} />
      </span>
    </div>
  </section>
);

/** Phần dưới thanh tab của Kho Douyin. Guard vẽ thêm thanh tab; tab "Quét kênh" (`scan`) chỉ có thanh tab vì bố cục 2 cột khác hẳn. */
export const DouyinSkeleton = ({ batch, scan, tabs }: { batch?: boolean; scan?: boolean; tabs?: boolean }) => (
  <>
    {tabs && (
      <div className="page-tabs">
        <S w={290} h={33.7} />
      </div>
    )}
    {scan ? null : batch ? <Batch /> : <DouyinList />}
  </>
);

/** Video & Lồng tiếng khi Guard chờ dự án: thanh công cụ (ô tìm + "Thêm video") rồi danh sách. */
export const VideosSkeleton = () => (
  <>
    <div className="toolbar">
      <i className="gpu-skel" style={{ flex: 1, height: 41.7 }} />
      <S w={143} h={36} />
    </div>
    <VideoRows />
  </>
);

/** Trang chi tiết (D6): lưới .studio thật, là con trực tiếp của .main như nội dung. */
/**
 * Trang chi tiết: thanh sân khấu và thanh timeline dùng đúng class của thanh thật (stage-dl, tl-toolbar, tl-edit, tl-zoom),
 * ô xám cùng kích thước nút thật, nên xuống dòng giống hệt ở ≤ 640 px. `mp4`/`srt`: bản xuất có tệp đó (chưa biết: có),
 * vì chỉ một nút thì thanh thật vừa một dòng ở 360–390 px.
 */
export const StudioSkeleton = ({ mp4 = true, srt = true }: { mp4?: boolean; srt?: boolean }) => (
  <main className="studio skel-studio" aria-busy="true">
    <div className="studio-stage" aria-hidden="true">
      <div className="stage-bar">
        <S w={187} h={32.6} />
        <S w={30} h={30} />
        <span className="grow" />
        {(mp4 || srt) && (
          <div className="stage-dl">
            {mp4 && <S w={74.4} h={28} />}
            {srt && <S w={70.1} h={28} />}
          </div>
        )}
      </div>
      <i className="gpu-skel stage-view" />
    </div>
    <div className="studio-panel" aria-hidden="true">
      <i className="gpu-skel studio-tabs" style={{ height: 36.6 }} />
      <div className="panel-pane">
        {times(6, (i) => (
          <p key={i}>
            <T w={i % 2 ? "70%" : "90%"} />
          </p>
        ))}
      </div>
    </div>
    <div className="studio-timeline" aria-hidden="true">
      <div className="tl-wrap">
        <div className="tl-toolbar">
          <S w={43} h={28} />
          <S w={92} h={18.6} />
          <span className="grow" />
          {/* Bề rộng nút bản màn hẹp (đệm 10 px); desktop vẫn một dòng nên chiều cao không đổi. */}
          <div className="tl-edit">
            <S w={61.8} h={28} />
            <S w={72.8} h={28} />
            <S w={64.3} h={28} />
          </div>
          <div className="tl-zoom">
            <S w={43} h={28} />
            <S w={43} h={28} />
          </div>
        </div>
        <S w="100%" h={76} />
      </div>
    </div>
  </main>
);
