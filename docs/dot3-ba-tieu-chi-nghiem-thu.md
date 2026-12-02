# OpenReup đợt 3 — Tiêu chí nghiệm thu (Senior BA)

- Ngày: 2026-12-02 · Người lập: Senior BA · Căn cứ: `main` 59c1229, `dot3-techlead-phuong-an.md` (TL), `survey-dot3-threads-v2-function-matrix.md` (Dev)
- Chỉ đọc, không code, không commit. Tệp chưa vào git.
- Mục nào chưa chốt được ghi "chưa kiểm tra". Ngưỡng ghi "ước tính" là số TL ước theo tỉ lệ frame, chưa đo; Tester dùng ngưỡng PASS/FAIL, không dùng số ước tính.

## 0. Giá trị cần đạt và phạm vi

- Need: người dùng muốn video Threads có **nhiều bình luận hơn** trong khung **30–45 s** (không nâng trần 60 s, PM chốt 18:18).
- In-scope (a): đợt 3.1 (mật độ bình luận), 3.2 (30 fps + benchmark), 3.3 (cuộn trang cào).
- In-scope (b): dựng lại Threads Studio v2/v2.1: 3.4 BGM, 3.5 template, 3.6 preview-scrape, 3.7 kho meme/gif/sfx + reaction, 3.8 asset + giấy phép, 3.9 Director, 3.10 Web UI.
- Out-of-scope: nâng Remotion, NVENC/VAAPI, đổi kiến trúc, tăng tốc độ đọc TTS, tải asset từ Giphy/Tenor/YouTube/TikTok, đăng nhập Threads bằng tài khoản người dùng, deploy.
- Lưu ý dữ liệu: v2/v2.1 mất mã → là **viết mới theo đặc tả**, không tiêu chí nào đòi "giống hệt bản cũ". Chuẩn so sánh là bảng Dev §2–§3 + Phụ lục A–E.

## 1. Quy tắc chung (áp cho mọi đợt)

| # | Tiêu chí | Cách đo | PASS khi |
|---|---|---|---|
| G-01 | Mỗi đợt có nhánh riêng, đã push GitHub `phunv244/OpenReup` | `git ls-remote origin <nhánh>` | SHA remote = SHA Review/Tester đã kết luận. Chỉ nằm máy local = FAIL |
| G-02 | Một commit kết luận cho Review + Tester + CI (nếu có) | So SHA trong 3 báo cáo | Cùng SHA. Code đổi sau đó thì làm lại Review + Tester |
| G-03 | Không sửa tham số API/Code Mode mà thiếu thông báo | `CODE_MODE.md` + báo Boss | Mỗi thay đổi hàm/tham số có dòng trong CODE_MODE.md, PM xác nhận đã báo Boss |
| G-04 | Tương thích ngược | Gọi `threads_video_pipeline`, `threads_reup_pipeline`, `threads_scrape_post`, `threads_list_jobs` với tham số cũ | Kết quả như trước đợt; tham số mới đều tùy chọn |
| G-05 | Test không thụt lùi | `npm test` (threads + API), `npm run build:web` | Số test ≥ mốc main khi bắt đầu đợt (chưa kiểm tra: chưa chạy trên main); 0 FAIL; build web PASS |
| G-06 | Không phá cây bundle Remotion | Test bundle tĩnh | 0 import `node:*`, `paths.js`, `catalog.js` trong cây browser Remotion |
| G-07 | Mỗi đợt có test case do Tester soạn từ tệp này trước khi Review duyệt | Tệp test case | Mỗi mã tiêu chí có ≥1 test case ánh xạ |

## 2. Yêu cầu (a): nhiều bình luận hơn, video 30–45 s

