# OpenReup đợt 3 — Phương án TechLead (khảo sát chỉ đọc)

- Ngày: 2026-12-02 · Người lập: TechLead · Căn cứ: `main` = `59c12299ce82143fb52ff24c1b95b4597f7b2ddf` tại `/var/www/html/myTool/OpenReup`
- Không sửa code, không commit. Tệp này chưa được đưa vào git.
- Bảng hàm/tham số v2/v2.1 đối chiếu do Developer lập (tệp riêng). Tệp này chỉ gồm: chia đợt, ước lượng, rủi ro, hiệu năng, asset/giấy phép.

## 0. Số liệu thật đo trên máy (không phải ước đoán)

| Mục | Giá trị | Nguồn |
|---|---|---|
| CPU / RAM | 8 luồng / 14 GB | `nproc`, `free -g` |
| GPU | **AMD Raven Ridge (Vega iGPU), không có card NVIDIA**, không có `/dev/nvidia*`, không có `nvidia-smi` | `lspci` |
| Remotion | 4.0.547 | `node_modules/remotion/package.json` |
| Encoder thực tế | libx264 (CPU), vì `probeNvenc()` báo không có NVENC | `src/remotion/renderer.ts:110-125` |
| Job 19:04 (`call_35`) | 44,87 s · 2692 frame @60fps · render **162,8 s** · tổng 306,7 s · yêu cầu 15 / cào 20 / **dùng 11** · `MAX_DURATION_REACHED` | `data/function_logs/call_35.log` |
| Job 19:12 (`call_37`) | 42,03 s · 2522 frame · render **131,8 s** · tổng 243,7 s · yêu cầu 15 / cào 13 / **dùng 7** · `MAX_DURATION_REACHED` | `data/function_logs/call_37.log` |
| Thời lượng TTS từng bình luận (job `9fbff5`) | 2,4 · **9,1** · 2,7 · 1,5 · 1,8 · **6,2** · 3,4 · **5,8** · 0,8 s | ffprobe `data/threads_work/*/tts/*.wav` |
| Bài gốc dài (job `694b65`) | 3 trang = 8,2 + 8,9 + 5,4 = **22,5 s** cho bài gốc, còn ~22 s cho bình luận | như trên |

Lưu ý cho Boss: ghi chú team "máy GTX 1650 4 GB, h264_nvenc" **không đúng với máy đang chạy OpenReup**. Mọi phương án dưới đây tính theo render CPU.

## 1. Chẩn đoán: vì sao ít bình luận

Main đã có cơ chế 30–45 s và lấp bình luận (`src/pipeline/duration-fit.ts`, mặc định 10, trần 15). Hai job thật đều **đã đạt 42–45 s**, nhưng dừng vì chạm trần 45 s chứ không phải thiếu bình luận cào được:

1. **Một vài bình luận dài ăn hết ngân sách.** 3 bình luận dài (9,1 + 6,2 + 5,8 s) chiếm ~21 s, bằng 7–8 bình luận ngắn. Mỗi bình luận được đọc tới 2 trang (`buildCommentSegments`, `maxPages: 2`).
2. **Bài gốc dài không bị giới hạn** (22,5 s ở job `694b65`), còn ~nửa video cho bình luận.
3. Thứ tự lấp theo xếp hạng tương tác. Thuật toán đã bỏ qua bình luận làm vượt trần (`continue`), nhưng bình luận dài xếp hạng cao vẫn được nhận trước.
4. Trần cứng `MAX_COMMENTS_CAP = 15` (`src/director/ai-director.ts:20`). Khi bình luận đã ngắn lại thì trần này thành giới hạn kế tiếp.
5. Cào: job 19:12 chỉ cào được 13. Tầng 2 (Playwright) không cuộn trang (`tier2-playwright.ts:194-211`: goto, chờ networkidle 3 s rồi lấy HTML). Muốn >20 bình luận phải thêm vòng cuộn.

