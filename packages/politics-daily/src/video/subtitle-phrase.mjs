/**
 * script_to_video: chia phụ đề theo cụm từ (thuần, không I/O). Không ngắt trong tên riêng (chuỗi từ viết hoa liền nhau,
 * số/đơn vị) hay từ ghép tiếng Việt thông dụng; ưu tiên ngắt sau dấu câu và trước liên từ/giới từ.
 * Mỗi mảnh là một dòng ≤ SUBTITLE_MAX_W (đo thật), nên mỗi khung phụ đề luôn ≤ 2 dòng (thực tế 1).
 * Tách riêng khỏi chunkSubtitle của bản tin để không đổi hành vi D9.
 */
import { SUBTITLE_MAX_W, subtitleWidth } from "./overlay-plan.mjs";

/** Từ ghép / cụm cố định hay gặp trong tin lịch sử – chính trị: cặp âm tiết liền nhau không được tách. */
const COMPOUNDS = [
  "thương mại", "giao hàng", "công ước", "hiệp ước", "hiệp định", "chiến tranh", "chiến hạm", "tàu chiến", "quân sự", "quân đội", "hải quân", "không quân",
  "quốc gia", "quốc tế", "quốc phòng", "chính phủ", "chính trị", "chính quyền", "lãnh thổ", "lãnh hải", "đế quốc", "đồng minh", "liên minh",
  "kiểm soát", "tự do", "hạn chế", "cảnh báo", "tấn công", "phòng thủ", "tuyên bố", "tuyên chiến", "ngoại giao", "kinh tế", "an ninh", "hòa bình",
  "thời bình", "thời chiến", "hạm đội", "căn cứ", "eo biển", "hải cảng", "thủ đô", "thủ tướng", "tổng thống", "nhà nước", "cộng hòa", "vương quốc",
  "đại sứ", "thỏa thuận", "đàm phán", "bản đồ", "tư liệu", "thế giới", "thế kỷ", "chủ quyền", "độc lập", "xâm lược", "xung đột", "vũ khí", "tên lửa",
  "viện dẫn", "thiệt mạng", "thiệt hại", "nổ ra", "lan ra", "đổ bộ", "liên quân", "tiếp tế", "chiến dịch", "thất bại", "tâm điểm", "chỗ hẹp", "bán đảo", "tư lệnh", "phòng tuyến", "kháng cự", "dự tính", "ký kết", "phê chuẩn", "góp phần", "thông qua", "áp dụng", "hiệu lực", "quyền lực", "lực lượng", "binh sĩ", "tàu ngầm", "tàu sân bay", "năm tuổi", "lý do", "giấu tên", "quan chức", "thủy thủ", "tàu thuyền", "hàng hải", "tổ chức", "thông tin", "bác bỏ", "triệu tập", "điều trần", "chất vấn", "buôn lậu", "khách hàng", "công ty", "phản hồi", "nhận định", "văn bản", "cuộc gọi", "bản ghi", "giám đốc", "ủy ban", "ngân hàng", "thượng viện", "mất điện", "khu vực", "công bố", "công khai", "thương thuyền", "thương lượng", "bộ trưởng", "ngoại trưởng", "trạm biến áp", "đòn tập kích", "tập kích", "phá hủy", "uỷ ban", "phần lớn",
];
/** Các cặp âm tiết liền nhau thuộc cùng một từ ghép. */
const PAIRS = new Set(COMPOUNDS.flatMap((c) => { const p = c.split(" "); return p.slice(1).map((x, k) => `${p[k]} ${x}`); }));
/** Động từ không mang tân ngữ: sau nó là chủ ngữ/cụm khác, không phải bổ ngữ (nổ ra | Thổ Nhĩ Kỳ viện dẫn...), nên không tính là "từ ghép + tên riêng". */
const INTRANSITIVE = new Set(["nổ ra", "lan ra", "thiệt mạng", "thất bại"]);
/** Âm tiết cuối của từ ghép danh từ: từ ghép + tên riêng đứng sau (chiến tranh Ukraine, công ước Montreux) là một cụm. */
const COMPOUND_TAILS = new Set(COMPOUNDS.filter((c) => !INTRANSITIVE.has(c)).map((c) => c.split(" ").at(-1)));
/** Đơn vị / danh từ đếm đi liền sau số: "700 mét", "5 %", "100 năm", "20 nghìn người". Số không được tách khỏi chúng. */
const UNITS = new Set([
  "m", "km", "cm", "mm", "kg", "g", "tấn", "mét", "dặm", "hải", "lý", "ki-lô-mét", "km/h", "%", "độ", "phần",
  "năm", "tháng", "ngày", "giờ", "phút", "giây", "tuổi", "thế",
  "người", "quân", "lính", "tàu", "chiếc", "con", "lần", "đô", "đồng", "usd", "euro", "binh", "tiếng", "hôm", "vụ", "tin", "cuộc", "nước", "tỉnh",
  "chục", "trăm", "nghìn", "ngàn", "vạn", "triệu", "tỷ", "tỉ",
]);
/** Số đếm bằng chữ: đứng trước đơn vị cũng bị giữ liền ("trăm năm", "chục nghìn người"). */
const NUMERALS = new Set(["chục", "trăm", "nghìn", "ngàn", "vạn", "triệu", "tỷ", "tỉ"]);
/** Danh từ đứng trước số: ngày ba, tháng mười hai, thứ hai. */
const BEFORE_NUMBER = new Set(["ngày", "tháng", "thứ", "lúc", "khoảng"]);
/** Từ đứng đầu mảnh mới là tự nhiên (liên từ, giới từ, từ nối). */
const OPENERS = new Set(["và", "nhưng", "mà", "nên", "vì", "nếu", "khi", "để", "với", "trong", "tại", "từ", "theo", "sau", "trước", "cho", "trên", "dưới", "qua", "hoặc", "hay", "còn", "rồi", "thì", "bởi", "do", "nhằm", "giữa"]);
/** Từ không nên là từ cuối của mảnh (cần từ đi sau). */
const NEEDS_NEXT = new Set([...OPENERS, "các", "những", "một", "cả", "đã", "đang", "sẽ", "bị", "được", "là", "không", "rất", "nước", "thành", "cuộc", "sự", "việc", "có", "nói", "của"]);

