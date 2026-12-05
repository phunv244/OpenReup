"""Node "Đọc lời" của canvas: VieNeu TTS cục bộ → wav 48 kHz mono vào cache của script_to_video (khoá sha1(voice|rate|text)[:16]).
Dùng: python pipeline/canvas_tts.py <sentences.json> <cache_dir> <voice> [rate]  (rate "-10%" → atempo 0,9)
sentences.json: [{"id": "...", "text": "..."}]. Lỗi: in @@ERROR {code,message} ra stderr, thoát 1."""
import hashlib, json, os, subprocess, sys, tempfile
from pathlib import Path

# Model VieNeu đã nằm trong cache HuggingFace của máy: đọc offline, KHÔNG gọi huggingface.co (nhanh hơn, chạy được khi mất mạng).
# Chưa có model (lần đầu) thì tải một lần bằng REUP_HF_ONLINE=1; bước này báo lỗi E_TTS_OFFLINE nếu cần.
OFFLINE = os.environ.get("REUP_HF_ONLINE") != "1"
if OFFLINE:
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"

# onnxruntime (bản Linux) mặc định gửi telemetry tới mobile.events.data.microsoft.com:443 khi tạo phiên suy luận;
# disable_telemetry_events() gọi sau import KHÔNG chặn được. Biến môi trường này đọc lúc nạp thư viện nên phải đặt trước mọi import onnxruntime/vieneu.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def fail(code, message):
    print("@@ERROR " + json.dumps({"code": code, "message": message}, ensure_ascii=False), file=sys.stderr, flush=True)
    sys.exit(1)


def main(argv):
    if len(argv) < 4:
        fail("E_ARG", "usage: canvas_tts.py <sentences.json> <cache_dir> <voice> [rate] [key_voice]")
    try:
        items = json.loads(Path(argv[1]).read_text("utf8"))
        if not isinstance(items, list) or not all(isinstance(it, dict) and isinstance(it.get("text"), str) and "id" in it for it in items):
            raise ValueError("sentences.json phải là danh sách {id, text}")
        cache = Path(argv[2]); cache.mkdir(parents=True, exist_ok=True)
    except Exception as e:
        fail("E_INPUT", f"Không đọc được đầu vào: {type(e).__name__}: {e}")
    voice, rate = argv[3], (argv[4] if len(argv) > 4 else "+0%")
    key_voice = argv[5] if len(argv) > 5 else voice  # M1 chỉ nhận tên giọng edge: khoá cache dùng tên đó
    from pipeline.common import FFMPEG_BIN
    import re
    m = re.fullmatch(r"([+-]\d{1,3})%", rate)
    tempo = max(0.5, min(2.0, 1 + int(m.group(1)) / 100)) if m else 1.0  # VieNeu không có tham số tốc độ: áp atempo khi đổi sang wav (giữ cao độ)
    af = [] if abs(tempo - 1) < 1e-9 else ["-af", f"atempo={tempo:.4f}"]
    try:
        from pipeline.tts import VieNeuEngine
        eng = VieNeuEngine(voice)
    except Exception as e:  # thiếu gói vieneu, giọng sai
        fail("E_TTS_ENGINE", str(e))
    if OFFLINE:  # nạp model sớm: thiếu cache thì báo rõ cách tải một lần thay vì lỗi mạng khó hiểu ở câu đầu
        try:
            VieNeuEngine.model()
        except Exception as e:
            # Chỉ lỗi thiếu cache/offline mới là E_TTS_OFFLINE; lỗi khác (thiếu RAM, onnx hỏng…) giữ nguyên nội dung để dễ chẩn đoán.
            name = type(e).__name__
            if isinstance(e, (OSError, FileNotFoundError)) or name in ("LocalEntryNotFoundError", "OfflineModeIsEnabled", "EntryNotFoundError", "RepositoryNotFoundError"):
                fail("E_TTS_OFFLINE", f"Chưa có model VieNeu trong cache máy (chạy offline): {name}. Lần đầu hãy chạy server với REUP_HF_ONLINE=1 để tải model một lần.")
            fail("E_TTS_ENGINE", f"Không nạp được model VieNeu: {name}: {str(e)[:300]}")
    todo = []
    for it in items:
        key = hashlib.sha1(f"{key_voice}|{rate}|{it['text']}".encode()).hexdigest()[:16]
        wav = cache / f"{key}.wav"
        if not wav.exists():
            todo.append((it, wav))
    print(f"@@PROGRESS {json.dumps({'pct': 2, 'label': f'VieNeu: {len(todo)}/{len(items)} câu cần đọc', 'eta': None, 'stage': 1})}", flush=True)
    try:
        for i, (it, wav) in enumerate(todo):
            with tempfile.TemporaryDirectory() as td:
                mp3 = Path(td) / "a.mp3"
                if not eng.synth_mp3(it["text"], mp3):
                    fail("E_TTS_EMPTY", f"VieNeu không tạo được âm thanh cho câu {it['id']}")
                tmp = wav.with_suffix(".part.wav")
                subprocess.run([FFMPEG_BIN, "-y", "-v", "error", "-i", str(mp3), *af, "-ar", "48000", "-ac", "1", "-f", "wav", str(tmp)], check=True)
                tmp.rename(wav)
            pct = 2 + int(96 * (i + 1) / max(len(todo), 1))
            print(f"@@PROGRESS {json.dumps({'pct': pct, 'label': f'Đọc câu {i + 1}/{len(todo)}', 'eta': None, 'stage': 1})}", flush=True)
    except SystemExit:
        raise
    except Exception as e:
        fail("E_TTS_RUN", f"{type(e).__name__}: {e}")
    finally:
        try:
            VieNeuEngine.unload()
        except Exception:
            pass
    print("@@RESULT " + json.dumps({"sentences": len(items), "synthesized": len(todo), "voice": voice}, ensure_ascii=False), flush=True)


main(sys.argv)
