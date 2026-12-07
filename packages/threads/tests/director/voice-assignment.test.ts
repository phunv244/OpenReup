import { describe, expect, it } from 'vitest';
import {
  ELDER_FEMALE_VOICE,
  ELDER_MALE_VOICE,
  CHILD_VOICE,
  HOST_VOICE,
  MAIN_FEMALE_VOICE,
  MALE_VOICES,
  SECOND_FEMALE_VOICE,
  assignVoices,
  genderFromHandle,
  genderFromText,
  inferGender,
  splitQuotedLines,
  type AssignableSegment,
} from '../../src/director/voice-assignment.js';
import { normalizeVietnameseTtsText } from '../../src/director/tts-normalizer.js';
import { parseMediaShows } from '../../src/cli.js';

const c = (id: string, handle: string, ttsText: string, extra: Partial<AssignableSegment> = {}): AssignableSegment => ({
  segmentId: id,
  kind: 'COMMENT',
  authorHandle: handle,
  ttsText,
  ...extra,
});

describe('7c: giới tính người comment', () => {
  it('ưu tiên tự xưng trong lời > tên tài khoản > nhãn > mặc định nữ', () => {
    expect(inferGender({ authorHandle: 'chi_lan', ttsText: 'vợ tao nấu dở lắm' })).toEqual({ gender: 'male', source: 'text' });
    expect(inferGender({ authorHandle: 'anh_nam', ttsText: 'chồng tôi hay quên' })).toEqual({ gender: 'female', source: 'text' });
    expect(inferGender({ authorHandle: 'cool_boy99', ttsText: 'hay quá' })).toEqual({ gender: 'male', source: 'handle' });
    expect(inferGender({ authorHandle: 'lan.girl', ttsText: 'hay quá' })).toEqual({ gender: 'female', source: 'handle' });
    expect(inferGender({ authorHandle: 'xyz123', ttsText: 'hay quá' }, { xyz123: 'male' })).toEqual({ gender: 'male', source: 'label' });
    expect(inferGender({ authorHandle: 'xyz123', ttsText: 'hay quá' })).toEqual({ gender: 'female', source: 'default' });
  });

  it('tên tài khoản: từ ngắn chỉ khớp nguyên từ, từ dài khớp chuỗi con', () => {
    expect(genderFromHandle('them_nam')).toBeUndefined(); // "em" nằm trong "them" nhưng không là từ riêng
    expect(genderFromHandle('mr.anh')).toBe('male');
    expect(genderFromHandle('hiepvuotchonggai')).toBe('male'); // từ khoá xuất hiện sớm nhất thắng
    expect(genderFromText('tao là chồng, vợ tao hay giận')).toBe('male');
  });
});

describe('7c: gán giọng', () => {
  const post: AssignableSegment = { segmentId: 'p', kind: 'MAIN_POST', authorHandle: 'op', ttsText: 'bài gốc' };
  const outro: AssignableSegment = { segmentId: 'o', kind: 'CTA_OUTRO', authorHandle: 'op', ttsText: 'theo dõi nhé' };

  it('mặc định nữ chính; nam luân phiên Thiện Minh/Hải Đăng; outro dùng giọng người dẫn', () => {
    const plan = assignVoices([
      post,
      c('c1', 'user1', 'hay quá'),
      c('c2', 'boy_a', 'vợ tao cũng vậy'),
      c('c3', 'boy_b', 'tao là chồng, chịu thôi'),
      c('c4', 'boy_c', 'anh đây cũng thế'),
      c('c5', 'user2', 'haha'),
      c('c6', 'boy_d', 'tao là chồng'),
      outro,
    ]);
    expect(plan.map((p) => p.voiceId)).toEqual([
      MAIN_FEMALE_VOICE,
      MAIN_FEMALE_VOICE,
      MALE_VOICES[0],
      MALE_VOICES[1],
      MALE_VOICES[0],
      MAIN_FEMALE_VOICE,
      MALE_VOICES[0], // nam sau nữ: bắt đầu lại từ Thiện Minh
      HOST_VOICE,
    ]);
    expect(HOST_VOICE).not.toBe(MAIN_FEMALE_VOICE);
    expect(MALE_VOICES).not.toContain(HOST_VOICE);
  });

  it('nữ thứ 2 liền nhau chỉ đổi sang Ngọc Huyền khi giọng điệu khác hẳn', () => {
    const plan = assignVoices([c('a', 'u1', 'dễ thương'), c('b', 'u2', 'cũng dễ thương'), c('c', 'u3', 'mẹ bỉm nói thật là sai rồi')]);
    expect(plan.map((p) => p.voiceId)).toEqual([MAIN_FEMALE_VOICE, MAIN_FEMALE_VOICE, SECOND_FEMALE_VOICE]);
  });

  it('giữ voiceId đã đặt tay và handle bị khoá (--voices)', () => {
    const plan = assignVoices([c('a', 'boy_a', 'tao là chồng', { voiceId: 'Trúc Ly' })]);
    expect(plan[0]!.voiceId).toBe('Trúc Ly');
  });
});

