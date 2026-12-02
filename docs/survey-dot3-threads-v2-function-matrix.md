# Khảo sát đợt 3 — Bảng hàm/tham số Threads Studio v2 / v2.1 vs main 59c1229

Người lập: Developer · 2026-12-02 · CHỈ ĐỌC, không code, không commit.
Nguồn hồ sơ cũ (báo cáo bàn giao của chính Developer + PM/Boss, lấy qua tìm kiếm hội thoại, KHÔNG phải mã gốc):
- Phase 2A (thread e002b58e, msg 3c9b8a34 + spec PM cae8a5b8) — nhánh `feat/threads-studio-v2`.
- Phase 2B UI (thread 56cbaa27, msg 30984a69) — spec PM, không có báo cáo kết quả riêng.
- v2.1 spec (thread 2089b3b2, msg 7bd0a72c) + báo cáo xong (msg 638df808) — `adf52af`.
- Boss nghiệm thu (thread 48413d82, msg bb945f72) — merge `c2dd6ae`.
Lưu ý: các thread bb137865 / 24c0c286 PM nêu không tìm thấy bằng id; dùng các thread trên thay thế (cùng nội dung).
Đối chiếu mã: `/var/www/html/myTool/OpenReup` @ main `59c1229`.

## 0. Xác nhận mất mã
- `3d6b408`, `adf52af`: `git cat-file` → "Not a valid object name". `c2dd6ae` không có trong kho.
- `/var/www/html/Development/OpenReup` không còn tồn tại.
- `packages/threads/assets/` KHÔNG tồn tại ở main và ở mọi worktree (0 tệp; git theo dõi 0 tệp). → toàn bộ kho BGM/Meme/GIF/SFX/gameplay mất, phải tạo lại.
- Chưa kiểm tra: GitHub phunv244/OpenReup mặt web, VideoThreads, OpenVideo (PM đã báo là đã tìm).

## 1. Phát hiện quan trọng cho yêu cầu "nhiều comment hơn, 30–45s"
Main đã có sẵn (không thuộc v2/v2.1, làm sau đó):
- `max_comments` 1–15 (mặc định 10), `min_duration_sec` 30 / `max_duration_sec` 45 (10–90), lấp bình luận theo TTS thật, `shortfallReason`, web bỏ trần 5 → 1–15 (commits 78f1248…a0399ab, 513af0d…59c1229).
- Điểm nghẽn thực tế còn lại là NGUỒN: bộ cào chỉ giữ bình luận cấp 1 thật của bài gốc, lưu tối đa 20 (`MAX_STORED_REPLIES`), Tầng 1 SSR thường chỉ thấy ít reply, không cuộn, không đăng nhập. Bài ít reply → video < 30s dù đã đặt 10–15. v2/v2.1 (template/BGM/meme/SFX/reaction) KHÔNG làm tăng số comment; reaction beat chỉ cộng 0.8–1.4s mỗi comment (giúp đạt 30–45s với ít comment hơn).

## 2. Bảng MCP / REST (`server/modules/threads/functions.mjs`, `routes.mjs`)

| Mục | Cũ (v2/v2.1) | Main 59c1229 | Trạng thái |
|---|---|---|---|
| tool `threads_video_pipeline` | có | có | CÓ nhưng THIẾU tham số (xem §3) |
| tool `threads_reup_pipeline` | giữ tương thích | có | CÓ |
| tool `threads_scrape_post` | có | có | CÓ |
| tool `threads_list_jobs` | có | có | CÓ |
| tool `threads_preview_scrape` | v2 (REST `POST /api/threads/preview-scrape`, trả rootPost+topReplies) | không | THIẾU |
| tool `threads_list_templates` | v2 (REST `GET /api/threads/templates`) | không | THIẾU |
| tool `threads_list_bgm` | v2 (REST `GET /api/threads/bgm`) | không | THIẾU |
| tool `threads_list_memes` | v2.1 (`/api/threads/memes`) | không | THIẾU |
| tool `threads_list_gifs` | v2.1 (`/api/threads/gifs`) | không | THIẾU |
| tool `threads_list_sfx` | v2.1 (`/api/threads/sfx`) | không | THIẾU |
| Tổng tool module threads | 10 (v2.1) | 4 | thiếu 6 |
| REST còn lại cũ | `/api/threads/backgrounds[/upload]`, `/api/threads/bgm/upload`, `/api/threads/assets/bgm/:id`, upload/stream/delete `/api/threads/{memes,gifs,sfx}` (magic bytes, chống path traversal, 403 xóa built-in, GIF tự sinh `.loop.mp4`, SFX 0.05–10s) | chỉ có `/video` `/reup` `/scrape` `/jobs[/:id]` | THIẾU |