### 2.1 Định nghĩa đo
- "Số bình luận dùng" = `comments.used` trong kết quả job. "Số cào được" = `comments.scraped`.
- Bộ bài kiểm: **B1** bài ≥ 30 bình luận cấp 1 thật; **B2** bài 13–20 bình luận; **B3** bài ≤ 4 bình luận; **B4** bài gốc dài (TTS gốc ≥ 20 s, như job `694b65`); **B5** bài có vài bình luận dài (≥ 9 s). URL cụ thể: chưa kiểm tra (Tester chọn, ghi lại URL + ngày cào vì dữ liệu Threads đổi).
- Baseline main (TL §0): job call_35 dùng 11/20 trong 44,87 s; call_37 dùng 7/13 trong 42,03 s. Cả hai dừng do `MAX_DURATION_REACHED`.

### 2.2 Tiêu chí đợt 3.1 — mật độ bình luận

| # | Given / When / Then | PASS khi |
|---|---|---|
| A-01 | Given B1, max_comments mặc định, When chạy pipeline, Then | `comments.used` ≥ 14 (trần mặc định 15) và `duration_sec` trong [30, 45] |
| A-02 | Given B1 như A-01 trên cùng bài đã dùng ở baseline (nếu còn truy cập), Then | `used` lớn hơn baseline ≥ 3 bình luận (11 → ≥ 14). Bài không còn truy cập → ghi "chưa kiểm tra" |
| A-03 | Given B4 (bài gốc dài), When chạy, Then | TTS bài gốc ≤ 12 s (`maxPostSec`), tối đa 2 trang; thẻ vẫn hiển thị đủ chữ; `used` ≥ 10 |
| A-04 | Given B5, When chạy, Then | Mỗi bình luận TTS ≤ 5 s (`maxCommentSec`); cắt theo dấu câu, thêm "…" cả trên thẻ lẫn TTS; bình luận vẫn > 5 s sau khi cắt thì bị bỏ, không làm hỏng job |
| A-05 | Given `max_comments` = 25, When gọi API, Then | Được chấp nhận. `max_comments` = 26 → lỗi validate rõ ràng (không crash). `max_comments` = 0 → xử lý theo hành vi main hiện tại (chưa kiểm tra giá trị hợp lệ thấp nhất) |
| A-06 | Given `max_comments` bỏ trống, Then | Mặc định = 15 (đổi từ 10). Client cũ gửi `max_comments` ≤ 15 vẫn chạy y như trước |
| A-07 | Given scraper lưu bình luận, Then | `MAX_STORED_REPLIES` = 40; schema zod chấp nhận 40, từ chối 41. Không có đường nào cắt cứng còn 20 |
| A-08 | Given B1, When lấp bình luận, Then | Thuật toán chọn theo điểm/giây trong top-N tương tác; thứ tự phát vẫn theo thứ tự hợp lý của bài (không xáo ngẫu nhiên); `usedIds` ghi đủ |
| A-09 | Given B3 (≤ 4 bình luận), Then | Video **không** độn bằng khoảng lặng/giọng chậm/đổi giọng; `duration_sec` có thể < 30; kết quả có `warning` và `shortfallReason` giải thích |
| A-10 | Given mọi bài B1–B5, Then | `duration_sec` ≤ 45,0; không bao giờ cắt ngang giữa một câu TTS; `MAX_DURATION_REACHED` chỉ báo khi thật sự chạm trần |
| A-11 | Given test đơn vị `duration-fit`, Then | Có ca: bình luận dài bị cắt, bình luận quá 5 s sau cắt bị bỏ, đủ 25, thiếu dữ liệu, trần 45 s, thứ tự điểm/giây |
| A-12 | Given tốc độ đọc TTS, Then | Tham số `rate` TTS không bị thay đổi để kéo thời lượng (so cấu hình trước/sau) |

### 2.3 Tiêu chí đợt 3.2 — hiệu năng render (CPU, máy 8 luồng/14 GB, không NVIDIA)

