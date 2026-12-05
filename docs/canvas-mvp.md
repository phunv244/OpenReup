# Canvas MVP — hướng dẫn chạy thử

Workflow thật: **Kịch bản → Đọc lời (VieNeu cục bộ) → Ảnh/nguồn → Dựng video M1 16:9 → Xuất MP4**, trên giao diện canvas C v2.1.

## 1. Khởi động

```bash
cd <thư mục repo>          # nhánh main
node server.mjs            # mặc định cổng 3456 (đổi bằng PORT=...)
```

Mở: **http://localhost:3456/canvas/**

Cần có sẵn trên máy: `.venv` (gói `vieneu`), `packages/politics-daily/node_modules` (Remotion), FFmpeg. Không cần `.env`, không đăng nhập, không gọi API trả phí, không tải phim.

**VieNeu chạy offline.** `pipeline/canvas_tts.py` đặt `HF_HUB_OFFLINE=1` và `TRANSFORMERS_OFFLINE=1`, nên lúc đọc lời không gọi Hugging Face Hub. Model phải có sẵn trong cache máy; thiếu thì node Đọc lời báo `E_TTS_OFFLINE` (tiếng Việt, nêu cách xử lý). Tải model lần đầu: chạy server với `REUP_HF_ONLINE=1` một lần, sau đó bỏ biến này.

## 2. Các bước bấm (kịch bản mẫu + ảnh mẫu)

1. Vào `/canvas/` → hộp **Dự án** tự mở. Gõ tên (tuỳ chọn) → **Tạo từ mẫu**. Dự án có sẵn kịch bản mẫu (4 đoạn, 8 câu) và 4 ảnh mẫu tự vẽ bằng FFmpeg.
2. Bấm **Start** (thanh giữa phía trên). Thanh trạng thái dưới tiêu đề hiện 5 bước; mỗi node đổi nhãn **Chờ → Chạy n% → ✓** (hoặc **Lỗi**).
3. Chờ trên CPU. Số đo thực tế (i5-11400H, đồng thời 1, kịch bản Juno 6 cảnh / 23 câu / 1 360 ký tự → video 69 s): **Đọc lời 4 phút 33 giây + Dựng 6 phút 22 giây ≈ 11 phút**; kịch bản mẫu nhỏ (8 câu) khoảng 3 phút. Thời gian tăng gần tuyến tính theo số câu và số cảnh. Giao diện không bị khoá: vẫn kéo, zoom, mở node khác được.
4. Xong: node **Dựng video** hiện trình phát MP4; node **Xuất MP4** (bấm để mở) hiện đường dẫn tệp và liên kết tải. Tệp nằm ở `data/projects/<slug>-<thời gian>/output/<slug>.mp4` (1920×1080, H.264 + AAC).

### Chuyển kịch bản vào canvas

Có hai đường, chọn một:

| Đường | Dùng khi | Cách làm | Giới hạn |
|---|---|---|---|
| **Nạp JSON** (nút ở thanh trên) | Kịch bản Juno có ảnh + ghi công thật | Chọn tệp `.json` → tạo **dự án mới** (không ghi đè dự án đang mở). Chữ lấy từ JSON, node Kịch bản bị khoá | Tệp ≤ 900 KB trên giao diện (server nhận tối đa 1 MB, vượt → `413 E_JUNO_BIG` "Tệp JSON quá lớn"); ≤ 40 cảnh và **tổng ≤ 200 000 ký tự đếm trên nội dung `input/script.txt` sẽ ghi** (`# <title>`, dòng trống, các `narration` đã trim nối bằng dòng trống, xuống dòng cuối; dài hơn (tiêu đề + lời đọc) đúng 2×số cảnh + 3 ký tự. Ví dụ đo bằng `scriptTextOf`: 40 cảnh có tiêu đề + lời đọc 199 917 ký tự thì `script.txt` dài đúng 200 000 (+83), nằm sát trần nhưng vẫn nạp được; thêm 1 ký tự là `E_SCRIPT_LONG`) → `400 E_SCRIPT_LONG` ngay; `image.file_url` phải là https của `commons|upload|thumb.wikimedia.org` (sai → `E_JUNO_FIELD` kèm vị trí, không chờ tới lúc dựng); `title` ≤ 200, trường ảnh và `on_screen_text` ≤ 500, `narration` ≤ 5000 ký tự; tiêu đề cảnh ≤ 40 ký tự |
| **Dán chữ / Chọn file .txt** (node Kịch bản) | Kịch bản thuần chữ + ảnh tự thêm | Dòng `# Tiêu đề`, mỗi đoạn cách nhau một dòng trống | Chỉ nhận `.txt` UTF-8 (≤ 500 KB); ảnh PNG/JPG/WebP thêm ở node Ảnh / nguồn |