Kết luận: muốn nhiều bình luận trong 30–45 s thì phải **giảm số giây mỗi bình luận** và **giới hạn bài gốc**, không phải kéo dài video. Không cần đổi kiến trúc.

## 2. Cách đạt 30–45 s với nhiều bình luận hơn (đề xuất chốt)

| Đòn bẩy | Mặc định đề xuất | Hiệu quả ước tính | Rủi ro |
|---|---|---|---|
| Ngân sách mỗi bình luận `maxCommentSec` | 5 s. Cắt bình luận còn 1 trang, cắt theo câu và thêm "…" trên thẻ + TTS. Bình luận vẫn quá 5 s sau khi cắt thì bỏ qua, lấy bình luận kế tiếp | 11 → ~14–16 bình luận ở bài ngắn | Mất ý nếu cắt giữa câu, nên cắt theo dấu câu |
| Ngân sách bài gốc `maxPostSec` | 12 s (tối đa 2 trang) | Bài dài: từ 22 s xuống 12 s, thêm ~3–4 bình luận | Bài có nội dung chính dài bị rút gọn. Thẻ vẫn hiện chữ, chỉ TTS cắt |
| Lấp có ưu tiên độ ngắn | Trong top-N theo tương tác, chọn theo tỉ lệ điểm/giây (knapsack tham lam) | +1–2 bình luận | Đổi thứ tự so với xếp hạng thuần |
| Trần bình luận | `MAX_COMMENTS_CAP` 15 → 25, mặc định 10 → 15 | Cần khi các đòn trên có hiệu lực | Tham số API đổi miền giá trị, phải cập nhật CODE_MODE.md và báo Boss theo quy chế Code Mode |
| Cào thêm (tầng 2 cuộn trang) | Cuộn tối đa 4 lần / 8 s, dừng khi đủ `maxComments × 1,5` | 13 → 25–40 bình luận cào được | Threads chặn bot hoặc bắt đăng nhập, tăng thời gian cào thêm 5–10 s |
| Sàn 30 s | Giữ quy tắc hiện tại: không độn bằng khoảng lặng hoặc giọng chậm. Bài thiếu bình luận thì trả `warning` | — | Bài <5 bình luận vẫn ngắn hơn 30 s. Đây là giới hạn của dữ liệu |

Tốc độ đọc TTS (tăng `rate`) **không đề xuất**: quy chế hiện tại cấm làm chậm hoặc đổi giọng để kéo thời lượng, và giọng VieNeu clone nhanh hơn sẽ mất tự nhiên.

## 3. Hiệu năng render CPU (45 s ≈ 130–163 s render)

| Phương án | Thay đổi | Ước tính render 45 s | Rủi ro |
|---|---|---|---|
| **R1 (chốt).** Mặc định 30 fps | `fps` mặc định 60 → 30. Service đã hỗ trợ 30 (`service.mjs:121`) | ~65–85 s (giảm ~50% số frame) | Chuyển động spring kém mượt hơn một chút. Mạng xã hội nén lại về 30 fps |
| R2. Đo `concurrency` | Benchmark 4/6/8 trên 8 luồng. Hiện tại 6 | ±10–15% | Concurrency 8 tranh CPU với TTS/FFmpeg. Hàng đợi chỉ 1 job nên chấp nhận được |
| R3. `x264Preset: 'veryfast'` + giữ CRF | Giảm thời gian encode | −5–10% | File lớn hơn ~10–20% |
| R4. Card tĩnh bằng `<Img>`, scrim bằng CSS | Đã làm. Chỉ ghi lại để không thụt lùi khi thêm GIF | — | Mỗi GIF overlay (OffthreadVideo thứ 2) **+30–50% thời gian render** |
| Bỏ qua: NVENC | Máy không có NVIDIA | — | — |
| Bỏ qua: VAAPI (AMD) | Remotion 4.0.547 không có encoder VAAPI. Muốn dùng phải tách bước encode ra FFmpeg riêng, tức là đổi kiến trúc | — | Không đáng làm ở quy mô 1 job/lần |

