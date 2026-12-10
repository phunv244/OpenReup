# OpenReup — Code Mode SDK, Skill, Rule & Tool Reference

Tài liệu chuẩn hóa toàn bộ **Skill / Rule / Tool** và **Code Mode SDK** cho hệ thống `OpenReup` tích hợp module **Threads** (**VideoThreads** + **ReupThreads**) theo **Phương án A (Gate 3)**.

---

## 1. Kiến trúc & Quy tắc vận hành (Rules)

| Thành phần | Đường dẫn | Quy tắc bắt buộc |
|---|---|---|
| Subpackage cô lập | `packages/threads/` (`@openreup/threads`) | Cô lập Remotion 4.0.547 + React 18 khỏi Next.js 16 + React 19; mọi đường dẫn đều resolve động qua `src/paths.ts` (0 path hardcode). |
| Lõi dựng cảnh (gói thứ hai) | `packages/politics-daily/` | Lõi `openreup.scenes/1` (Remotion **4.0.484**, khác `packages/threads` 4.0.547; không trộn hai gói). Ranh giới import: lõi `src/video/`, `src/media/`, `render/`, `tts.mjs` không import `adapter/`, `script/`, `news/`, `script-video/` (test `video-scenes.test.mjs`). `script_to_video` đi qua hàng đợi chung `spawnTask`, chạy tuần tự với dub/threads; server chỉ ghi `input.json` rồi gọi CLI, không import gói này. |
| Backend Plugin | `server/modules/threads/` | Đủ 5 file (`index.mjs`, `routes.mjs`, `service.mjs`, `repo.mjs`, `functions.mjs`), đăng ký vào `server/app.mjs` và `server/routes/functions.mjs`. |
| Cơ sở dữ liệu | `data/openreup.db` (`node:sqlite` WAL) | Bảng `threads_jobs` dùng chung kết nối SQLite WAL với `OpenReup`. |
| Hàng đợi GPU | `server/lib/tasks.mjs` (`spawnTask`) | **1 GPU Queue duy nhất** toàn hệ thống; bỏ hoàn toàn sidecar `:23334`. |
| Thư mục xuất | `downloads/threads/` | Mọi video xuất từ `VideoThreads` và `ReupThreads` lưu tại đây, phát `SAVED_FILE:::downloads/threads/<file>.mp4`. |
| Remotion Studio | Cổng `:3001` | `npm --prefix packages/threads run preview` (tránh xung đột Next.js `:3000` và Fastify `:3456`). |
| Giới hạn thời lượng | Mặc định `<= 180s` | Video vượt giới hạn trả `ERR_VIDEO_TOO_LONG`. |
| Chuẩn âm thanh | `48 kHz` Stereo PCM, `-14 LUFS` | Áp dụng `loudnorm=I=-14:TP=-1.0:LRA=11` ở bước master. |

### Quy tắc DSP âm thanh gốc (`originalAudioVolumePct`: `0–200`)
- Giá trị hợp lệ: số hữu hạn trong đoạn `[0, 200]`. Ngoài biên trả **`ERR_VALIDATION_FAILED`**.
- **`0`**: Tắt hoàn toàn track âm thanh gốc (chỉ giữ giọng lồng tiếng).
- **`1–100`**: Giảm tỷ lệ tuyến tính (`volume = pct / 100`) + `sidechaincompress` ducking theo track giọng đọc.
- **`101–200`**: Khuếch đại (`volume = pct / 100`) + **`alimiter=limit=0.891:attack=5:release=50:level=disabled`** + `sidechaincompress` ducking, giữ chuẩn đầu ra `-14 LUFS`.
- **4 Preset chuẩn trên Web UI (`step=5`):** `0%` Tắt · `20%` Nền nhẹ · `100%` Gốc · `150%` Kích lớn (khi `> 100%` hiện cảnh báo `var(--amber)` & badge `Khuếch đại · Có limiter`).

---

## 2. Giao thức CLI Worker (`packages/threads/dist/cli.js`)

Server gọi worker bằng `node packages/threads/dist/cli.js <command> [flags]` thông qua `spawnTask`:
- `video-threads`: Chạy pipeline VideoThreads (chữ/ảnh → MP4 1080×1920 @ 60fps). Cờ chọn bình luận/độ dài: `--max-comments <1–15>`, `--min-duration-sec <10–90>`, `--max-duration-sec <10–90>` (`min ≤ max`). Lưu ý: `--max-duration-sec` của `video-threads` là độ dài video mục tiêu, khác nghĩa với cờ cùng tên của `reup-threads` (giới hạn thời lượng video nguồn).
- `reup-threads`: Chạy pipeline ReupThreads 6 bước tuần tự (`INGEST -> PROBE -> TRANSCRIBE -> ADAPT_SCRIPT -> DUB_AND_MASTER -> RENDER_EXPORT`).
- `scrape`: Cào bài viết Threads 2 tầng.
- `extract-video`: Trích xuất và tải video từ bài viết Threads. Có cờ `--max-duration-sec` riêng (giới hạn thời lượng video nguồn, mặc định `180`).
- `probe-nvenc`: Kiểm tra nhanh 0.2s `h264_nvenc` (fallback `libx264`).

