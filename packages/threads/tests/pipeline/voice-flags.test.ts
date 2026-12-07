import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseVoiceFlags } from '../../src/cli.js';
import { prepareSegmentVoices } from '../../src/pipeline/threads-video-pipeline.js';

describe('--voice / --ref-audio', () => {
  const prev = process.env['REUP_DATA_DIR'];
  let dir = '';
  let sample = '';

  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'vt-voice-flags-'));
    process.env['REUP_DATA_DIR'] = dir;
    mkdirSync(path.join(dir, 'voices'));
    sample = path.join(dir, 'voices', 'ba-lao.wav');
    writeFileSync(sample, 'x');
  });
  afterAll(() => {
    if (prev === undefined) delete process.env['REUP_DATA_DIR'];
    else process.env['REUP_DATA_DIR'] = prev;
    rmSync(dir, { recursive: true, force: true });
  });

  it('A-12: giọng sai tên hoặc clone chưa đăng ký bị từ chối kèm danh sách', () => {
    expect(() => parseVoiceFlags('Giọng Không Có', undefined)).toThrow(/không tồn tại.*Adam bựa/);
    expect(() => parseVoiceFlags('vieneu:Giọng Không Có', undefined)).toThrow(/không tồn tại/);
    expect(() => parseVoiceFlags('vieneu-clone:khong-co', undefined)).toThrow(/chưa có mẫu giọng/);
  });

  it('nhận preset trần, dạng vieneu:<tên> của UI và clone đã đăng ký', () => {
    expect(parseVoiceFlags('Trúc Ly', undefined).voiceId).toBe('Trúc Ly');
    expect(parseVoiceFlags('vieneu:Trúc Ly'.normalize('NFD'), undefined).voiceId).toBe('Trúc Ly');
    expect(parseVoiceFlags('vieneu-clone:ba-lao', undefined).voiceId).toBe('vieneu-clone:ba-lao');
  });

  it('A-11: --ref-audio thiếu tệp hoặc đi cùng giọng clone thì báo lỗi', () => {
    expect(() => parseVoiceFlags(undefined, path.join(dir, 'none.wav'))).toThrow(/không tìm thấy/);
    expect(() => parseVoiceFlags('vieneu-clone:ba-lao', sample)).toThrow(/chọn một/);
  });

  it('A-11: có --ref-audio thì không tự gán giọng đè lên mẫu', () => {
    const segments = [
      { segmentId: 'post_p1', kind: 'MAIN_POST' as const, authorHandle: 'a', ttsText: 'Chào' },
      { segmentId: 'cmt_1_p1', kind: 'COMMENT' as const, authorHandle: 'b', ttsText: 'Chào' },
    ];
    expect(prepareSegmentVoices(segments, {}).every((s) => s.voiceId)).toBe(true);
    expect(prepareSegmentVoices(segments, { refAudioPath: sample }).some((s) => s.voiceId || s.voiceParts)).toBe(false);
  });
});