Cần duyệt: R1 làm đổi chất lượng mặc định (60 → 30 fps), đề nghị Boss trình người dùng. Mặc định nếu không có phản hồi: đổi sang 30 fps, giữ tuỳ chọn 60.

**Nâng Remotion: không cần.** 4.0.547 có đủ `<Loop>`, `<OffthreadVideo>`, `<Audio volume>`, `x264Preset`. Nâng phiên bản chỉ thêm rủi ro bundle, nhất là quy tắc không import `node:*` trong cây bundle.
**Đổi kiến trúc: không cần** cho đợt 3. Chỉ cần đổi nếu sau này muốn tăng tốc encode bằng phần cứng (tách encode ra FFmpeg, ~2–3 ngày công) hoặc chạy nhiều job song song (nâng máy hoặc tách worker).

## 4. Chia đợt nhỏ + ước lượng (giờ công Developer, chưa gồm Review/Tester)

Mỗi đợt là một nhánh riêng **push lên GitHub phunv244/OpenReup ngay sau khi PM kết luận**. Không để commit chỉ nằm ở máy, vì v2/v2.1 đã mất theo cách đó.

| Đợt | Nội dung | Phụ thuộc | Dev (h) | Review+Test (h) | Rủi ro chính |
|---|---|---|---|---|---|
| **3.1** `feat/threads-comment-density` | `maxCommentSec`, `maxPostSec`, lấp theo tỉ lệ điểm/giây, trần 25 / mặc định 15, CODE_MODE.md, test đơn vị duration-fit | Không | 6–8 | 3 | Thay đổi tham số API: báo Boss theo quy chế Code Mode |
| **3.2** `perf/threads-render-30fps` | Mặc định 30 fps, benchmark concurrency + x264Preset, ghi số đo vào docs | Không (song song 3.1 được) | 3–4 | 2 | Cần người dùng chốt 30 fps |
| **3.3** `feat/threads-scrape-scroll` | Tầng 2 cuộn trang lấy thêm bình luận, có trần thời gian | Không | 4–6 | 2 | Threads chặn hoặc bắt đăng nhập. Phải có fallback trả về số đã cào |
| **3.4** `feat/threads-bgm` | `threads_list_bgm`, `bgm_id`, `bgm_volume_pct` (0–100, mặc định 12–15%), duck nhạc nền khi có giọng bằng `sidechaincompress` trong `ffmpeg-mastering.ts`, ra -14 LUFS | 3.7 (nhạc nền) | 6–8 | 3 | Nhạc lấn giọng. Test bằng đo LUFS |
| **3.5** `feat/threads-templates` | `threads_list_templates`, `template_id`, registry template (không import node trong bundle), dựng lại 3 template v2 theo hồ sơ | Bảng Developer + mô tả template từ Juno/Designer | 10–14 | 4 | Hồ sơ v2 chỉ còn mô tả, không còn code. Cần Juno/Designer chốt lại hình |
| **3.6** `feat/threads-preview-scrape` | `threads_preview_scrape` (chỉ cào và trả JSON xem trước, không render) | 3.3 | 3–4 | 1,5 | Thấp |
| **3.7** `feat/threads-resource-library` | Kho memes/gifs/sfx + manifest + `threads_list_memes/gifs/sfx`, `reaction_*`, proxy `.loop.mp4` 540×540@24fps cho GIF, kiểm magic bytes khi upload, chặn path traversal | 3.5, asset ở mục 5 | 16–24 | 6 | Render chậm thêm 30–50% khi có GIF. Upload là bề mặt bảo mật |
| **3.8** Gom asset + `LICENSES.json` | Tải từ nguồn ở mục 5, ghi đủ thông tin cho từng tệp, chuẩn hoá (loudnorm, cắt, webp/mp4) | Không | 4–6 | 1 (soát giấy phép) | Nguồn đổi điều khoản. Kiểm lại ngày tải |

