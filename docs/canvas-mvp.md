# Canvas MVP — hướng dẫn chạy thử

Workflow thật: **Kịch bản → Đọc lời (VieNeu cục bộ) → Ảnh/nguồn → Dựng video M1 16:9 → Xuất MP4**, trên giao diện canvas C v2.1.

## 1. Khởi động

```bash
cd <thư mục repo>          # nhánh feat/canvas-mvp
node server.mjs            # mặc định cổng 3456 (đổi bằng PORT=...)
```

Mở: **http://localhost:3456/canvas/**

Cần có sẵn trên máy: `.venv` (gói `vieneu`), `packages/politics-daily/node_modules` (Remotion), FFmpeg. Không cần `.env`, không đăng nhập, không gọi API trả phí, không tải phim.

## 2. Các bước bấm (kịch bản mẫu + ảnh mẫu)

1. Vào `/canvas/` → hộp **Dự án** tự mở. Gõ tên (tuỳ chọn) → **Tạo từ mẫu**. Dự án có sẵn kịch bản mẫu (4 đoạn, 8 câu) và 4 ảnh mẫu tự vẽ bằng FFmpeg.
2. Bấm **Start** (thanh giữa phía trên). Thanh trạng thái dưới tiêu đề hiện 5 bước; mỗi node đổi nhãn **Chờ → Chạy n% → ✓** (hoặc **Lỗi**).
3. Chờ khoảng 3 phút trên CPU (đo thực tế: 2 phút 45 giây cho kịch bản mẫu) (VieNeu đọc ~8 câu rồi Remotion dựng). Giao diện không bị khoá: vẫn kéo, zoom, mở node khác được.
4. Xong: node **Dựng video** hiện trình phát MP4; node **Xuất MP4** (bấm để mở) hiện đường dẫn tệp và liên kết tải. Tệp nằm ở `data/projects/<slug>-<thời gian>/output/<slug>.mp4` (1920×1080, H.264 + AAC).

Dùng kịch bản/ảnh của riêng bạn: **Tạo trống** → dán chữ vào node **Kịch bản** (dòng `# Tiêu đề`, mỗi đoạn cách nhau một dòng trống; hoặc **Chọn file .txt**) → bấm node **Ảnh / nguồn** → **Thêm ảnh** (.png .jpg .webp, ≤ 6 MB) hoặc **Dùng ảnh mẫu**. Mỗi đoạn là một cảnh, ảnh gán theo thứ tự tên tệp.

## 3. Thao tác khác

| Việc | Cách làm |
|---|---|
| Mở lại dự án | Bấm tên dự án ở giữa thanh trên → chọn dự án trong danh sách |
| Chạy một node / chạy lại từ node | Bấm node → panel phải → **Chạy node này** / **Chạy lại từ đây** |
| Dừng | **Stop** |
| Đổi giọng | Node **Đọc lời** → panel → ô giọng (`vieneu:<tên>`, mặc định `vieneu:Hải Đăng`) → **Lưu giọng** |
| Pan / zoom | Kéo nền để pan; lăn chuột hoặc nút +/−/vừa khung để zoom |
| Xem lỗi | Node lỗi hiện **mã lỗi** (ví dụ `E_NO_IMAGES`, `E_SCRIPT_EMPTY`) và thông báo; panel phải hiện chi tiết |

Hàng dưới của canvas (Đăng nhập, Muse/Flow, Biến thể Gemini, API trả phí, Đăng video) ghi **Chưa bật**, nút chạy bị khoá; gọi API trực tiếp trả `400 E_NODE_DISABLED`.

## 4. Dữ liệu

```
data/projects/<slug>-<YYYYMMDD-HHMMSS>/
  input/    script.txt, doc.json, sentences.json, m1-input.json
  assets/   ảnh đầu vào
  output/   <slug>.mp4 (không ghi đè: thêm -2, -3…), video/<ngày>-<job>/ (đầu ra M1), _s2v/ (cache TTS)
  project.json   trạng thái từng node, lần chạy, lỗi
```

Thư mục `data/` đã nằm trong `.gitignore`.

## 5. API (`/api/canvas/*`)

`GET /nodes` · `GET|POST /projects` · `GET /projects/:id` · `PUT /projects/:id/script {text}` · `PUT /projects/:id/settings {voice,name?}` · `POST /projects/:id/assets {name,data_base64}` · `POST /projects/:id/assets/sample` · `DELETE /projects/:id/assets/:name` · `POST /projects/:id/run {from?,to?}` · `POST /projects/:id/stop` · `GET /projects/:id/file/(assets|output)/<tên>` (có Range).

## 6. Lỗi thường gặp

