# Đợt 3 — Đề xuất chia đợt dựng lại v2/v2.1 (góc nhìn Developer, đầu vào cho TechLead)

Người lập: Developer · 2026-12-02 · khảo sát, không code/commit. Căn cứ: `survey-dot3-threads-v2-function-matrix.md` (cùng thư mục). Ước lượng là giờ công Developer, chưa tính Review/Tester; TechLead chốt cuối. Mọi commit tương lai trên nhánh đã push GitHub.

## 1. Việc quan trọng nhất cho yêu cầu người dùng (ưu tiên 1)
Số comment/độ dài 30–45s ở tầng pipeline ĐÃ có ở main (max 15, mặc định 10, 30–45s). Nghẽn là số reply cào được (tối đa 20 lưu, Tầng 1 SSR ít reply, không cuộn). Đề xuất đợt A không phụ thuộc v2/v2.1:
- A1. Đo thực tế trên 5–10 bài thật: reply cào được/Tầng 1 vs Tầng 2, độ dài video, `shortfallReason` (1.5h).
- A2. Nếu thiếu reply: tăng khả năng cào (Playwright cuộn/mở "xem thêm reply" không đăng nhập; kiểm tra giới hạn Threads) (4–6h, rủi ro: bị chặn/đổi cấu trúc trang; không đăng nhập là ràng buộc cũ).
- A3. Reaction beat (0.8–1.4s/comment) để đạt 30s khi ít comment (thuộc đợt B).

## 2. Chia đợt dựng lại (mỗi đợt 1 nhánh, 1 mục tiêu)
| Đợt | Nội dung | Giờ ước lượng | Phụ thuộc |
|---|---|---|---|
| A | Đo + nâng nguồn comment (§1) | 6–8 | không |
| B1 | Mở tham số API/CLI/Code Mode còn thiếu: template_id, bgm_id, bgm_volume_pct, overlay_opacity, blur_px, reaction_*, director_* (hợp đồng + validate + snapshot functions.json + CODE_MODE.md) | 6–8 | — |
| B2 | Template registry (browser-safe) + `pinned_grid_dark` + nền video; nới `videoSrc` optional | 6–8 | B1 |
| B3 | Reaction beat: schema, timeline-quantizer (+ độ dài), ReactionCard, SFX cue | 6–8 | B2 |
| B4 | BGM: catalog Node-only + mastering `bgmTrackPath/bgmVolumePct`, `GET /bgm`, stream | 4–6 | asset BGM |
| B5 | `threads_preview_scrape` + `threads_list_templates/bgm` (REST+MCP+Code Mode+snapshot) | 3–4 | B2,B4 |
| C1 | Meme/GIF/SFX: schema 8 cảm xúc, 15 SFX slug, catalog, REST list/upload/delete (magic bytes, path traversal, 403 built-in), `.loop.mp4` | 10–12 | asset |
| C2 | Template `gameplay_meme_punchline` + MemePunchlineCard + AI Director pairing | 8–10 | C1 |
| D | Web UI `/threads` 6 bước + ResourceLibraryDrawer | 14–18 | B,C |
| E | AI Director LLM (agy CLI / OpenAI-compat) + fallback rule | 6–8 | tùy chọn, nên tách |
Tổng ~70–90h; B (tối thiểu có giá trị) ~25–35h. Khuyến nghị: làm A → B1–B5 → rồi mới C/D/E; mỗi đợt PR nhỏ (<400 dòng logic), test thật, CODE_MODE.md đồng bộ, báo Boss đồng bộ Juno khi đổi Code Mode.

## 3. Hiệu năng render (đầu vào cho TechLead)
- Hiện 45s ≈ 160s render (CPU, libx264 do máy không NVENC; concurrency 6). Thêm reaction/meme/GIF tăng cảnh/lớp, GIF dùng `.loop.mp4` + `OffthreadVideo` (an toàn RAM). Mẫu `pinned_grid_dark` (nền CSS, không video) nhanh hơn rõ.
- Chưa đo; đề xuất đo trước/sau từng đợt (đợt B2/B3). Nếu vượt ~4–5 phút/45s: giảm fps xuất 60→30 (mặc định đang 60), giảm overlay/blur, giới hạn 1 GIF cùng lúc. Nâng Remotion hoặc đổi kiến trúc: CHƯA thấy cần; chưa kiểm tra.
- Rủi ro: đổi khung mới làm lệch đồng bộ audio/timeline (cần test frame-accurate); GTX 1650 4GB VRAM, RAM 14GB; bundle Remotion phải browser-safe (0 `node:*`) — lỗi này từng xảy ra (3480e96).

## 4. Asset & giấy phép (chỉ nguồn sạch)
| Kho | Cách lấy đề xuất | License | Ghi chú |
|---|---|---|---|
| BGM | Tự tạo bằng FFmpeg/Python (như cũ: piano/lofi/ambient/inspiring/dramatic 20–30s loop) | tự tạo, không bản quyền bên thứ ba | cách cũ đã dùng |
| SFX 15 slug | Tự tổng hợp (FFmpeg/sox) hoặc CC0 (Freesound lọc CC0, Kenney.nl, OpenGameArt CC0) | CC0 / tự tạo | KHÔNG dùng âm thanh meme có bản quyền (vine boom gốc, rimshot thương mại…) — tự tạo biến thể |
| Meme ảnh | Tự vẽ SVG→webp, hoặc emoji/biểu tượng tự tạo; tránh ảnh meme thật (nhân vật/ảnh người có bản quyền, quyền hình ảnh) | tự tạo / CC0 | rủi ro pháp lý cao nhất của v2.1 |
| GIF động | Tự tạo bằng FFmpeg/Remotion (animation hình học, emoji vector) | tự tạo | cần proxy `.loop.mp4` 540×540 24fps |
| Gameplay nền | Tự quay/ghi hoặc nền CC0 (Pexels/Pixabay có license riêng — cần đọc) | cần xác nhận từng video | hiện chưa có tệp nào; nguồn cũ chưa kiểm tra |
Mọi asset: ghi `manifest.json` kèm `source` + `license`; cấm tải bừa. Nguồn/license của asset cũ KHÔNG còn hồ sơ → chưa kiểm tra.

## 5. Rủi ro tổng
1. Mất mã nguồn cũ: viết lại theo spec, không "khôi phục" → số giờ trên là viết mới.
2. Cào không đăng nhập có trần số reply (§1) → cải thiện UI/asset không tăng comment.
3. Quy mô v2.1 lớn (72 file cũ) → bắt buộc chia đợt, PR nhỏ.
4. License meme/SFX (§4).
5. Thông báo Code Mode: đổi SDK/CODE_MODE.md phải báo Boss → Juno.

## 6. Cần quyết định (Boss/TechLead)
- Có dựng lại toàn bộ v2.1 hay chỉ B (tối thiểu)? Developer đề xuất A + B trước.
- Chấp nhận asset tự tạo (không meme thật)? Developer đề xuất có.