/** Từ chỉ lượng/mức độ: không được đứng cuối dòng khi đi trước số hoặc danh từ. */
const QUANTIFIERS = new Set(["gần", "khoảng", "hơn", "chỉ", "hàng", "mỗi", "các", "những", "một", "vài", "nhiều", "mọi", "từng", "ít", "tới", "chừng", "ngót", "gấp", "cả", "mấy"]);
/** Động từ cần bổ ngữ ngay sau (giữ cho, trao cho...): không ngắt giữa động từ và bổ ngữ. */
const COMPLEMENT_VERBS = new Set(["giữ", "trao", "giao", "gửi", "dành", "tặng", "nhường", "trả", "đưa", "mang", "góp", "chuyển", "bán", "nhượng", "ban"]);
const COMPLEMENT_HEADS = new Set(["cho", "lại", "về", "sang", "vào", "ra", "lên", "xuống"]);
/** Động từ làm vị ngữ cụm (nổ ra, bùng nổ...): không tách khỏi chủ ngữ ngay trước nó. */
const PREDICATE_STARTS = new Set(["nổ", "bùng", "xảy", "diễn"]);

/** Số đếm đọc bằng chữ trong ngày/tháng/số liệu: "ngày hai mươi mốt tháng mười một" không được ngắt giữa chừng. */
const SPOKEN = new Set(["không", "một", "hai", "ba", "bốn", "tư", "năm", "sáu", "bảy", "tám", "chín", "mười", "mươi", "mốt", "lăm", "trăm", "nghìn", "ngàn", "triệu", "tỷ", "linh", "lẻ", "rưỡi"]);
const DATE_WORDS = new Set(["ngày", "tháng", "năm", "quý", "thứ", "lúc", "đến", "từ"]);

