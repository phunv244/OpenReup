"use client";
/** Cấu hình rồi bắt đầu (hoặc chạy tiếp) lồng tiếng 1 video. */
import Link from "next/link";
import { useState } from "react";
import { DubParams, SubStyle } from "@/lib/api";
import { asrTag, pickModel } from "@/lib/asr";
import { fmtHours } from "@/lib/format";
import { useStudio } from "@/lib/studio";
import { voiceOptions } from "@/lib/voices";
import { Icon } from "../Icon";
import { Modal } from "../Modal";
import { useToast } from "../Toasts";
import { Callout, Options } from "../ui";
import { AgyModelField } from "./AgyModelField";
import { SubtitleStudio } from "./SubtitleStudio";
import { FrameStage, LogoToggle, RegionTarget, activeTarget, regionInit } from "./FrameStage";
import { WorkItem } from "./items";
import { OriginalAudioSlider } from "./studio/OriginalAudioSlider";

export function DubConfigModal({ v, projectId, onClose }: { v: WorkItem; projectId: string; onClose: () => void }) {
  const toast = useToast();
  const { projects, voices, asr, parts, system, startTask } = useStudio();
  const proj = projects.find((p) => p.id === projectId);
  const prev: DubParams = v.job?.params || v.dub || {};
  const resumable = Boolean(v.job && v.job.status !== "done");
  const allVoices = [...voices.clones, ...voices.presets];

  // voice / model trong f là lựa chọn của người dùng ("" = chưa chọn). Giá trị thực dùng tính lúc vẽ từ dữ liệu hiện tại
  // (giọng / mô hình có thể về sau khi mở hộp thoại), dùng chung cho ô chọn, ước tính, kiểm tra và gửi.
  const [f, setF] = useState({
    voice: "",
    model: "",
    speed: String(prev.speed ?? 0.5),
    bg: String(prev.bg_volume ?? 0.05),
    sub: prev.burn_sub !== false,
    fresh: false,
    agy: prev.agy_model || "",
  });
  const [delogo, setDelogo] = useState(regionInit(prev.delogo));
  const [subcover, setSubcover] = useState(regionInit(prev.subcover));
  const [target, setTarget] = useState<RegionTarget | null>(null);
  const [subStyle, setSubStyle] = useState<SubStyle | null>(prev.sub_style || null);
  const voice = f.voice || prev.voice || proj?.voice || proj?.voices?.[0] || allVoices[0]?.id || "";
  const model = pickModel(asr, f.model || prev.model || "");
  const loading = (k: "asr" | "voices") => !parts[k].ready && !parts[k].error;
  const asrLoading = loading("asr");
  // Còn chờ dữ liệu để biết giá trị thực dùng thì khóa nút gửi (lỗi thì mở, run() báo lý do).
  const waiting = asrLoading || (!voice && loading("voices"));
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });

  // Ước tính sơ bộ: chỉ để người dùng biết nên để máy chạy qua đêm hay không.
  const dur = Number(v.duration_sec || 0);
  const encode = f.sub || delogo !== "none" || subcover !== "none";
  const slow = 0.5 / Number(f.speed);
  // VieNeu trên CPU: ~1,5 giây máy cho 1 giây lời, lời chiếm ~55% thời lượng video.
  const vieneu = voice.startsWith("vieneu") ? 0.8 : 0;
  const m = asr.models.find((x) => x.id === model);
  // Đo trên máy 4 nhân, video 8 phút: SenseVoice ~0,07; Paraformer ~0,05; Whisper base ~0,3; small ~1,0 (x thời lượng)
  const sttCost = ({ "sensevoice-small": 0.07, "paraformer-zh": 0.05, base: 0.3 * slow, small: 1.0 * slow } as Record<string, number>)[m?.id || ""]
    ?? (m?.hw === "gpu" ? 2 : 0.5);
  const factor = sttCost + (encode ? 0.3 : 0.03) + 0.08 + vieneu;
  const needGb = (v.size_mb / 1024) * (encode ? 2.2 : 1.15) + 0.5;
  const lowDisk = system.free_gb && system.free_gb < needGb;

  async function run() {
    if (!voice) return toast("Chưa có giọng lồng tiếng. Thêm giọng ở mục Tài nguyên → Giọng đọc.", "error");
    if (!m?.installed) return toast("Mô hình nhận diện này chưa tải về. Mở mục Mô hình nhận diện để tải.", "error");
    if (!delogo) return toast("Hãy kéo chuột trên khung hình để khoanh vùng logo", "error");
    if (!subcover) return toast("Hãy kéo chuột trên khung hình để khoanh vùng phụ đề gốc", "error");
    const ok = await startTask(
      "/api/dub/start",
      {
        project_id: projectId,
        rel_path: v.rel_path,
        speed: Number(f.speed),
        voice,
        model,
        bg_volume: Number(f.bg),
        delogo,
        subcover,
        sub_style: f.sub ? subStyle : null,
        burn_sub: f.sub,
        agy_model: f.agy,
        fresh: f.fresh,
      },
      resumable ? "Đang chạy tiếp từ chỗ đang dở" : "Đã bắt đầu dịch & lồng tiếng"
    );
    if (ok) onClose();
  }

  return (
    <Modal title={`Lồng tiếng · ${v.title}`} onClose={onClose} size="wide">
      {resumable ? (
        <Callout tone="warn" icon="clock">
          Video này đang làm dở ở <b>{Math.round(v.job!.pct)}%</b>. Bấm bắt đầu sẽ <b>chạy tiếp</b> từ chỗ đang dở.
          <label className="check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={f.fresh} onChange={set("fresh")} /> Bỏ kết quả dở, nhận diện và dịch lại từ đầu
          </label>
        </Callout>
      ) : v.dub ? (
        <Callout tone="warn" icon="alert">
          Lồng tiếng lại sẽ <b>nhận diện và dịch lại từ đầu</b>: các câu bạn đã sửa tay trong bản hiện tại sẽ bị thay thế. Nếu chỉ muốn đổi giọng / phụ đề /
          logo, hãy bấm vào video để mở trang chỉnh, đổi ở tab <b>Giọng đọc</b> / <b>Hình &amp; phụ đề</b> rồi bấm <b>Lưu &amp; chạy lại</b>.
        </Callout>
      ) : (
        <Callout tone="info" icon="brain">
          Dự án <b>{proj?.name || "—"}</b>: AI đọc ngữ cảnh dự án, tự sửa lỗi nghe nhầm, dịch đúng xưng hô và ghi nhớ nhân vật mới.
        </Callout>
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="mc-voice">Giọng lồng tiếng</label>
          <select id="mc-voice" className="select" autoFocus value={voice} onChange={set("voice")}>
            {!voice && <option value="">{loading("voices") ? "Đang tải giọng…" : "Chưa có giọng"}</option>}
            <Options list={voiceOptions(allVoices, proj, prev.voice)} />
          </select>
          <div className="help">
            Giọng dùng chung cho mọi nhân vật trong dự án. Thêm / xem trước ở mục <Link href="/resources/?tab=voices">Tài nguyên → Giọng đọc</Link>.
          </div>
        </div>
        <div className="field">
          <label htmlFor="mc-model">Mô hình nhận diện tiếng Trung</label>
          <select id="mc-model" className="select" value={model} onChange={set("model")}>
            {asrLoading && <option value="">Đang tải danh sách mô hình…</option>}
            {asr.models.map((x) => (
              <option key={x.id} value={x.id} disabled={!x.installed}>
                {x.name + asrTag(asr, x.id)}
              </option>
            ))}
          </select>
          <div className="help">
            Tải thêm / xem so sánh ở mục <Link href="/models/">Mô hình nhận diện</Link>.
          </div>
        </div>
        <AgyModelField value={f.agy} onChange={(agy) => setF((x) => ({ ...x, agy }))} />
        <div className="field">
          <label htmlFor="mc-speed">Làm chậm khi tách lời</label>
          <select id="mc-speed" className="select" value={f.speed} onChange={set("speed")}>
            <Options list={[["0.5", "0.5x — thoại nhanh, nói dồn dập"], ["0.65", "0.65x"], ["0.8", "0.8x"], ["1", "1.0x — không làm chậm, nhanh gấp đôi"]]} />
          </select>
          <div className="help">Chỉ dùng cho Whisper. Video xuất ra luôn ở tốc độ gốc.</div>
        </div>
        <OriginalAudioSlider
          id="mc-bg"
          label="Âm thanh gốc làm nền"
          valuePct={Math.round(Number(f.bg || 0) * 100)}
          onChangePct={(pct) => setF((x) => ({ ...x, bg: String(Number((pct / 100).toFixed(2))) }))}
        />
      </div>
      {/* Một khung hình xem trước duy nhất cho cả vùng logo, vùng che và phụ đề Việt */}
      {encode && (
        <div className="modal-frame">
          <FrameStage
            rel={v.rel_path}
            burn={f.sub}
            style={f.sub ? subStyle : null}
            delogo={delogo}
            subcover={subcover}
            target={activeTarget(target, delogo, subcover)}
            onTarget={setTarget}
            onRegion={(t, val) => (t === "logo" ? setDelogo(val) : setSubcover(val))}
          />
        </div>
      )}
      <LogoToggle label="Xóa logo khi xuất" value={delogo} saved={prev.delogo} onChange={setDelogo} onPick={() => setTarget("logo")} />
      <SubtitleStudio
        burn={f.sub}
        onBurn={(sub) => setF((x) => ({ ...x, sub }))}
        subcover={subcover}
        onSubcover={setSubcover}
        onPick={() => setTarget("sub")}
        style={subStyle}
        onStyle={setSubStyle}
      />
      {dur > 600 && (
        <Callout tone="info" icon="clock">
          Video dài <b>{fmtHours(dur)}</b> — ước tính xử lý khoảng <b>{fmtHours(dur * factor)}</b> (tùy máy và mạng). Tiến độ được lưu liên tục: dừng, tắt máy
          hay mất mạng đều <b>chạy tiếp được</b> từ chỗ đang dở.
        </Callout>
      )}
      {lowDisk ? (
        <Callout tone="danger" icon="disk">
          Cần khoảng <b>{needGb.toFixed(1)} GB</b> trống nhưng ổ cứng chỉ còn <b>{system.free_gb} GB</b>. Hãy xóa bớt video cũ
          {encode ? " hoặc tắt in phụ đề / xóa logo" : ""}.
        </Callout>
      ) : null}
      <div className="modal-foot">
        <button className="btn btn-light" type="button" onClick={onClose}>
          Hủy
        </button>
        <button className="btn btn-primary" type="button" disabled={waiting} onClick={run}>
          <Icon name="mic" size={16} /> {resumable ? "Tiếp tục lồng tiếng" : "Bắt đầu lồng tiếng"}
        </button>
      </div>
    </Modal>
  );
}