## 3. Tham số `threads_video_pipeline` (POST /api/threads/video)

| Tham số | Cũ | Main | Trạng thái |
|---|---|---|---|
| url, voice, theme(dark/light), fps(30–60) | có | có | CÓ |
| max_comments | cũ: 1–5 | 1–15, mặc định 10 | KHÁC (main mới hơn) |
| min_duration_sec / max_duration_sec | không có | 30 / 45 | MỚI ở main |
| background_video_path | có | có | CÓ |
| template_id | v2 (pinned_grid_dark / bg_video_classic / bg_video_aesthetic; v2.1 + gameplay_meme_punchline) | không | THIẾU |
| background_video_id | v2 | không | THIẾU |
| overlay_opacity (0.15–0.75, mặc định 0.40) | v2 | không (pipeline có `dimOpacity` nội bộ, chưa mở ra API) | THIẾU ở API |
| blur_px (0–6) | v2 | không | THIẾU |
| bgm_id (`none` = tắt) | v2 | không | THIẾU |
| bgm_volume_pct (0–100, mặc định 20) | v2 | không (main hardcode `bgm/default.wav` nếu tồn tại) | THIẾU |
| reaction_enabled (mặc định true) | v2 | không | THIẾU |
| reaction_style (subtle/lively/funny) | v2 | không | THIẾU |
| reaction_overrides ({id:{emoji,text,sfxSlug}}) | v2 | không | THIẾU |
| director_mode (llm/rule), director_model, reasoning_effort (low/medium/high) | v2 | không | THIẾU |
| sfx_volume_pct (0–150, alimiter >100) | v2.1 | không | THIẾU |
| override memeId/gifId/sfxSlug/emotion/mediaKind theo bình luận | v2.1 | không | THIẾU |

Kết quả trả về: main có `comments{requested,scraped,used,usedIds,targetMinSec,targetMaxSec,shortfallReason?,warning?}` + `duration_sec` (mới, không có ở v2). Cũ có `director.fallbackReason` (chưa kiểm tra main trả đến mức nào).

## 4. Code Mode SDK (`packages/threads/src/code-mode/`)

Cũ: 21 hàm VideoThreads+Reup (v2.1) — main: 16 hàm VideoThreads + 4 Reup trong CODE_MODE.md (đếm khác nhau; so khớp theo tên dưới đây).

| Hàm | Cũ | Main | Trạng thái |
|---|---|---|---|
| initLocalDatabase, listAvailableVoices, parseAndValidateThreadsUrl, scrapeThreadsPost, prefetchAndOptimizeImages, normalizeVietnameseTtsText, synthesizeVoiceSegments, extractAndProbeMedia, validateCompositionProps, renderPreviewStill, renderThreadsVideo, openVideoPreview | có | có | CÓ |
| extractThreadsVideo, runReupThreadsPipeline, probeReupNvenc, buildOriginalAudioDspFilter | có | có | CÓ |
| listThreadsTemplates | v2 | không | THIẾU |
| listThreadsBgmTracks | v2 | không | THIẾU |
| list memes/gifs/sfx (`code-mode/assets.ts`) | v2.1 (file assets.ts mới) | không có `assets.ts` | THIẾU |
| directVideoScript | + directorMode, llmModel, reasoningEffort, reaction | maxComments 0–15, minDurationSec/maxDurationSec | KHÁC (thiếu 4 tham số cũ; main có 2 tham số mới) |
| mixMasterAudio | + bgmTrackPath, bgmVolumePct, reactionDurationMs, sfxVolumePct | không có các tham số này | THIẾU |
| buildVideoCompositionProps | + templateId, layout, blurPx | không | THIẾU |
| runThreadsVideoPipeline | + templateId, backgroundVideoId, blurPx, bgmId, bgmTrackPath, bgmVolumePct, reaction, directorMode, directorModel, reasoningEffort | `url, scrapedPost, jobId, voiceId, refAudioPath, theme, fps, dimOpacity, backgroundVideoPath, outputPath, previewStillPath, maxComments, minDurationSec, maxDurationSec, onProgress, ttsAdapters` | KHÁC (thiếu toàn bộ nhóm v2) |
| CLI `video-threads` | nhận đủ tham số v2 | chưa kiểm tra chi tiết | cần rà `cli.ts` |

## 5. Mã nội bộ (`packages/threads/src`)

