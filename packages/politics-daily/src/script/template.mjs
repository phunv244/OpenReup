/**
 * Kịch bản dự phòng bằng template từ các trường của brief (không gọi LLM), cùng bộ chọn hình theo nội dung.
 * Dùng khi agy lỗi/hết hạn mức, hoặc cho intro/headlines/outro.
 */
import { MAX_SCENES_PER_VISUAL, SCENE_MAX_S, SCENE_MIN_S, estimateSeconds, graphicVisual, words } from "./format.mjs";
import { splitClauses, splitSentences } from "./subtitle.mjs";
import { scanCopied, quotesOf } from "./validate.mjs";

/** Phạt (đơn vị như `cost`) khi đổi hình giữa một câu; ≈ 2 s lệch khỏi khung cảnh 5–8 s. */
export const MID_SENTENCE_CUT = 20;
const MOTION_CYCLE = ["zoom_in", "pan_l", "zoom_out", "pan_r"];
const STOP = new Set(["của", "và", "các", "những", "một", "trong", "với", "cho", "được", "bị", "tại", "từ", "này", "đó", "khi", "đã", "sẽ", "như", "cũng", "nhiều", "hình", "ảnh", "cảnh"]);
const toks = (s) => new Set(String(s).normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w)));

export const partyShortName = (name) => String(name).replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();
const ensureStop = (t) => (/[.!?…]["”')]?$/.test(t) ? t : `${t}.`);

// Từ nối/giới từ: cắt ngay TRƯỚC những từ này thì không chẻ đôi từ ghép (tiếng Việt tính theo âm tiết: "hư | hại", "kinh | tế").
const BREAK_BEFORE = new Set(["và", "của", "ở", "tại", "với", "để", "cho", "trong", "từ", "khi", "nhưng", "nên", "sau", "trước", "giữa", "về", "theo", "bởi", "do", "nếu", "mà", "đã", "sẽ", "đang", "bị", "được", "cùng", "hoặc", "trên", "dưới", "sang", "vào", "ra"]);
const MIN_PIECE = 4;
/** Câu disputed chứa số liệu/ký hiệu (≥21, 15:39) đọc chậm ≈0,6 s/từ: đoạn nói ≤ 10 từ để một cảnh không vượt 8 s (đo TTS thật 03/12: 14 từ = 8,7 s). */
export const DISPUTED_MAX_WORDS = 10;

/**
 * Đoạn nói của một câu disputed: câu ≤ DISPUTED_MAX_WORDS từ giữ nguyên; dài hơn thì tách ở ranh giới `;` / `:` (không đổi chữ), ghép đoạn ngắn (≤ MIN_PIECE từ)
 * với đoạn sau nếu tổng vẫn ≤ DISPUTED_MAX_WORDS. Đoạn nào vẫn dài hơn thì speechUnits chia như câu thường (phẩy, tối đa 18 từ).
 * @returns {string[]}
 */
/** Tách sau `;`/`:` + khoảng trắng, nhưng không tách khi dấu nằm trong ngoặc đơn (chỉ ngoặc đang mở mới chặn). */
function splitOutsideParens(text) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && (ch === ";" || ch === ":") && /\s/.test(text[i + 1] ?? "")) {
      parts.push(text.slice(start, i + 1));
      while (/\s/.test(text[i + 1] ?? "")) i++;
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.filter(Boolean);
}

export function disputedChunks(text) {
  if (words(text).length <= DISPUTED_MAX_WORDS) return [text];
  const parts = splitOutsideParens(text.trim());
  if (parts.length < 2) return speechUnits(text).flat(); // không có ranh giới `;`/`:` → chia như câu thường (theo phẩy, ≤ 18 từ)
  const out = [];
  let cur = "";
  const flush = () => { if (cur) out.push(cur); cur = ""; };
  for (const part of parts) {
    const joined = cur ? `${cur} ${part}` : part;
    if (!cur || (words(cur).length <= MIN_PIECE && words(joined).length <= DISPUTED_MAX_WORDS)) { cur = joined; continue; }
    flush(); cur = part;
  }
  flush();
  return out.flatMap((c) => (words(c).length > DISPUTED_MAX_WORDS ? speechUnits(c).flat() : [c]));
}

// Không cắt ngay SAU những từ này (loại từ, định ngữ, chức danh đi liền danh từ sau): "chuyến | thăm", "ông | Kim".
const NO_BREAK_AFTER = new Set(["chuyến", "cuộc", "vụ", "việc", "sự", "các", "những", "một", "mỗi", "từng", "hai", "ba", "bốn", "năm", "ông", "bà", "ngài", "thủ", "tổng", "bộ", "chủ", "phó", "đặc", "phát", "cựu", "tân", "nhà", "đảng", "nước", "quân", "lực", "cơ", "hội", "ủy", "ban", "tòa", "phía", "theo", "như", "là", "không", "chưa", "rất", "hơn", "nhất", "cả", "đầu", "thứ", "số"]);
const isCap = (x) => /^[\p{Lu}]/u.test(x);
const isOk = (w, x, open) => !NO_BREAK_AFTER.has(w[x - 1].toLowerCase()) && !(isCap(w[x - 1]) && isCap(w[x])) && !open[x];

/** Chia một mệnh đề quá dài thành các đoạn đều nhau ≤ maxWords. Ưu tiên cắt sau dấu câu hoặc trước từ nối; không cắt giữa ngoặc/ngoặc kép, giữa tên riêng liền nhau hay sau loại từ. */
export function splitWords(w, maxWords) {
  const n = w.length, k = Math.ceil(n / maxWords);
  // open[x]: vị trí x nằm giữa ngoặc đơn hoặc ngoặc kép đang mở
  const open = new Array(n + 1).fill(false);
  let par = 0, quo = false;
  w.forEach((x, i) => { open[i] = par > 0 || quo; for (const ch of x) { if (ch === "(") par++; else if (ch === ")") par = Math.max(0, par - 1); else if (ch === "“" || (ch === '"' && !quo)) quo = true; else if (ch === "”" || ch === '"') quo = false; } });
  const good = (x) => (BREAK_BEFORE.has(w[x].toLowerCase()) && !BREAK_BEFORE.has(w[x - 1].toLowerCase())) || /[,;:–—]$/.test(w[x - 1]);
  // Thử k đoạn rồi tăng số đoạn (k+1, k+2, ...) cho tới khi mọi vị trí cắt đều hợp lệ; chỉ khi không có cách nào mới cắt cứng ở k đoạn.
  const plan = (kk, strict) => {
    const cuts = [0];
    for (let j = 1; j < kk; j++) {
      const prev = cuts.at(-1);
      const lo = Math.max(prev + MIN_PIECE, n - (kk - j) * maxWords), hi = Math.min(prev + maxWords, n - (kk - j) * MIN_PIECE);
      const target = Math.min(hi, Math.max(lo, Math.round((n * j) / kk)));
      const near = [];
      for (let d = 0; d <= maxWords; d++) for (const x of d ? [target - d, target + d] : [target]) if (x >= lo && x <= hi && isOk(w, x, open)) near.push(x);
      const pick = near.find((x) => good(x) && Math.abs(x - target) <= 6) ?? near.find((x) => Math.abs(x - target) <= 6) ?? near[0];
      if (pick === undefined) { if (strict) return null; cuts.push(target); } else cuts.push(pick);
    }
    return [...cuts, n];
  };
  let cuts = null;
  for (let kk = k; kk <= k + 3 && n >= kk * MIN_PIECE && !cuts; kk++) cuts = plan(kk, true);
  cuts ??= plan(k, false);
  return cuts.slice(0, -1).map((a, i) => w.slice(a, cuts[i + 1]).join(" "));
}

/** Gộp các mệnh đề liền nhau cho tới khi ngoặc đơn/ngoặc kép cân bằng, để không cắt giữa phần đang mở ngoặc. */
function balanceClauses(clauses) {
  const out = [];
  let acc = null;
  const depth = (t) => { let d = 0, q = false; for (const ch of t) { if (ch === "(") d++; else if (ch === ")") d--; else if (ch === "“" || (ch === '"' && !q)) q = true; else if (ch === "”" || ch === '"') q = false; } return d > 0 || q; };
  for (const c of clauses) {
    acc = acc === null ? c : `${acc} ${c}`;
    if (!depth(acc)) { out.push(acc); acc = null; }
  }
  if (acc !== null) out.push(acc);
  return out;
}

/** Tách văn bản thành các câu, mỗi câu là danh sách đoạn nói ≤ maxWords từ (câu dài thì gộp các mệnh đề; mệnh đề quá dài thì chia theo từ). */
export function speechUnits(text, maxWords = 18) {
  return splitSentences(text).map((sentence) => {
    if (words(sentence).length <= maxWords) return [sentence];
    const out = [];
    let cur = "";
    const push = (c) => { if (c) out.push(c); };
    for (const clause of balanceClauses(splitClauses(sentence))) {
      const joined = cur ? `${cur} ${clause}` : clause;
      if (words(joined).length <= maxWords) { cur = joined; continue; }
      if (words(cur).length < MIN_PIECE) {
        // mệnh đề đứng trước quá ngắn (vd. "Ngày 2/12,"): ghép với mệnh đề sau rồi chia đều, không để đoạn 2 từ
        const parts = splitWords(words(joined), maxWords); parts.slice(0, -1).forEach((x) => push(x)); cur = parts.at(-1);
        continue;
      }
      push(cur);
      if (words(clause).length <= maxWords) cur = clause;
      else { const parts = splitWords(words(clause), maxWords); parts.slice(0, -1).forEach((x) => push(x)); cur = parts.at(-1); }
    }
    push(cur);
    return out;
  });
}

/** Như speechUnits nhưng trả phẳng các đoạn nói. */
export const splitForSpeech = (text, maxWords = 18) => speechUnits(text, maxWords).flat();

const dateWords = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `ngày ${d} tháng ${m} năm ${y}`; };

