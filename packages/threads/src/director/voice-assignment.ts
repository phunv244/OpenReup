import type { VoiceId } from '../contracts/common.js';

/**
 * Automatic voice assignment (analysis-voice.md §7c).
 * Voices: main female narrates the post and comments; male comments use Thiện Minh / Hải Đăng alternately;
 * quoted characters get a matching voice; the outro is read by one fixed "channel host" voice.
 */
export const MAIN_FEMALE_VOICE: VoiceId = 'vieneu-clone:co-gai-cute';
export const SECOND_FEMALE_VOICE: VoiceId = 'Ngọc Huyền';
export const MALE_VOICES: readonly [VoiceId, VoiceId] = ['Thiện Minh', 'Hải Đăng'];
export const ELDER_MALE_VOICE: VoiceId = 'vieneu-clone:ong-lao';
export const ELDER_FEMALE_VOICE: VoiceId = 'vieneu-clone:ba-lao';
export const CHILD_VOICE: VoiceId = 'vieneu-clone:be-hoat-hinh';
/** Fixed channel host (outro/hook); never used for comments. */
export const HOST_VOICE: VoiceId = 'vieneu-clone:longtieng';

export type Gender = 'male' | 'female';
export type GenderSource = 'text' | 'handle' | 'label' | 'default';

export interface AssignableSegment {
  segmentId: string;
  kind: 'MAIN_POST' | 'COMMENT' | 'CTA_OUTRO';
  authorHandle: string;
  ttsText: string;
  voiceId?: VoiceId;
}

export interface AssignOptions {
  /** Gender labelled per handle (avatar label from the Threads Director), used after text and handle. */
  genderLabels?: Readonly<Record<string, Gender>>;
  /** Handles whose own voice is chosen elsewhere (CLI `--voices`); never overwritten. */
  lockedHandles?: ReadonlySet<string>;
}

export interface VoiceAssignment {
  segmentId: string;
  gender: Gender;
  genderSource: GenderSource;
  voiceId: VoiceId;
  voiceParts?: Array<{ text: string; voiceId: VoiceId }>;
}

/** `\b` only knows ASCII letters, but Vietnamese words start/end with accented letters: use `<` and `>` instead. */
const ub = (src: string, flags = 'iu'): RegExp =>
  new RegExp(src.replaceAll('<', String.raw`(?<![\p{L}\p{N}])`).replaceAll('>', String.raw`(?![\p{L}\p{N}])`), flags);

const MALE_SELF = ub(
  String.raw`(<vợ\s+(tao|tôi|anh|mình)>|<(tao|tôi|anh|mình|em)\s+là\s+(chồng|bố|ba|cha|đàn ông|con trai|trai)>|<làm\s+(chồng|bố|ba)>|<anh đây>|<ông xã\s+(tao|tôi|anh)>)`,
);
const FEMALE_SELF = ub(
  String.raw`(<chồng\s+(tao|tôi|em|mình)>|<(tao|tôi|em|mình)\s+là\s+(vợ|mẹ|má|phụ nữ|con gái|gái)>|<làm\s+(vợ|mẹ)>|<em đây>|<mẹ bỉm>|<mình là (nữ|gái)>)`,
);

const MALE_HANDLE_LONG = ['boy', 'trai', 'bro', 'chong', 'hiep', 'hung'];
const FEMALE_HANDLE_LONG = ['girl', 'gai', 'gal', 'bim', 'nang'];
const MALE_HANDLE_TOKEN = new Set(['anh', 'ong', 'bo', 'mr']);
const FEMALE_HANDLE_TOKEN = new Set(['chi', 'me', 'co', 'vo', 'em', 'ms', 'mrs']);

function stripAccents(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .toLowerCase();
}