Chuẩn stdout:
- Tiến độ: `@@PROGRESS {"pct":<0-100>,"label":"<mô tả>","eta":null,"stage":<0-6>}`
- File xuất: `SAVED_FILE:::downloads/threads/<filename>.mp4`
- Kết quả JSON: `@@RESULT {"ok":true,"data":{...}}`

### CLI `script-video` (`packages/politics-daily/src/script-video/cli.mjs`)

`node packages/politics-daily/src/script-video/cli.mjs <input.json> [outRoot=downloads] [allowedDir...]` (server gọi qua `spawnTask("script_to_video", …)`).
- Đầu vào `input.json`: `{ doc | doc_path, aspect?, voice?, rate?, pacing?{min_sec,max_sec}, concurrency?, job_id? }` (xem §3).
- Stdout: `@@PROGRESS {pct,label,eta,stage}`, `SAVED_FILE:::downloads/<kind>/<ngày>-<job_id>/video.mp4`, dòng cuối `@@RESULT {mp4,out_dir,duration_sec,width,height,credits,warnings,timings,mem,build_report}`.
- Lỗi: in `@@ERROR {"code","message","details"}` ra stderr, thoát mã `1` (thiếu tham số: `2`). Mã: `E_ARG`, `E_DOC`, `E_SOURCE_BLOCKED`, `E_CREDIT_MISSING`, `E_MEDIA`, `E_FILE`, `E_PLAN`, `E_MAP`, `E_RANGE`, `E_RUN`, `E_MAP_TITLE_LONG`, `E_MAP_TITLE_GAP`, `E_GEO_SHA`, `E_GEO_VNM`, `E_GEO_PATH`, `E_VOICE_NOT_FOUND`, `E_TTS_ENGINE`, `E_TTS_OFFLINE`, `E_TTS_EMPTY`, `E_TTS_RUN`. Mã lỗi hệ thống (ENOENT, EACCES, ERR_*…) được gói thành `E_RUN`, mã gốc nằm ở `details[0].original_code`.
  - Giọng VieNeu: `E_VOICE_NOT_FOUND` (preset không có, hoặc clone thiếu `data/voices/<slug>.wav`; kiểm trước media/TTS, không thay giọng), `E_TTS_ENGINE` (thiếu gói/không nạp được model), `E_TTS_OFFLINE` (chưa có model trong cache; chạy một lần với `REUP_HF_ONLINE=1`), `E_TTS_EMPTY` (một câu không ra tiếng, thông báo có id câu `<scene>#<i>`), `E_TTS_RUN` (lỗi khác khi đọc).
  - `E_MEDIA`: tải/kiểm tư liệu lỗi; `details[].code` ∈ {`E_DOWNLOAD`, `E_ASSET`, `E_LICENSE`}.
  - `E_PLAN`: lớp phủ không vừa khung. Kiểm sớm bằng bản probe (câu tách như lời đọc, thời lượng chia đều) trước khi tải media và chạy TTS, và kiểm lại khi dựng. Mã chiều rộng nằm trong `details[].code` ∈ {`E_CAPTION_LONG`, `E_CREDIT_LONG`, `E_SUBTITLE_LONG`, `E_TITLE_LONG`, `E_MAP_COVER`}.
  - `E_MAP`: toạ độ `map.spec` sai, báo sớm trước khi tải media và chạy TTS (`details[]` có `{code:"E_MAP", scene_id, at, message}`): `lon`/`lat` không phải số hữu hạn hoặc ngoài [-180,180]/[-90,90] (điểm và tuyến), `bbox` không đủ 4 số hoặc đảo ngược/rỗng (cần W<E, S<N; bbox vắt kinh tuyến 180° chưa hỗ trợ). Cũng ra khi bước vẽ bản đồ lỗi mà không có mã riêng. `E_RANGE`: `range` dựng không hợp lệ hoặc không có cảnh nào. `E_RUN`: lỗi không có mã hoặc mã hệ thống (CLI gói lại, giữ mã gốc trong `details[0].original_code`). `E_GEO_VNM`: cảnh có Biển Đông nhưng thiếu bộ dữ liệu `ne_10m_admin_0_countries_vnm`. `E_GEO_PATH`: `geoVnmDir` chưa cấu hình hoặc không đọc được tệp trong đó. `E_ARG` cũng báo thư mục ra `downloads/<kind>/<ngày>-<job_id>/` đã tồn tại (kiểm trước TTS), `rate` ngoài −50%…+100%, và `doc_path` (sau realpath) nằm ngoài thư mục cho phép.
- Tạm: `<outRoot>/_s2v/<job_id>/` (xoá khi xong); cache dùng chung `<outRoot>/_s2v/cache/` (ảnh đã tải; `tts/` cho lời đọc).

---

## 3. MCP & REST Function Calling (`/api/functions` + `mcp-server.mjs`)

4 tool mới của module `threads` (tự động lộ qua `GET /api/functions` và `node mcp-server.mjs`):

