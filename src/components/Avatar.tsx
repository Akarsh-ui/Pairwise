import { getInitials } from '../lib/format';
import type { AvatarColor, AvatarStyle } from '../lib/types';

export const AVATAR_PALETTE: Record<
  AvatarColor,
  { bg: string; fg: string; accent: string; ring: string; label: string }
> = {
  cobalt: {
    bg: '#3765F5',
    fg: '#FFFFFF',
    accent: '#C7B8FF',
    ring: '#254ED8',
    label: 'Electric Blue',
  },
  tangerine: {
    bg: '#FF7139',
    fg: '#17181D',
    accent: '#FAFAF7',
    ring: '#E2541C',
    label: 'Tangerine',
  },
  citrus: {
    bg: '#FFD447',
    fg: '#17181D',
    accent: '#3765F5',
    ring: '#DFB62A',
    label: 'Bright Yellow',
  },
  lavender: {
    bg: '#C7B8FF',
    fg: '#17181D',
    accent: '#3765F5',
    ring: '#A896F2',
    label: 'Lavender',
  },
  lime: {
    bg: '#B9E84B',
    fg: '#17181D',
    accent: '#17181D',
    ring: '#98C72F',
    label: 'Lime Green',
  },
  ink: {
    bg: '#17181D',
    fg: '#FAFAF7',
    accent: '#FFD447',
    ring: '#2E303B',
    label: 'Deep Black',
  },
};

export function Avatar({
  name,
  color = 'cobalt',
  style = 'geometric',
  size = 'md',
}: {
  name: string;
  color?: AvatarColor;
  style?: AvatarStyle;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}) {
  const palette = AVATAR_PALETTE[color] ?? AVATAR_PALETTE.cobalt;

  const dims =
    size === 'xs'
      ? 'h-6 w-6 text-[10px] rounded-md'
      : size === 'sm'
        ? 'h-8 w-8 text-xs rounded-lg'
        : size === 'lg'
          ? 'h-12 w-12 text-sm rounded-xl'
          : size === 'xl'
            ? 'h-20 w-20 text-xl rounded-2xl'
            : 'h-9 w-9 text-xs rounded-xl';

  if (style === 'initials') {
    return (
      <span
        className={`${dims} inline-flex items-center justify-center font-display font-bold shrink-0 select-none border border-black/8`}
        style={{ backgroundColor: palette.bg, color: palette.fg }}
        aria-label={name}
      >
        {getInitials(name) || 'PW'}
      </span>
    );
  }

  if (style === 'silhouette') {
    return (
      <span
        className={`${dims} inline-flex items-center justify-center shrink-0 overflow-hidden select-none border border-black/8`}
        style={{ backgroundColor: palette.bg }}
        aria-label={name}
      >
        <svg viewBox="0 0 40 40" className="w-full h-full" aria-hidden="true">
          <circle cx="20" cy="14.5" r="6.8" fill={palette.fg} fillOpacity="0.92" />
          <path
            d="M7.5 38c0-6.8 5.6-12.2 12.5-12.2S32.5 31.2 32.5 38"
            fill={palette.fg}
            fillOpacity="0.92"
          />
          <circle cx="31" cy="10" r="2.6" fill={palette.accent} />
        </svg>
      </span>
    );
  }

  const hash = Array.from(name).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const offset = (hash % 3) - 1;

  return (
    <span
      className={`${dims} inline-flex items-center justify-center shrink-0 overflow-hidden select-none border border-black/8`}
      style={{ backgroundColor: palette.bg }}
      aria-label={name}
    >
      <svg viewBox="0 0 40 40" className="w-full h-full" aria-hidden="true">
        <rect
          x={offset * 2}
          y="22"
          width="40"
          height="20"
          rx="12"
          fill={palette.accent}
          fillOpacity="0.92"
        />
        <circle cx={20 + offset * 1.5} cy="14" r="7" fill={palette.fg} />
        <path
          d="M11 38c1.5-5 5-8 9-8s7.5 3 9 8"
          fill={palette.bg}
          fillOpacity="0.32"
        />
      </svg>
    </span>
  );
}