/** (b) account name with a clear male/female word; the earliest keyword wins when both appear. */
export function genderFromHandle(handle: string): Gender | undefined {
  const h = stripAccents(handle.replace(/^@/, ''));
  let best: { pos: number; gender: Gender } | undefined;
  const consider = (pos: number, gender: Gender): void => {
    if (pos >= 0 && (!best || pos < best.pos)) best = { pos, gender };
  };
  for (const k of MALE_HANDLE_LONG) consider(h.indexOf(k), 'male');
  for (const k of FEMALE_HANDLE_LONG) consider(h.indexOf(k), 'female');
  let at = 0;
  for (const tok of h.split(/[^a-z]+/)) {
    const pos = h.indexOf(tok, at);
    at = pos + tok.length;
    if (tok === '') continue;
    if (MALE_HANDLE_TOKEN.has(tok)) consider(pos, 'male');
    if (FEMALE_HANDLE_TOKEN.has(tok)) consider(pos, 'female');
  }
  return best ? (best as { gender: Gender }).gender : undefined;
}

export function genderFromText(text: string): Gender | undefined {
  const male = MALE_SELF.exec(text);
  const female = FEMALE_SELF.exec(text);
  if (male && female) return male.index <= female.index ? 'male' : 'female';
  if (male) return 'male';
  if (female) return 'female';
  return undefined;
}

/** Order: self-reference in the text → account name → label/avatar → default female. */
export function inferGender(
  seg: Pick<AssignableSegment, 'authorHandle' | 'ttsText'>,
  labels?: Readonly<Record<string, Gender>>,
): { gender: Gender; source: GenderSource } {
  const t = genderFromText(seg.ttsText);
  if (t) return { gender: t, source: 'text' };
  const h = genderFromHandle(seg.authorHandle);
  if (h) return { gender: h, source: 'handle' };
  const key = seg.authorHandle.replace(/^@/, '').toLowerCase();
  const l = labels?.[key];
  if (l) return { gender: l, source: 'label' };
  return { gender: 'female', source: 'default' };
}