| Tên tool | Route nội bộ | Chạy nền | Mô tả |
|---|---|---|---|
| `threads_video_pipeline` | `POST /api/threads/video` | Có (`spawnTask`) | Tạo video dọc 9:16 60fps từ bài chữ/ảnh Threads (VideoThreads + Remotion). Tham số: `max_comments` `1–15` (mặc định `10`), `min_duration_sec` (mặc định `30`) và `max_duration_sec` (mặc định `45`), số nguyên, `10 ≤ min ≤ max ≤ 90`. Chọn bình luận theo thời lượng TTS thật; không kéo dài bằng khoảng lặng, đọc lặp hay làm chậm giọng. Bài thiếu bình luận thì video ngắn hơn `min` kèm cảnh báo. Kết quả (`get_call`) có `comments` `{requested, scraped, used, usedIds, targetMinSec, targetMaxSec, shortfallReason?, warning?}` và `duration_sec`. |
| `threads_reup_pipeline` | `POST /api/threads/reup` | Có (`spawnTask`) | Reup video Threads 6 bước, hỗ trợ `original_audio_volume_pct` `0–200`, `delogo`, `subcover`, `burn_sub`, `agy_model`. |
| `threads_scrape_post` | `POST /api/threads/scrape` | Có (`spawnTask`) | Cào bài viết Threads 2 tầng (trả `ERR_VIDEO_ONLY_POST` nếu bài chỉ có video). |
| `threads_list_jobs` | đọc `threads_jobs` | Không (`nolog`) | Liệt kê lịch sử job Threads từ `data/openreup.db`. |

Module `video` (`server/modules/video/`, slot `video` trong `FUNCTIONS`):

| Tên tool | Route nội bộ | Chạy nền | Mô tả |
|---|---|---|---|
| `script_to_video` | `POST /api/video/script` | Có (`spawnTask`) | Dựng video 16:9 1920×1080 (H.264 + AAC) từ cảnh `openreup.scenes/1` (`kind` history\|video). Tham số: `doc` hoặc `doc_path`, `aspect` (chỉ `16:9` ở M1), `voice` (mặc định `vi-VN-NamMinhNeural`; 3 dạng, xem "Giọng đọc và tag cảm xúc" bên dưới), `rate` (`+0%`), `pacing {min_sec,max_sec}` (mặc định `{3,20}`), `concurrency` `1–4` (mặc định `1`; dùng 2 chỉ khi RAM trống ≥ 4 GB và không có job dựng khác), `job_id`. Kết quả: `mp4`, `out_dir`, `duration_sec`, `width`, `height`, `credits[]`, `warnings[]`, `timings{tts,media,map,stage,bundle,render,mux,total}`, `voice` (giọng đã dùng), `mem{peak_tree_rss_mb,peak_tree_rss_swap_mb,swap_used_delta_mb}`, `build_report`. Ra `downloads/<kind>/<ngày>-<job_id>/` (tồn tại thì lỗi, không ghi đè). Cảnh `image`/`video` chỉ có nhãn "ẢNH TƯ LIỆU" khi khai `archival: true` (boolean, sai kiểu → `E_FIELD`); không khai thì chỉ có dòng ghi công, không nhãn (đổi hành vi: trước đây ảnh/video luôn có nhãn). Gửi `job_id` trùng với job đang chạy, đang chờ hoặc đã xong (còn `_s2v/jobs/<job_id>/input.json`): HTTP `409`, `input.json` cũ giữ nguyên; đổi `job_id` để chạy lại. `rate` trong −50%…+100%. `mem.peak_tree_rss_swap_mb` = đỉnh của tổng (VmRSS+VmSwap) từng mẫu của cả cây tiến trình (ngân sách ≤ 3 500 MB tính trên số này); `swap_used_delta_mb` = swap hệ thống dùng thêm so với lúc bắt đầu; đo hỏng (thiếu `ps`/`/proc`) thì có cảnh báo `mem_unmeasured`. Cảnh `map` khai `map.spec {title, bbox?, points[{id,label,lon,lat}], highlight?, tints?}`. |

#### Giọng đọc và tag cảm xúc (`script_to_video`)

| Dạng `voice` (tham số hoặc `doc.voice`; tham số thắng) | Engine |
|---|---|
| `xx-XX-<Tên>Neural` (mặc định `vi-VN-NamMinhNeural`) | edge-tts |
| `vieneu:<preset>` (tên hoặc bí danh preset, vd `vieneu:Hải Đăng`; xem `list_options`) | VieNeu cục bộ |
| `vieneu-clone:<slug>` (`a-z 0-9 _ -`, ≤ 40; cần `data/voices/<slug>.wav`) | VieNeu clone |

- 3 tag trong `narration`/`tts_text`: `[cười]`, `[thở dài]`, `[hắng giọng]` (nhận cả viết hoa). VieNeu đọc thành cảm xúc (VieNeu còn ghi tính năng này là thử nghiệm); edge-tts không nhận tag nên tag bị bỏ khỏi lời đọc; phụ đề không bao giờ hiện tag.
- Tag đứng một mình giữa hai câu được nối vào câu trước (đầu cảnh: câu sau). Cảnh chỉ có tag, không có chữ → `E_DOC`.
- `rate` với VieNeu áp bằng `atempo` (0,5–2,0). Cache lời đọc: `sha1("<voice>|<rate>|<lời gửi TTS>")` trong `_s2v/cache/tts`. Thay tệp mẫu clone mà giữ tên thì câu đã cache vẫn là giọng cũ.
- VieNeu chạy ở tiến trình Python riêng (`REUP_PYTHON`, mặc định `.venv/bin/python`), thoát trước bước Remotion nên model được nhả. Đủ cache thì không nạp model.

