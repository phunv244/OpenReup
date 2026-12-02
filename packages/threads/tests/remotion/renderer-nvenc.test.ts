import type * as NodeFs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSampleCompositionProps } from '../../src/remotion/sample-props.js';

const mocks = vi.hoisted(() => ({
  probeNvenc: vi.fn(),
  renderMedia: vi.fn(),
  selectComposition: vi.fn(),
  bundle: vi.fn(),
}));

vi.mock('../../src/reup/nvenc.js', () => ({ probeNvenc: mocks.probeNvenc }));
vi.mock('@remotion/bundler', () => ({ bundle: mocks.bundle }));
vi.mock('@remotion/renderer', () => ({
  renderMedia: mocks.renderMedia,
  renderStill: vi.fn(),
  selectComposition: mocks.selectComposition,
}));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return { ...actual, statSync: () => ({ size: 1234 }) as ReturnType<typeof actual.statSync> };
});

const { renderThreadsVideo } = await import('../../src/remotion/renderer.js');

describe('renderThreadsVideo hardware acceleration', () => {
  const props = createSampleCompositionProps();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bundle.mockResolvedValue('/tmp/fake-bundle');
    mocks.selectComposition.mockResolvedValue({
      durationInFrames: props.meta.totalFrames,
      fps: props.meta.fps,
      width: 1080,
      height: 1920,
    });
    mocks.renderMedia.mockResolvedValue(undefined);
  });

  async function renderArgs(nvenc: { available: boolean; encoder: string }) {
    mocks.probeNvenc.mockResolvedValue(nvenc);
    await renderThreadsVideo(props, { outputPath: '/tmp/renderer-nvenc-test/out.mp4' });
    expect(mocks.renderMedia).toHaveBeenCalledTimes(1);
    return mocks.renderMedia.mock.calls[0]![0] as Record<string, unknown>;
  }

  it("disables hardware acceleration when the NVENC probe fails", async () => {
    const args = await renderArgs({ available: false, encoder: 'libx264' });
    expect(args['hardwareAcceleration']).toBe('disable');
    expect(args['codec']).toBe('h264');
  });

  it("uses 'if-possible' when the NVENC probe succeeds", async () => {
    const args = await renderArgs({ available: true, encoder: 'h264_nvenc' });
    expect(args['hardwareAcceleration']).toBe('if-possible');
    expect(args['codec']).toBe('h264');
  });

  it('keeps the other render options unchanged', async () => {
    const args = await renderArgs({ available: false, encoder: 'libx264' });
    expect(args['chromiumOptions']).toEqual({ gl: 'angle' });
    expect(args['concurrency']).toBe(6);
    expect(args['serveUrl']).toBe('/tmp/fake-bundle');
  });
});