Thời lượng đo = **thời gian render** ghi trong `data/function_logs/call_*.log` (không gồm TTS/cào), video 44–45 s, 3 lần chạy liên tiếp, lấy **lần xấu nhất** để so ngưỡng. Ghi rõ giờ, tải máy (không chạy job khác).

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| P-01 | `fps` mặc định = 30 khi không truyền | Bắt buộc. Truyền `fps`=60 vẫn chạy được |
| P-02 | Render 45 s @30 fps, template hiện có, không GIF | **≤ 100 s PASS**; 100–131 s = PASS có ghi chú, báo PM; **> 131 s FAIL** (131 s = baseline tốt nhất của 60 fps, tức không cải thiện). TL ước 65–85 s, chưa đo |
| P-03 | Render 45 s @30 fps có 1–4 GIF reaction (sau đợt 3.7) | ≤ 100 s × 1,5 = **150 s**; > 150 s FAIL; > 4 reaction động/video bị chặn hoặc cảnh báo |
| P-04 | Tổng thời gian job (cào + TTS + render) @30 fps | ≤ **240 s** PASS; baseline 244–307 s ở 60 fps. Mốc này là ước tính BA, chưa kiểm tra tính khả thi vì TTS chiếm ~110–145 s (TL §7) |
| P-05 | Benchmark concurrency 4/6/8 và `x264Preset` | Có bảng số đo thật trong docs (3 lần/cấu hình). Chọn cấu hình nhanh nhất mà không làm TTS/FFmpeg đồng thời bị lỗi hoặc OOM; ghi lý do chọn |
| P-06 | Chất lượng đầu ra sau đổi fps/preset | `ffprobe`: 1080×1920, h264, yuv420p, 30 fps, audio −14 LUFS ±1; kích thước file tăng ≤ 20% khi dùng `veryfast` |
| P-07 | Người dùng duyệt đổi 60 → 30 fps | PM/Boss ghi lại quyết định. Chưa có = chưa merge 3.2 (mặc định TL: đổi 30 nếu không phản hồi, **chưa được người dùng xác nhận**) |

### 2.4 Tiêu chí đợt 3.3 — cuộn trang khi cào

| # | Given / When / Then | PASS khi |
|---|---|---|
| S-01 | Given B1, When tầng 2 chạy, Then | `scraped` > 20 (kỳ vọng 25–40, ước tính TL); số bình luận cấp 1 thật, không trùng id |
| S-02 | Giới hạn cuộn | ≤ 4 lần cuộn, ≤ 8 s thêm; dừng sớm khi đủ `max_comments × 1,5` |
| S-03 | Given Threads chặn/đòi đăng nhập/timeout, Then | Trả số đã cào được, không crash, có `warning`; pipeline vẫn chạy tiếp với dữ liệu đó |
| S-04 | Không đăng nhập | Không dùng cookie/tài khoản người dùng; kiểm bằng đọc code + log |
| S-05 | Bình luận lọc đúng | Không lẫn bài liên quan/related posts (giữ hành vi lọc của 953c947) |
| S-06 | Tầng 1 (SSR) | Hành vi không đổi; ca cào Tầng 1 vẫn pass |
| S-07 | Thời gian cào | Tăng ≤ 10 s so với trước (TL ước 5–10 s) |

Ghi chú: nút nghẽn có hai kiểu (Dev §1: nguồn; TL §8.1: thời lượng). Đợt 3.1 và 3.3 chỉ nghiệm thu đạt khi **cả A-01 (bài nhiều comment) lẫn S-01 (bài cần cuộn)** đạt.

## 3. Yêu cầu (b): dựng lại Threads Studio v2/v2.1

### 3.1 Hàm/tool (mỗi hàm: có trong MCP + REST + Code Mode, có test)