---

## 4. Code Mode SDK (`packages/threads/src/code-mode/`)

Mọi hàm đều trả về `CodeModeResult<T>` (`{ ok, success, data | error, meta: { traceId, durationMs, warnings } }`).

### 4.1. 16 hàm VideoThreads (khớp 100% export thực tế tại `packages/threads/dist/code-mode/index.js`)
1. `initLocalDatabase` (`core.ts`)
2. `listAvailableVoices` (`core.ts`)
3. `parseAndValidateThreadsUrl` (`scraper.ts`)
4. `scrapeThreadsPost` (`scraper.ts`) — trả `ERR_VIDEO_ONLY_POST` cho bài chỉ chứa video.
5. `prefetchAndOptimizeImages` (`scraper.ts`)
6. `normalizeVietnameseTtsText` (`director.ts`)
7. `directVideoScript` (`director.ts`) — không có bước scoring. `maxComments` `0–15` (mặc định `10`); `minDurationSec`/`maxDurationSec` tùy chọn (nguyên `10–90`), phải truyền cả hai hoặc bỏ cả hai (một mình → `ERR_VALIDATION_FAILED`); khi có đủ cả hai mới truyền `targetDuration` để chọn bình luận theo ước lượng thời lượng.
8. `synthesizeVoiceSegments` (`audio.ts`)
9. `extractAndProbeMedia` (`audio.ts`)
10. `mixMasterAudio` (`audio.ts`)
11. `buildVideoCompositionProps` (`remotion.ts`)
12. `validateCompositionProps` (`remotion.ts`)
13. `renderPreviewStill` (`remotion.ts`)
14. `renderThreadsVideo` (`remotion.ts`)
15. `openVideoPreview` (`remotion.ts`)
16. `runThreadsVideoPipeline` (`pipeline.ts`) — trả `ERR_VIDEO_ONLY_POST` cho bài chỉ chứa video.
    - Đầu vào: `maxComments` `1–15` (bỏ trống = `10`); `minDurationSec` (mặc định `30`), `maxDurationSec` (mặc định `45`), nguyên `10–90`, `min ≤ max`; chỉ truyền một trong hai hoặc `min > max` trả `ERR_VALIDATION_FAILED`.
    - Hai pha: ước lượng ở director, chốt bằng TTS thật (lặp thêm bình luận, mỗi vòng chỉ synth phần thêm, không bị chặn bởi số vòng khi còn chỗ; vượt `max` thì bỏ bình luận cuối). Cấm kéo dài bằng khoảng lặng/`apad`, đọc lặp, làm chậm giọng.
    - Đầu ra thêm `data.durationSec` và `data.comments`: `{requested, scraped, used, usedIds, targetMinSec, targetMaxSec, shortfallReason?, warning?}`. `warning` có khi `durationSec < minDurationSec`.
    - Lấp bình luận: thêm bình luận theo thứ tự xếp hạng; bình luận nào làm vượt `maxDurationSec` (theo ước lượng) thì bị bỏ qua và thử bình luận xếp sau; dừng khi hết bình luận hoặc đạt `maxComments`. Nếu TTS thật làm tổng vượt `max`, bỏ bình luận cuối cho tới khi ≤ `max`. `minDurationSec` chỉ là sàn, không phải điểm dừng. `shortfallReason` chỉ xuất hiện khi số bình luận dùng < `maxComments`, gán theo thứ tự ưu tiên: (1) còn bình luận hợp lệ chưa dùng (hoặc phải bỏ bớt vì vượt `max`) → `MAX_DURATION_REACHED`; (2) hết bình luận hợp lệ và số cào được < số yêu cầu → `NOT_ENOUGH_SCRAPED`; (3) còn lại (hết bình luận do bị lọc chính sách) → `POLICY_FILTERED`. `warning` riêng khi video ngắn hơn `minDurationSec`.
    - Bộ cào chỉ giữ bình luận cấp 1 của bài gốc (`is_reply` + khớp `reply_to_post_id`/`reply_to_author`), sắp theo lượt thích, lưu tối đa 20 (`MAX_STORED_REPLIES`). Tầng 2 (Playwright) chạy khi tầng 1 có ít hơn `min(direct_reply_count, maxComments)` bình luận hoặc HTML không có Relay JSON; ngưỡng `maxComments` chỉ áp dụng cho pipeline video. Không cuộn, không đăng nhập.

*(Ngoài ra `types.ts` export 2 helper bao bọc: `runCodeMode`, `toCodeModeError`.)*

### 4.2. 4 hàm ReupThreads mới (`code-mode/reup.ts`)
1. **`extractThreadsVideo(options)`** — Cào 2 tầng, chọn `video_versions` độ phân giải cao nhất, tải MP4 và kiểm tra giới hạn thời lượng (`<= 180s`).
2. **`runReupThreadsPipeline(options)`** — Chạy 6 bước tuần tự có checkpoint (`checkpoint.json` + `adapt_script.json`):
   `INGEST -> PROBE -> TRANSCRIBE -> ADAPT_SCRIPT -> DUB_AND_MASTER -> RENDER_EXPORT`
   - Hỗ trợ `originalAudioVolumePct` (`0–200`, ngoài biên `ERR_VALIDATION_FAILED`), `delogo`, `subcover`, burn phụ đề từ `data/fonts/`, `probeNvenc` fallback `libx264`.
