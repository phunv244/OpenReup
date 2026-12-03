/** Phụ đề ASS: mỗi câu chia thành cụm ≤ maxWords từ, thời gian chia theo số ký tự. */
const fmt = (t) => { const cs = Math.round(t * 100); const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60; return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };

export function chunkWords(text, maxWords = 7) {
  const w = text.split(/\s+/); const chunks = [];
  const n = Math.ceil(w.length / maxWords), size = Math.ceil(w.length / n);
  for (let i = 0; i < w.length; i += size) chunks.push(w.slice(i, i + size).join(" "));
  return chunks;
}

export function buildAss(sentences, timeline, { width = 1080, height = 1920, marginV = 470 } = {}) {
  const head = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Default,Noto Sans,58,&H00FFFFFF,&H00FFFFFF,&H00101010,&HA0000000,-1,0,0,0,100,100,0,0,3,10,0,2,70,70,${marginV},1\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n`;
  const lines = [];
  for (const s of sentences) {
    const tl = timeline.find((x) => x.id === s.id);
    const chunks = chunkWords(s.text);
    const total = chunks.reduce((a, c) => a + c.length, 0);
    let t = tl.start;
    for (const c of chunks) { const d = ((tl.end - tl.start) * c.length) / total; lines.push(`Dialogue: 0,${fmt(t)},${fmt(t + d)},Default,,0,0,0,,${c.replace(/[{}]/g, "")}`); t += d; }
  }
  return head + lines.join("\n") + "\n";
}