const QUOTE_REGEX = /[“"«]([^”"»]{2,}?)[”"»]|(?:^|\n)\s*[–—-]\s+([^\n]+)/gu;
const TONE_DIFFERENT = /(mẹ bỉm|phản bác|sai rồi|không đồng ý|nói thật|thực tế là)/iu;

type Role = 'elder_male' | 'elder_female' | 'child' | 'male' | 'female';

function roleNear(before: string, after: string): Role | undefined {
  const ctx = `${before.slice(-32)} ⟦⟧ ${after.slice(0, 32)}`.toLowerCase();
  const rules: Array<[RegExp, Role]> = [
    [ub(String.raw`(con nít|<bé>|<cháu>|<con\s+(tôi|em|mình|tao)\s+(nói|bảo|hỏi)>)`), 'child'],
    [ub('<bà>'), 'elder_female'],
    [ub('<ông>(?!\\s+xã)'), 'elder_male'],
    [ub('(mẹ chồng|<mẹ>|<cô>|<chị>|<vợ>|<má>)'), 'female'],
    [ub('(<chú>|<anh>|<chồng>|<bố>|<ba>|<cha>|<thầy>)'), 'male'],
  ];
  let best: { pos: number; role: Role } | undefined;
  for (const [re, role] of rules) {
    const m = re.exec(ctx);
    if (m && (!best || m.index < best.pos)) best = { pos: m.index, role };
  }
  return best?.role;
}

/** Splits quoted speech into lines read by a voice that fits the speaker; undefined when nothing to split. */
export function splitQuotedLines(
  text: string,
  commenterVoice: VoiceId,
  commenterGender: Gender,
): Array<{ text: string; voiceId: VoiceId }> | undefined {
  const parts: Array<{ text: string; voiceId: VoiceId }> = [];
  let cursor = 0;
  let changed = false;
  const push = (t: string, v: VoiceId): void => {
    const clean = t.replace(/\s+/g, ' ').trim();
    if (clean === '' || !/[\p{L}\p{N}]/u.test(clean)) return;
    const last = parts[parts.length - 1];
    if (last && last.voiceId === v) last.text = `${last.text} ${clean}`;
    else parts.push({ text: clean, voiceId: v });
  };
  for (const m of text.matchAll(QUOTE_REGEX)) {
    const quote = m[1] ?? m[2] ?? '';
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const role = roleNear(text.slice(Math.max(0, start - 40), start), text.slice(end, end + 40));
    if (!role) continue;
    let v: VoiceId;
    if (role === 'elder_male') v = ELDER_MALE_VOICE;
    else if (role === 'elder_female') v = ELDER_FEMALE_VOICE;
    else if (role === 'child') v = CHILD_VOICE;
    else if (role === 'male') v = commenterVoice === MALE_VOICES[0] ? MALE_VOICES[1] : MALE_VOICES[0];
    else v = commenterGender === 'female' && commenterVoice === MAIN_FEMALE_VOICE ? SECOND_FEMALE_VOICE : MAIN_FEMALE_VOICE;
    push(text.slice(cursor, start), commenterVoice);
    push(quote, v);
    cursor = end;
    changed = true;
  }
  if (!changed) return undefined;
  push(text.slice(cursor), commenterVoice);
  return parts.length > 1 ? parts : undefined;
}

/**
 * Assigns a voice (and quoted-line parts) to every segment. A voice already set on the segment (manual
 * override) or a locked handle is kept as is.
 */
export function assignVoices(
  segments: readonly AssignableSegment[],
  options: AssignOptions = {},
): VoiceAssignment[] {
  const out: VoiceAssignment[] = [];
  let prev: { gender: Gender; voiceId: VoiceId } | undefined;
  let lastMaleIdx = 1;
  for (const seg of segments) {
    if (seg.kind === 'CTA_OUTRO') {
      out.push({ segmentId: seg.segmentId, gender: 'male', genderSource: 'default', voiceId: seg.voiceId ?? HOST_VOICE });
      prev = undefined;
      continue;
    }
    const handleKey = seg.authorHandle.replace(/^@/, '').toLowerCase();
    const inferred = inferGender(seg, options.genderLabels);
    let voiceId: VoiceId;
    if (seg.voiceId) {
      voiceId = seg.voiceId;
    } else if (seg.kind === 'MAIN_POST') {
      voiceId = MAIN_FEMALE_VOICE;
    } else if (inferred.gender === 'male') {
      lastMaleIdx = prev?.gender === 'male' ? 1 - lastMaleIdx : 0;
      voiceId = MALE_VOICES[lastMaleIdx]!;
    } else if (prev?.gender === 'female' && prev.voiceId === MAIN_FEMALE_VOICE && TONE_DIFFERENT.test(seg.ttsText)) {
      voiceId = SECOND_FEMALE_VOICE;
    } else {
      voiceId = MAIN_FEMALE_VOICE;
    }
    const locked = options.lockedHandles?.has(handleKey) === true || seg.voiceId !== undefined;
    const parts = splitQuotedLines(seg.ttsText, voiceId, inferred.gender);
    out.push({
      segmentId: seg.segmentId,
      gender: inferred.gender,
      genderSource: inferred.source,
      voiceId,
      ...(parts && !locked ? { voiceParts: parts } : {}),
    });
    prev = { gender: seg.kind === 'MAIN_POST' ? 'female' : inferred.gender, voiceId };
  }
  return out;
}

/** Returns the segments with `voiceId`/`voiceParts` set (keeps existing `voiceId`s). */
export function applyAutoVoices<T extends AssignableSegment>(
  segments: readonly T[],
  options: AssignOptions = {},
): Array<T & { voiceParts?: Array<{ text: string; voiceId: VoiceId }> }> {
  const plan = new Map(assignVoices(segments, options).map((a) => [a.segmentId, a]));
  return segments.map((seg) => {
    const a = plan.get(seg.segmentId)!;
    const locked = options.lockedHandles?.has(seg.authorHandle.replace(/^@/, '').toLowerCase()) === true;
    if (locked || seg.voiceId) return { ...seg };
    return { ...seg, voiceId: a.voiceId, ...(a.voiceParts ? { voiceParts: a.voiceParts } : {}) };
  });
}
