#!/usr/bin/env node
// Agy giả cho test: không gọi mạng. Hành vi mỗi lần gọi lấy từ FAKE_AGY_SEQ (vd "timeout,ok"), đếm bằng tệp FAKE_AGY_STATE.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const prompt = args[args.indexOf("--print") + 1] ?? "";
const seq = (process.env.FAKE_AGY_SEQ || "ok").split(",");
const state = process.env.FAKE_AGY_STATE;
let n = 0;
if (state) { n = existsSync(state) ? Number(readFileSync(state, "utf8")) : 0; writeFileSync(state, String(n + 1)); }
if (process.env.FAKE_AGY_LOG) appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify({ args: args.filter((a) => a !== prompt) })}\n`);
const mode = seq[Math.min(n, seq.length - 1)];

const grab = (label) => { const i = prompt.indexOf(`${label}:\n`); return i < 0 ? null : JSON.parse(prompt.slice(i + label.length + 2).split("\n")[0]); };
const reply = (response, extra = {}) => {
  process.stdout.write(JSON.stringify({ conversation_id: "fake", status: "SUCCESS", response, duration_seconds: 0.5, num_turns: 1, usage: { input_tokens: 1000, output_tokens: 200, thinking_tokens: 50, total_tokens: 1250 }, ...extra }));
};

function validOutput() {
  const topic = grab("DỮ LIỆU TIN"), visuals = grab("DANH SÁCH HÌNH");
  const ids = visuals.length ? visuals.map((v) => v.id) : [`g-${topic.id}`];
  const src = [topic.sources[0].id];
  let k = 0;
  const seg = (section, text, extra = {}) => ({ section, text, source_ids: src, visual_ref: ids[Math.floor(k++ / 2) % ids.length], motion: "zoom_in", focus: [0.5, 0.4], overlay_type: "none", ...extra });
  const out = [seg("title", "Đây là phần mở đầu thử nghiệm của tin.", { source_ids: [], overlay_type: "lower_third", lines: [topic.title] })];
  // tin có fact disputed: agy thật phải nêu chỗ còn tranh cãi (validator: disputed_missing)
  const hasDisputed = (topic.facts ?? []).some((f) => f.status === "disputed");
  out.push(seg("body", hasDisputed ? "Số liệu thương vong khác nhau giữa các nguồn và chưa kiểm chứng độc lập." : "Câu thân bài thứ nhất do tác nhân giả lập viết ra."), seg("body", "Câu thân bài thứ hai nói thêm về diễn biến chính."));
  if (prompt.includes("Bản short:")) return { segments: out };
  out.push(seg("background", "Bối cảnh được tóm lược bằng một câu thử nghiệm."));
  for (const p of topic.parties) out.push(seg("parties", `Phía ${p.name.replace(/\s*\(.*?\)/g, "")} có lập trường riêng trong tin này.`, { source_ids: p.source_ids, overlay_type: "lower_third", party: p.name.replace(/\s*\(.*?\)/g, "") }));
  out.push(seg("analysis", "Ý nghĩa của sự kiện được nêu ngắn gọn ở đây."));
  out.push(seg("watch_next", "Cần theo dõi các diễn biến tiếp theo trong ngày.", { source_ids: [] }));
  return { segments: out };
}

switch (mode) {
  case "ok": reply(JSON.stringify(validOutput())); break;
  case "fenced": reply("```json\n" + JSON.stringify(validOutput()) + "\n```"); break;
  case "copy": { const o = validOutput(); const t = grab("DỮ LIỆU TIN"); o.segments[1].text = process.env.FAKE_AGY_COPY || t.title; reply(JSON.stringify(o)); break; }
  case "garbage": process.stdout.write("không phải JSON"); break;
  case "bad": reply("xin lỗi, tôi không thể trả JSON"); break;
  case "badshape": reply(JSON.stringify({ items: [] })); break;
  case "novisual": { const o = validOutput(); o.segments[1].visual_ref = "v-khong-ton-tai"; reply(JSON.stringify(o)); break; }
  case "fail": process.stderr.write("lỗi giả lập\n"); process.exit(3); break;
  case "stdin": process.stdin.resume(); process.stdin.on("end", () => reply(JSON.stringify(validOutput()))); break;
  case "hang": {
    const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
    if (process.env.FAKE_AGY_PIDFILE) writeFileSync(process.env.FAKE_AGY_PIDFILE, String(child.pid));
    setInterval(() => {}, 1000);
    break;
  }
  case "nasams": { const o = validOutput(); o.segments[2].text = "Hệ thống NASAMS bị phá hủy theo một nguồn tin duy nhất."; reply(JSON.stringify(o)); break; }
  case "grandchild": {
    // Tiến trình cháu TÁCH NHÓM, giữ stdout của agy ~25 s: nếu runAgy chờ "close" thì mất 25 s.
    const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},25000)"], { stdio: ["ignore", "inherit", "ignore"], detached: true });
    if (process.env.FAKE_AGY_PIDFILE) writeFileSync(process.env.FAKE_AGY_PIDFILE, String(child.pid));
    child.unref();
    setInterval(() => {}, 1000);
    break;
  }
  default: process.exit(9);
}