/** Câu mở đầu bản tin; không gắn với tin nào. */
export function introItems(brief, format) {
  const n = brief.topics.length;
  const text = format === "long"
    ? `Xin chào. Đây là bản tin chính trị thế giới ${dateWords(brief.date)}. Hôm nay có ${n} tin đáng chú ý, được tổng hợp và kiểm chéo từ nhiều nguồn độc lập.`
    : `Bản tin chính trị thế giới ${dateWords(brief.date)}: ${n} tin đáng chú ý.`;
  return splitSentences(text).map((t) => ({ section: "intro", topic_id: null, text: t, source_ids: [], overlay: { type: "none" } }));
}

/** Phần điểm tin (chỉ bản long): mỗi tin một câu, lớp chữ liệt kê tiêu đề. */
export function headlineItems(brief) {
  const lines = brief.topics.map((t, i) => `${i + 1}. ${t.shortTitle}`);
  return brief.topics.map((t, i) => ({ section: "headlines", topic_id: null, text: ensureStop(`Tin số ${i + 1}: ${t.shortTitle}`), source_ids: [], overlay: { type: "headlines", lines } }));
}

export const outroItems = (format) => splitSentences(format === "long"
  ? "Đó là các tin chính trị thế giới hôm nay. Thông tin có thể được cập nhật khi các nguồn có thêm xác nhận. Cảm ơn bạn đã theo dõi, hẹn gặp lại ở bản tin tiếp theo."
  : "Đó là các tin chính trị thế giới hôm nay. Hẹn gặp lại.").map((t) => ({ section: "outro", topic_id: null, text: t, source_ids: [], overlay: { type: "none" } }));

