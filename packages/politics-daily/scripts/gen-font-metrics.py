#!/usr/bin/env python3
"""Sinh config/fonts/noto-sans-metrics.json (bề rộng tiến theo em) từ Noto Sans Regular/Bold trên máy.
Chạy: python3 scripts/gen-font-metrics.py  (cần Pillow; chỉ chạy khi đổi phông, không chạy trong build)."""
from PIL import ImageFont
import json, os
S = 1000
here = os.path.dirname(os.path.abspath(__file__))
out = {"_note": "Bề rộng tiến (em) của từng ký tự, đo từ Noto Sans trên máy dựng. Dùng cho scripts/ và src/media/text-metrics.mjs; sinh bằng scripts/gen-font-metrics.py.", "fonts": {"Noto Sans": {}}}
ranges = list(range(0x20, 0x250)) + list(range(0x1E00, 0x1F00)) + list(range(0x2010, 0x2040)) + [0x2022, 0x20AB, 0xB7, 0x2026, 0x201C, 0x201D]
for name, path in (("regular", "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"), ("bold", "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf")):
    f = ImageFont.truetype(path, S)
    out["fonts"]["Noto Sans"][name] = {chr(c): round(f.getlength(chr(c)) / S, 4) for c in ranges if f.getlength(chr(c)) > 0}
    out["fonts"]["Noto Sans"][name + "_default"] = round(f.getlength("n") / S, 4)
json.dump(out, open(os.path.join(here, "../config/fonts/noto-sans-metrics.json"), "w"), ensure_ascii=False, separators=(",", ":"))
