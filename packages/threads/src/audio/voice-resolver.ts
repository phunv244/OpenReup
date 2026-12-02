import path from 'node:path';
import { DEFAULT_VOICE_ID } from '../contracts/common.js';

const PRESET_PREFIX = 'vieneu:';
const CLONE_PREFIX = 'vieneu-clone:';
const CLONE_SLUG_PATTERN = /^[a-z0-9_-]{1,40}$/;

export type ResolvedVieneuVoice =
  | { readonly kind: 'preset'; readonly voice: string }
  | { readonly kind: 'clone'; readonly slug: string; readonly refAudioPath: string };

/**
 * Maps a UI/CLI voice id to what `Vieneu.infer` accepts.
 * - `vieneu:<preset>` / bare `<preset>` -> preset name without prefix (diacritics kept)
 * - `vieneu-clone:<slug>` -> reference wav `<voicesDir>/<slug>.wav` (passed as `ref_audio`)
 * - blank -> DEFAULT_VOICE_ID
 * Anything else (including unknown `x:y` strings) is passed through unchanged as a preset name on
 * purpose: Vieneu owns the list of presets and reports unknown ones itself.
 * Pure: no filesystem access. Throws on a clone slug that could escape `voicesDir`.
 */
export function resolveVieneuVoice(voiceId: string, voicesDir: string): ResolvedVieneuVoice {
  const raw = voiceId.normalize('NFC').trim();

  if (raw.startsWith(CLONE_PREFIX)) {
    const slug = raw.slice(CLONE_PREFIX.length).trim();
    if (!CLONE_SLUG_PATTERN.test(slug)) {
      throw new Error(`Invalid clone voice slug: "${slug}"`);
    }
    return { kind: 'clone', slug, refAudioPath: path.join(voicesDir, `${slug}.wav`) };
  }

  const voice = (raw.startsWith(PRESET_PREFIX) ? raw.slice(PRESET_PREFIX.length) : raw).trim();
  return { kind: 'preset', voice: voice || DEFAULT_VOICE_ID };
}
