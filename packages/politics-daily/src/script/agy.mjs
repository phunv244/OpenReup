/**
 * Viết kịch bản MỘT tin bằng agy (Antigravity CLI): stdin đóng, timeout cứng + giết cả nhóm tiến trình,
 * kiểm JSON, kiểm cấu trúc và trùng chuỗi 8 từ. Thử lại 1 lần; vẫn sai thì dùng template và ghi lý do.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FORMATS, MOTIONS, OVERLAY_TYPES, TOPIC_SECTION_ORDER, buildSourcesLine, toScriptVisual } from "./format.mjs";
import { splitSubtitle } from "./subtitle.mjs";
import { assignVisuals, dropCopied, topicItems } from "./template.mjs";
import { findBannedTerm } from "../adapter/research-brief.mjs";
import { briefCorpus, ngramSet, scanCopied, quotesOf, validateScript } from "./validate.mjs";

export const PROMPT_VERSION = "v2"; // v2: dặn nêu câu disputed; tùy chọn lowerThird
/** Id model của agy đã gồm mức suy luận (…-low|medium|high|xhigh); `--effort` đi kèm sẽ bị agy từ chối. */
export const DEFAULT_MODEL = "gemini-4-neon-low";
/** Mỗi tin một lần gọi (Boss chốt); tin hỏng/quá giờ chỉ riêng tin đó dùng template. */
export const DEFAULT_ATTEMPTS = 1;
const DAY_MS = 86_400_000;
export const HARD_TIMEOUT_MS = 180_000;