**Tổng:** Dev 52–74 h. Review+Test ~22,5 h. Cộng buffer 15–20% theo quy chế WBS: **~86–116 h**.
**Thứ tự đề xuất:** 3.1 → 3.2 (đáp ứng ngay yêu cầu "nhiều comment, 30–45 s", khoảng 1,5 ngày) → 3.3 → 3.8 → 3.4 → 3.5 → 3.6 → 3.7.
Đặc tả kỹ thuật v2.1 cũ (kho Meme/GIF/SFX, Dual-Asset Proxy, giới hạn upload, schema manifest) còn trong hồ sơ TechLead ngày 28/11, task "Threads Studio v2.1 — Tech Spec (Phase 1)". Dùng lại được cho 3.7, không phải thiết kế lại.

## 5. Asset: nguồn + giấy phép (chỉ CC0 / miễn phí rõ ràng / tự tạo)

Quy tắc bắt buộc: mỗi tệp có một dòng trong `packages/threads/assets/LICENSES.json` gồm `file, sourceUrl, author, license, licenseUrl, retrievedAt, sha256, attributionRequired`. Thiếu dòng thì CI/test báo lỗi. Không tải từ Giphy/Tenor/YouTube/TikTok/Google Images.

| Loại | Nguồn đề xuất | Giấy phép | Ghi chú / rủi ro |
|---|---|---|---|
| Nhạc nền | Pixabay Music | Pixabay Content License: dùng thương mại, không bắt ghi công | Một số bài đã đăng ký Content ID nên có thể bị claim trên YouTube. Chỉ chọn bài không có cảnh báo Content ID. Không phát lại tệp nhạc trơn |
| Nhạc nền | Kevin MacLeod (incompetech.com) | CC BY 4.0, **bắt buộc ghi công** | Phải chèn credit vào mô tả video. Chỉ dùng nếu chấp nhận ghi công |
| Nhạc nền | Free Music Archive / OpenGameArt, **chỉ lọc CC0** | CC0 | Kiểm từng bài vì cùng một trang có nhiều giấy phép |
| Nhạc nền | Tự tạo (Juno/Designer tự soạn) | Sở hữu của studio | An toàn nhất, tốn công |
| SFX | Freesound.org, **lọc license = CC0** | CC0 | Không lấy CC BY-NC |
| SFX | Kenney.nl (gói Audio) | CC0 | Chất lượng ổn cho UI/pop/whoosh |
| SFX | Tự tạo bằng FFmpeg/sox (pop, whoosh, ding tổng hợp) | Tự tạo | Không vướng giấy phép |
| Meme ảnh | **Tự tạo** (Designer vẽ sticker/nhân vật riêng) hoặc dựng từ emoji: Microsoft Fluent Emoji (MIT), Twemoji (CC BY 4.0, cần ghi công), Noto Emoji (Apache 2.0 cho ảnh) | Như cột trái | **Cấm** meme nhân vật hoặc người thật có bản quyền/quyền hình ảnh (Ricardo Milos, Woody, Superman… trong ảnh mẫu v2.1). Đặc tả v2.1 cũ lấy ví dụ từ những ảnh này, nay phải thay |
| GIF động | Tự tạo: animate emoji/sticker ở trên bằng Remotion (spring/scale/shake) rồi xuất `.loop.mp4`. Hoặc LottieFiles (Lottie Simple License) | Tự tạo / Lottie Simple License | Lottie cần thêm `@remotion/lottie` (dependency mới) nên đề xuất tự tạo. **Cấm** Giphy/Tenor (điều khoản không cho tải về phân phối lại) |
| Video nền | Đã có trong kho (`backgroundVideoPath`). **Chưa kiểm tra** nguồn/giấy phép của video nền hiện có | — | Đề nghị đưa vào cùng `LICENSES.json` ở đợt 3.8 |

