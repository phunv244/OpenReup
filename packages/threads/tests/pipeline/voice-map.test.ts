import { describe, expect, it } from 'vitest';
import { parseVoiceId, parseVoiceMap } from '../../src/cli.js';
import { applyVoiceMap } from '../../src/pipeline/threads-video-pipeline.js';
import type { VoiceId } from '../../src/contracts/common.js';

const A = 'Trúc Ly' as VoiceId;
const B = 'Thiện Minh' as VoiceId;

describe('multi-voice (voiceMap)', () => {
  it('parseVoiceMap parses handle=voice pairs and ignores malformed ones', () => {
    expect(parseVoiceMap(undefined)).toBeUndefined();
    expect(parseVoiceMap('=x;noequals')).toBeUndefined();
    expect(parseVoiceMap(`tac_gia=${A}; nguoi_2 = ${B}`)).toEqual({ tac_gia: A, nguoi_2: B });
  });

  it('fails early with a clear message for an unknown voice name (before any TTS)', () => {
    expect(() => parseVoiceMap('tac_gia=Giọng Ma')).toThrow(/--voices \(tac_gia\).*không tồn tại.*Adam bựa/);
    expect(() => parseVoiceId('nope')).toThrow(/không tồn tại/);
    expect(parseVoiceMap('a=vi-VN-NamMinhNeural')).toEqual({ a: 'vi-VN-NamMinhNeural' });
  });

  it('applyVoiceMap assigns voice per author (case-insensitive, @ stripped); others keep default', () => {
    const segs = [{ authorHandle: '@Tac_Gia' }, { authorHandle: 'nguoi_2' }, { authorHandle: 'khac' }];
    const out = applyVoiceMap(segs, { tac_gia: A, nguoi_2: B });
    expect(out.map((s) => s.voiceId)).toEqual([A, B, undefined]);
  });

  it('applyVoiceMap is a no-op without a map', () => {
    const segs = [{ authorHandle: 'x' }];
    expect(applyVoiceMap(segs, undefined)).toEqual(segs);
  });
});