/** JSON schema của đầu ra mong đợi (gửi cho `--json-schema`). */
export const OUTPUT_SCHEMA = {
  type: "object",
  required: ["segments"],
  properties: {
    segments: {
      type: "array",
      items: {
        type: "object",
        required: ["section", "text", "source_ids", "visual_ref", "motion"],
        properties: {
          section: { type: "string", enum: TOPIC_SECTION_ORDER },
          text: { type: "string" },
          source_ids: { type: "array", items: { type: "string" } },
          visual_ref: { type: "string" },
          motion: { type: "string", enum: MOTIONS },
          focus: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
          overlay_type: { type: "string", enum: OVERLAY_TYPES },
          party: { type: "string" },
          lines: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

/** Prompt cho một tin. Chỉ đưa vào dữ liệu của tin đó và danh sách hình (id + depicts). */
export function buildPrompt(topic, visuals, { format = "long", lowerThird = true } = {}) {
  const [lo, hi] = FORMATS[format].targetWordsPerTopic;
  const brief = {
    id: topic.id, title: topic.title, summary: topic.summary, background: topic.background, significance: topic.significance,
    parties: topic.parties.map((p) => ({ name: p.name, position: p.position, source_ids: p.source_ids })),
    facts: topic.facts.map((f) => ({ text: f.text, status: f.status, figures: f.figures, attributed_to: f.attributed_to, source_ids: f.source_ids })),
    watch_next: topic.watchNext, sources: topic.sources.map((s) => ({ id: s.id, outlet: s.outlet })),
  };
  const hasDisputed = topic.facts.some((f) => f.status === "disputed");
  const sections = format === "long" ? "title, body, background, parties, analysis, watch_next" : "title, body";
  return [
    "Bạn là biên tập viên bản tin video chính trị thế giới bằng tiếng Việt. Viết lời đọc cho MỘT tin dưới đây, chỉ dựa trên dữ liệu đã cho, không thêm sự kiện mới.",
    "Yêu cầu:",
    `- Giọng trung lập, tự diễn đạt lại bằng lời của bạn; tuyệt đối không có chuỗi 8 từ liên tiếp trùng với tiêu đề/mô tả nguồn. Số liệu gây tranh cãi phải nêu rõ ai nói và thời điểm.`,
    `- Mỗi phần \`section\` theo đúng thứ tự: ${sections}. Chỉ dùng các phần này (không viết intro/outro).`,
    format === "long" ? `- Phần parties: mỗi bên trong \`parties\` có ít nhất một câu${lowerThird ? ", mỗi câu đặt `overlay_type`=\"lower_third\" và `party`=tên bên đó" : ", mỗi câu đặt `overlay_type`=\"none\" và `party`=tên bên đó"} (giữ tên như dữ liệu). Nêu cả hai phía khi có xung đột.` : "- Bản short: 1 câu title và 1–2 câu body.",
    hasDisputed ? "- Tin này có fact status=\"disputed\": BẮT BUỘC có ít nhất một câu body nêu rõ chỗ còn tranh cãi/chưa kiểm chứng độc lập (ai nói con số nào, các nguồn khác nhau ra sao); không viết như thể số liệu đã chắc chắn." : "",
    `- Tổng khoảng ${lo}–${hi} từ. Mỗi phần tử là MỘT câu nói, tối đa 18 từ, kết thúc bằng dấu câu.`,
    "- Với body/background/parties/analysis: `source_ids` là các id nguồn (lấy từ `sources`) làm cơ sở cho câu đó; không được để trống.",
    "- Mỗi câu chọn đúng 1 hình bằng `visual_ref` (id từ danh sách hình), chọn hình có `depicts` khớp nội dung câu đang nói; các câu liền nhau về cùng một ý thì dùng chung hình (một cảnh dài 5–8 giây ≈ 2–3 câu). Mỗi hình dùng cho tối đa 2 cảnh. Không chọn hình xoay vòng vô nghĩa.",
    `- \`motion\` thuộc ${MOTIONS.join("|")}; \`focus\` là [x,y] trong 0..1 (tâm chuyển động). \`overlay_type\` thuộc ${OVERLAY_TYPES.filter((t) => lowerThird || t !== "lower_third").join("|")}.`,
    visuals.length ? "" : `- Danh sách hình đang rỗng: dùng \`visual_ref\` = "g-${topic.id}" cho mọi câu (đồ họa tự tạo).`,
    "- Chỉ trả về JSON đúng dạng {\"segments\":[{section,text,source_ids,visual_ref,motion,focus,overlay_type,party,lines}]}, không thêm chữ nào ngoài JSON.",
    "",
    "DỮ LIỆU TIN:", JSON.stringify(brief),
    "",
    "DANH SÁCH HÌNH:", JSON.stringify(visuals.map((v) => ({ id: v.id, match: v.match, depicts: v.depicts }))),
  ].join("\n");
}

/** Lấy JSON từ câu trả lời (có thể bọc ```json). Ném Error nếu không parse được. */
export function extractJson(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch { /* thử lấy từ { đầu đến } cuối */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("không có JSON trong câu trả lời");
  return JSON.parse(t.slice(a, b + 1));
}

const agyBin = () => process.env.AGY_BIN || path.join(os.homedir(), ".local", "bin", "agy");

/**
 * Chạy agy một lần. Không bao giờ ném: trả { status: "ok"|"timeout"|"error", ms, ... }.
 * `bin`/`binArgs` cho phép thay agy giả trong test.
 */
export function runAgy(prompt, { model = DEFAULT_MODEL, timeoutMs = HARD_TIMEOUT_MS, bin = agyBin(), binArgs = [], schemaFile, cwd = os.tmpdir(), env = process.env } = {}) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const args = [...binArgs, "--print", prompt, "--output-format", "json", "--model", model, "--print-timeout", `${Math.max(1, Math.floor(timeoutMs / 1000) - 10)}s`];
    if (schemaFile) args.push("--json-schema", schemaFile);
    let child, out = "", errOut = "", timedOut = false, done = false;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve({ ms: Date.now() - t0, ...r }); };
    try { child = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true }); }
    catch (e) { return resolve({ status: "error", ms: 0, message: e.message }); }
    const killGroup = () => { try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* đã thoát */ } } };
    // Hết giờ: trả kết quả NGAY, không chờ "close" (tiến trình cháu tách nhóm có thể giữ stdout rất lâu).
    const timer = setTimeout(() => {
      timedOut = true; killGroup();
      child.stdout.destroy(); child.stderr.destroy(); child.unref();
      finish({ status: "timeout", message: `quá ${timeoutMs} ms` });
    }, timeoutMs);
    child.stdout.on("data", (d) => { if (out.length < 4_000_000) out += d; });
    child.stderr.on("data", (d) => { if (errOut.length < 20_000) errOut += d; });
    child.on("error", (e) => finish({ status: "error", message: e.code === "ENOENT" ? `không tìm thấy lệnh ${bin}` : e.message }));
    child.on("close", (code) => {
      killGroup(); // dọn tiến trình con còn sót trong nhóm
      if (timedOut) return;
      if (code !== 0) return finish({ status: "error", message: `mã thoát ${code}: ${errOut.slice(-300).trim()}` });
      try {
        const env_ = JSON.parse(out);
        if (env_.status && env_.status !== "SUCCESS") return finish({ status: "error", message: `agy status=${env_.status}`, raw: env_ });
        const u = env_.usage ?? {};
        finish({ status: "ok", response: String(env_.response ?? ""), usage: { input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0, thinking_tokens: u.thinking_tokens ?? 0, total_tokens: u.total_tokens ?? 0 }, agyMs: Math.round((env_.duration_seconds ?? 0) * 1000), turns: env_.num_turns ?? null });
      } catch (e) { finish({ status: "bad_json", message: `stdout agy không phải JSON: ${e.message}` }); }
    });
  });
}