| # | Hàm | PASS khi |
|---|---|---|
| T-01 | `threads_preview_scrape` (REST `POST /api/threads/preview-scrape`) | Trả `rootPost` + `topReplies` đồng bộ, **không tạo job, không render**; ≤ 30 s (ngưỡng BA, chưa kiểm tra); lỗi URL sai trả lỗi validate; tái dùng cùng bộ cào đợt 3.3 |
| T-02 | `threads_list_templates` (`GET /templates`) | Trả ≥ 3 template: `pinned_grid_dark`, `bg_video_classic`, `bg_video_aesthetic`; mỗi mục có id, nhóm, mô tả, tag. Thêm `gameplay_meme_punchline` khi 3.7 xong (đóng LOW-01) |
| T-03 | `threads_list_bgm` (`GET /bgm`, stream `/assets/bgm/:id`) | Trả ≥ 5 track + `none`; mỗi mục có tên, nhóm cảm xúc, thời lượng, BPM; nghe thử được |
| T-04 | `threads_list_memes` | Trả ≥ 12 mục, phủ đủ 8 cảm xúc (flex, troll, confident, shock, funny, confused, sad, relatable); lọc theo `emotion` |
| T-05 | `threads_list_gifs` | Trả ≥ 8 mục, mỗi mục có proxy `.loop.mp4` 540×540, 24 fps, yuv420p, không âm thanh |
| T-06 | `threads_list_sfx` | Trả ≥ 15 slug: vine_boom, pop, whoosh, ding, laughter, huh_confused, gasp_shock, record_scratch, anime_wow, sad_violin, bruh, camera_shutter, boing_silly, rimshot, keyboard_click, cộng `custom_*` |
| T-07 | Snapshot `functions.json` | Module threads có đủ 10 tool (4 hiện có + 6 mới); test snapshot cập nhật |
| T-08 | Code Mode | `listThreadsTemplates`, `listThreadsBgmTracks`, list memes/gifs/sfx (`code-mode/assets.ts`) tồn tại, được ghi trong CODE_MODE.md với đủ tham số (G-03) |

### 3.2 Tham số `threads_video_pipeline` (POST /api/threads/video)

Mỗi tham số: tùy chọn, có mặc định, kiểm biên (min, max, ngoài miền → lỗi validate rõ), có trong Code Mode `runThreadsVideoPipeline`.

| # | Tham số | Miền / mặc định | Ca kiểm bắt buộc |
|---|---|---|---|
| Q-01 | `template_id` | id hợp lệ; mặc định = template hiện tại của main | id lạ → lỗi; bỏ trống → output giống trước đợt (G-04) |
| Q-02 | `bgm_id` | id hợp lệ hoặc `none` | `none` → không có nhạc nền; id lạ → lỗi; trống → hành vi theo quyết định mục 6 (chưa chốt) |
| Q-03 | `bgm_volume_pct` | 0–100; mặc định 12–15 (TL §4) hoặc 20 (Dev §D). **Chưa chốt giá trị mặc định** | 0 → tắt nhạc; 100 → hợp lệ; 101 → lỗi |
| Q-04 | `reaction_enabled`, `reaction_style` (subtle/lively/funny), `reaction_overrides` | enabled mặc định true; style mặc định `subtle` (TL §8.2) | Tắt → không overlay; override theo id bình luận có hiệu lực; id không tồn tại bị bỏ qua có warning |
| Q-05 | `sfx_volume_pct` | 0–150; > 100 bật `alimiter` | 150 không clipping; 0 tắt SFX |
| Q-06 | `background_video_id`, `overlay_opacity` (0.15–0.75, mặc định 0.40), `blur_px` (0–6, mặc định 0) | | Biên min/max; ngoài miền → lỗi |
| Q-07 | `director_mode` (llm/rule), `director_model`, `reasoning_effort` (low/medium/high) | | Xem mục 3.5 |
| Q-08 | Override theo bình luận: `memeId`, `gifId`, `sfxSlug`, `emotion`, `mediaKind` | | id lạ → lỗi hoặc bỏ qua có warning (một hành vi, ghi rõ); emotion cũ (smug, silly, shush, surprised) được chuẩn hóa sang 8 nhóm |
| Q-09 | Kết quả trả về | giữ `comments{requested,scraped,used,usedIds,targetMinSec,targetMaxSec,shortfallReason?,warning?}` + `duration_sec`; thêm `director.fallbackReason` khi có | Không mất trường nào của main |