| Thành phần | Cũ | Main | Trạng thái |
|---|---|---|---|
| `templates/registry.ts` (listTemplates, getTemplateById; browser-safe) | v2 (+ gameplay_meme_punchline v2.1) | không có thư mục `templates/` | THIẾU |
| `assets/catalog.ts` (Node-only; resolveSfxById…) | v2/v2.1 | không có | THIẾU |
| `remotion/components/ReactionCard.tsx` | v2 | chỉ HookBanner, ProgressBar, ThreadsCard | THIẾU |
| `remotion/components/MemePunchlineCard.tsx` | v2.1 | không | THIẾU |
| `director/ai-director.ts`: LLM adapter (agy CLI / OpenAI-compat) + fallback rule + reactionBeat | v2 | có director (rule/không scoring), chưa kiểm tra có LLM adapter | THIẾU (dự kiến) |
| `audio/timeline-quantizer.ts`: cộng reactionBeat 800–1400ms + SFX cue | v2 | có file, không có reaction | KHÁC |
| `audio/ffmpeg-mastering.ts`: bgmTrackPath/bgmVolumePct/sfxVolumePct/alimiter | v2/v2.1 | có mastering -14 LUFS, bgm hardcode `bgm/default.wav` | KHÁC |
| `contracts/common.ts` `SfxSlugSchema` | 15 slug + `custom_*` | 5 slug: whoosh, pop, vine_boom, laughter, ding | KHÁC |
| `MemeEmotionSchema` + `normalizeMemeEmotion` (8 cảm xúc) | v2.1 | không | THIẾU |
| `contracts/video-composition.ts` background | `mode: grid_dark|video`, `videoSrc` optional | `videoSrc` bắt buộc | KHÁC |
| `remotion/sample-props.ts` browser-safe (SAMPLE_*_REL_PATH) | v2 | main đã tách default-props (commit 3480e96) | KHÁC (đã xử lý theo hướng khác) |
| `scraper/relay-parser.ts` lọc 2 pha topReplies, tier1-ssr redirect | v2 P1 | main đã có lọc bình luận thật (953c947) | CÓ (cách làm khác, chưa so từng dòng) |
| `renderer.ts` stage `public_stage/` cho asset ngoài repo | v2.1 | không | THIẾU |
| `audio/voice-resolver.ts` / `resolveVoiceInput` | v2 `resolveVoiceInput` | `voice-resolver.ts` (94f2b11) | CÓ (khác tên) |

## 6. Kho asset (v2.1) — toàn bộ MẤT

| Kho | Số lượng cũ | Main |
|---|---|---|
| `assets/bgm/` | `default.wav` + 5 track (piano_gentle, lofi_chill, ambient_chill, inspiring_rise, dramatic_pulse), 48kHz stereo loop 20–30s + manifest.json (tên/nhóm/thời lượng/BPM) — sinh bằng FFmpeg/Python | 0 |
| `assets/memes/` | 12 ảnh `.webp` 1:1 phủ 8 cảm xúc + manifest | 0 |
| `assets/gifs/` | 8 GIF 1:1 + 8 proxy `<id>.loop.mp4` (540×540, 24fps, yuv420p, -an) + manifest | 0 |
| `assets/sfx/` | 15 `.wav` 48kHz: vine_boom, pop, whoosh, ding, laughter, huh_confused, gasp_shock, record_scratch, anime_wow, sad_violin, bruh, camera_shutter, boing_silly, rimshot, keyboard_click | 0 |
| `assets/gameplay/default.mp4` | có | 0 → `background_video_path` hiện bắt buộc người dùng cấp |
| Nguồn/license cũ | KHÔNG ghi lại trong hồ sơ (chưa kiểm tra; BGM tự sinh bằng FFmpeg/Python là tự tạo) | — |

## 7. Web UI `/threads` (`web/app/threads/page.tsx`, 381 dòng)

Cũ (v2/v2.1): thư mục `web/components/threads/` gồm LiveStagePreview, TemplatePicker, BgmLibrary, ReactionControls, ResourceLibraryDrawer; 6 bước cấu hình, preview 9:16, 5 trạng thái fallback; đã gỡ ReupThreads khỏi UI.
Main: chỉ `page.tsx`, không có `web/components/threads/`. Trạng thái: THIẾU toàn bộ component; ReupThreads còn trong UI hay không — chưa kiểm tra.

## 8. Test cũ đã mất (số liệu tham chiếu để đặt mốc phục hồi)
- v2: threads 109/109 (18 file), API 121/121.
- v2.1: threads 110/110, API 122/122, `npm run build:web` PASS 13 routes.
- Main hiện chưa chạy lại ở khảo sát này → "chưa kiểm tra".

