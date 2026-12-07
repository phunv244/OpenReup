import { staticFile } from 'remotion';

/** True for sources Remotion can load as-is (remote URL or inline data). */
export function isAbsoluteSrc(src: string): boolean {
  return /^(https?:)?\/\//i.test(src) || src.startsWith('data:');
}

/**
 * Normalises an asset src for <img>/<Audio>/<OffthreadVideo>: http(s)/data URIs pass through,
 * everything else is a path relative to the Remotion public dir and goes through staticFile()
 * (a bare relative path would 404 at the bundle's served root).
 */
export function resolveStaticSrc(src: string | undefined | null): string {
  if (!src) return '';
  if (isAbsoluteSrc(src)) return src;
  return staticFile(src.replace(/^\/+/, ''));
}
