import { describe, expect, it } from 'vitest';
import { parseVoiceMap } from '../../src/cli.js';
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