## 9. Chưa kiểm tra
- Nội dung chính xác các hàm/tệp cũ (chỉ có mô tả báo cáo, không có mã) → dựng lại là viết mới theo spec, không khôi phục.
- Danh sách template/bgm/meme id chính xác ngoài các tên nêu trên.
- CLI `cli.ts` tham số hiện tại; LLM adapter trong `director/ai-director.ts` main; ReupThreads trong UI main.
- Chạy test/build trên main.

---
# PHỤ LỤC (bổ sung theo yêu cầu PM: phủ TOÀN BỘ v2/v2.1, không cắt bớt)
Nguồn bổ sung: spec PM Phase 2A (cae8a5b8), báo cáo Phase 2B (f395d02f), báo cáo v2.1 (638df808). Cột "Main" kiểm bằng ls/grep trên `59c1229`; mục chưa grep ghi "chưa kiểm tra".

## A. REST `/api/threads/*` (v2 + v2.1)
| Endpoint | Chức năng cũ | Main |
|---|---|---|
| POST `/video` | tạo video; nhận toàn bộ tham số §3 | CÓ nhưng thiếu tham số v2 |
| POST `/reup`, POST `/scrape`, GET `/jobs`, GET/DELETE `/jobs/:id` | tương thích ngược | CÓ |
| POST `/preview-scrape` | cào đồng bộ, trả JSON `rootPost` + `topReplies` cho Live Preview, không tạo job | THIẾU |
| GET `/templates` | list template (id, nhóm minimal/background_video, mô tả, tag) | THIẾU |
| GET `/bgm`, GET `/assets/bgm/:id` | list BGM (tên/nhóm cảm xúc/thời lượng/BPM, built-in + custom) / stream nghe thử | THIẾU |
| POST `/bgm/upload?name=` | raw binary `.mp3/.wav/.m4a`, giới hạn dung lượng, validate | THIẾU |
| GET `/backgrounds`, POST `/backgrounds/upload?name=` | list/upload video nền `.mp4/.webm/.mov` (custom ở `data/threads_assets/backgrounds/`) | THIẾU |
| `/memes`, `/gifs`, `/sfx`: list / stream / upload / delete | v2.1: meme ≤10MB (.png/.jpg/.webp), GIF ≤20MB (.gif/.webp, tự sinh `.loop.mp4`), SFX ≤5MB (.wav/.mp3/.ogg, 0.05–10s); magic bytes, chống path traversal, 403 xóa built-in; `?emotion=` cho upload (LOW-02, backlog) | THIẾU |
| `/api/agy-models` | UI nạp model director | chưa kiểm tra (có thể đã có ở module ai) |

## B. Hợp đồng/schema (`contracts/`)
| Mục | Cũ | Main |
|---|---|---|
| `reaction` config `{enabled=true, style: subtle|lively|funny (mặc định lively), overrides?: Record<id,{emoji?,text?,sfxSlug?}>}` | v2 | THIẾU |
| `COMMENT.reactionBeat?{emoji,text,sfxSlug?,durationMs=1000 (800–1400)}` | v2 | THIẾU |
| `directorMode llm|rule (mặc định llm)`, `llmModel?`, `reasoningEffort low|medium|high (mặc định high)`; timeout agy 30/45/75s; fallback `deterministic-rule-director-v1` + `fallbackReason` + `reactionBeat` | v2 | THIẾU (chưa kiểm tra main có LLM adapter) |
| `background.mode grid_dark|video`; `videoSrc` optional khi grid_dark; `dimOpacity` 0.15–0.75 mặc định 0.40; `blurPx` 0–6 mặc định 0; `layout pinned_topic|classic` | v2 | `videoSrc` bắt buộc, có `dimOpacity` 0–1; không `mode/blurPx/layout` |
| nền thẻ: `rgba(20,22,27,0.92)` Dark / `rgba(255,255,255,0.94)` Light (bg video) | v2 | chưa kiểm tra |
| `SfxSlugSchema`: 15 built-in (vine_boom, pop, whoosh, ding, laughter, huh_confused, gasp_shock, record_scratch, anime_wow, sad_violin, bruh, camera_shutter, boing_silly, rimshot, keyboard_click) + `custom_*` | v2.1 | 5 slug (whoosh,pop,vine_boom,laughter,ding) |
| `MemeEmotionSchema` 8 nhóm (flex, troll, confident, shock, funny, confused, sad, relatable) + `normalizeMemeEmotion` (smug→flex, silly→troll, shush→confident, surprised→shock) | v2.1 | THIẾU |
| segment: `memeId/gifId/sfxSlug/emotion/mediaKind` override + AI pairing | v2.1 | THIẾU |

