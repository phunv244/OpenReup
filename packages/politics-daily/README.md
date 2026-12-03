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

## Test

```sh
RESEARCH_DIR=/var/www/html/Research npm test   # có test dùng brief thật
POLITICS_DAILY_CI=1 npm test                   # CI: bỏ test cần Research/ffmpeg
```
