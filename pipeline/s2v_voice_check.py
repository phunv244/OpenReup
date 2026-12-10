"""Kiểm giọng VieNeu có thật TRƯỚC khi đọc câu nào (script_to_video). Không nạp model.
Dùng: python pipeline/s2v_voice_check.py <vieneu:<preset> | vieneu-clone:<slug>>
Lỗi: in @@ERROR {code,message} ra stderr, thoát 1."""
import importlib.util
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pipeline.paths import DATA_DIR  # noqa: E402


def fail(code, message):
    print("@@ERROR " + json.dumps({"code": code, "message": message}, ensure_ascii=False), file=sys.stderr, flush=True)
    sys.exit(1)


def preset_names():
    """{tên hoặc bí danh} và [tên] của các preset đi kèm gói vieneu (đọc tệp dữ liệu, không import gói)."""
    spec = importlib.util.find_spec("vieneu")
    if spec is None or not spec.submodule_search_locations:
        fail("E_TTS_ENGINE", "Chưa cài VieNeu-TTS: chạy  uv pip install --python .venv/bin/python vieneu")
    try:
        data = json.loads((Path(spec.submodule_search_locations[0]) / "assets" / "voices_v3_turbo.json").read_text("utf-8"))
        presets = data["presets"]
    except Exception as e:
        fail("E_TTS_ENGINE", f"Không đọc được danh sách giọng của gói vieneu: {type(e).__name__}")
    known = set(presets)
    for v in presets.values():
        known.update(v.get("aliases") or [])
    return known, list(presets)


def main(argv):
    voice = argv[1] if len(argv) > 1 else ""
    kind, _, name = voice.partition(":")
    if kind == "vieneu-clone":
        if importlib.util.find_spec("vieneu") is None:
            fail("E_TTS_ENGINE", "Chưa cài VieNeu-TTS: chạy  uv pip install --python .venv/bin/python vieneu")
        if not (DATA_DIR / "voices" / f"{name}.wav").is_file():
            fail("E_VOICE_NOT_FOUND", f"Không có giọng clone '{name}': thiếu tệp mẫu data/voices/{name}.wav.")
    elif kind == "vieneu":
        known, names = preset_names()
        if name not in known:
            fail("E_VOICE_NOT_FOUND", f"Không có preset VieNeu '{name}'. Gọi list_options hoặc chọn một trong: {', '.join(names)}.")
    else:
        fail("E_ARG", f"Giọng không phải VieNeu: {voice!r}")


main(sys.argv)