/** Chuyển đầu ra agy thành segments chuẩn (chưa có id/subtitle). Ném Error nếu cấu trúc sai. */
export function normalizeAgySegments(data, topicId) {
  const list = data?.segments;
  if (!Array.isArray(list) || list.length === 0) throw new Error("thiếu segments[]");
  return list.map((s, i) => {
    if (typeof s?.text !== "string" || !s.text.trim()) throw new Error(`segments[${i}].text rỗng`);
    return {
      section: s.section, topic_id: topicId, text: s.text.replace(/\s+/g, " ").trim(),
      source_ids: Array.isArray(s.source_ids) ? s.source_ids.map(String) : [],
      visual: { ref: String(s.visual_ref ?? ""), motion: s.motion, ...(Array.isArray(s.focus) && s.focus.length === 2 ? { focus: s.focus } : {}) },
      overlay: { type: s.overlay_type ?? "none", ...(s.party ? { party: String(s.party) } : {}), ...(Array.isArray(s.lines) && s.lines.length ? { lines: s.lines.map(String) } : {}) },
    };
  });
}

/**
 * Viết kịch bản một tin bằng agy, dự phòng template.
 * @param {any} topic  tin đã map bởi adapter
 * @param {{ visuals: any[], format?: "long"|"short", rank?: number, corpus?: string[], model?: string, timeoutMs?: number, maxAttempts?: number, bin?: string, binArgs?: string[], briefSha?: string, bannedTerms?: string[], date?: string, cacheTtlDays?: number, cacheDir?: string, run?: typeof runAgy }} o
 * @returns {Promise<{ segments: any[], graphics: any[], mode: "llm"|"template", reason: string, call: object }>}
 */
export async function writeTopic(topic, o) {
  const { visuals, format = "long", rank = topic.rank, model = DEFAULT_MODEL, timeoutMs = HARD_TIMEOUT_MS, maxAttempts = DEFAULT_ATTEMPTS, run = runAgy } = o;
  const scriptVisuals = visuals.map((v) => (v.credit_text ? v : toScriptVisual(v)));
  const corpus = ngramSet(o.corpus ?? briefCorpus({ topics: [topic] }));
  const bannedTerms = o.bannedTerms ?? [];
  const call = { topic_id: topic.id, status: "ok", ms: 0, input_tokens: 0, output_tokens: 0, thinking_tokens: 0, attempts: [], cached: false };

  const cacheKey = o.cacheDir && o.briefSha ? agyCacheKey({ date: o.date, briefSha: o.briefSha, topicId: topic.id, model, format, visuals: scriptVisuals, bannedTerms, lowerThird: o.lowerThird !== false }) : null;
  const cachePath = cacheKey ? path.join(o.cacheDir, `${cacheKey}.json`) : null;
  if (cachePath) {
    try {
      const hit = JSON.parse(await readFile(cachePath, "utf8"));
      const ttlMs = (o.cacheTtlDays ?? 7) * DAY_MS;
      if (!(Date.now() - Date.parse(hit.created_at) <= ttlMs)) { await rm(cachePath, { force: true }); throw new Error("hết hạn"); }
      const check = checkAgyTopic(hit.segments, topic, scriptVisuals, format, corpus, bannedTerms);
      if (!check.reason) return { segments: hit.segments, graphics: check.graphics, mode: "llm", reason: "", call: { ...call, cached: true, status: "ok" } };
    } catch { /* không có cache hợp lệ */ }
  }

  const prompt = buildPrompt(topic, scriptVisuals, { format, lowerThird: o.lowerThird !== false });
  const workDir = await mkdtemp(path.join(os.tmpdir(), "pd-agy-"));
  try {
    const schemaFile = path.join(workDir, "schema.json");
    await writeFile(schemaFile, JSON.stringify(OUTPUT_SCHEMA));
    let lastReason = "";
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const r = await run(prompt, { model, timeoutMs, bin: o.bin, binArgs: o.binArgs, schemaFile, cwd: workDir });
      const rec = { attempt, status: r.status, ms: r.ms, message: r.message ?? "" };
      call.attempts.push(rec);
      call.ms += r.ms;
      for (const k of ["input_tokens", "output_tokens", "thinking_tokens"]) call[k] += r.usage?.[k] ?? 0;
      if (r.status !== "ok") { rec.status = r.status === "error" ? "error" : r.status; lastReason = r.status === "error" ? "error" : r.status; continue; }
      let segments;
      try { segments = normalizeAgySegments(extractJson(r.response), topic.id); }
      catch (e) { rec.status = "bad_json"; rec.message = e.message; lastReason = "bad_json"; continue; }
      const check = checkAgyTopic(segments, topic, scriptVisuals, format, corpus, bannedTerms);
      if (check.reason) { rec.status = check.reason; rec.message = check.message; lastReason = check.reason; continue; }
      call.status = "ok";
      const graphics = check.graphics;
      if (cacheKey) { await mkdir(o.cacheDir, { recursive: true }); await writeFile(cachePath, JSON.stringify({ created_at: new Date().toISOString(), model, segments }, null, 1)); }
      return { segments, graphics, mode: "llm", reason: "", call };
    }
    // dự phòng template cho riêng tin này
    const kept = dropCopied(topicItems(topic, rank, format), corpus, topic);
    const fb = assignVisuals(kept.items, scriptVisuals, { graphicId: `g-${topic.id}` });
    call.status = "fallback";
    call.fallback_reason = lastReason || "error";
    return { segments: fb.items, graphics: fb.graphics, mode: "template", reason: lastReason || "error", call, dropped: kept.dropped };
  } finally { await rm(workDir, { recursive: true, force: true }); }
}