describe('7c: trích lời nhân vật', () => {
  it('tách câu trong ngoặc kép sang giọng hợp vai rồi quay về giọng người comment', () => {
    const parts = splitQuotedLines('Hôm qua ông bảo “đi ngủ sớm đi con” xong tôi ngủ luôn', MAIN_FEMALE_VOICE, 'female');
    expect(parts).toEqual([
      { text: 'Hôm qua ông bảo', voiceId: MAIN_FEMALE_VOICE },
      { text: 'đi ngủ sớm đi con', voiceId: ELDER_MALE_VOICE },
      { text: 'xong tôi ngủ luôn', voiceId: MAIN_FEMALE_VOICE },
    ]);
  });

  it('bà → ba-lao, bé → be-hoat-hinh, chú/anh/chồng → giọng nam khác giọng người comment', () => {
    expect(splitQuotedLines('bà nói "ăn cơm chưa" ngay', MAIN_FEMALE_VOICE, 'female')![1]!.voiceId).toBe(ELDER_FEMALE_VOICE);
    expect(splitQuotedLines('bé hỏi "mẹ ơi con đói" đó', MAIN_FEMALE_VOICE, 'female')![1]!.voiceId).toBe(CHILD_VOICE);
    expect(splitQuotedLines('chú bảo "chịu khó đi" thế', MAIN_FEMALE_VOICE, 'female')![1]!.voiceId).toBe(MALE_VOICES[0]);
    expect(splitQuotedLines('chú bảo "chịu khó đi" thế', MALE_VOICES[0], 'male')![1]!.voiceId).toBe(MALE_VOICES[1]);
  });

  it('không có ngoặc hoặc không rõ vai thì không tách', () => {
    expect(splitQuotedLines('không có trích dẫn', MAIN_FEMALE_VOICE, 'female')).toBeUndefined();
    expect(splitQuotedLines('nghe nói "ok" thôi', MAIN_FEMALE_VOICE, 'female')).toBeUndefined();
  });
});

describe('7c: chuẩn hoá lời đọc', () => {
  it('mở rộng viết tắt vk, ck, ng, ko, dc, r, t và bỏ metadata/emoji', () => {
    const r = normalizeVietnameseTtsText('vk ck ng ko dc r t 😂 =))\nĐang trả lời @abc_d\n3 giờ\n1,2K');
    expect(r.ttsText).toBe('vợ chồng người không được rồi tôi');
  });
});

describe('7b: cờ --media-show', () => {
  it('đọc mode:delay:hold và báo lỗi rõ khi sai', () => {
    expect(parseMediaShows('@bob=fullscreen:1000:4000;amy=in_card')).toEqual({
      bob: { mode: 'fullscreen', reveal: 'after_text', delayMs: 1000, holdMs: 4000 },
      amy: { mode: 'in_card', reveal: 'after_text', delayMs: 1500, holdMs: 3500 },
    });
    expect(() => parseMediaShows('bob=fullscreen:0:500')).toThrow(/không hợp lệ/);
    expect(parseMediaShows(undefined)).toBeUndefined();
  });
});