3. **`probeReupNvenc(options?)`** — Kiểm tra thực tế 0.2s `h264_nvenc`, trả `{ available, encoder, reason }`.
4. **`buildOriginalAudioDspFilter({ originalAudioVolumePct })`** — Kiểm chứng và sinh chuỗi filter FFmpeg (`volume` + `alimiter` khi `>100%`).

### 4.3. Lõi cảnh `openreup.scenes/1` (`packages/politics-daily/src/`, hàm JS `.mjs`, không nằm trong `packages/threads/dist/code-mode`)

| Hàm | Vị trí | Ghi chú |
|---|---|---|
| `scriptToVideo(raw, {outRoot, allowedDirs, edgeBin, geoVnmDir, keepWork, deps})` | `script-video/run.mjs` | Chuẩn hoá → kiểm sớm (nguồn/credit) → media → TTS + master → `renderScenesVideo`. Ném `ScriptVideoError(code)`. |
| `normalizeInput`, `prepareMedia`, `normalizeClip`, `narrateScenes`, `splitSentences` | `script-video/{input,media,narrate}.mjs` | `normalizeClip`: clip không phải `.mp4` (vd `.webm`) → mp4 qua `prepareBroll`, cache theo mtime, lỗi → `E_FILE` kèm `visual_ref`. |
| `planSceneOverlays(doc, {width:1920,height:1080})` | `video/overlay-generic.mjs` | Lớp phủ cho `history\|video`: phụ đề theo câu, chú thích `caption`, dòng ghi công + nhãn luôn hiện trên cảnh ảnh/clip; cảnh map chỉ phụ đề, giữ `MAP_SAFE` trống. |
| `genericLayer`, `textCardLayer` | `media/cards.mjs` | Lớp SVG chung cho cảnh ảnh/clip/map và thẻ chữ. |
| `renderScenesVideo(..., {validateOpts, planner})` | `video/render.mjs` | Tham số mới, mặc định giữ hành vi cũ (nhịp 5–8 s, `planOverlays`). |
| `sampleTreeMem(ms)` | `video/render.mjs` | Lấy mẫu cả cây tiến trình; mỗi mẫu cộng VmRSS + VmSwap rồi lấy đỉnh. `stop()` (gọi lại được) trả `{rssMB, swapMB, rssSwapMB, swapDeltaMB, samples, warning}`; `warning` ≠ null khi đo hỏng. `sampleTreeRss` giữ nguyên chữ ký. `renderScenesVideo` nhận `memSampler` để dùng chung một sampler. |

### Module `canvas` (`server/modules/canvas/`, REST `/api/canvas/*`, UI `/canvas/`)