/** Khóa cache: ngày + sha256 bản tin + tin + model + format + phiên bản prompt + hash danh sách hình (id, depicts, ghi công). */
export function agyCacheKey({ date = "", briefSha, topicId, model, format, visuals, bannedTerms = [], lowerThird = true }) {
  const vh = createHash("sha256").update(JSON.stringify(visuals.map((v) => [v.id, v.depicts ?? "", v.match ?? "", v.credit_text ?? ""]))).digest("hex");
  return createHash("sha256").update([date, briefSha, topicId, model, format, PROMPT_VERSION, vh, bannedTerms.join(","), lowerThird ? "lt" : "nolt"].join("|")).digest("hex");
}

/** Kiểm đầu ra agy của một tin: cấu trúc (bad_json) hoặc trùng chuỗi 8 từ (dup8). */
export function checkAgyTopic(segments, topic, scriptVisuals, format, corpusSet, bannedTerms = []) {
  for (const s of segments) {
    const hit = findBannedTerm([s.text, ...(s.overlay?.lines ?? []), s.overlay?.party ?? ""].join(" "), bannedTerms);
    if (hit) return { reason: "banned", message: `chứa chuỗi bị loại trừ "${hit}"` };
  }
  const { hits } = scanCopied(segments.map((s) => s.text), corpusSet, { quotes: quotesOf(topic) });
  if (hits.length) return { reason: "dup8", message: `trùng 8 từ: "${hits[0].gram}"` };
  const withIds = segments.map((s, i) => ({ ...s, id: `x-s${String(i + 1).padStart(2, "0")}`, subtitle_chunks: [s.text] }));
  const fmt = FORMATS[format];
  // subtitle_chunks không do agy quyết định: dựng lại đúng quy tắc trước khi kiểm cấu trúc.
  return structuralCheck(withIds, topic, scriptVisuals, format, fmt, bannedTerms);
}

function structuralCheck(segments, topic, scriptVisuals, format, fmt, bannedTerms = []) {
  const segs = segments.map((s) => ({ ...s, subtitle_chunks: splitSubtitle(s.text, { maxChars: fmt.subtitleMaxChars, maxLines: fmt.subtitleMaxLines }) }));
  const used = new Set(segs.map((s) => s.visual.ref));
  const known = new Set(scriptVisuals.map((v) => v.id));
  const extra = [...used].filter((r) => r.startsWith(`g-${topic.id}`) && !known.has(r)).map((r) => ({ id: r, kind: "graphic", file: null, match: "context", author: "OpenReup", license: "Đồ họa tự tạo", credit_text: "Đồ họa: OpenReup", source_page: null, illustration: false }));
  const script = {
    schema: "openreup.politics-script/2", format, script_mode: "llm", script_mode_reason: "",
    topics: [{ id: topic.id, script_mode: "llm", reason: "", card: { title: topic.shortTitle, sources_line: buildSourcesLine(topic) } }],
    segments: segs, visuals: [...scriptVisuals, ...extra],
  };
  const { errors } = validateScript(script, { brief: { topics: [topic] }, format, partial: true, bannedTerms });
  // Thời lượng cảnh chỉ là cảnh báo ở bước này (chưa có TTS thật); mọi lỗi khác là bad_json.
  if (errors.length) return { reason: "bad_json", message: errors.slice(0, 3).map((e) => `${e.at}: ${e.message}`).join("; ") };
  return { reason: "", graphics: extra };
}
