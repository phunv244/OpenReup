import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ExecCall = { cmd: string; args: string[] };
const execCalls: ExecCall[] = [];

/** Minimal 48kHz mono 16-bit PCM WAV with 4800 samples (100 ms). */
function tinyWav(): Buffer {
  const dataBytes = 4800 * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(48000, 24);
  buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

vi.mock('node:child_process', async () => {
  const fs = await import('node:fs');
  return {
    execFile: (
      cmd: string,
      args: string[],
      _opts: unknown,
      cb: (err: Error | null, res?: { stdout: string; stderr: string }) => void,
    ) => {
      execCalls.push({ cmd, args });
      // python -c <script> text voice out ref  => out is args[4]; ffmpeg => last arg is the wav
      const out = args[0] === '-c' ? args[4] : args[args.length - 1];
      if (out && out.endsWith('.wav')) fs.writeFileSync(out, tinyWav());
      cb(null, { stdout: '', stderr: '' });
    },
  };
});

const { VieneuOnnxCpuAdapter, VieneuGpuSidecarAdapter, EdgeTtsFallbackAdapter } = await import(
  '../../src/audio/index.js'
);

function okFetch() {
  return vi.fn((_url: string, _init: { body: string }) =>
    Promise.resolve(
      new Response(JSON.stringify({ ok: true, wavPath: '/o.wav', numSamples: 4800 }), { status: 200 }),
    ),
  );
}

function sentBody(fetchFn: ReturnType<typeof okFetch>): Record<string, unknown> {
  return JSON.parse(fetchFn.mock.calls[0]![1].body) as Record<string, unknown>;
}

describe('VieNeu adapters voice resolution', () => {
  let tmp: string;
  let prevDataDir: string | undefined;

  const seg = { segmentId: 's1', kind: 'MAIN_POST' as const, ttsText: 'xin chào' };
  const req = (voiceId: string, refAudioPath?: string) => ({
    segment: seg,
    voiceId: voiceId as never,
    refAudioPath,
    outputPath: path.join(tmp, 'out', 'a.wav'),
    timeoutMs: 1000,
  });

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'vieneu-adapters-'));
    prevDataDir = process.env['REUP_DATA_DIR'];
    process.env['REUP_DATA_DIR'] = tmp;
    await mkdir(path.join(tmp, 'voices'), { recursive: true });
    execCalls.length = 0;
  });

  afterEach(async () => {
    if (prevDataDir === undefined) delete process.env['REUP_DATA_DIR'];
    else process.env['REUP_DATA_DIR'] = prevDataDir;
    await rm(tmp, { recursive: true, force: true });
  });

  it('ONNX: strips vieneu: prefix from the preset (TC3.01)', async () => {
    await new VieneuOnnxCpuAdapter({ pythonBin: 'py' }).synthesize(req('vieneu:Ngọc Huyền'));
    const args = execCalls[0]!.args;
    expect(args[3]).toBe('Ngọc Huyền');
    expect(args[5]).toBe('');
  });

  it('ONNX: preset keeps a caller-supplied ref audio', async () => {
    await new VieneuOnnxCpuAdapter({ pythonBin: 'py' }).synthesize(req('Adam bựa', '/x/default.wav'));
    expect(execCalls[0]!.args[5]).toBe('/x/default.wav');
  });

  it('ONNX: clone uses <REUP_DATA_DIR>/voices/<slug>.wav and beats req.refAudioPath (TC3.02)', async () => {
    const wav = path.join(tmp, 'voices', 'co-gai-cute.wav');
    await writeFile(wav, tinyWav());
    await new VieneuOnnxCpuAdapter({ pythonBin: 'py' }).synthesize(req('vieneu-clone:co-gai-cute', '/x/default.wav'));
    expect(execCalls[0]!.args[5]).toBe(wav);
  });

  it('ONNX: bad slug rejects without spawning python (TC3.03)', async () => {
    await expect(new VieneuOnnxCpuAdapter({ pythonBin: 'py' }).synthesize(req('vieneu-clone:../x'))).rejects.toThrow(
      /Invalid clone voice slug/,
    );
    expect(execCalls).toHaveLength(0);
  });

  it('ONNX: missing clone sample rejects with slug and path, no python (R2)', async () => {
    const p = new VieneuOnnxCpuAdapter({ pythonBin: 'py' }).synthesize(req('vieneu-clone:ghost'));
    await expect(p).rejects.toThrow(/"ghost".*ghost\.wav/);
    expect(execCalls).toHaveLength(0);
  });

  it('GPU sidecar: body voiceId has no prefix (TC3.04)', async () => {
    const fetchFn = okFetch();
    await new VieneuGpuSidecarAdapter({ daemonUrl: 'http://d', fetchFn: fetchFn as never }).synthesize(
      req('vieneu:Ngọc Huyền'),
    );
    const body = sentBody(fetchFn);
    expect(body.voiceId).toBe('Ngọc Huyền');
  });

  it('GPU sidecar: clone sends slug and ref path (TC3.05)', async () => {
    const wav = path.join(tmp, 'voices', 'x.wav');
    await writeFile(wav, tinyWav());
    const fetchFn = okFetch();
    await new VieneuGpuSidecarAdapter({ daemonUrl: 'http://d', fetchFn: fetchFn as never }).synthesize(
      req('vieneu-clone:x'),
    );
    const body = sentBody(fetchFn);
    expect(body).toMatchObject({ voiceId: 'x', refAudioPath: wav });
  });

  it('Edge: unaffected, unknown voice falls back to vi-VN-HoaiMyNeural (TC3.09)', async () => {
    await new EdgeTtsFallbackAdapter({ pythonBin: 'py' }).synthesize(req('vieneu:X'));
    const edgeCall = execCalls.find((c) => c.args.includes('edge_tts'))!;
    expect(edgeCall.args[edgeCall.args.indexOf('--voice') + 1]).toBe('vi-VN-HoaiMyNeural');
  });
});