Giấy phép trong bảng ghi theo hiểu biết của TechLead, **chưa kiểm tra lại trên trang nguồn hôm nay**. Đợt 3.8 phải đọc lại trang giấy phép lúc tải và ghi `retrievedAt`.

## 6. Rủi ro tổng hợp

| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| Code mất lần nữa do commit chỉ ở máy hoặc worktree | Cao | Mỗi đợt có nhánh push GitHub ngay khi PM kết luận. TechLead đối chiếu `git ls-remote` trước khi báo xong |
| Hồ sơ v2/v2.1 không đủ chi tiết để dựng lại giống hệt | Cao | Coi là dựng mới theo đặc tả. Juno chốt lại hình template trước 3.5 |
| Render chậm khi có GIF + nhiều thẻ | Trung bình | R1 30 fps trước. Giới hạn ≤ 4 reaction động/video. Đo lại sau 3.7 |
| Bản quyền asset | Cao | Chỉ nguồn ở mục 5 + `LICENSES.json` bắt buộc. Review soát giấy phép |
| Threads chặn cào khi cuộn | Trung bình | Trần thời gian, fallback trả số đã cào, không đăng nhập bằng tài khoản người dùng |
| Phá cây bundle Remotion (import `node:*`) | Trung bình | Giữ test bundle hiện có (bài học `ffc62ad`/`3480e96`) |
| Đổi miền tham số API (15→25, fps) làm vỡ client cũ | Thấp | Chỉ mở rộng, giữ mặc định tương thích. Báo Boss theo quy chế Code Mode |

## 7. Chưa kiểm tra
- Giấy phép các nguồn ở mục 5 trên trang gốc hôm nay.
- Nguồn/giấy phép video nền và giọng mẫu `co-gai-cute.wav` hiện có.
- Số đo thật cho R1–R3 (mới là ước tính theo tỉ lệ frame. Cần benchmark ở đợt 3.2).
- TTS/cào chiếm ~110–145 s mỗi job (tổng trừ render). Chưa tách được bao nhiêu là TTS VieNeu chạy CPU.
- Job `vt_1796213718073_51f1b7` (19:15) mới có 5 tệp TTS khi khảo sát, có thể đang chạy. Chưa xem kết quả.
- Cách hiểu "video tối thiểu 30-45s": đang hiểu là giữ khung 30–45 s và dồn nhiều bình luận hơn. Nếu người dùng muốn trần cao hơn (ví dụ 60 s) thì chỉ cần đổi `maxDurationSec`, render tăng theo tỉ lệ (~+33%).

---

## 8. Cập nhật 19:20 — kết luận PM + đối chiếu bảng Developer (thay §4 khi khác nhau)

**Đã chốt (PM 19:18):** giữ khung 30–45 s, dồn nhiều bình luận hơn, không nâng trần lên 60 s. Làm đợt 3.1 trước. Asset cũ không còn hồ sơ nên chỉ dùng nguồn tự tạo/CC0 theo §5.

**Đầu vào đối chiếu:** `/var/www/html/myTool/OpenReup/docs/survey-dot3-threads-v2-function-matrix.md` (Developer).

### 8.1 Hai nút nghẽn, không phải một
- Developer chỉ ra nguồn bình luận là nút nghẽn: `MAX_STORED_REPLIES = 20` (`contracts/threads-post.ts:18`) và tầng 1/tầng 2 không cuộn trang.
- Số đo của TechLead (§0) cho thấy với bài có đủ bình luận thì **thời lượng** mới là nút nghẽn: 11/20 và 7/13, dừng vì `MAX_DURATION_REACHED`.
- Hai kết luận đều đúng, mỗi cái cho một kiểu bài. Vì vậy đợt 3.1 phải gồm cả việc nâng `MAX_STORED_REPLIES` 20 → 40 (schema zod `.max()`), nếu không thì trần 25 bình luận vô nghĩa. 3.3 (cuộn trang) lên ngay sau 3.1.

