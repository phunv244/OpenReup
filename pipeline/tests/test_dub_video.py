#!/usr/bin/env python3
"""Tự kiểm tra phần lõi không cần mạng/whisper: .venv/bin/python pipeline/tests/test_dub_video.py"""
import atexit
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # gốc repo, để import gói pipeline

# Mọi test ghi vào thư mục tạm (DB, dub_work/...), không đụng data/ và downloads/ thật. Phải đặt trước import pipeline.
_TEST_ROOT = tempfile.mkdtemp(prefix="reup_pytest_")
atexit.register(shutil.rmtree, _TEST_ROOT, ignore_errors=True)
os.environ["REUP_DATA_DIR"] = os.path.join(_TEST_ROOT, "data")
os.environ["REUP_MEDIA_ROOT"] = os.path.join(_TEST_ROOT, "media")

from pipeline import common, job, mix, paths, render, speakers, store, stt, subtitles, translate, tts  # noqa: E402

SR = common.SAMPLE_RATE


def _sine_mp3(path, seconds):
    subprocess.run(
        [paths.FFMPEG_BIN, "-y", "-v", "error", "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
         "-ar", "24000", "-ac", "1", "-b:a", "48k", str(path)],
        check=True,
    )


def test_audio_part_is_sample_exact_and_fits_slots():
    """Chạy ffmpeg thật: câu dài bị tăng tốc/cắt, câu thiếu giọng thành im lặng, tổng mẫu đúng từng mẫu."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        _sine_mp3(tmp / "short.mp3", 1.0)
        _sine_mp3(tmp / "long.mp3", 6.0)
        assert abs(mix.mp3_duration(tmp / "long.mp3") - 6.0) < 0.15
        segs = [{"start": 1.0}, {"start": 3.0}, {"start": 5.0}, {"start": 5.5}]
        mp3s = [tmp / "short.mp3", tmp / "long.mp3", None, tmp / "long.mp3"]
        inputs, graph, total = mix.audio_part_graph(segs, mp3s, 0.0, 10.37)
        assert total == mix.sample_index(10.37) and len(inputs) == 3 and "atempo=1.95" in graph
        cmd = [paths.FFMPEG_BIN, "-y", "-v", "error"]
        for f in inputs:
            cmd += ["-i", f]
        pcm = subprocess.run(
            cmd + ["-filter_complex", graph, "-map", "[out]", "-f", "s16le", "-"], check=True, capture_output=True
        ).stdout
        assert len(pcm) == total * 2
        sec = lambda a, b: pcm[int(a * SR) * 2 : int(b * SR) * 2]
        assert not any(sec(0.0, 0.95))  # im lặng trước câu đầu
        assert any(sec(1.1, 1.5)) and not any(sec(2.6, 2.95))  # câu ngắn phát xong rồi im
        assert any(sec(3.1, 4.9))  # câu dài lấp đầy khoảng trống của nó
        assert not any(sec(5.05, 5.45))  # câu không tạo được giọng -> im lặng
        assert any(sec(5.6, 8.0))


def test_audio_part_bounds_cut_only_at_segment_starts():
    segs = [{"start": round(i * 7.3, 2)} for i in range(1000)]
    bounds = mix.audio_part_bounds(segs, 7300.5)
    assert bounds[0] == 0.0 and bounds[-1] == 7300.5 and len(bounds) == 8
    assert all(b in {s["start"] for s in segs} for b in bounds[1:-1])
    # tổng mẫu các phần = cả timeline, kể cả video 90 tiếng thưa lời thoại
    assert sum(mix.sample_index(b) - mix.sample_index(a) for a, b in zip(bounds, bounds[1:])) == mix.sample_index(7300.5)
    assert mix.audio_part_bounds([], 324000.0) == [0.0, 324000.0]


def test_pick_cut_prefers_longest_silence():
    words = [{"s": 570 + i, "e": 570.9 + i, "w": "x"} for i in range(60)]
    words[35]["e"] = 605.2  # khoảng lặng dài nhất nằm trước từ thứ 36
    words[36]["s"] = 607.0
    cut = stt.pick_cut(words, 600.0, 630.0)
    assert 605.2 < cut < 607.0
    assert stt.pick_cut([], 600.0, 630.0) == 600.0
    assert stt.pick_cut([{"s": 10, "e": 11, "w": "x"}], 600.0, 630.0) == 600.0


def test_words_to_segments_and_loop_guard():
    words = [{"w": "你好。", "s": 0.0, "e": 0.5}, {"w": "走吧", "s": 0.6, "e": 1.0}]
    segs = stt.words_to_segments(words)
    assert [s["zh"] for s in segs] == ["你好。", "走吧"]
    loop = [{"w": "谢谢观看。", "s": i, "e": i + 0.5} for i in range(6)]
    assert len(stt.words_to_segments(loop)) == 2  # Whisper lặp vô hạn -> chỉ giữ 2 lần


def test_part_srt_is_shifted_and_clipped():
    segs = [
        {"start": 598.0, "end": 601.0, "vi": "vắt qua ranh giới"},
        {"start": 700.0, "end": 702.0, "vi": "phần hai"},
        {"start": 10.0, "end": 12.0, "vi": "phần một"},
    ]
    srt = render.build_srt(segs, offset=600.0, window=600.0)
    assert "phần một" not in srt
    assert "00:00:00,000 --> 00:00:01,000\nvắt qua ranh giới" in srt
    assert "00:01:40,000 --> 00:01:42,000\nphần hai" in srt
    assert "25:00:00,000" in render.build_srt([{"start": 90000.0, "end": 90001.0, "vi": "giờ thứ 25"}])


def test_subcover_filter():
    assert subtitles.build_subcover_filter("none", 1280, 720) == ""
    # che phụ đề gốc = xóa kiểu delogo (không còn khối mờ tối)
    assert subtitles.build_subcover_filter("129,577,1024,87", 1280, 720) == "delogo=x=129:y=577:w=1024:h=87:show=0"
    # vùng vượt mép video thì cắt cho vừa (delogo không cho chạm mép)
    assert subtitles.build_subcover_filter("1180,700,500,500", 1280, 720) == "delogo=x=1180:y=700:w=99:h=19:show=0"
    assert subtitles.build_subcover_filter("0,0,50,50", 1280, 720) == "delogo=x=1:y=1:w=50:h=50:show=0"


def test_subtitle_style_and_ass():
    sb = subtitles

    assert sb.clean_style(None) is None and sb.clean_style({}) is None
    st = sb.clean_style({"font": "A,B{x}\nC", "color": "#ff0000", "bg": "javascript", "bg_opacity": 500, "outline_width": -3})
    assert "," not in st["font"] and "{" not in st["font"] and "\n" not in st["font"]  # không phá được dòng Style của ASS
    assert st["color"] == "#FF0000" and st["bg"] == "#000000" and st["bg_opacity"] == 100 and st["outline_width"] == 0
    assert sb._ass_color("#FF8000", 100) == "&H000080FF" and sb._ass_color("#FF8000", 0) == "&HFF0080FF"
    ass = sb.build_ass([(0, 2.5, "Xin {chào}\nbạn")], 1280, 720)
    assert "PlayResY: 720" in ass and "Xin chào\\Nbạn" in ass
    assert ass.count("Dialogue: 0,") == 1 and ass.count("Dialogue: 1,") == 1  # mặc định: có nền + chữ
    assert "Dialogue: 0," not in sb.build_ass([(0, 1, "a")], 1280, 720, "none", sb.clean_style({"bg_opacity": 0}))
    # vùng che: chữ căn giữa trong vùng: lề trái/phải theo vùng, đáy chữ phía trên mép dưới vùng
    lay = sb.layout("128,576,1024,86", 1280, 720)
    assert lay["ml"] == 132 and lay["mr"] == 132 and lay["cover"]
    assert (lay["cx"], lay["cy"]) == (640, 619)  # tâm vùng
    assert lay["size"] == round(86 / 2.6)  # vừa 2 dòng trong vùng
    assert "{\\an5\\pos(640,619)}" in sb.build_ass([(0, 1, "a")], 1280, 720, "128,576,1024,86")
    assert sb.layout("none", 1280, 720)["size"] == 40  # 16/288 chiều cao


def test_agy_model_argument():
    """Chọn model thì gọi `agy --model <id>` (id đã gồm mức suy nghĩ); chưa chọn thì giữ `--effort low` như cũ."""
    import json as _json
    import types

    calls = []

    def fake_run(cmd, **kw):
        calls.append(cmd)
        out = _json.dumps({"structured_output": {"translations": [{"id": 1, "vi": "x"}]}})
        return types.SimpleNamespace(returncode=0, stdout=out, stderr="")

    real = translate.subprocess.run
    translate.subprocess.run = fake_run
    try:
        for model in ["", "gemini-4-neon-high"]:
            t = translate.Translator.__new__(translate.Translator)
            t.agy_model = model
            t._call_agy("p")
    finally:
        translate.subprocess.run = real
    default, chosen = calls
    assert "--effort" in default and "low" in default and "--model" not in default
    assert chosen[chosen.index("--model") + 1] == "gemini-4-neon-high" and "--effort" not in chosen


def test_delogo_matches_js():
    assert render.build_delogo_filter("top-right", 1920, 1080) == "delogo=x=1411:y=16:w=480:h=73:show=0"
    assert render.build_delogo_filter("none", 1920, 1080) == ""
    assert render.build_delogo_filter("both-top", 1280, 720).count("delogo=") == 2
    assert render.build_delogo_filter("10,20,300,60", 1920, 1080) == "delogo=x=10:y=20:w=300:h=60:show=0"


def test_cluster_speakers_and_voice_map():
    import numpy as np

    rng = np.random.default_rng(0)
    a, b = rng.normal(size=192), rng.normal(size=192)
    # 2 người nói xen kẽ + 1 câu rất ngắn: câu ngắn phải được gán theo nhóm gần nhất, không thành nhân vật mới
    raw = [a, b, a, b, a, b, a, b, a * 0.9 + b * 0.1]
    emb = np.stack([v + rng.normal(scale=0.15, size=192) for v in raw])
    emb /= np.linalg.norm(emb, axis=1, keepdims=True)
    durs = np.array([3.0, 2, 3, 2, 3, 2, 3, 2, 0.4])
    lab = speakers.cluster_speakers(emb, durs)
    assert list(lab) == [0, 1, 0, 1, 0, 1, 0, 1, 0], lab  # 0 = người nói nhiều nhất

    segs = [{"start": i, "end": i + du, "speaker": f"NV{l + 1}", "_f0": 120 if l == 0 else 280}
            for i, (l, du) in enumerate(zip(lab, durs))]
    vm = speakers.auto_voice_map(segs, "vieneu-clone:longtieng")
    assert vm["NV1"]["voice"] == "vieneu-clone:longtieng" and vm["NV1"]["gender"] == "male"
    assert vm["NV2"]["gender"] == "female" and vm["NV2"]["voice"] in speakers.AUTO_VOICES["female"]
    # Giọng của dự án được ưu tiên, nhưng không gán giọng nam cho nhân vật nữ khi còn giọng nữ khác
    vm = speakers.auto_voice_map(segs, "vieneu-clone:longtieng", ["vieneu-clone:longtieng", "vieneu:Hải Đăng", "vieneu:Mai Anh"])
    assert vm["NV2"]["voice"] == "vieneu:Mai Anh", vm

    # Phân vai: NV1 nói chủ yếu câu của 江云 (đã cấu hình giọng), NV2 là nhân vật AI mới gặp; 1 câu lạc không đổi kết quả
    for s, who in zip(segs, ["江云", "小红", "江云", "小红", "江云", "小红", "江云", "", "小红"]):
        s["who"] = who
    chars = [{"zh": "江云", "vi": "Giang Vân", "voice": "vieneu:Hải Đăng"}, {"zh": "小红", "vi": "Tiểu Hồng"}]
    cast = speakers.match_characters(segs, chars, {"江云"})
    assert cast["NV1"] == {"zh": "江云", "name": "Giang Vân", "is_new": False, "voice": "vieneu:Hải Đăng"}, cast
    assert cast["NV2"]["name"] == "Tiểu Hồng" and cast["NV2"]["is_new"] and cast["NV2"]["voice"] == "", cast
    vm = speakers.auto_voice_map(segs, "vieneu-clone:longtieng", None, {"NV1": "vieneu:Hải Đăng"})
    assert vm["NV1"]["voice"] == "vieneu:Hải Đăng" and vm["NV2"]["voice"] in speakers.AUTO_VOICES["female"], vm
    # Nhóm chỉ có 1 câu ghi tên: chưa đủ căn cứ, để "chưa rõ"
    assert speakers.match_characters([{"start": 0, "end": 2, "speaker": "NV1", "who": "江云"}], chars, set()) == {}


def test_auto_voices_skip_hidden():
    segs = [{"start": i * 5, "end": i * 5 + 5 - i * 0.5, "speaker": f"NV{i + 1}", "_f0": 280 if i % 2 else 120}
            for i in range(6)]
    # Dùng đúng file cấu hình đang ship trong repo
    shipped = Path(__file__).resolve().parents[2] / "data" / "voice-visibility.json"
    cfg = json.loads(shipped.read_text(encoding="utf-8"))
    target = tts.VOICES_DIR.parent / "voice-visibility.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    old_env = os.environ.pop("REUP_SHOW_ALL_VOICES", None)
    try:
        target.write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
        assert speakers.selectable_voices("male") == ["vieneu:Thiện Minh", "vieneu:Hải Đăng"]
        assert speakers.selectable_voices("female") == ["vieneu:Ngọc Huyền"]
        vm = speakers.auto_voice_map(segs, "vieneu-clone:longtieng")
        picked = {v["voice"] for v in vm.values()}
        assert not picked & set(cfg["hidden"]), vm
        # Giọng đã ẩn nhưng người dùng chọn sẵn cho nhân vật thì vẫn giữ
        vm = speakers.auto_voice_map(segs, "vieneu-clone:longtieng", None, {"NV2": "vieneu:Mai Anh"})
        assert vm["NV2"]["voice"] == "vieneu:Mai Anh", vm
        os.environ["REUP_SHOW_ALL_VOICES"] = "1"
        assert speakers.selectable_voices("female") == speakers.AUTO_VOICES["female"]
        del os.environ["REUP_SHOW_ALL_VOICES"]
        target.write_text(json.dumps({**cfg, "enabled": False}), encoding="utf-8")
        assert speakers.selectable_voices("male") == speakers.AUTO_VOICES["male"]
    finally:
        target.unlink(missing_ok=True)
        if old_env is not None:
            os.environ["REUP_SHOW_ALL_VOICES"] = old_env


def test_segments_db_roundtrip():
    old = store.DB_PATH
    with tempfile.TemporaryDirectory() as tmp:
        store.DB_PATH = Path(tmp) / "t.db"
        try:
            segs = [{"id": 1, "start": 0.0, "end": 1.5, "zh": "大家好", "vi": "Chào mọi người", "speaker": "NV2"},
                    {"id": 2, "start": 2.0, "end": 3.0, "zh": "走", "vi": ""}]
            store.save_segments("job_a", segs)
            store.save_segments("job_b", segs[:1])
            store.save_segments("job_a", segs)  # ghi lại không nhân đôi
            assert store.load_segments("job_a") == segs
            assert len(store.load_segments("job_b")) == 1 and store.load_segments("khong_co") == []
        finally:
            store.DB_PATH = old


def test_voice_ref_candidates():
    from pipeline import voice_tool as vt

    sr = 16000
    sp = lambda a, b: {"start": int(a * sr), "end": int(b * sr)}
    # 2 câu sát nhau gộp thành 1 cụm 5 giây; câu lẻ 2 giây bị loại; khoảng nói 20 giây chỉ lấy 7 giây đầu
    got = vt.pick_candidates([sp(0, 2.5), sp(2.7, 5.0), sp(10, 12), sp(30, 50)], sr)
    assert got == [(0.0, 5.0), (30.0, 37.0)], got
    assert vt.pick_candidates([sp(0, 3.4)], sr) == [] and vt.pick_candidates([sp(0, 3.4)], sr, vt.MIN_REF) == [(0.0, 3.4)]


def test_vieneu_voice_parsing():
    # Không nạp mô hình: chỉ kiểm tra cách hiểu tên giọng và chặn đường dẫn lạ.
    assert tts.VieNeuEngine("vieneu:Hải Đăng").preset == "Hải Đăng"
    for bad in ["vieneu-clone:../x", "vieneu-clone:Abc", "vieneu-clone:", "vi-VN-NamMinhNeural", "vieneu:"]:
        try:
            tts.VieNeuEngine(bad)
            raise AssertionError(bad)
        except ValueError:
            pass


def test_gpu_batched_tts_dedup_and_unload():
    """Trên GPU, ensure_all gộp câu trùng, chạy theo lô theo từng giọng, tự vớt câu lỗi và unload sạch mô hình."""
    import numpy as np

    sr = 24000
    tone = np.sin(np.linspace(0, 80, int(sr * 0.5), dtype=np.float32)) * 0.2
    batch_calls = []
    closed = []

    class DummyModel:
        max_batch_size = 4

        def close(self):
            closed.append(True)

    tts.VieNeuEngine._model = DummyModel()
    orig_gpu = tts.tts_will_use_gpu
    orig_model = tts.VieNeuEngine.model
    orig_batch = tts.VieNeuEngine.synth_batch_wavs
    orig_single = tts.VieNeuEngine.synth_mp3
    try:
        tts.tts_will_use_gpu = lambda: True
        tts.VieNeuEngine.model = classmethod(lambda cls: cls._model)

        def fake_batch(self, texts):
            batch_calls.append((self.preset, list(texts)))
            # câu "lỗi lô" trả mảng rỗng để kiểm tra đường vớt lẻ từng câu
            return [np.zeros(0, dtype=np.float32) if t == "lỗi lô" else tone for t in texts], sr

        def fake_single(self, text, out):
            return tts.VieNeuEngine._wav_to_mp3(tone, sr, out)

        tts.VieNeuEngine.synth_batch_wavs = fake_batch
        tts.VieNeuEngine.synth_mp3 = fake_single

        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            jb = job.Job("test_gpu_tts")
            jb.work = tmp / "work"
            prog = job.Progress(jb, 60.0, False)
            engine = tts.TTS(tmp / "tts", "vieneu:Thiện Minh", 2, prog)
            items = [
                ("Xin chào", "vieneu:Thiện Minh"),
                ("Xin chào", "vieneu:Thiện Minh"),  # câu lặp lại trong video dài -> chỉ tổng hợp 1 lần
                ("Đi thôi", "vieneu:Thiện Minh"),
                ("lỗi lô", "vieneu:Thiện Minh"),   # vớt lại bằng synth_mp3
                ("", "vieneu:Thiện Minh"),
            ]
            # Có GPU: câu dịch xong chỉ xếp hàng, tới khi Nhận diện nhả VRAM (gpu_go) mới được đọc.
            engine.gpu = True
            engine.prewarm([("Đọc sớm", "vieneu:Thiện Minh")])
            assert not engine.prewarmed and not engine.path("Đọc sớm").exists()
            engine.gpu_go()
            outs = engine.ensure_all(items)
            assert engine.path("Đọc sớm").exists()
            engine.pool.shutdown()
            assert len(batch_calls) == 1 and batch_calls[0] == ("Thiện Minh", ["Xin chào", "Đi thôi", "lỗi lô"])
            assert outs[0] == outs[1] and outs[0] is not None and outs[2] is not None and outs[3] is not None and outs[4] is None
            assert prog.tts_done == len(items)
            tts.VieNeuEngine.unload()
            assert tts.VieNeuEngine._model is None and closed == [True]
    finally:
        tts.VieNeuEngine._model = None
        tts.tts_will_use_gpu = orig_gpu
        tts.VieNeuEngine.model = orig_model
        tts.VieNeuEngine.synth_batch_wavs = orig_batch
        tts.VieNeuEngine.synth_mp3 = orig_single


def test_video_encode_args_and_render_parts():
    """Kiểm tra chọn NVENC/CPU và xuất thật 1 đoạn video có xóa logo + phụ đề."""
    args_cpu, used = render.video_encode_args(1_200_000, "cpu")
    assert not used and "libx264" in args_cpu and "1200000" in args_cpu
    args_nv, used_nv = render.video_encode_args(1_200_000, "nvenc")
    assert used_nv and "h264_nvenc" in args_nv and "-cq" in args_nv

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        src = tmp / "in.mp4"
        subprocess.run(
            [paths.FFMPEG_BIN, "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=duration=1.5:size=640x360:rate=15",
             "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", str(src)],
            check=True,
        )
        jb = job.Job("test_render")
        jb.work = tmp / "work"
        jb.parts_dir = jb.work / "parts"
        prog = job.Progress(jb, 1.5, True)
        st = src.stat()
        segs = [{"start": 0.1, "end": 1.2, "vi": "Thử xuất GPU"}]
        concat = render.render_parts(
            jb, src, segs, 1.5, True, render.build_delogo_filter("top-right", 640, 360),
            [st.st_size, int(st.st_mtime)], prog, size=(640, 360), encoder="auto",
        )
        lines = concat.read_text(encoding="utf-8").strip().splitlines()
        assert len(lines) == 1
        part_mp4 = Path(lines[0].split("'")[1])
        assert part_mp4.exists() and part_mp4.stat().st_size > 1000



def test_paths_from_args():
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        assert store.story_project_path("a", d) == d / "a.json"  # dạng cũ
        (d / "a").mkdir()
        (d / "a" / "project.json").write_text("{}")
        assert store.story_project_path("a", d) == d / "a" / "project.json"  # dạng thư mục
        assert store.story_project_path("../a", d) == d / "a" / "project.json"  # không thoát ra ngoài
        ctx = {"name": "x"}
        (d / "a" / "project.json").write_text(json.dumps(ctx))
        assert store.load_story_context("a", d) == ctx
        idx = d / "idx" / "dubbed.json"
        idx.parent.mkdir()
        store.update_dubbed_index({"job_id": "j1", "updated_at": "1"}, idx)
        store.update_dubbed_index({"job_id": "j1", "updated_at": "2"}, idx)
        assert [v["updated_at"] for v in json.loads(idx.read_text())["videos"]] == ["2"]
        assert common.rel_to_base(paths.BASE_DIR / "downloads" / "dubbed") == "downloads/dubbed"
        assert common.from_base("downloads/dubbed") == paths.BASE_DIR / "downloads" / "dubbed"
        assert common.rel_to_base(Path(tmp)) == str(Path(tmp).resolve())
        assert job.Job("j1", Path(tmp) / "w").meta_path == Path(tmp) / "w" / "meta.json"
        assert job.Job("j1").work == job.WORK_ROOT / "j1"


def test_job_id_arg():
    """--job-id: id hợp lệ được dùng, sai định dạng báo lỗi, lệch với file project có sẵn thì báo lỗi và không ghi đè."""
    import json
    import sys

    assert store.check_job_id("", "dub_a_0p5x") == "dub_a_0p5x"  # không truyền: giữ id suy ra
    assert store.check_job_id("dub_a_0p5x", "dub_a_0p5x") == "dub_a_0p5x"
    assert store.check_job_id("job-B_1", "dub_a_0p5x") == "job-B_1"  # chưa có file project: dùng id server cấp
    for bad in ["../x", "a.b", "a b", "..", "x/y", "Việt"]:
        try:
            store.check_job_id(bad, "dub_a_0p5x")
            raise AssertionError(f"phải từ chối {bad!r}")
        except RuntimeError as e:
            assert "không hợp lệ" in str(e)
    try:
        store.check_job_id("dub_b_0p5x", "dub_a_0p5x", Path("p.json"))
        raise AssertionError("phải báo lệch")
    except RuntimeError as e:
        assert "lệch" in str(e)

    # Chạy thật dub_video.py --project với file project có job_id khác: dừng với lỗi, file giữ nguyên.
    with tempfile.TemporaryDirectory() as tmp:
        proj = Path(tmp) / "p.json"
        proj.write_text(json.dumps({"job_id": "dub_a_0p5x", "input_path": str(Path(tmp) / "a.mp4")}))
        before = proj.read_bytes()
        r = subprocess.run([sys.executable, str(paths.BASE_DIR / "pipeline" / "dub_video.py"), "--project", "dub_a_0p5x",
                            "--project-file", str(proj), "--job-id", "dub_b_0p5x"],
                           cwd=tmp, capture_output=True, text=True)
        assert r.returncode != 0 and "lệch" in (r.stdout + r.stderr), r.stdout + r.stderr
        assert proj.read_bytes() == before
        r = subprocess.run([sys.executable, str(paths.BASE_DIR / "pipeline" / "dub_video.py"), "--project", "dub_a_0p5x",
                            "--project-file", str(proj), "--job-id", "../x"], cwd=tmp, capture_output=True, text=True)
        assert r.returncode != 0 and "không hợp lệ" in (r.stdout + r.stderr), r.stdout + r.stderr


def _paths_in_child(env_extra, code):
    """Chạy Python con với env cho trước (bỏ REUP_* của tiến trình cha) để module đọc lại biến lúc import."""
    import json
    import os
    import sys

    env = {k: v for k, v in os.environ.items() if not k.startswith("REUP_")}
    env.update(env_extra)
    out = subprocess.run([sys.executable, "-c", code], cwd=str(paths.BASE_DIR), env=env, check=True,
                         capture_output=True, text=True).stdout
    return json.loads(out.strip().splitlines()[-1])


_PATHS_CODE = """
import json, list_channel_adb as adb
from pipeline import asr, job, store, subtitles, tts
print(json.dumps({k: str(v) for k, v in {
    "models": asr.MODELS_DIR, "asr_settings": asr.SETTINGS_JSON, "fonts": subtitles.FONTS_DIR,
    "videos_json": adb.DEFAULT_JSON, "db": store.DB_PATH, "work": job.WORK_ROOT, "dub_projects": store.PROJECTS_DIR,
    "projects": store.STORY_PROJECTS_DIR, "dubbed": store.DUBBED_INDEX_JSON, "voices": tts.VOICES_DIR, "out": store.DUB_OUT_DIR,
}.items()}))
"""


def test_reup_data_dir_default_is_repo():
    """Không đặt REUP_DATA_DIR/REUP_MEDIA_ROOT: đường dẫn y như trước (data/ và downloads/ trong repo)."""
    p = _paths_in_child({}, _PATHS_CODE)
    data, base = paths.BASE_DIR / "data", paths.BASE_DIR
    assert p["models"] == str(data / "asr_models") and p["asr_settings"] == str(data / "asr_settings.json")
    assert p["db"] == str(data / "openreup.db") and p["work"] == str(data / "dub_work")
    assert p["fonts"] == str(data / "fonts") and p["voices"] == str(data / "voices")
    assert p["videos_json"] == str(data / "videos.json") and p["dubbed"] == str(data / "dubbed.json")
    assert p["dub_projects"] == str(data / "dub_projects") and p["projects"] == str(data / "projects")
    assert p["out"] == str(base / "downloads" / "dubbed")


def test_reup_data_dir_isolates_writes():
    """Đặt REUP_DATA_DIR: asr_models, asr_settings.json, openreup.db... nằm trong thư mục đó, data/ thật không bị ghi."""
    import os

    from pipeline import asr

    real = paths.BASE_DIR / "data"
    watch = [real / "asr_settings.json", real / "openreup.db", real / "openreup.db-wal", real / "asr_models"]
    before = {str(w): (w.exists() and w.stat().st_mtime_ns) for w in watch}
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        env = {"REUP_DATA_DIR": str(tmp / "data"), "REUP_MEDIA_ROOT": str(tmp / "media")}
        p = _paths_in_child(env, _PATHS_CODE)
        for k, v in p.items():
            root = tmp / ("media" if k == "out" else "data")
            assert Path(v).is_relative_to(root), (k, v)
        assert p["models"] == str(tmp / "data" / "asr_models") and p["db"] == str(tmp / "data" / "openreup.db")
        # Ghi thật: set-vad (cần file VAD giả) + mở DB câu thoại
        (tmp / "data" / "asr_models").mkdir(parents=True)
        (tmp / "data" / "asr_models" / asr.VAD_FILE).write_bytes(b"x")
        env_run = {k: v for k, v in os.environ.items() if not k.startswith("REUP_")} | env
        import sys

        subprocess.run([sys.executable, "pipeline/asr.py", "set-vad", "silero"], cwd=str(paths.BASE_DIR), env=env_run,
                       check=True, capture_output=True)
        _paths_in_child(env, "import json; from pipeline import store; store.open_db().close(); print(json.dumps({}))")
        assert (tmp / "data" / "asr_settings.json").read_text() == '{"vad": "silero"}'
        assert (tmp / "data" / "openreup.db").exists()
    after = {str(w): (w.exists() and w.stat().st_mtime_ns) for w in watch}
    assert before == after, (before, after)


def test_resolve_bin_and_gpu_diagnostics():
    """Resolve binary ưu tiên REUP_FFMPEG -> .local/bin -> PATH; gpu_info() đủ 3 tầng và tôn trọng REUP_FORCE_CPU=1."""
    from pipeline import asr

    old_env = os.environ.get("REUP_FFMPEG")
    old_force = os.environ.get("REUP_FORCE_CPU")
    try:
        os.environ["REUP_FFMPEG"] = "/tmp/custom-ffmpeg-bin"
        assert paths.resolve_bin("ffmpeg", "REUP_FFMPEG") == "/tmp/custom-ffmpeg-bin"
        os.environ.pop("REUP_FFMPEG", None)
        local_ff = paths.LOCAL_BIN / "ffmpeg"
        if local_ff.is_file() and os.access(local_ff, os.X_OK):
            assert paths.resolve_bin("ffmpeg", "REUP_FFMPEG") == str(local_ff)

        # Kiểm tra gpu_info() chuẩn 3 tầng
        os.environ.pop("REUP_FORCE_CPU", None)
        g = asr.gpu_info()
        assert {"name", "vram_gb", "cuda", "active_tiers", "total_tiers", "tiers"} <= set(g.keys()), g
        assert g["total_tiers"] == 3 and set(g["tiers"].keys()) == {"stt", "tts", "nvenc"}
        for k, tier in g["tiers"].items():
            assert isinstance(tier["gpu"], bool) and tier["backend"] and tier["detail"], (k, tier)
        assert g["active_tiers"] == sum(1 for t in g["tiers"].values() if t["gpu"])
        assert g["cuda"] == g["tiers"]["stt"]["gpu"]

        # Ép CPU qua REUP_FORCE_CPU=1: cả 3 tầng phải rơi về CPU và probe_nvenc trả False
        os.environ["REUP_FORCE_CPU"] = "1"
        assert common.cpu_forced() is True
        assert asr.cuda_devices() == 0
        assert tts.tts_will_use_gpu() is False
        ok_nv, reason_nv = render.probe_nvenc(force=True)
        assert ok_nv is False and "REUP_FORCE_CPU" in reason_nv
        g_cpu = asr.gpu_info()
        assert g_cpu["cuda"] is False and g_cpu["active_tiers"] == 0
        assert all(not t["gpu"] and "REUP_FORCE_CPU" in t["reason"] for t in g_cpu["tiers"].values())
    finally:
        if old_env is None:
            os.environ.pop("REUP_FFMPEG", None)
        else:
            os.environ["REUP_FFMPEG"] = old_env
        if old_force is None:
            os.environ.pop("REUP_FORCE_CPU", None)
        else:
            os.environ["REUP_FORCE_CPU"] = old_force


if __name__ == "__main__":
    # CI không cài VieNeu-TTS (nặng, kèm model): bỏ qua đúng các test được liệt kê, không bỏ ngầm test nào khác.
    skip = {s.strip() for s in os.environ.get("SKIP_TESTS", "").split(",") if s.strip()}
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            if name in skip:
                print("skip", name)
                continue
            fn()
            print("ok", name)
