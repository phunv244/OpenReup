import type React from 'react';
import { spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT_FAMILY, HOOK_BANNER, LAYOUT_CENTER, SPRING_PHYSICS } from '../constants.js';
import type { HookBannerStyleVariant } from '../../contracts/video-composition.js';

interface HookBannerProps {
  lines: string[];
  styleVariant: HookBannerStyleVariant;
}

export const HookBanner: React.FC<HookBannerProps> = ({ lines, styleVariant }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const isDark = styleVariant === 'dark-pill';
  const bg = isDark ? '#0F0F12' : '#FFFFFF';
  const text = isDark ? '#FFFFFF' : '#0A0A0C';
  const border = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.08)';

  const visibleLines = lines.slice(0, HOOK_BANNER.lines.length);

  return (
    <div
      style={{
        position: 'absolute',
        top: HOOK_BANNER.top,
        left: 0,
        right: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: HOOK_BANNER.gap,
        paddingLeft: 70,
        paddingRight: 70,
        zIndex: 40,
        fontFamily: FONT_FAMILY,
      }}
    >
      {visibleLines.map((line, i) => {
        const lineScale = spring({
          frame: Math.max(0, frame - i * 4),
          fps,
          config: SPRING_PHYSICS,
        });

        const { fontSize, maxRows } = HOOK_BANNER.lines[i]!;

        return (
          <div
            key={i}
            style={{
              backgroundColor: bg,
              color: text,
              padding: `${HOOK_BANNER.paddingY}px 32px`,
              borderRadius: 16,
              border: `${HOOK_BANNER.borderWidth}px solid ${border}`,
              boxShadow: '0 12px 32px rgba(0, 0, 0, 0.5)',
              maxWidth: LAYOUT_CENTER.bannerMaxWidth,
              textAlign: 'center',
              fontSize,
              fontWeight: 800,
              lineHeight: HOOK_BANNER.lineHeight,
              letterSpacing: '-0.02em',
              fontFamily: FONT_FAMILY,
              transform: `scale(${lineScale})`,
              transformOrigin: 'center center',
            }}
          >
            {/* Từ liền/URL dài phải xuống dòng; quá số dòng tối đa thì cắt bằng "…" */}
            <div
              style={{
                display: '-webkit-box',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: maxRows,
                overflow: 'hidden',
                overflowWrap: 'anywhere',
              }}
            >
              {line}
            </div>
          </div>
        );
      })}
    </div>
  );
};