### 3.3 Âm thanh (đợt 3.4)

| # | Tiêu chí | PASS khi |
|---|---|---|
| M-01 | Loudness master | Đo ffmpeg `loudnorm`/ebur128: −14 LUFS ± 1 với bgm bật và tắt |
| M-02 | Ducking | Khi có giọng, mức nhạc nền giảm ≥ 6 dB so với đoạn không giọng (BA đề xuất 6 dB, chưa kiểm tra tính khả thi; Tester đo bằng phân tích RMS hai đoạn) |
| M-03 | Giọng không bị lấn | RMS giọng − RMS nhạc nền ≥ 12 dB trong đoạn có giọng ở `bgm_volume_pct` mặc định (ngưỡng BA, chưa kiểm tra) |
| M-04 | Không clipping | True peak ≤ −1 dBTP ở mọi cấu hình bgm/sfx |
| M-05 | Tệp bgm thiếu | Không còn hardcode `bgm/default.wav` làm lỗi; tệp thiếu → pipeline vẫn chạy, có warning, không crash |

### 3.4 Template, nền, reaction, kho tài nguyên (đợt 3.5, 3.7)

| # | Tiêu chí | PASS khi |
|---|---|---|
| V-01 | Ba template v2 dựng lại | Mỗi template render ra still + MP4 hợp lệ với cùng một bài. Designer đối chiếu bố cục theo mô tả (nền #07090D, lưới 48px, thẻ gốc ghim top:160 maxHeight:540, safe-zone trái 40/phải 120, bình luận top 760–1580, safe dưới 300). Hình chuẩn của template do Juno/Designer chốt trước 3.5 (**chưa có → chưa kiểm tra**) |
| V-02 | `gameplay_meme_punchline` | Thẻ trắng 42–65% chiều cao, meme/GIF 1:1 rộng 65–75% gối mép trên thẻ, nhịp ~3–3,5 s/beat, GIF qua `<Loop><OffthreadVideo muted/></Loop>` |
| V-03 | Reaction **không cộng thời gian** | So `duration_sec` bật/tắt reaction cùng bài: chênh ≤ 0,3 s. Nếu thiết kế chọn cách cộng thời gian thì phải tính vào `maxCommentSec` và A-01 vẫn đạt khi reaction bật (**ràng buộc cứng: A-01 phải đạt với `reaction_enabled`=true**) |
| V-04 | `duration-fit` dùng thời lượng đã gồm reaction | Test đơn vị chứng minh |
| V-05 | Ca biên reaction | Bình luận không emoji/chữ, tiếng Việt có dấu, emoji nhiều byte, `sfxSlug` vắng → không crash, không vỡ layout |
| V-06 | Nền video | `background.mode` = grid_dark không cần `videoSrc`; = video cần `videoSrc` hợp lệ; thiếu tệp → lỗi rõ ràng. Có 1 video nền mặc định để người dùng không bắt buộc tự cấp (nguồn + giấy phép, mục 4) |
| V-07 | Upload tài nguyên (bgm/background/meme/gif/sfx) | Giới hạn: meme ≤ 10 MB (.png/.jpg/.webp), GIF ≤ 20 MB (.gif/.webp), SFX ≤ 5 MB (.wav/.mp3/.ogg, 0,05–10 s), bgm `.mp3/.wav/.m4a`, nền `.mp4/.webm/.mov` (giới hạn dung lượng bgm/nền: chưa chốt). Kiểm magic bytes (đổi đuôi `.exe`→`.png` bị từ chối), chống path traversal (`../`, tên chứa `%2e%2e`), xóa built-in trả 403, xóa custom OK, GIF upload tự sinh `.loop.mp4` |
| V-08 | Asset ngoài repo | Tệp custom được copy vào `public_stage/` khi render, `.gitignore` có `public_stage/`; không để đường dẫn tuyệt đối trong props |
| V-09 | Giới hạn reaction động | ≤ 4 reaction động/video hoặc có cảnh báo (liên quan P-03) |

### 3.5 Director (đợt 3.9)

| # | Tiêu chí | PASS khi |
|---|---|---|
| D-01 | `director_mode=rule` | Không gọi LLM; kết quả xác định (cùng đầu vào → cùng đầu ra) |
| D-02 | `director_mode=llm` | Dùng `director_model`, `reasoning_effort`; mặc định cũ: llm, high (chưa chốt giữ nguyên hay đổi, mục 6) |
| D-03 | Fallback | LLM lỗi/timeout (30/45/75 s theo effort) → tự về `deterministic-rule-director-v1`, trả `director.fallbackReason`, job vẫn thành công |
| D-04 | Đầu ra Director | `reactionBeat{emoji,text,sfxSlug?,durationMs}` hợp lệ theo schema (800–1400 ms nếu còn dùng); không bịa id meme/gif/sfx ngoài kho (id lạ bị loại, có warning) |
| D-05 | Adapter LLM | Hồ sơ cũ bị cắt (Dev §H) → đặc tả lại; môi trường (key/endpoint) lấy từ biến môi trường, không ghi key vào log/tệp. Hiện main có adapter hay chưa: chưa kiểm tra |
| D-06 | Không phụ thuộc scoring | Giữ quyết định v1.2: không có phần chấm điểm Scoring |

### 3.6 Web UI `/threads` (đợt 3.10)

| # | Tiêu chí | PASS khi |
|---|---|---|
| U-01 | Thành phần | `web/components/threads/` có LiveStagePreview, TemplatePicker, BgmLibrary, ReactionControls, ResourceLibraryDrawer, DirectorControls, JobStatusPanel |
| U-02 | Luồng 6 bước | Người dùng đi hết từ dán URL đến tải video mà không cần gọi API tay; nút "Cào thử & Xem trước" gọi preview-scrape |
| U-03 | Số bình luận | UI cho chọn 1–25 (khớp A-05); hiển thị `used/scraped` và `duration_sec` sau khi xong; hiển thị `warning`/`shortfallReason` |
| U-04 | 5 trạng thái | Mỗi vùng có: tải, trống, lỗi mạng, lỗi API (thông báo đọc được), thành công. Không có "màn hình trắng" ở 5 trạng thái |
| U-05 | Preview 9:16 | Bố cục preview khớp template đã chọn (kể cả `gameplay_meme_punchline`); đổi template cập nhật ngay |
| U-06 | Ngăn lỗi | Nút bắt đầu bị khóa khi URL sai; đang chạy job thì không gửi trùng; tải/xóa tài nguyên có xác nhận |
| U-07 | Giao diện | Designer đối chiếu giao diện xong (bước bắt buộc trong luồng); `npm run build:web` PASS, 0 lỗi console ở 6 bước |
| U-08 | ReupThreads | Đã gỡ khỏi UI (như bản cũ) hay còn: chưa kiểm tra main. Quyết định cần PM |
| U-09 | Responsive | Dùng được ở 1280 px và 390 px (ngưỡng BA, chưa kiểm tra yêu cầu thực) |

## 4. Asset: nguồn và giấy phép (chặn merge)

| # | Tiêu chí | PASS khi |
|---|---|---|
| L-01 | `packages/threads/assets/LICENSES.json` | Mỗi tệp trong `assets/` có đúng 1 dòng: `file, sourceUrl, author, license, licenseUrl, retrievedAt, sha256, attributionRequired`. Test tự động đối chiếu: thiếu dòng, sai sha256, hoặc tệp mồ côi = FAIL |
| L-02 | Nguồn cho phép | Chỉ: tự tạo, CC0, Pixabay Content License, Microsoft Fluent Emoji (MIT), Noto Emoji. Twemoji/Kevin MacLeod (CC BY) chỉ dùng nếu `attributionRequired=true` **và** có chỗ ghi công hiển thị trong mô tả video (chưa chốt chính sách ghi công) |
| L-03 | Nguồn cấm | Giphy, Tenor, YouTube, TikTok, Google Images; meme nhân vật/người thật có bản quyền (Ricardo Milos, Woody, Superman…). Quét `sourceUrl` bằng test |
| L-04 | Giấy phép xác minh lại | Review đọc lại trang giấy phép lúc tải, `retrievedAt` = ngày tải. Trạng thái các giấy phép trong TL §5 hiện: chưa kiểm tra trên trang gốc |
| L-05 | BGM Pixabay | Chọn bài không cảnh báo Content ID; ghi lại bằng chứng (ảnh chụp/link) |
| L-06 | Số lượng tối thiểu | 6 BGM (gồm default), 12 meme, 8 GIF + 8 proxy, 15 SFX, 1 video nền mặc định |
| L-07 | Chuẩn hóa | SFX/BGM 48 kHz, loudnorm; meme `.webp` 1:1; kích thước trong giới hạn V-07 |
| L-08 | Video nền hiện có và giọng mẫu `co-gai-cute.wav` | Nguồn/giấy phép: chưa kiểm tra. Phải có dòng trong LICENSES.json hoặc ghi "không phân phối trong repo" |

## 5. Ma trận phủ

| Yêu cầu | Đợt | Mã tiêu chí |
|---|---|---|
| (a) nhiều bình luận | 3.1, 3.3 | A-01…A-12, S-01…S-07, U-03 |
| (a) video 30–45 s | 3.1, 3.2 | A-01, A-09, A-10, P-01…P-07 |
| (b) preview_scrape | 3.6 | T-01 |
| (b) list_templates + template_id | 3.5 | T-02, Q-01, V-01, V-02 |
| (b) list_bgm + bgm_id/bgm_volume_pct | 3.4 | T-03, Q-02, Q-03, M-01…M-05 |
| (b) list_memes/gifs/sfx | 3.7 | T-04…T-06, V-07, V-08, L-01…L-08 |
| (b) reaction_* | 3.7 | Q-04, Q-05, V-03…V-05, V-09 |
| (b) Web UI | 3.10 | U-01…U-09 |
| (b) Director | 3.9 | Q-07, D-01…D-06 |
| Hạ tầng | mọi đợt | G-01…G-07 |

## 6. Điểm chưa chốt — cần PM/Boss/người dùng quyết

1. **60 → 30 fps** cần người dùng duyệt (P-07). Mặc định BA: chưa merge 3.2 cho đến khi có xác nhận.
2. Giá trị mặc định `bgm_volume_pct`: 12–15 (TL) hay 20 (Dev/hồ sơ cũ). Đề xuất BA: 15 vì ưu tiên nghe giọng.
3. Khi `bgm_id` bỏ trống: dùng track mặc định hay tắt nhạc. Đề xuất BA: dùng `default`, giữ hành vi tương thích v2.
4. Reaction cộng thời gian hay chỉ phủ lên (V-03). Đề xuất BA: chỉ phủ lên (khớp TL §8.2).
5. Chính sách ghi công cho nguồn CC BY (L-02). Đề xuất BA: chỉ dùng CC0/Pixabay/tự tạo, tránh ghi công.
6. URL bài kiểm B1–B5 và mốc số test của main: chưa kiểm tra (Tester xác lập trước đợt 3.1).
7. Giữ `director_mode` mặc định llm/high hay rule (D-02): cần TechLead đề xuất, chi phí LLM mỗi job chưa biết.
8. Hình chuẩn template cần Juno/Designer chốt trước đợt 3.5.
9. ReupThreads còn trong UI main không: chưa kiểm tra.
10. `/api/agy-models` đã tồn tại chưa: chưa kiểm tra.
