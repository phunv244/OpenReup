#!/usr/bin/env python3
"""Giọng clone mất file mẫu (vd co-tien đã gỡ) rơi về co-gai-cute, không throw:
.venv/bin/python pipeline/tests/test_voice_fallback.py"""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from pipeline import tts  # noqa: E402


def main() -> None:
    logs = []
    tts.log = logs.append  # bắt log cảnh báo
    with tempfile.TemporaryDirectory() as d:
        vdir = Path(d)
        (vdir / "co-gai-cute.wav").write_bytes(b"x")
        (vdir / "ong-lao.wav").write_bytes(b"x")
        assert tts.resolve_clone_ref("ong-lao", vdir) == vdir / "ong-lao.wav" and not logs
        assert tts.resolve_clone_ref("co-tien", vdir) == vdir / "co-gai-cute.wav"
        assert len(logs) == 1 and "co-tien" in logs[0] and "co-gai-cute" in logs[0], logs
        (vdir / "co-gai-cute.wav").unlink()
        try:
            tts.resolve_clone_ref("co-tien", vdir)
        except FileNotFoundError:
            pass
        else:
            raise AssertionError("thiếu cả giọng thay thế thì phải báo lỗi rõ ràng")

    # VieNeuEngine: voice=vieneu-clone:co-tien (file đã xóa trong data/voices thật của nhánh) không throw
    import importlib.util

    if importlib.util.find_spec("vieneu") is not None:
        assert not (tts.VOICES_DIR / "co-tien.wav").exists()
        eng = tts.VieNeuEngine("vieneu-clone:co-tien")
        assert eng.ref_audio == str(tts.VOICES_DIR / "co-gai-cute.wav"), eng.ref_audio
    print("OK test_voice_fallback")


if __name__ == "__main__":
    main()