Workflow Kịch bản → Đọc lời → Ảnh/nguồn → Dựng video M1 → Xuất MP4 theo từng dự án (`data/projects/<slug>-<thời gian>/`). Không thêm hàm `/api/functions` hay MCP, không đổi CLI `script-video`; tài liệu chạy thử: `docs/canvas-mvp.md`.
- Node = 1 file `nodes/<id>.mjs` (`script`, `tts`, `assets`, `render`, `export`; `disabled.mjs` cho muse/gemini/login/publish/paid: chạy trả `400 E_NODE_DISABLED`). JSON Juno: `image.is_archival: true` → `archival: true` của cảnh; `date` của JSON vẫn vào doc M1 (thư mục ra `<date>-<job>`, job id mới mỗi lần chạy); `source.json` lưu bản đã chuẩn hoá (chỉ trường adapter dùng); nạp JSON kiểm sớm tổng ≤ 200 000 ký tự đếm trên nội dung `input/script.txt` sẽ ghi (`# <title>` + các `narration` đã trim; `E_SCRIPT_LONG` 400), `image.file_url` thuộc host wikimedia cho phép (`E_JUNO_FIELD`), body > 1 MB → `E_JUNO_BIG` 413, JSON hỏng → `E_JUNO_JSON` kèm dòng/cột (tệp trống: "Tệp JSON trống…", cùng câu với giao diện); tác giả > 200 ký tự bị cắt sơ bộ. `pipeline/canvas_tts.py` mặc định chạy offline (`HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`; lần đầu tải model bằng `REUP_HF_ONLINE=1`); chỉ thiếu cache model → `E_TTS_OFFLINE`, lỗi nạp model khác → `E_TTS_ENGINE` kèm nội dung. `prepareMedia`/`resolve` nhận `deps.fetchImpl`/`resizeImpl`; ảnh tải một lần vào cache, dựng lại offline được. Phụ đề: `chunkSubtitlePhrases` ngắt theo cụm nghĩa (`chunkSubtitle` của D9 giữ nguyên). `tts` và `render` đi qua `spawnTask` (loại `canvas_tts`, `script_to_video`), tuần tự với mọi job khác.
- Worker mới `pipeline/canvas_tts.py <sentences.json> <cache_dir> <voice> [rate] [key_voice]`: VieNeu cục bộ → wav 48 kHz mono vào `<outRoot>/_s2v/cache/tts/<sha1(key_voice|rate|câu)[:16]>.wav`; M1 gặp cache thì không gọi edge-tts. `key_voice` = `vi-VN-HoaiMyNeural` (M1 chỉ nhận tên giọng edge). Bộ tách câu `doc-builder.splitSentences` phải bằng `script-video/narrate.mjs` (có test).
- Hành vi đổi (báo team): `PUT .../script` khi đang chạy → `409 E_BUSY`; `POST .../run` thiếu ảnh → `400 E_NO_IMAGES` ngay ở Start; `POST .../assets` kiểm magic bytes (route có `bodyLimit` 12 MB để trả `E_IMAGE_BIG`), `file/*` gửi `X-Content-Type-Options: nosniff`; `GET /projects` và khởi động chuẩn hoá run `running` sót thành `E_INTERRUPTED`; `create(sample)` lỗi thì xoá dự án dở; lỗi lạ → `500 E_INTERNAL` chung.
- Nạp kịch bản JSON của Juno: `juno-import.mjs` (`fromJunoScript(json) → {doc, sentences}`, hàm thuần; id `s01…`, `type:"image"`, `duration_sec` → `meta.juno_duration_sec`, tác giả bỏ phần ngoặc đơn trên hình, tên đầy đủ ở `meta.author_full`). `POST /api/canvas/projects/import` `{json, name?}` **tạo dự án MỚI** (không ghi đè dự án đang mở; route cũ `/projects/:id/import` đã bỏ → 404) rồi ghi `input/source.json`, trả view + `warnings[]` và `source_images` (số cảnh ảnh theo link); có `source.json` thì node `script` lấy câu từ `scenes[].narration`, node `assets` ghi `doc.json` từ ảnh URL + credit thật, node `render` truyền `pacing {min_sec:3,max_sec:45}`; `PUT .../script` → `409 E_SOURCE_LOCKED`; `GET /projects/:id` thêm `source: boolean`. UI: nút **Nạp JSON** (`ui/juno-import.js`). Kiểm đầu vào ngay lúc nạp theo đúng quy tắc bước dựng, gom TẤT CẢ cảnh lỗi vào `E_JUNO_FIELD.details` (tối đa 200): tiêu đề cảnh ≤ `CAPTION_MAX` (40 ký tự, `video/scene-schema.mjs`) và bề rộng chú thích (`E_CAPTION_LONG`), dòng ghi công ≤ 1728 px (`genericLayer`/`creditTextOf` của `politics-daily`, không quy tắc thứ hai); ghi công quá rộng thì tự rút gọn tác giả bằng "…" kèm `warnings`. Giới hạn độ dài chuỗi (`JUNO_LIMITS`, kiểm trước mọi bước tốn thời gian, vượt thì `E_JUNO_FIELD`): `title` 200, các trường ảnh (`file_url`, `page_url`, `license`, `license_url`, `author`) và `on_screen_text` 500, `narration` 5000 ký tự. Quá 40 cảnh → `E_SCRIPT_LONG` ngay, trước mọi lỗi trường. `shortAuthor` duyệt tuyến tính (không regex lùi). Ngoại lệ ranh giới: `juno-import.mjs` import `script-video/{timing,input}.mjs`, `media/cards.mjs`, `media/text-metrics.mjs`, `video/overlay-generic.mjs`, `video/scene-schema.mjs` (module thuần, không Remotion); server vẫn không import Remotion.
- **Nhịp, nghỉ, mờ cuối, phụ đề, lời đọc (v2.2, nhánh `fix/canvas-news-v22`)** — mọi trường mới đều tuỳ chọn; JSON/doc cũ (v2.1) không có chúng chạy như trước (lõi mặc định = tắt hết). Hàm thuần ở `packages/politics-daily/src/script-video/timing.mjs` (`resolveTiming`, `targetOf`, `planSceneTiming`, `applyPronunciations`, `rateFactor`, `checkRate`, `RATE_LIMIT`; test `test/timing.test.mjs`). `rateFactor` chỉ để tham chiếu/test: logic tempo thật nằm ở `pipeline/canvas_tts.py` (cùng công thức `1 + N/100`, kẹp 0,5–2,0). Trường:
  - `timing` (gốc JSON/doc, đối tượng): `duration_mode` `"natural"|"script"` (mặc định lõi `natural`; nạp Juno `script` = `duration_sec` của cảnh là độ dài tối thiểu, lời đọc dài hơn thì không cắt), `scene_gap_sec` (nghỉ im lặng cuối cảnh; lõi 0, Juno 0.8), `sentence_gap_sec` (nghỉ giữa câu; 0 / 0.2), `max_sentence_gap_sec` (trần khi chia thời lượng dư; 0 / 0.8, phần dư còn lại thành đuôi im lặng), `fade_in_sec` (0 / 0.4), `fade_out_sec` (0 / 1; cảnh cuối luôn có đuôi ≥ giá trị này), `subtitle_min_sec` (khối phụ đề ngắn hơn bị gộp vào khối kề nếu vừa một dòng; 0 / 1). Số trong 0…(3–5), sai → `E_DOC`/`E_JUNO_FIELD`. Riêng JSON Juno: `timing.speech_rate` (`"-10%"`, **±50%** kiểm bằng `checkRate`, dùng chung với `PUT …/settings`; mặc định `-10%`) → `settings.rate` của dự án canvas (cũng đặt qua `PUT /api/canvas/projects/:id/settings {rate}`, sai → `400 E_RATE`).
  - `scenes[].tts_text` (chuỗi, tuỳ chọn): lời đọc thay `narration`, **phải cùng số câu** với `narration` (mỗi câu đọc ứng một khối phụ đề); phụ đề vẫn hiện `narration`.
  - `pronunciations` (gốc, `{ "Ukrenergo": "U-cren-ner-gô" }`): thay từ khi đọc (khớp nguyên từ, không phân biệt hoa/thường), không đổi phụ đề; cách đọc không được chứa `. ! ? …` (làm đổi số câu → lỗi).
  - Juno `scenes[].image.label` (≤ 30 ký tự, tự viết hoa) → nhãn trên ảnh; không có thì suy từ tiền tố `visual_note` ("Ảnh sự kiện…" → ẢNH SỰ KIỆN), không có nữa → ẢNH TƯ LIỆU. `image.credit_text` → dòng ghi công thay mặc định; không có thì lấy từ `visual_note` đoạn "Ghi trên màn hình: Nguồn: X." ghép "· giấy phép". `scenes[].duration_sec` → `meta.target_sec`.
  - Lõi: `narrate.mjs` tính `planSceneTiming` mỗi cảnh (khoảng nghỉ vào `meta.segments[].gap`, đuôi vào `meta.pad_sec`), `audio.mjs buildSceneMaster` nhận `scenes[].gaps_sec[]` (nghỉ sau từng clip), `renderScenesVideo(..., {fade:{inSec,outSec}})` → `plan.fade` (khung) cho lớp đen trong `remotion/NewsLong.jsx` + `afade` lúc ghép (mặc định không đặt → lệnh ghép cũ). Phụ đề: `subtitle-phrase.mjs` thêm luật không ngắt giữa số/đơn vị/cụm ("lý do", "giấu tên", "ba tiếng", "của Nvidia") và phạt khối 1 từ; `overlay-plan.mjs mergeShortCues/sceneCues`; phụ đề cảnh Juno dùng nền đậm hơn (alpha 0,90) + viền đen chữ (`cards.mjs subtitle {strong}`), dấu `;` cuối khối hiển thị thành `,`.
  - `JUNO_PACING.max_sec` 30 → 45; `scenes[].duration_sec` phải 0…45 khi nạp Juno (`E_JUNO_FIELD`), và `script_to_video` báo `E_PACING` ngay ở kiểm sớm nếu độ dài đích (`duration_sec`/`meta.target_sec`) vượt `pacing.max_sec`, trước TTS. `timing` phải là đối tượng; `pronunciations` tối đa 100 khoá, khoá ≤ 60, cách đọc ≤ 120 ký tự (`JUNO_LIMITS`). Đây là thay đổi hành vi hiển thị so với v2.1: khoảng nghỉ cảnh 0,8 s, mờ cuối 1 s, tiếng chậm 10 %, tổng độ dài ≈ `Σ duration_sec`.
  - **Vòng v2.2-bis (thay đổi so với đoạn trên)**:
    - (a) Phụ đề: `overlay-plan.mjs` export `stretchShortCues`; `sceneCues` dùng ngưỡng `subtitle_min_sec + 1/FPS` (làm tròn khung 30fps vẫn ≥ ngưỡng), gộp rồi kéo giãn khối ngắn vào khoảng trống; hết chỗ thì giữ ngắn và `overlay-generic.mjs` trả `warnings[{code:"subtitle_short",scene,reason}]` qua hàm thuần `subtitleShortMessage` (chỉ báo khi số khung thật < ngưỡng; câu chữ nêu khung và giây thật nên không tự mâu thuẫn), `render.mjs` đưa vào `warnings` báo cáo. Giữ 0 ngắt giữa từ, 0 khối 1 từ, 0 khối kết thúc bằng "của".
    - (b) Đuôi im lặng: hàm thuần `fitSceneSpeech` (export từ `script-video/timing.mjs`; test `test/v22-fit.test.mjs`) chọn hệ số tempo mỗi cảnh trong [`fit_min_tempo`,`fit_max_tempo`] (giới hạn tuyệt đối so với giọng gốc, đã tính `speech_rate`; atempo 0.5–2; `rate` chậm thì tốc độ cuối không vượt 1.0) sao cho đuôi ≤ `max_tail_sec` mà KHÔNG đảo chiều `speech_rate` hợp lệ (lo ≤ 1 ≤ hi: rate ngoài [fit_min,fit_max] thì phía đó giữ factor 1 và báo `clamped`), phần dư chia vào nghỉ giữa câu có trần. `narrate.mjs` export `tempoClip` (ffmpeg atempo, cache sha1 `tệp|hệ số`; hệ số lượng tử hoá 0,01 nên `clips/fit/` chỉ có tối đa vài chục tệp mỗi câu và bị xoá cùng thư mục dự án), ghi `meta.speech_fit`, trả `warnings[{code:"tail_silence"}]` khi không đạt và `warnings[{code:"duration_over"}]` khi cảnh dài hơn đích > 5 % sau khi khớp (hàm thuần `durationOver`, `DURATION_OVER_TOLERANCE` trong `timing.mjs`; cảnh báo, không lỗi cứng); `run.mjs` gộp vào `warnings` kết quả và thêm `speech_fit` (hàm `speechFitOf`: `[{scene_id,factor,tempo,reason,clamped,pad_sec}]`) vào kết quả/`build-report.json` (`s2v.speech_fit`). Chỉ áp ở `duration_mode:"script"`; cảnh cuối (có fade) chỉ được miễn cảnh báo `tail_silence`, vẫn được tăng tốc khi lời dài hơn đích. Ghi tệp cache bằng tệp tạm + rename nguyên tử. Khoá mới trong `timing`: `fit_speech` (lõi false, Juno true), `fit_min_tempo` 0.75 (atempo bị áp hai lần — `canvas_tts.py` theo `rate`, rồi `tempoClip` — nên sàn tổng −25% thay vì −35% để bớt méo), `fit_max_tempo` 1.15, `max_tail_sec` 1.2 (có trong `TIMING_DEFAULTS` và `JUNO_TIMING`).
    - (c) `credits.json`: mỗi ảnh có `label` = nhãn trên màn hình (`media.mjs` export `onScreenCredit`, dùng cho cả hai đường ghi credits; `labelOf` ở `overlay-generic.mjs` ưu tiên `credit.label`, rồi `archival` → ẢNH TƯ LIỆU).
    - Alias Juno v2.2 ↔ PR #18: `juno-import.mjs` export `canonicalJuno` (hàm thuần) và `KIND_LABEL`; `fromJunoScript`/`normalizeJuno` chạy nó trước. `kind` event/archive → `label` (`ẢNH SỰ KIỆN`/`ẢNH TƯ LIỆU`, + `is_archival` nếu chưa khai); `caption` → `credit_text`; `narration_tts` → `tts_text`; `pronunciation_guide [{text,say_as}]` gộp vào `pronunciations` (trùng khoá: `pronunciations` thắng; giới hạn 100/60/120 kiểm trên kết quả gộp). Ưu tiên: `label` > `kind`; `credit_text` > `caption` > `visual_note` "Ghi trên màn hình" > "Tác giả · Giấy phép". Trường lạ bị `normalizeJuno` bỏ, không lỗi. `image.kind` ngoài event/archive → cảnh báo (chuỗi `scenes[i].image.kind: …`), không lỗi. Dòng ghi công quá rộng do `credit_text`/`caption`/`visual_note` → `E_JUNO_FIELD` nêu đúng tên trường người dùng viết (`image.caption` nếu dùng bí danh); chỉ dòng tự dựng mới rút tác giả hoặc báo `image.license`.
    - **Danh sách trường JSON cuối (tên · kiểu · mặc định · ví dụ)**: `timing.fit_speech` · boolean · true (Juno) · `false`; `timing.fit_min_tempo` · số 0.5–1 · 0.75 · `0.8`; `timing.fit_max_tempo` · số 1–1.5 · 1.15 · `1.1`; `timing.max_tail_sec` · số 0–10 · 1.2 · `1.5`; `scenes[].image.kind` · `"event"|"archive"` · — · `"event"`; `scenes[].image.caption` · chuỗi ≤500 · — · `"Nguồn: Reuters"`; `scenes[].narration_tts` · chuỗi · = narration · `"…"`; `pronunciation_guide` · `[{text,say_as}]` · — · `[{"text":"Ukrenergo","say_as":"…"}]`; credits.json `label` (mỗi mục ảnh) · chuỗi · nhãn màn hình · `"ẢNH SỰ KIỆN"`. Các trường v2.2 cũ: bảng trong `docs/canvas-mvp.md`.
