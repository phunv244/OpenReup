import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_VOICE_ID, VIENEU_VOICE_IDS } from '../../src/contracts/common.js';
import { resolveVieneuVoice } from '../../src/audio/index.js';
import { resolveVieneuRequest } from '../../src/audio/tts-engine.js';

const DIR = '/data/voices';

describe('resolveVieneuVoice', () => {
  it('strips the vieneu: prefix and keeps diacritics', () => {
    expect(resolveVieneuVoice('vieneu:Ngọc Huyền', DIR)).toEqual({ kind: 'preset', voice: 'Ngọc Huyền' });
  });

  it('normalizes decomposed (NFD) Vietnamese to NFC', () => {
    const nfd = 'vieneu:Ngọc Huyền'.normalize('NFD');
    expect(resolveVieneuVoice(nfd, DIR)).toEqual({ kind: 'preset', voice: 'Ngọc Huyền' });
  });

  it('keeps a bare preset name unchanged', () => {
    expect(resolveVieneuVoice('Adam bựa', DIR)).toEqual({ kind: 'preset', voice: 'Adam bựa' });
  });

  it('resolves vieneu-clone:<slug> to the reference wav', () => {
    expect(resolveVieneuVoice('vieneu-clone:co-gai-cute', DIR)).toEqual({
      kind: 'clone',
      slug: 'co-gai-cute',
      refAudioPath: path.join(DIR, 'co-gai-cute.wav'),
    });
  });

  it('falls back to the default voice for empty/blank input or an empty preset', () => {
    for (const input of ['', '   ', 'vieneu:', 'vieneu:  ']) {
      expect(resolveVieneuVoice(input, DIR)).toEqual({ kind: 'preset', voice: DEFAULT_VOICE_ID });
    }
  });

  it('rejects clone slugs that are empty, uppercase or try to escape the voices dir', () => {
    for (const input of ['vieneu-clone:', 'vieneu-clone:../x', 'vieneu-clone:a/b', 'vieneu-clone:ABC']) {
      expect(() => resolveVieneuVoice(input, DIR)).toThrow(/Invalid clone voice slug/);
    }
  });

  it('passes unknown strings through as a preset name (Vieneu reports the error)', () => {
    expect(resolveVieneuVoice('something:odd', DIR)).toEqual({ kind: 'preset', voice: 'something:odd' });
  });

  it('treats the prefix as case-sensitive (other casings are passed through as a name)', () => {
    expect(resolveVieneuVoice('VIENEU:Ngọc Huyền', DIR)).toEqual({ kind: 'preset', voice: 'VIENEU:Ngọc Huyền' });
    expect(resolveVieneuVoice('Vieneu:x', DIR)).toEqual({ kind: 'preset', voice: 'Vieneu:x' });
  });

  it('trims around the prefix and the name', () => {
    expect(resolveVieneuVoice('  vieneu:  Ngọc Huyền  ', DIR)).toEqual({ kind: 'preset', voice: 'Ngọc Huyền' });
  });

  it('does not touch the filesystem (non-existent voicesDir is fine)', () => {
    expect(resolveVieneuVoice('Hải Đăng', '/definitely/not/here').kind).toBe('preset');
    expect(resolveVieneuVoice('vieneu-clone:x', '/definitely/not/here')).toMatchObject({ kind: 'clone', slug: 'x' });
  });

  it.each([...VIENEU_VOICE_IDS])('resolves catalog voice %s in bare and prefixed form', (name) => {
    expect(resolveVieneuVoice(name, DIR)).toEqual({ kind: 'preset', voice: name });
    expect(resolveVieneuVoice(`vieneu:${name}`, DIR)).toEqual({ kind: 'preset', voice: name });
  });

  it.each(['..', '.', 'a\\b', '..%2f', 'a\0b', 'a.b', 'a b', '/etc/passwd', 'C:\\x', 'cô-gái', 'ａｂｃ'])(
    'rejects unsafe clone slug %j',
    (slug) => {
      expect(() => resolveVieneuVoice(`vieneu-clone:${slug}`, DIR)).toThrow(/Invalid clone voice slug/);
    },
  );

  it('enforces the 40-char slug limit', () => {
    expect(resolveVieneuVoice(`vieneu-clone:${'a'.repeat(40)}`, DIR).kind).toBe('clone');
    expect(() => resolveVieneuVoice(`vieneu-clone:${'a'.repeat(41)}`, DIR)).toThrow();
  });

  it.each(['a_b-1', '0', 'co-gai-cute', 'be-hoat-hinh'])('accepts slug %s (incl. real voices)', (slug) => {
    expect(resolveVieneuVoice(`vieneu-clone:${slug}`, DIR)).toMatchObject({ kind: 'clone', slug });
  });

  it('trims whitespace around the slug', () => {
    expect(resolveVieneuVoice('vieneu-clone: abc ', DIR)).toMatchObject({ kind: 'clone', slug: 'abc' });
  });
});

describe('resolveVieneuRequest: orphaned clone voice', () => {
  const makeDir = (files: string[]): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'voices-'));
    for (const f of files) writeFileSync(path.join(dir, f), 'wav');
    return dir;
  };

  it('falls back to co-gai-cute with a warning when vieneu-clone:co-tien has no file', () => {
    const dir = makeDir(['co-gai-cute.wav']);
    const warnings: string[] = [];
    const out = resolveVieneuRequest({ voiceId: 'vieneu-clone:co-tien' }, dir, (m) => warnings.push(m));
    expect(out).toEqual({ voice: 'co-gai-cute', refAudioPath: path.join(dir, 'co-gai-cute.wav') });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('co-tien');
  });

  it('keeps an existing clone untouched and does not warn', () => {
    const dir = makeDir(['co-gai-cute.wav', 'ong-lao.wav']);
    const warnings: string[] = [];
    const out = resolveVieneuRequest({ voiceId: 'vieneu-clone:ong-lao' }, dir, (m) => warnings.push(m));
    expect(out).toEqual({ voice: 'ong-lao', refAudioPath: path.join(dir, 'ong-lao.wav') });
    expect(warnings).toEqual([]);
  });

  it('throws a clear error only when the fallback voice is missing as well', () => {
    expect(() => resolveVieneuRequest({ voiceId: 'vieneu-clone:co-tien' }, makeDir([]), () => {})).toThrow(
      /fallback "co-gai-cute" missing/,
    );
  });
});