## C. Remotion
| Mục | Cũ | Main |
|---|---|---|
| Template `pinned_grid_dark` (nền #07090D, lưới 48px rgba(255,255,255,.035), quầng navy radial; thẻ gốc ghim top:160 maxHeight:540 safe-zone left 40/right 120; bình luận top:760–1580, safe bottom 300; SPRING_PHYSICS; không OffthreadVideo, concurrency 6) | v2 | THIẾU |
| `bg_video_classic`, `bg_video_aesthetic` (OffthreadVideo full-bleed, scrim 2 tầng, dim, blur) | v2 | THIẾU (main có nền video nhưng không phải template) |
| `gameplay_meme_punchline` (nền gameplay 9:16 + gradient chân; thẻ trắng 42–65% chiều cao; meme/GIF 1:1 rộng 65–75% gối mép trên thẻ; nhịp ~3–3.5s/beat; GIF qua `<Loop><OffthreadVideo muted/></Loop>`) | v2.1 | THIẾU |
| `ReactionCard` / `FloatingReactionPill` trong `REACTION_ZONE`, spring pop 0.8–1.4s | v2 | THIẾU |
| `MemePunchlineCard.tsx` | v2.1 | THIẾU |
| `renderer.ts` stage custom asset vào `public_stage/` (+ .gitignore) | v2.1 | THIẾU |
| `sample-props.ts` SAMPLE_BG_VIDEO_REL_PATH / SAMPLE_MASTER_AUDIO_REL_PATH | v2 | khác (3480e96 tách default-props) |
| Guard: 0 `node:*`/`paths.js`/`catalog.js` trong cây browser Remotion + registry | v2/v2.1 | cần test lại sau dựng |

## D. Audio
| Mục | Cũ | Main |
|---|---|---|
| mastering `bgmTrackPath`; tắt khi `bgmVolumePct=0` hoặc `bgmId="none"`; `bgmVolumePct` 0–100 mặc định 20 + sidechain ducking + loudnorm -14 | v2 | khác: hardcode `assets/bgm/default.wav`, file không tồn tại |
| `sfxVolumePct` 0–150, `alimiter` khi >100 | v2.1 | THIẾU |
| `resolveSfxById(slug)?.filePath` thay `${slug}.wav` | v2.1 | khác (main dùng `sfx/${slug}.wav`) |
| `reactionDurationMs` trong mixMasterAudio, quantizer cộng beat + SFX cue | v2 | THIẾU |
| `resolveVoiceInput()` (`vieneu:<Tên>`, `vieneu-clone:<slug>`, `<Tên>`), bỏ hardcode co-gai-cute.wav | v2 | CÓ qua `voice-resolver.ts` |

## E. Web UI (`web/components/threads/` — toàn bộ THIẾU ở main)
types.ts (+SAMPLE_POST), DirectorControls, TemplatePicker, BgmLibrary, ReactionControls (v2.1: AI pairing + override meme/GIF/SFX từng comment + slider sfxVolumePct 0–150), LiveStagePreview (đồng bộ layout gameplay_meme_punchline), JobStatusPanel, ResourceLibraryDrawer (3 tab, chip 8 cảm xúc, 1-GIF-active, dropzone, xóa inline). `page.tsx`: 6 bước `.th-step`, nút "Cào thử & Xem trước" (preview-scrape, chọn 1–5 comment ở bản cũ → main đã 1–15), gỡ ReupThreads; `globals.css` `.th-*`; `api.ts` `deleteJSON`. Main: chỉ `page.tsx` (381 dòng); `.th-*`/`deleteJSON` chưa kiểm tra.

## F. Test/hạ tầng cũ
`remotion-bundle.integration.test.ts` (static guard, bundle, still 2 template, pipeline MP4), `relay-ssr-related-posts.html` fixture + `relay-parser.test.ts` (main đã có kiểm lọc khác), `threads-module.test.mjs`, `functions.json` snapshot (10 tool), `reup.test.ts` (`templateId:'bg_video_classic'`), `sources-new-layout.test.mjs` (fix timestamp). Số liệu: v2 109/109 + API 121; v2.1 110/110 + API 122; build:web 13 route.

## G. Backlog cũ chưa làm
LOW-01: thêm `gameplay_meme_punchline` vào description `threads_list_templates`. LOW-02: đọc `?emotion=` ở upload custom asset.

## H. Hạn chế của bảng
Phần mô tả của spec PM Phase 2A bị cắt ở đoạn REST (sau "giới hạn kích thước hợp lý") và đoạn LLM adapter (sau "env OPENAI_API_KEY +…"); các chi tiết sau điểm cắt chưa khôi phục được → chưa kiểm tra.