- Mã lỗi thêm: `E_SCRIPT_EMPTY`, `E_SCRIPT_LONG`, `E_NO_IMAGES`, `E_NODE_DISABLED`, `E_NODE_UNKNOWN`, `E_PREREQ`, `E_RANGE`, `E_BUSY`, `E_VOICE`, `E_IMAGE_TYPE`, `E_IMAGE_EMPTY`, `E_IMAGE_BIG`, `E_INTERRUPTED`, `E_NO_VIDEO`, `E_SAMPLE`, `E_INTERNAL`, `E_JUNO_FIELD`, `E_JUNO_JSON`, `E_SOURCE_LOCKED`, `E_INPUT` (worker TTS); lỗi M1 giữ nguyên mã (`E_PLAN`, `E_MEDIA`…).

---

## 5. Lệnh kiểm thử & Build chuẩn

```bash
# 1. Subpackage packages/threads
npm --prefix packages/threads run typecheck
npm --prefix packages/threads run build
npm --prefix packages/threads test

# 2. Backend API tests (OpenReup); sửa/thêm hàm thì cập nhật snapshot: UPDATE_SNAPSHOT=1 npm run test:api
npm run test:api

# 2b. Lõi cảnh politics-daily (cần `npm ci` trong gói; Remotion 4.0.484)
npm --prefix packages/politics-daily test

# 3. Python pipeline tests
npm test

# 4. Web UI Next.js build (static export)
npm run build:web
```