### 8.2 Xung đột cần giữ khi dựng lại v2
- **Reaction beat v2 cộng 0,8–1,4 s cho mỗi bình luận**: với 15 bình luận là 12–21 s, trái mục tiêu "nhiều bình luận trong 45 s".
- Đề xuất: khi dựng lại, reaction **không cộng thời gian**, chỉ là lớp phủ chạy trùng lúc giọng đọc. Cách khác là tính nó vào `maxCommentSec`. Mặc định `reaction_style = subtle`.
- `duration-fit.ts` phải dùng thời lượng đã gồm reaction (nếu có) để ước lượng.

### 8.3 Bảng đợt sửa lại (giờ công Developer / Review+Test)

| Thứ tự | Đợt | Nội dung | Dev (h) | R+T (h) | Ghi chú |
|---|---|---|---|---|---|
| 1 | **3.1** | `maxCommentSec` 5 s, `maxPostSec` 12 s, lấp theo điểm/giây, trần 25 / mặc định 15, `MAX_STORED_REPLIES` 40, CODE_MODE.md | 7–9 | 3 | Đáp ứng yêu cầu người dùng |
| 2 | 3.2 | Mặc định 30 fps + benchmark concurrency/x264Preset | 3–4 | 2 | Cần Boss trình người dùng duyệt chuyện 30 fps |
| 3 | 3.3 | Tầng 2 cuộn trang, trần thời gian | 4–6 | 2 | |
| 4 | 3.8 | Asset tự tạo/CC0 + `LICENSES.json`: 6 BGM (tự sinh như v2), 15 SFX theo slug v2.1, 12 meme, 8 GIF, 1 video nền mặc định | 6–8 | 1 | Video nền mặc định cũng mất, hiện người dùng phải tự cấp |
| 5 | 3.4 | `threads_list_bgm`, `bgm_id`, `bgm_volume_pct` | **4–6** | 2 | Giảm so với §4: mastering đã có `sidechaincompress` (`ffmpeg-mastering.ts:282`), chỉ thiếu chọn bài và âm lượng |
| 6 | 3.5 | Template registry + 3 template v2 + `background.mode`, `blurPx`, `overlay_opacity`, `background_video_id`, upload video nền | 12–16 | 4 | Không import `node:*` trong bundle |
| 7 | 3.6 | `threads_preview_scrape` | 3–4 | 1,5 | |
| 8 | 3.9 *(mới)* | Director LLM (`director_mode/model/reasoning_effort`, fallback rule) | 8–12 | 3 | Hồ sơ cũ bị cắt đoạn adapter (bảng Developer §H), phải đặc tả lại |
| 9 | 3.7 | Kho memes/gifs/sfx + upload an toàn + reaction (không cộng giờ) + `gameplay_meme_punchline` + `sfx_volume_pct` | 18–26 | 6 | Render chậm thêm 30–50% khi có GIF |
| 10 | 3.10 *(mới)* | Web UI `web/components/threads/*` (6 bước, LiveStagePreview, TemplatePicker, BgmLibrary, ReactionControls, ResourceLibraryDrawer) | 16–24 | 6 | Cần Designer đối chiếu giao diện |

**Tổng sửa lại:** Dev 81–115 h, Review+Test ~30,5 h, tổng ~112–146 h. Cộng buffer 15–20%: **~130–175 h** (thay con số 86–116 h ở §4).
- Phần đáp ứng ngay yêu cầu người dùng (3.1 + 3.2 + 3.3): Dev 14–19 h + R+T 7 h, khoảng **2–3 ngày**.
- Phần dựng lại v2/v2.1 (3.4–3.10) là việc của Juno qua Boss, chạy sau.

### 8.4 Không đổi
- Không nâng Remotion, không đổi kiến trúc.
- Máy không có NVIDIA (render CPU).
- Mỗi đợt một nhánh, push GitHub phunv244/OpenReup ngay khi PM kết luận.