JSON hỏng: giao diện và API (`E_JUNO_JSON`) cùng hiện thông báo tiếng Việt, kèm dòng/cột lỗi khi xác định được (ví dụ "Lỗi ở dòng 3, cột 12"). Tệp trống (hoặc chỉ có khoảng trắng) có câu riêng giống nhau ở cả hai nơi: "Tệp JSON trống. Hãy chọn tệp kịch bản Juno."

### Nhãn "ẢNH TƯ LIỆU", ngày và job

- Nhãn **ẢNH TƯ LIỆU** chỉ hiện khi cảnh được đánh dấu. Trong JSON Juno, đặt `image.is_archival: true` (boolean) ở cảnh đó; không có trường hoặc `false` thì ảnh chỉ có dòng ghi công, không nhãn. (Ở doc `openreup.scenes/1` trường tương ứng là `archival`.)
- Thư mục đầu ra là `output/video/<ngày>-<job>/` với **ngày = trường `date` của kịch bản JSON** (không có `date` thì lấy ngày chạy giờ VN). Job id mới mỗi lần chạy nên hai lần chạy cùng ngày không trùng thư mục.
- **Mỗi lần bấm Start/Chạy lại sinh job id mới** (`r<thời gian><mã ngẫu nhiên>`), nên chạy lại không đụng thư mục cũ. Chỉ khi gọi thẳng CLI `script-video` với `job_id` cố định mà thư mục đã tồn tại thì mới bị từ chối (`E_ARG`, đổi `job_id`).
- Ảnh Wikimedia/URL **tải một lần** vào `output/_s2v/cache/` của dự án (khoá theo URL); dựng lại không cần mạng khi cache còn.
- **Dòng ghi công** trên ảnh Juno do hệ thống tự dựng: `Ảnh: <tác giả> · <giấy phép>`; JSON Juno **không** có trường `credit_text` (chỉ doc `openreup.scenes/1` gọi thẳng `script_to_video` mới đặt được). Dòng này tối đa **1728 px**; vượt thì phần tác giả bị rút gọn (thêm `…`) cho vừa một dòng. Nhãn TƯ LIỆU đứng **cùng dòng** ghi công nếu đủ chỗ, chỉ xuống dòng thứ hai khi không đủ; điều kiện báo lỗi/rút gọn chỉ tính bề rộng dòng ghi công (18 + chữ + 18 px), nên ảnh có hay không có nhãn đều cắt tác giả ở cùng độ dài. Tên tác giả dài quá 200 ký tự bị cắt sơ bộ trước khi đo.
- Phụ đề được ngắt theo cụm nghĩa (không dừng giữa ngày tháng, số liệu, cụm danh từ ghép).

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
  output/   <slug>.mp4 (không ghi đè: thêm -2, -3…), video/<date kịch bản>-<job>/ (đầu ra M1), _s2v/ (cache TTS + ảnh tải về)
  project.json   trạng thái từng node, lần chạy, lỗi
```

`input/sentences.json` do node **Kịch bản** tạo mỗi lần chạy: chữ được chuẩn hoá khoảng trắng, mỗi đoạn tách thành câu tại `.`, `!`, `?`, `…` theo sau là khoảng trắng; mỗi câu là `{id: "sNN#k", text}` (NN = số đoạn bắt đầu từ 01, k = số thứ tự câu trong đoạn **bắt đầu từ 0**, ví dụ `s01#0`, `s01#1`). Dự án nạp từ JSON Juno lấy câu từ `narration` từng cảnh; dự án dán chữ lấy từ đoạn của `script.txt`. Node Đọc lời chỉ đọc tệp này; khoá cache âm thanh gồm giọng, tốc độ và văn bản câu (`sha1(giọng|tốc độ|câu)`), không chỉ văn bản câu.

Thư mục `data/` đã nằm trong `.gitignore`.