/** Giới từ/liên từ mở cụm: ngắt NGAY SAU chúng (mất điện ở | một số) là sai nghĩa. */
const PREP_END = new Set(["ở", "với", "của", "để", "và", "tại", "trong", "từ", "theo", "cho", "bởi", "về", "như"]);
/** Động từ dẫn lời: "ông nói | với phóng viên" tách bổ ngữ khỏi động từ. */
const SAY_VERBS = new Set(["nói", "cho biết", "trả", "phát", "tiết", "khẳng", "tuyên", "viết"]);

const isCap = (w) => /^\p{Lu}/u.test(w);
const isNum = (w) => /\d/.test(w);
const bare = (w) => w.toLowerCase().replace(/[.,;:!?…"'“”()]+/g, "");
const endsPunct = (w) => /[,;:.!?…]$/.test(w);

/** Chi phí ngắt giữa words[i] và words[i+1]; Infinity = cấm. */
export function gapCost(words, i) {
  const a = words[i], b = words[i + 1];
  if (endsPunct(a)) return -3;
  if (isCap(a) && isCap(b)) return Infinity;
  if (isNum(a) && isNum(b)) return Infinity;
  if ((isNum(a) || NUMERALS.has(bare(a))) && UNITS.has(bare(b)) && !endsPunct(a)) return Infinity; // 700 | mét, trăm | năm
  const [pa, pb] = [bare(a), bare(b)];
  if (PAIRS.has(`${pa} ${pb}`)) return Infinity;
  if (pa === "nhất" && /^(ít|nhiều)$/.test(bare(words[i - 1] ?? "")) && !endsPunct(a)) return Infinity; // "ít nhất | một trăm"
  if (pb === "của" && !endsPunct(a)) return Infinity; // "chip | của Nvidia": "của" bám danh từ đứng trước
  if (pa === "của" && !endsPunct(a)) return Infinity; // "của" không đứng cuối khối ("Báo cáo của | ủy ban")
  if (SPOKEN.has(pa) && !endsPunct(a) && (SPOKEN.has(pb) || UNITS.has(pb))) return Infinity; // hai | mươi, ba | tiếng
  if (BEFORE_NUMBER.has(pa) && !endsPunct(a) && (SPOKEN.has(pb) || isNum(b))) return Infinity; // tháng | mười hai
  if (!endsPunct(a) && SPOKEN.has(pb) && (SPOKEN.has(pa) || (DATE_WORDS.has(pa) && pa !== "năm" && pa !== "từ" && pa !== "đến"))) return Infinity; // ngày | hai, hai | mươi
  if (!endsPunct(a) && SPOKEN.has(pa) && (pb === "tháng" || pb === "ngày" || pb === "tiếng" || pb === "phần")) return Infinity; // hai | tháng
  if (QUANTIFIERS.has(pa) && !endsPunct(a)) return Infinity;
  // "có" + từ chỉ lượng là một cụm ("nói có mọi lý do"): cấm cứng "có | mọi"; "nói | có mọi" chỉ bị phạt điểm
  // (cấm cứng làm cụm "tháng mười hai có ít nhất một trăm..." hết chỗ ngắt hợp lệ và ngắt giữa số).
  if (!endsPunct(a) && pa === "có" && QUANTIFIERS.has(pb)) return Infinity;
  if (COMPLEMENT_VERBS.has(pa) && COMPLEMENT_HEADS.has(pb)) return Infinity;
  if (isCap(b) && COMPOUND_TAILS.has(pa) && !endsPunct(a)) return Infinity;
  if (PREDICATE_STARTS.has(pb)) return Infinity;
  let cost = 1;
  if (!endsPunct(a) && pb === "có" && QUANTIFIERS.has(bare(words[i + 2] ?? ""))) cost += 3;
  if (OPENERS.has(pb)) cost -= 1.5;
  if (NEEDS_NEXT.has(pa)) cost += 4;
  if (PREP_END.has(pa) && !endsPunct(a)) cost += 4; // không ngắt ngay sau giới từ
  const sayVerb = SAY_VERBS.has(pa) || (pa === "biết" && i > 0 && bare(words[i - 1]) === "cho"); // "cho biết" là hai từ: nhận ở từ cuối
  if (sayVerb && (pb === "với" || pb === "rằng" || pb === "về") && !endsPunct(a)) cost += 4;
  if (isCap(b)) cost += 3; // trước tên riêng: chấp nhận nhưng kém hơn trước liên từ/dấu phẩy
  return cost;
}

/**
 * Chia `text` thành các mảnh ≤ maxW, chỉ ngắt ở ranh giới cụm từ. Số mảnh ít nhất có thể; trong cùng số mảnh chọn cách ngắt chi phí thấp, cân đều.
 * Nếu không có cách nào hợp lệ (cụm không thể tách quá rộng), cho phép ngắt ở chỗ kém nhất thay vì tràn dòng.
 */
export function chunkSubtitlePhrases(text, maxW = SUBTITLE_MAX_W) {
  const words = String(text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const n = words.length;
  // Đo mỗi đoạn words[i..j) đúng một lần: bảng bộ nhớ đệm dùng chung giữa mọi k và mọi số mảnh.
  const memo = new Float64Array((n + 1) * (n + 1)).fill(-1);
  const width = (i, j) => memo[i * (n + 1) + j] >= 0 ? memo[i * (n + 1) + j] : (memo[i * (n + 1) + j] = subtitleWidth(words.slice(i, j).join(" ")));
  // Mảnh quá ngắn (≤ 1 từ hoặc < 30% khung) đọc vụn: phạt, trừ khi nó kết thúc bằng dấu câu mạnh.
  const fragment = (i, j, w) => (j - i === 1 ? 5 : w < 0.3 * maxW && !/[.;:!?…]$/.test(words[j - 1]) ? 2.5 : 0);
  if (width(0, n) <= maxW) return [words.join(" ")];
  for (const relax of [false, true]) {
    const cost = (i) => { const c = gapCost(words, i); return relax && c === Infinity ? 20 : c; };
    let found = null, minParts = 0;
    // Số mảnh tối thiểu hợp lệ, rồi thử thêm 1 mảnh (phạt 3): chấp nhận thêm khung để tránh ngắt sai cụm nghĩa.
    // Cận dưới số mảnh: mỗi mảnh ≤ maxW nên tổng độ rộng cần ≥ width(0,n)/maxW (khe giữa mảnh hẹp hơn lề 56px mỗi mảnh).
    for (let parts = Math.max(2, Math.ceil(width(0, n) / maxW)); parts <= n && (!found || parts <= minParts + 1); parts++) {
      const target = width(0, n) / parts;
      // best[k][j]: chi phí tốt nhất chia words[0..j) thành k mảnh
      const best = Array.from({ length: parts + 1 }, () => new Array(n + 1).fill(Infinity)), from = Array.from({ length: parts + 1 }, () => new Array(n + 1).fill(-1));
      best[0][0] = 0;
      for (let k = 1; k <= parts; k++) for (let j = k; j <= n; j++) for (let i = j - 1; i >= k - 1; i--) {
        const w = width(i, j);
        if (w > maxW) break; // độ rộng tăng theo số từ: các i nhỏ hơn cũng tràn
        if (best[k - 1][i] === Infinity) continue;
        const brk = i > 0 ? cost(i - 1) : 0;
        if (brk === Infinity) continue;
        const c = best[k - 1][i] + brk + 3 * ((w - target) / maxW) ** 2 + fragment(i, j, w);
        // i giảm dần: "<=" giữ i nhỏ nhất khi hòa, đúng như duyệt tăng dần với "<" ở bản cũ
        if (c <= best[k][j]) { best[k][j] = c; from[k][j] = i; }
      }
      if (best[parts][n] === Infinity) continue;
      if (!found) minParts = parts;
      const total = best[parts][n] + 3 * (parts - minParts);
      if (!found || total < found.total) {
        const out = [];
        for (let k = parts, j = n; k > 0; k--) { const i = from[k][j]; out.unshift(words.slice(i, j).join(" ")); j = i; }
        found = { total, out };
      }
    }
    if (found) return found.out;
  }
  return words;
}
