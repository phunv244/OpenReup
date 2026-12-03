# politics-daily

Bản tin chính trị hằng ngày (long 16:9, short 9:16). Chạy độc lập, không đụng app 3456.

## edge-tts

Thứ tự ưu tiên: biến môi trường `EDGE_TTS_BIN` > `edgeTtsBin` trong `config/render.json` > lệnh `edge-tts` trong PATH.
`render.json` giữ `"edge-tts"` (không ghi đường dẫn máy). Bản edge-tts cũ (7.2.8) bị Microsoft trả 403; cần ≥ 7.4.

Máy dựng đặt venv riêng bằng biến môi trường, ví dụ trong shell profile hoặc service:

```sh
python3 -m venv ~/.local/share/politics-daily/edge-tts-venv
~/.local/share/politics-daily/edge-tts-venv/bin/pip install 'edge-tts>=7.4'
export EDGE_TTS_BIN=~/.local/share/politics-daily/edge-tts-venv/bin/edge-tts
```

Nếu `EDGE_TTS_BIN` trỏ tới tệp không tồn tại, `resolveEdgeBin` rơi về `edge-tts` trong PATH.

## Trình duyệt dựng (Remotion)

`renderScenesVideo` dựng bằng Chrome Headless Shell. Thứ tự: biến `POLITICS_DAILY_CHROME` (đường dẫn tuyệt đối tới tệp chạy được) > bản Remotion tự quản.
- Đặt `POLITICS_DAILY_CHROME` mà tệp không có/không chạy được → lỗi `E_ARG`, không âm thầm rơi về bản tải về.
- Không đặt: Remotion tìm cache từ thư mục chạy (`<package.json gần nhất từ cwd>/node_modules/.remotion/chrome-headless-shell`). Không thấy mà gói này có cache riêng thì truyền thẳng tệp đó (`browser`: `package-cache`). Không có cache nào thì Remotion **tải Chrome Headless Shell từ mạng ở lần dựng đầu**; báo cáo dựng ghi cảnh báo `browser_download` và trường `browser` (`env` | `remotion` | `package-cache`). `POLITICS_DAILY_CHROME` phải là tệp chạy được, không phải thư mục.
- Máy dựng không có mạng: cài sẵn bản Headless Shell rồi đặt `POLITICS_DAILY_CHROME`.

## Test

```sh
RESEARCH_DIR=/var/www/html/Research npm test   # có test dùng brief thật
POLITICS_DAILY_CI=1 npm test                   # CI: bỏ test cần Research/ffmpeg
```