const uniq = (a) => [...new Set(a)];

const SENTENCE_STOP = /[.!?…]["”')\]]?$/;
/** Câu kết bằng dấu chấm câu (không tính dấu phẩy/chấm phẩy). */
export const endsSentence = (t) => SENTENCE_STOP.test(String(t).trim());
const UNVERIFIED = /chưa (?:được )?(?:kiểm chứng|xác nhận|có (?:bên thứ ba )?xác nhận)/iu;

/**
 * Các câu của fact `status: "disputed"` đưa vào lời đọc, lấy NGUYÊN VĂN từ brief (`text`, rồi `figures` nếu có), không viết lại.
 * Bản long đọc cả `text` và `figures`; bản short chỉ đọc `text` và câu cuối của `figures` nếu câu đó nói rõ "chưa kiểm chứng/xác nhận".
 * @returns {{ text: string, source_ids: string[] }[]}  mỗi phần tử là một câu (chưa chia đoạn nói)
 */
export function disputedSentences(topic, format) {
  return topic.facts.filter((f) => f.status === "disputed").flatMap((f) => {
    const lines = [...splitSentences(f.text), ...splitSentences(f.figures ?? "")];
    const keep = format === "short" ? [...splitSentences(f.text), ...splitSentences(f.figures ?? "").filter((x, i, a) => i === a.length - 1 && UNVERIFIED.test(x))] : lines;
    return keep.map((text) => ({ text: ensureStop(text), source_ids: f.source_ids }));
  });
}

/** Các câu (chưa gắn hình) của một tin theo template. */
export function topicItems(topic, rank, format) {
  const tid = topic.id;
  const factIds = uniq(topic.facts.flatMap((f) => f.source_ids)).slice(0, 3);
  const baseIds = topic.sources.slice(0, 2).map((s) => s.id);
  // `unit`: mã câu gốc; các đoạn nói của cùng một câu cùng `unit` để dropCopied bỏ nguyên câu.
  let unitNo = 0;
  const mk = (section, text, source_ids, overlay = { type: "none" }, unit = `u${unitNo++}`) => ({ section, topic_id: tid, text, source_ids, overlay, unit });
  const add = (section, text, ids, overlay, max) => speechUnits(text, max).flatMap((chunks) => { const u = `u${unitNo++}`; return chunks.map((t) => mk(section, t, ids, overlay, u)); });
  const items = [mk("title", ensureStop(`Tin số ${rank}: ${topic.shortTitle}`), [], { type: "lower_third", lines: [topic.title] })];
  // Câu disputed: section "body" nhưng gắn `disputed` — không tính vào giới hạn đoạn body của short, không bị bỏ khi chép nguồn/vượt ngân sách.
  const disputed = () => disputedSentences(topic, format).flatMap((d) => [disputedChunks(d.text)].flatMap((chunks) => { const u = `u${unitNo++}`; return chunks.map((t) => ({ ...mk("body", t, d.source_ids.length ? d.source_ids : factIds, undefined, u), disputed: true })); }));
  if (format === "short") {
    const body = speechUnits(topic.summary).flatMap((chunks) => { const u = `u${unitNo++}`; return chunks.map((t) => mk("body", t, factIds, undefined, u)); });
    return [...items, ...body, ...disputed()]; // bản short: toàn bộ các câu body; dropCopiedShort() chọn nguyên câu cho tới khi đủ 2 đoạn (câu disputed luôn giữ)
  }
  items.push(...add("body", topic.summary, factIds), ...disputed());
  items.push(...add("background", topic.background, baseIds));
  for (const p of topic.parties) {
    const name = partyShortName(p.name);
    items.push(...add("parties", `Phía ${name}: ${p.position}`, p.source_ids, { type: "lower_third", party: name, lines: [name] }));
  }
  if (topic.significance) items.push(...add("analysis", topic.significance, baseIds));
  for (const w of topic.watchNext ?? []) items.push(...add("watch_next", `Cần theo dõi: ${w}`, []));
  return items;
}

/**
 * Chia các câu của một tin thành cảnh 5–8 s (quy hoạch động, giảm tổng độ lệch) rồi chọn hình cho từng cảnh theo nội dung:
 * trùng từ giữa `depicts` và lời, đúng loại hình theo phần (sự kiện/bối cảnh/nhân vật), ưu tiên hình ít dùng, mỗi hình ≤ 2 cảnh.
 * Thiếu hình hợp lệ thì dùng đồ họa tự tạo của tin.
 * @returns {{ items: any[], graphics: any[] }}  items đã có `visual`.
 */
export function assignVisuals(items, visuals, { graphicId = "g-topic", durations } = {}) {
  const d = items.map((it, i) => durations?.[i] ?? estimateSeconds(it.text));
  const n = items.length;
  const cost = (s) => (s < SCENE_MIN_S ? (SCENE_MIN_S - s) * 2 : s > SCENE_MAX_S ? (s - SCENE_MAX_S) * 3 : 0);
  // Chia cảnh bằng quy hoạch động với mức phạt `pen` cho việc cắt hình ngay sau đoạn chưa kết câu.
  const split = (pen) => {
    const dp = Array(n + 1).fill(Infinity), cut = Array(n + 1).fill(0);
    dp[0] = 0;
    for (let i = 1; i <= n; i++) {
      let sum = 0;
      for (let j = i; j >= 1; j--) {
        sum += d[j - 1];
        if (sum > SCENE_MAX_S * 2 && j < i) break;
        const c = dp[j - 1] + cost(sum) + 0.01 + (j > 1 && !endsSentence(items[j - 2].text) ? pen : 0);
        if (c < dp[i]) { dp[i] = c; cut[i] = j - 1; }
      }
    }
    const g = [];
    for (let i = n; i > 0; i = cut[i]) g.unshift([cut[i], i]);
    return g;
  };
  const wantMatch = { title: ["event", "place"], body: ["event"], background: ["context", "place"], parties: ["person"], analysis: ["context", "place"], watch_next: ["context", "place"] };
  // Chọn hình cho từng cảnh của một cách chia; trả về hình được chọn (null = dùng đồ họa tự tạo), không sửa `items`.
  const pick = (groups) => {
    const usage = new Map();
    let prev = null;
    return groups.map(([a, b], gi) => {
      const slice = items.slice(a, b);
      const text = toks(slice.map((x) => x.text).join(" "));
      const section = slice[0].section;
      const party = slice.find((x) => x.overlay?.party)?.overlay.party;
      let best = null, bestScore = -Infinity;
      // Còn bao nhiêu cảnh thì còn bấy nhiêu hình chưa dùng: buộc chọn hình chưa dùng để không bỏ sót ảnh nào.
      const unused = visuals.filter((v) => !usage.get(v.id)).length;
      const mustUnused = groups.length >= visuals.length && groups.length - gi <= unused && visuals.some((v) => !usage.get(v.id) && v.id !== prev);
      for (const v of visuals) {
        if ((usage.get(v.id) ?? 0) >= MAX_SCENES_PER_VISUAL || v.id === prev || (mustUnused && usage.get(v.id))) continue;
        const dep = toks(`${v.depicts ?? ""}`);
        let score = [...dep].filter((w) => text.has(w)).length;
        if ((wantMatch[section] ?? []).includes(v.match)) score += 1;
        if (party && [...toks(party)].some((w) => dep.has(w))) score += 3;
        score -= (usage.get(v.id) ?? 0) * 0.5;
        if (score > bestScore) { best = v; bestScore = score; }
      }
      if (best) usage.set(best.id, (usage.get(best.id) ?? 0) + 1);
      prev = best ? best.id : `#${gi}`;
      return best;
    });
  };
  // Phạt đổi hình giữa câu chỉ được giữ khi vẫn dùng đủ số hình khác nhau như khi không phạt (mỗi hình chưa dùng đáng giá hơn một lần cắt giữa câu).
  const distinct = (picks) => new Set(picks.filter(Boolean).map((v) => v.id)).size;
  const need = distinct(pick(split(0)));
  let groups = split(MID_SENTENCE_CUT), picks = pick(groups);
  for (const pen of [16, 12, 9, 7, 5, 4, 3, 2, 1, 0.5, 0]) { if (distinct(picks) >= need) break; groups = split(pen); picks = pick(groups); }

  const graphics = [];
  groups.forEach(([a, b], gi) => {
    const best = picks[gi];
    // Không có hình hợp lệ: mỗi cảnh một đồ họa riêng (thẻ bản đồ/số liệu/trích dẫn khác nhau) để không gộp thành một cảnh dài.
    const ref = best ? best.id : `${graphicId}-${gi + 1}`;
    if (!best) graphics.push(graphicVisual(ref, `Đồ họa nền cảnh ${gi + 1} của ${graphicId}`));
    for (const it of items.slice(a, b)) it.visual = { ref, motion: MOTION_CYCLE[gi % MOTION_CYCLE.length], focus: [0.5, 0.4] };
  });
  return { items, graphics };
}

function dropRaw(items, corpusSet, topic) {
  let cur = items;
  const dropped = [];
  for (;;) {
    const { hits } = scanCopied(cur.map((x) => x.text), corpusSet, { quotes: quotesOf(topic) });
    // title không bị bỏ; câu disputed không bao giờ tự bỏ (nếu trùng nguồn thì validator báo dup8 để Research sửa).
    // Câu thường chung vùng trùng với câu disputed vẫn bị bỏ như bình thường (chỉ bỏ phần không phải disputed).
    const droppable = (h) => h.segs.filter((i) => cur[i].section !== "title" && !cur[i].disputed);
    const hit = hits.find((h) => cur[h.segs[0]].section !== "title" && droppable(h).length);
    if (!hit) break;
    const units = new Set(droppable(hit).map((i) => cur[i].unit));
    const gone = cur.filter((x) => units.has(x.unit) && !x.disputed);
    dropped.push({ topic_id: topic.id, section: gone[0].section, text: gone.map((x) => x.text).join(" "), gram: hit.gram });
    cur = cur.filter((x) => !(units.has(x.unit) && !x.disputed));
  }
  return { items: cur, dropped };
}
const stripUnit = (items) => items.map(({ unit, ...rest }) => rest);

/**
 * Bỏ nguyên câu (unit) trùng ≥ 8 từ với nguồn. Chuỗi được quét là lời đọc nối liền của cả tin; trích dẫn nguyên văn từ brief được miễn.
 * @param {any[]} items  câu của topicItems(), mỗi đoạn mang `unit`
 * @param {Set<string>} corpusSet  ngramSet(corpus)
 * @param {any} topic
 * @returns {{ items: any[], dropped: {topic_id: string, section: string, text: string, gram: string}[] }}
 */
export function dropCopied(items, corpusSet, topic, { budget } = {}) {
  const r = dropRaw(items, corpusSet, topic);
  if (budget == null) return { items: stripUnit(r.items), dropped: r.dropped };
  const b = applyWordBudget(r.items, budget);
  return { items: stripUnit(b.items), dropped: r.dropped, budgetDropped: b.budgetDropped, wordsBefore: r.items.reduce((n, x) => n + words(x.text).length, 0), wordsAfter: b.words };
}

/** Thứ tự bỏ khi vượt ngân sách từ của một tin (bỏ trước → sau). title và body không bao giờ bị bỏ. */
export const BUDGET_DROP_ORDER = ["background", "watch_next", "analysis", "parties"];
/** Phần có thể bỏ TRỌN (không giữ câu đầu) khi vượt ngân sách; các phần còn lại luôn giữ ≥ 1 câu (parties: mỗi bên ≥ 1 câu). */
const DROPPABLE_WHOLE = new Set(["background", "watch_next"]);
/** Câu rào đón/tranh chấp (chưa xác nhận, cáo buộc, phủ nhận, chưa phải…): không bỏ để khỏi biến lời cáo buộc thành sự thật. */
const CAVEAT = /(?<![\p{L}\p{N}])(chưa|không xác nhận|cáo buộc|phủ nhận|bác bỏ|tranh cãi|trái ngược|mâu thuẫn|khác nhau giữa|khẳng định không|theo tuyên bố)(?![\p{L}\p{N}])/iu;

/**
 * Ngân sách từ theo tin (bản long): bỏ NGUYÊN câu (unit), từ cuối lên đầu, theo `BUDGET_DROP_ORDER`, dừng ngay khi tổng ≤ `budget`.
 * Mỗi phần giữ lại ≥ 1 câu đầu (parties: mỗi bên ≥ 1 câu) nên không mất bên nào trong tranh chấp; không cắt giữa câu, không viết lại chữ.
 * Câu chứa từ điều kiện/giới hạn chỉ bị bỏ cả câu, không bao giờ bị cắt dở.
 * @param {any[]} items  câu của topicItems() (đã dropCopied nhưng còn `unit`) — dropCopied() trả về đã bỏ `unit`, nên gọi hàm này TRƯỚC stripUnit hoặc truyền items có unit
 * @returns {{ items: any[], budgetDropped: {topic_id: string, section: string, text: string, words: number}[], words: number }}
 */
export function applyWordBudget(items, budget) {
  const wc = (x) => words(x.text).length;
  const total = () => cur.reduce((n, x) => n + wc(x), 0);
  let cur = items;
  const budgetDropped = [];
  const unitsOf = (section) => [...new Set(cur.filter((x) => x.section === section).map((x) => x.unit))];
  const dropUnit = (u) => {
    const gone = cur.filter((x) => x.unit === u);
    budgetDropped.push({ topic_id: gone[0].topic_id, section: gone[0].section, text: gone.map((x) => x.text).join(" "), words: gone.reduce((n, x) => n + wc(x), 0) });
    cur = cur.filter((x) => x.unit !== u);
  };
  for (const section of BUDGET_DROP_ORDER) {
    // parties: câu đầu của mỗi bên (overlay.party) được giữ; các phần khác giữ câu đầu tiên của phần
    const protectedUnits = new Set();
    const seenParty = new Set();
    for (const u of unitsOf(section)) {
      const first = cur.find((x) => x.unit === u);
      const key = section === "parties" ? (first.overlay?.party ?? u) : section;
      if (!DROPPABLE_WHOLE.has(section) && !seenParty.has(key)) { seenParty.add(key); protectedUnits.add(u); }
    }
    for (const u of unitsOf(section).reverse()) {
      if (total() <= budget) break;
      if (!protectedUnits.has(u) && !cur.some((x) => x.unit === u && x.disputed) && !CAVEAT.test(cur.filter((x) => x.unit === u).map((x) => x.text).join(" "))) dropUnit(u);
    }
    if (total() <= budget) break;
  }
  return { items: cur, budgetDropped, words: total() };
}

/** Từ/cụm điều kiện, giới hạn: xuất hiện ở BẤT KỲ chỗ nào trong phần bị bỏ thì việc cắt có thể đổi nghĩa. */
const NB = String.raw`(?<![\p{L}\p{N}])`, NA = String.raw`(?![\p{L}\p{N}])`;
// "khi" đơn lẻ là điều kiện/thời điểm; "sau khi", "từ khi", "trước khi", "khi đó" chỉ là mốc thời gian. "song" đơn lẻ là "nhưng"; "song phương", "song song" thì không.
const COND = new RegExp(`${NB}(nếu|trừ khi|trừ phi|với điều kiện|chỉ khi|miễn là|một khi|ngay cả khi|kể cả khi|bất chấp|(?<!(?:sau|từ|trước)\\s)khi(?!\\s+đó)|dù|mặc dù|ngoại trừ|chừng nào|hễ|giả sử)${NA}`, "iu");
/** Từ đối lập: chỉ nguy hiểm khi đối lập với phần giữ lại (mở chunk bị bỏ đầu tiên); nằm giữa phần bị bỏ thì cả hai vế đã bỏ cùng nhau. */
const CONTRAST = new RegExp(`${NB}(nhưng|tuy nhiên|(?<!song\\s)song(?!\\s+(?:phương|song))|trong khi)${NA}`, "iu");
/** Phần giữ lại kết bằng động từ tường thuật: nội dung được tường thuật nằm ở phần bị bỏ. */
const NARRATIVE_END = /(?<![\p{L}\p{N}])(tuyên bố|cho biết|cho rằng|nói|khẳng định|thông báo|cảnh báo|nhấn mạnh|tiết lộ|viết|đăng|yêu cầu|đề nghị|kêu gọi)\s*[,:;]?\s*$/iu;
/** Mở đầu trạng ngữ (thời gian/nơi chốn/căn cứ): phần này đứng một mình thì chưa có vị ngữ chính. */
const ADVERBIAL_START = /^(ngày|sau|trước|tại|khi|từ|theo|vào|trong|hôm|đầu|cuối|sáng|chiều|tối|tuần|tháng|năm|ở)(?![\p{L}\p{N}])/iu;
const hasMainPredicate = (text) => {
  const t = text.trim();
  if (!ADVERBIAL_START.test(t)) return true;
  // bỏ trạng ngữ dẫn đầu (tới dấu phẩy đầu tiên): phần còn lại phải đủ dài để có chủ ngữ + vị ngữ
  const i = t.indexOf(",");
  return i >= 0 && words(t.slice(i + 1)).length >= 4;
};

/**
 * Chọn số đoạn giữ lại của câu dẫn dài hơn `maxChunks`.
 * - Ưu tiên cắt ở ranh giới mệnh đề kết dấu phẩy/chấm, nhưng phần giữ lại phải ≥ 8 từ và có vị ngữ chính; không thì lấy đủ `maxChunks`.
 * - Phần bị bỏ (toàn bộ) chứa từ điều kiện/giới hạn, hoặc phần giữ kết bằng động từ tường thuật ("tuyên bố,"): nới tới maxChunks+1 đoạn; vẫn còn nghi thì `unsafe` (không tự cắt, báo biên tập).
 */
export function pickShortCut(lead, maxChunks = 2) {
  const clauseEnd = (x) => /[,;:–—.]$/.test(x.text.trim());
  const kept = (n) => lead.slice(0, n).map((x) => x.text).join(" ");
  const good = (n) => words(kept(n)).length >= 8 && hasMainPredicate(kept(n));
  let n = maxChunks;
  while (n > 1 && !(clauseEnd(lead[n - 1]) && good(n))) n--;
  if (!(clauseEnd(lead[n - 1]) && good(n))) n = maxChunks;
  let extended = false;
  // kiểm TOÀN BỘ phần bị bỏ (lead.slice(n)), không chỉ đoạn đầu; còn nghi thì không tự cắt
  const risky = () => n < lead.length && (COND.test(lead.slice(n).map((x) => x.text).join(" ")) || CONTRAST.test(lead[n].text) || NARRATIVE_END.test(kept(n).trim()));
  while (risky()) {
    if (n >= maxChunks + 1) return { n: lead.length, unsafe: true, extended: true };
    n++; extended = true;
  }
  return { n, unsafe: false, extended };
}

/**
 * Bản short (validator: body 1–2 đoạn): sau khi bỏ câu trùng, chọn TRỌN câu theo thứ tự, câu nào còn vừa chỗ trống (≤ `maxChunks` đoạn) cho tới khi đủ đoạn.
 * Nếu mọi câu đều dài hơn `maxChunks` đoạn thì lấy câu đầu, cắt còn `maxChunks` đoạn và kết bằng dấu chấm (`cut` = true, build ghi cảnh báo).
 * `thin` = true nếu không còn câu body nào.
 * @param {any[]} items  câu của topicItems(..., "short")
 */
export function dropCopiedShort(items, corpusSet, topic, maxChunks = 2) {
  const r = dropRaw(items, corpusSet, topic);
  const head = r.items.filter((x) => x.section !== "body");
  const disputed = r.items.filter((x) => x.section === "body" && x.disputed);
  const units = [];
  for (const x of r.items) if (x.section === "body" && !x.disputed) { if (units.at(-1)?.[0].unit === x.unit) units.at(-1).push(x); else units.push([x]); }
  // ưu tiên câu dẫn (câu đầu còn sót sau khi bỏ câu chép): vừa thì giữ trọn, quá dài thì cắt ở ranh giới mệnh đề rồi kết dấu chấm;
  // các câu sau chỉ thêm khi còn chỗ. Câu dẫn chỉ mất khi chính nó bị dropRaw loại (chép nguyên văn).
  const body = [];
  let cut = false, unsafe = false, extended = false;
  if (units.length) {
    const [lead, ...rest] = units;
    if (lead.length <= maxChunks) {
      body.push(...lead);
      for (const u of rest) if (body.length + u.length <= maxChunks) body.push(...u);
    } else {
      const k = pickShortCut(lead, maxChunks);
      if (k.unsafe) unsafe = true;
      else if (k.n < lead.length) cut = true;
      if (k.extended) extended = true;
      body.push(...lead.slice(0, k.n));
      if (!k.unsafe && k.n < lead.length) body[k.n - 1] = { ...body[k.n - 1], text: ensureStop(body[k.n - 1].text.replace(/[,;:–—\s]+$/, "")) };
    }
  }
  // giữ nguyên vị trí tương đối: phần đầu (title) trước, body sau
  return { items: stripUnit([...head, ...body, ...disputed]), dropped: r.dropped, thin: !body.length, cut, unsafe, extended };
}
