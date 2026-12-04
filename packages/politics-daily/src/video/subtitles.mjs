/**
 * Phụ đề theo câu (D7): mỗi câu chia thành các chunk (`subtitle_chunks`), thời gian chia theo số ký tự trong câu.
 * Không phụ thuộc news/ hay script/. Đầu vào: cảnh đã có mốc start/end và `units` = [{ text, chunks?, sec }] theo thứ tự đọc.
 */

const fmtAss = (t) => { const cs = Math.round(t * 100); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, "0")}:${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const fmtSrt = (t) => { const ms = Math.round(t * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };
const clean = (s) => String(s).replace(/\s+/g, " ").trim();

/** Chia câu theo từ thành các chunk ≤ maxWords khi câu chưa có subtitle_chunks. */
export function fallbackChunks(text, maxWords = 8) {
  const w = clean(text).split(" ").filter(Boolean);
  if (!w.length) return [];
  const n = Math.ceil(w.length / maxWords), size = Math.ceil(w.length / n), out = [];
  for (let i = 0; i < w.length; i += size) out.push(w.slice(i, i + size).join(" "));
  return out;
}

/**
 * @param {{ id: string, start: number, units: { text: string, chunks?: string[], sec: number }[] }[]} scenes  start (giây) của cảnh trong master
 * @returns {{ scene_id: string, start: number, end: number, text: string }[]}  cue liền nhau trong từng câu; không có cue trong đoạn im lặng pad
 */
export function buildCues(scenes) {
  const cues = [];
  for (const s of scenes) {
    let t = s.start;
    for (const u of s.units) {
      const chunks = (u.chunks?.length ? u.chunks : fallbackChunks(u.text)).map(clean).filter(Boolean);
      const total = chunks.reduce((a, c) => a + c.length, 0) || 1;
      let at = t;
      chunks.forEach((c, i) => {
        const end = i === chunks.length - 1 ? t + u.sec : at + (u.sec * c.length) / total;
        cues.push({ scene_id: s.id, start: at, end, text: c });
        at = end;
      });
      t += u.sec;
    }
  }
  return cues;
}

export function cuesToSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${fmtSrt(c.start)} --> ${fmtSrt(c.end)}\n${c.text}\n`).join("\n");
}

/** Văn bản an toàn cho dòng Dialogue: bỏ {} (khối override); "\\" được tách khỏi ký tự sau bằng U+200B để libass không hiểu "\\N", "\\h", "\\an8"… là lệnh. */
export const assText = (t) => String(t).replace(/[\r\n]+/g, " ").replace(/[{}]/g, "").replace(/\\/g, "\\\u200B");

/** ASS: nhãn phụ đề đặt đáy khung; kích thước theo chiều cao khung. */
export function cuesToAss(cues, { width = 1920, height = 1080, fontSize = Math.round(height / 20), marginV = Math.round(height / 14), font = "Noto Sans" } = {}) {
  const head = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Default,${font},${fontSize},&H00FFFFFF,&H00FFFFFF,&H00101010,&HA0000000,-1,0,0,0,100,100,0,0,3,10,0,2,${Math.round(width / 12)},${Math.round(width / 12)},${marginV},1\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n`;
  return head + cues.map((c) => `Dialogue: 0,${fmtAss(c.start)},${fmtAss(c.end)},Default,,0,0,0,,${assText(c.text)}`).join("\n") + "\n";
}