## 5. API (`/api/canvas/*`)

`GET /nodes` · `GET|POST /projects` · `GET /projects/:id` · `PUT /projects/:id/script {text}` · `PUT /projects/:id/settings {voice,name?}` · `POST /projects/:id/assets {name,data_base64}` · `POST /projects/:id/assets/sample` · `DELETE /projects/:id/assets/:name` · `POST /projects/:id/run {from?,to?}` · `POST /projects/:id/stop` · `GET /projects/:id/file/(assets|output)/<tên>` (có Range).

## 6. Lỗi thường gặp

- `E_BUSY` (409): dự án đang chạy (không sửa kịch bản/cài đặt/xoá ảnh được); chờ xong hoặc **Stop**.
- `E_NO_IMAGES` (400): bấm Start khi dự án chưa có ảnh → chặn ngay, không tốn TTS.
- `E_IMAGE_BIG` (413): ảnh > 6 MB. `E_IMAGE_TYPE` (400): đuôi/nội dung không phải PNG/JPEG/WebP (kiểm magic bytes) hoặc base64 hỏng.
- `E_SAMPLE` (500): tạo ảnh mẫu lỗi; dự án dở được xoá. Ảnh mẫu dùng ffmpeg (vẽ chữ); thiếu ffmpeg thì dùng ảnh gradient thuần Node.
- Lỗi 500 lạ chỉ trả `E_INTERNAL` "Lỗi nội bộ."; chi tiết nằm trong log server. Ảnh sắp theo tên tệp (chuỗi), nên `10.png` đứng trước `2.png`.
- `E_JUNO_FIELD` (400): JSON Juno thiếu/sai trường; `details` ghi vị trí (vd. `scenes[2].image.file_url`). `E_JUNO_JSON`: tệp không phải JSON (kèm dòng/cột nếu xác định được). `E_SOURCE_LOCKED` (409): dự án đã nạp JSON, chữ lấy từ JSON nên không sửa bằng `PUT /script` — nạp lại JSON hoặc tạo dự án mới. Nút **Nạp JSON** ở thanh trên cùng luôn tạo dự án mới (`POST /api/canvas/projects/import`), dự án đang mở và output cũ giữ nguyên. Lúc nạp kiểm sẵn quy tắc bước dựng: tiêu đề cảnh ≤ 40 ký tự, dòng ghi công ≤ 1728 px; mọi cảnh lỗi báo một lần trong `details`; ghi công quá rộng được tự rút gọn tác giả và trả `warnings`. Giới hạn độ dài: `title` 200, trường ảnh và `on_screen_text` 500, `narration` 5000 ký tự (vượt → `E_JUNO_FIELD`). Quá 40 cảnh → `E_SCRIPT_LONG` ngay, trước mọi lỗi trường.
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
  | `timing.fit_speech` | boolean | `true` (Juno) / `false` (kịch bản thường) | `false` = không chỉnh tốc độ đọc từng cảnh |
  | `timing.fit_min_tempo` / `fit_max_tempo` | số 0.5–1 / số 1–1.5 | 0.75 / 1.15 (atempo áp lần 2 trên giọng đã chỉnh `rate`, nên sàn −25%; không bao giờ đảo chiều `speech_rate` hợp lệ) | `0.8` |
  | `timing.max_tail_sec` | số 0–10 | 1.2 | `1.5` (đuôi im lặng tối đa sau câu cuối mỗi cảnh, trừ cảnh cuối) |
  | `scenes[].image.kind` (alias) | `"event"` \| `"archive"` | không | `"event"` → nhãn `ẢNH SỰ KIỆN`, `"archive"` → `ẢNH TƯ LIỆU` |
  | `scenes[].image.caption` (alias) | chuỗi ≤ 500 | không | `"Nguồn: Reuters"` |
  | `scenes[].narration_tts` (alias) | chuỗi | không | = `tts_text` |
  | `pronunciation_guide` (alias) | `[{text, say_as}]` | không | `[{"text":"Ukrenergo","say_as":"…"}]` |

  `scenes[].duration_sec` (có sẵn từ trước) nay phải từ 0 đến 45 giây. `timing` phải là đối tượng. Độ dài: ở `script`, `scenes[].duration_sec` là độ dài tối thiểu của cảnh (không bao giờ cắt lời đọc); phần dư chia vào nghỉ giữa câu (≤ `max_sentence_gap_sec`) rồi thành đuôi im lặng. Tiếng đọc đổi tốc độ bằng `timing.speech_rate` (hoặc `PUT /projects/:id/settings {"rate":"-15%"}` rồi chạy lại node **Đọc lời**); đổi `rate` hoặc `pronunciations`/`tts_text` làm đọc lại TTS (khoá cache đổi). Chạy lại trên canvas: **Nạp JSON** (dự án mới) → chạy Kịch bản → Đọc lời → Ảnh/nguồn → Dựng video.

  **Tên Juno v2.2 và tên PR #18 đều được nhận** (tên Juno là hợp đồng dữ liệu, tên PR #18 là bí danh; có cả hai thì tên PR #18 thắng):

  | Juno v2.2 | PR #18 | Quy tắc |
  |---|---|---|
  | `image.kind` | `image.label` | `label` thắng `kind`; kind `event` → `ẢNH SỰ KIỆN`, `archive` → `ẢNH TƯ LIỆU`; áp lên màn hình **và** `credits.json` (`label`) |
  | `image.caption` | `image.credit_text` | thứ tự ưu tiên dòng ghi công: `credit_text` > `caption` > "Ghi trên màn hình" trong `visual_note` > "Tác giả · Giấy phép" |
  | `narration_tts` | `tts_text` | TTS đọc `tts_text`/`narration_tts`; phụ đề lấy từ `narration`; cảnh không có thì đọc `narration` có áp từ điển |
  | `pronunciation_guide` | `pronunciations` | gộp; trùng khoá thì `pronunciations` thắng; giới hạn 100 khoá / khoá ≤ 60 / cách đọc ≤ 120 tính trên kết quả đã gộp |

  Trường lạ bị bỏ qua (không lỗi). Tự chỉnh tốc độ đọc (`fit_speech`): mỗi cảnh ở `script` được co/giãn tốc độ đọc sao cho tốc độ cuối (tuyệt đối, so với giọng gốc, đã tính `speech_rate`) nằm trong [`fit_min_tempo`, `fit_max_tempo`] (atempo 0.5–2; đọc chậm thì không bị tăng quá 1.0) để đuôi im lặng ≤ `max_tail_sec`; phần dư còn lại chia vào nghỉ giữa câu có trần. Không đạt → cảnh báo `tail_silence` (không báo lỗi cứng). Cảnh vẫn dài hơn `duration_sec` quá 5 % sau khi khớp (lời quá dài, đã chạm `fit_max_tempo`) → cảnh báo `duration_over` (không chặn; nêu cảnh, tổng giây, số giây vượt). Phụ đề mỗi khối ≥ `subtitle_min_sec` (kể cả sau làm tròn khung 30fps), chỉ ngắn hơn khi không còn chỗ — khi đó ghi cảnh báo `subtitle_short` nêu số khung và giây thật (< ngưỡng); khối đủ ngưỡng sau làm tròn khung (vd 1,026 s = 31 khung ≥ 1 s) không bị báo. `build-report.json` (`s2v.speech_fit`) liệt kê từng cảnh được khớp tốc độ: `[{scene_id, factor, tempo, reason, clamped, pad_sec}]`. `image.kind` ngoài `event|archive` → cảnh báo `scenes[i].image.kind` (bỏ qua, không lỗi). Ghi công quá rộng vì `credit_text`/`caption`/`visual_note` → lỗi nêu đúng trường đó (rút ngắn nội dung); chỉ khi dòng tự dựng từ tác giả/giấy phép mới rút tên tác giả hoặc báo `image.license`.
  `credits.json` mỗi ảnh có `label` đúng nhãn hiện trên màn hình.
- `E_INTERRUPTED`: server khởi động lại giữa lúc chạy → bấm **Start** lại (bước đã xong vẫn giữ trạng thái nếu chạy lại từ node đó).
- `E_TTS_ENGINE`: thiếu gói `vieneu` trong `.venv` hoặc tên giọng sai. `E_TTS_OFFLINE`: model VieNeu chưa có trong cache; chạy một lần với `REUP_HF_ONLINE=1` để tải.
- `E_PLAN`/`E_MEDIA` từ M1: chữ phủ không vừa khung / tư liệu lỗi; xem `details` trong panel.
