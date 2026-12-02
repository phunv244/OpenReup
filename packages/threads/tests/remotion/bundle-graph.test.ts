import { builtinModules } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const ENTRY = path.join(SRC, 'remotion', 'index.ts');
const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g;
// Dynamic import('x') and require('x') are pulled into the webpack graph too.
const DYNAMIC_RE = /(?:\bimport|\brequire)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, '')));

/** True for `node:x` and bare built-ins such as `fs`, `path/posix`, `child_process`. */
function isNodeBuiltin(spec: string): boolean {
  if (spec.startsWith('node:')) return true;
  return NODE_BUILTINS.has(spec) || NODE_BUILTINS.has(spec.split('/')[0]!);
}

function resolveLocal(from: string, spec: string): string | null {
  const base = path.resolve(path.dirname(from), spec.replace(/\.js$/, ''));
  for (const ext of ['.ts', '.tsx', '/index.ts']) {
    if (existsSync(base + ext)) return base + ext;
  }
  return null;
}

/** Walks static imports from the Remotion entry, as webpack would. */
function walk(entry: string): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, 'utf8');
    for (const m of [...source.matchAll(IMPORT_RE), ...source.matchAll(DYNAMIC_RE)]) {
      const spec = m[1]!;
      if (spec.startsWith('.')) {
        const resolved = resolveLocal(file, spec);
        if (resolved) queue.push(resolved);
        else bare.add(`UNRESOLVED:${spec}`);
      } else {
        bare.add(spec);
      }
    }
  }
  return { files, bare };
}

describe('Remotion bundle import graph', () => {
  const { files, bare } = walk(ENTRY);

  it('walks more than the entry file', () => {
    expect(files.size).toBeGreaterThan(5);
  });

  it('imports no Node built-ins, node: or bare (webpack cannot bundle them)', () => {
    expect([...bare].filter(isNodeBuiltin)).toEqual([]);
  });

  it('does not reach paths.ts or sample-props.ts', () => {
    const names = [...files].map((f) => path.relative(SRC, f));
    expect(names).not.toContain('paths.ts');
    expect(names).not.toContain(path.join('remotion', 'sample-props.ts'));
  });

  it('resolves every relative import', () => {
    expect([...bare].filter((s) => s.startsWith('UNRESOLVED:'))).toEqual([]);
  });
});

describe('bundle graph detectors', () => {
  it('flags node: and bare built-ins', () => {
    for (const spec of ['node:fs', 'fs', 'path', 'os', 'url', 'child_process', 'fs/promises', 'path/posix']) {
      expect(isNodeBuiltin(spec), spec).toBe(true);
    }
  });

  it('does not flag packages or similarly named modules', () => {
    for (const spec of ['react', 'remotion', 'zod', 'path-to-regexp', '@remotion/media']) {
      expect(isNodeBuiltin(spec), spec).toBe(false);
    }
  });

  it('captures dynamic import() and require() specifiers', () => {
    const src = "const a = await import('node:os'); const b = require('fs');";
    expect([...src.matchAll(DYNAMIC_RE)].map((m) => m[1])).toEqual(['node:os', 'fs']);
  });
});
