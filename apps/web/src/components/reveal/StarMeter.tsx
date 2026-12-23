import { useEffect, useId, useState, type CSSProperties, type JSX } from 'react';
import type { ChallengeType } from '@cinema-showdown/shared';
import { CHALLENGE_THEME, cn, formatRating, ratingToStars } from '../../styles/ui';

export interface StarMeterProps {
  rating: number;
  challenge: ChallengeType;
  animate?: boolean;
  delayMs?: number;
  size?: 'sm' | 'md' | 'lg';
}

type RatingBarStyle = CSSProperties & {
  '--bar-delay'?: string;
};

/**
 * Symmetric 5-point Letterboxd-inspired star centered cleanly on x = 12
 * so half-star clipping at width = 12 divides top apex to bottom notch exactly.
 */
const STAR_PATH =
  'M 12 2.75 L 14.5 9.51 L 21.7 9.8 L 16.04 14.26 L 18 21.2 L 12 17.2 L 6 21.2 L 7.96 14.26 L 2.3 9.8 L 9.5 9.51 Z';

const EMPTY_STAR_FILL = 'rgba(255, 255, 255, 0.14)';
const COUNTER_DURATION_MS = 720;

const SIZE_CONFIG = {
  sm: {
    starClass: 'h-3.5 w-3.5',
    starGapClass: 'gap-0.5',
    valueClass: 'text-sm font-semibold',
    denominatorClass: 'text-[11px]',
    barHeightClass: 'h-1.5',
    rowGapClass: 'gap-1.5',
  },
  md: {
    starClass: 'h-4 w-4 sm:h-[18px] sm:w-[18px]',
    starGapClass: 'gap-1',
    valueClass: 'text-base sm:text-lg font-bold',
    denominatorClass: 'text-xs',
    barHeightClass: 'h-2',
    rowGapClass: 'gap-2',
  },
  lg: {
    starClass: 'h-5 w-5 sm:h-6 sm:w-6',
    starGapClass: 'gap-1',
    valueClass: 'text-2xl sm:text-3xl font-bold',
    denominatorClass: 'text-sm',
    barHeightClass: 'h-2.5',
    rowGapClass: 'gap-2.5',
  },
} as const;

function clampRating(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(5, Math.max(0, value));
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface StarGlyphProps {
  variant: 'full' | 'half' | 'empty';
  accentHex: string;
  clipId: string;
  className: string;
}

function StarGlyph({ variant, accentHex, clipId, className }: StarGlyphProps): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      {variant === 'half' ? (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x="0" y="0" width="12" height="24" />
            </clipPath>
          </defs>
          <path d={STAR_PATH} fill={EMPTY_STAR_FILL} />
          <path d={STAR_PATH} fill={accentHex} clipPath={`url(#${clipId})`} />
        </>
      ) : (
        <path d={STAR_PATH} fill={variant === 'full' ? accentHex : EMPTY_STAR_FILL} />
      )}
    </svg>
  );
}

export function StarMeter({
  rating,
  challenge,
  animate = false,
  delayMs = 0,
  size = 'md',
}: StarMeterProps): JSX.Element {
  const safeRating = clampRating(rating);
  const safeDelayMs = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
  const theme = CHALLENGE_THEME[challenge];
  const sizing = SIZE_CONFIG[size];
  const rawClipBaseId = useId();
  const clipBaseId = rawClipBaseId.replace(/:/g, '');

  const shouldAnimate = animate && !prefersReducedMotion();
  const [displayedRating, setDisplayedRating] = useState<number>(() =>
    shouldAnimate ? 0 : safeRating,
  );

  useEffect(() => {
    if (!animate || prefersReducedMotion()) {
      setDisplayedRating(safeRating);
      return;
    }

    setDisplayedRating(0);

    let rafId: number | null = null;
    let startTime: number | null = null;

    const tick = (now: number): void => {
      if (startTime === null) {
        startTime = now;
      }

      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / COUNTER_DURATION_MS);
      // Smooth cinema ease-out aligned with --ease-cinema (cubic-bezier(0.22, 1, 0.36, 1))
      const eased = 1 - Math.pow(1 - progress, 3.2);
      setDisplayedRating(safeRating * eased);

      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setDisplayedRating(safeRating);
      }
    };

    const startCounter = (): void => {
      rafId = window.requestAnimationFrame(tick);
    };

    const timeoutId =
      safeDelayMs > 0 ? window.setTimeout(startCounter, safeDelayMs) : null;

    if (safeDelayMs === 0) {
      startCounter();
    }

    return () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [animate, safeDelayMs, safeRating]);

  const stars = ratingToStars(displayedRating);
  const starSlots: ReadonlyArray<'full' | 'half' | 'empty'> = [
    ...Array<'full'>(stars.full).fill('full'),
    ...(stars.half ? (['half'] as const) : []),
    ...Array<'empty'>(stars.empty).fill('empty'),
  ];

  const barPercent = (safeRating / 5) * 100;
  const barStyle: RatingBarStyle = {
    width: `${barPercent}%`,
    ...(animate ? { '--bar-delay': `${safeDelayMs}ms` } : {}),
  };

  return (
    <div
      className={cn('flex flex-col', sizing.rowGapClass)}
      aria-label={`Letterboxd rating ${formatRating(safeRating)} out of 5`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className={cn('inline-flex items-center', sizing.starGapClass)} aria-hidden="true">
          {starSlots.map((variant, idx) => (
            <StarGlyph
              key={idx}
              variant={variant}
              accentHex={theme.accentHex}
              clipId={`${clipBaseId}-star-${idx}`}
              className={sizing.starClass}
            />
          ))}
        </div>

        <div className="inline-flex items-baseline gap-1 font-mono tabular-nums leading-none">
          <span className={cn('text-ink-primary', sizing.valueClass)}>
            {formatRating(displayedRating)}
          </span>
          <span className={cn('text-ink-muted', sizing.denominatorClass)}>/ 5</span>
        </div>
      </div>

      <div
        className={cn(
          'w-full overflow-hidden rounded-full bg-white/[0.08] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]',
          sizing.barHeightClass,
        )}
        aria-hidden="true"
      >
        <div
          className={cn(
            'h-full rounded-full',
            theme.barClass,
            animate && 'animate-rating-bar',
          )}
          style={barStyle}
        />
      </div>
    </div>
  );
}