- `E_BUSY` (409): dự án đang chạy (không sửa kịch bản/cài đặt/xoá ảnh được); chờ xong hoặc **Stop**.
- `E_NO_IMAGES` (400): bấm Start khi dự án chưa có ảnh → chặn ngay, không tốn TTS.
- `E_IMAGE_BIG` (413): ảnh > 6 MB. `E_IMAGE_TYPE` (400): đuôi/nội dung không phải PNG/JPEG/WebP (kiểm magic bytes) hoặc base64 hỏng.
- `E_SAMPLE` (500): tạo ảnh mẫu lỗi; dự án dở được xoá. Ảnh mẫu dùng ffmpeg (vẽ chữ); thiếu ffmpeg thì dùng ảnh gradient thuần Node.
- Lỗi 500 lạ chỉ trả `E_INTERNAL` "Lỗi nội bộ."; chi tiết nằm trong log server. Ảnh sắp theo tên tệp (chuỗi), nên `10.png` đứng trước `2.png`.
- `E_JUNO_FIELD` (400): JSON Juno thiếu/sai trường; `details` ghi vị trí (vd. `scenes[2].image.file_url`). `E_JUNO_JSON`: tệp không phải JSON. `E_SOURCE_LOCKED` (409): dự án đã nạp JSON, chữ lấy từ JSON nên không sửa bằng `PUT /script` — nạp lại JSON hoặc tạo dự án mới. Nút **Nạp JSON** ở thanh trên cùng luôn tạo dự án mới (`POST /api/canvas/projects/import`), dự án đang mở và output cũ giữ nguyên. Lúc nạp kiểm sẵn quy tắc bước dựng: tiêu đề cảnh ≤ 40 ký tự, dòng ghi công ≤ 1728 px; mọi cảnh lỗi báo một lần trong `details`; ghi công quá rộng được tự rút gọn tác giả và trả `warnings`. Giới hạn độ dài: `title` 200, trường ảnh và `on_screen_text` 500, `narration` 5000 ký tự (vượt → `E_JUNO_FIELD`). Quá 40 cảnh → `E_SCRIPT_LONG` ngay, trước mọi lỗi trường.
- **Trường JSON Juno tuỳ chọn (v2.2; JSON v2.1 không có chúng vẫn chạy, nhận mặc định bản tin)**:

  | Trường | Kiểu | Mặc định | Ví dụ |
  |---|---|---|---|
  | `scenes[].image.label` | chuỗi ≤ 30 ký tự | suy từ `visual_note` ("Ảnh sự kiện…"), không có → `ẢNH TƯ LIỆU` | `"Ảnh vệ tinh"` |
  | `scenes[].image.credit_text` | chuỗi ≤ 500 | "Ghi trên màn hình: Nguồn: X." trong `visual_note` + giấy phép, không có → "Ảnh: Tác giả · Giấy phép" | `"Nguồn: Reuters · CC BY 4.0"` |
  | `scenes[].tts_text` | chuỗi, cùng số câu với `narration` | = `narration` | `"Bốn tin…"` |
  | `pronunciations` | `{từ: cách đọc}` (≤ 100 khoá, khoá ≤ 60, cách đọc ≤ 120 ký tự) | không | `{"Ukrenergo":"U-cren-ner-gô"}` |
  | `timing.scene_gap_sec` | số 0–5 | 0.8 | `1.0` |
  | `timing.sentence_gap_sec` / `max_sentence_gap_sec` | số 0–3 / 0–5 | 0.2 / 0.8 | `0.3` |
  | `timing.fade_in_sec` / `fade_out_sec` | số 0–3 / 0–5 | 0.4 / 1 | `1.5` |
  | `timing.subtitle_min_sec` | số 0–5 | 1 | `0` (tắt gộp) |
  | `timing.duration_mode` | `"script"` \| `"natural"` | `"script"` | `"natural"` = cảnh dài đúng lời đọc, bỏ qua `duration_sec` |
  | `timing.speech_rate` | `"±N%"` (±50, ngoài → `E_JUNO_FIELD`) | `"-10%"` | `"-15%"` |

  `scenes[].duration_sec` (có sẵn từ trước) nay phải từ 0 đến 45 giây. `timing` phải là đối tượng. Độ dài: ở `script`, `scenes[].duration_sec` là độ dài tối thiểu của cảnh (không bao giờ cắt lời đọc); phần dư chia vào nghỉ giữa câu (≤ `max_sentence_gap_sec`) rồi thành đuôi im lặng. Tiếng đọc đổi tốc độ bằng `timing.speech_rate` (hoặc `PUT /projects/:id/settings {"rate":"-15%"}` rồi chạy lại node **Đọc lời**); đổi `rate` hoặc `pronunciations`/`tts_text` làm đọc lại TTS (khoá cache đổi). Chạy lại trên canvas: **Nạp JSON** (dự án mới) → chạy Kịch bản → Đọc lời → Ảnh/nguồn → Dựng video.
- `E_INTERRUPTED`: server khởi động lại giữa lúc chạy → bấm **Start** lại (bước đã xong vẫn giữ trạng thái nếu chạy lại từ node đó).
- `E_TTS_ENGINE`: thiếu gói `vieneu` trong `.venv` hoặc tên giọng sai.
- `E_PLAN`/`E_MEDIA` từ M1: chữ phủ không vừa khung / tư liệu lỗi; xem `details` trong panel.
