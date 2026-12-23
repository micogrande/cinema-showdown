/**
 * Cinema Showdown — Reusable UI Class Presets & Presentation Helpers
 *
 * Self-contained TypeScript styling tokens paired with `./theme.css`.
 * Designed for strict dark cinematic aesthetics: deep obsidian surfaces,
 * Letterboxd emerald (#00e054) for Highest Rated, cinema orange (#ff8000)
 * for Lowest Rated, gold (#f5b942) for 1st place & optimal picks only.
 */

export type ChallengeMode = 'highest' | 'lowest';
export type DifficultyLevel = 'easy' | 'medium' | 'hard' | 'mixed';

export interface ChallengeThemeConfig {
  /** Challenge identifier matching server round payloads. */
  readonly key: ChallengeMode;
  /** Human-readable challenge title. */
  readonly label: string;
  /** Compact uppercase kicker label. */
  readonly shortLabel: string;
  /** Primary in-round instruction shown below the actor spotlight. */
  readonly prompt: string;
  /** Concise scoring guidance hint. */
  readonly hint: string;
  /** Canonical accent hex for SVG charts, meters, and canvas elements. */
  readonly accentHex: string;
  /** Accent text utility class. */
  readonly textClass: string;
  /** Solid accent fill utility class. */
  readonly bgClass: string;
  /** Subtle translucent surface tint for pills and inline callouts. */
  readonly bgSoftClass: string;
  /** Compact badge styling (no glowing colored borders). */
  readonly badgeClass: string;
  /** Rating comparison bar fill utility class. */
  readonly barClass: string;
  /** Matching primary button preset for this challenge. */
  readonly buttonClass: string;
  /** Subtle top wash for round headers (tasteful low-opacity tint). */
  readonly surfaceWashClass: string;
  /** Compact directional indicator symbol. */
  readonly directionSymbol: string;
}

export interface DifficultyMeta {
  /** Human-friendly display label. */
  readonly label: string;
  /** Short evocative subtitle for lobby selector cards. */
  readonly tagline: string;
  /** Concise description of the actor pool. */
  readonly description: string;
  /** Tasteful pill badge class. */
  readonly badgeClass: string;
}

export interface StarRatingBreakdown {
  /** Number of filled whole stars (0–5). */
  readonly full: number;
  /** Whether a trailing half star is present. */
  readonly half: boolean;
  /** Number of remaining unfilled stars (0–5). */
  readonly empty: number;
}

export interface RankAccent {
  /** Styling classes for the rank badge/pill. */
  readonly badgeClass: string;
  /** Formatted English ordinal label (e.g. "1st", "2nd", "3rd", "4th"). */
  readonly label: string;
}

/**
 * Shared accessible keyboard focus ring preset (emerald outline).
 */
export const FOCUS_RING =
  'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00e054]';

/**
 * Primary CTA button — Letterboxd emerald (#00e054) with deep ink (#07110b)
 * for AAA contrast (~11.3:1) and tactile top specular highlight.
 */
export const BUTTON_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold tracking-tight ' +
  'bg-lb-green text-[#07110b] ' +
  'shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_20px_-8px_rgba(0,0,0,0.65)] ' +
  'transition-colors duration-150 ease-out hover:bg-[#19eb67] active:bg-lb-green-dim ' +
  'cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ' +
  FOCUS_RING;

/**
 * Secondary action button — dark elevated slate surface with hairline border & warm ivory ink.
 */
export const BUTTON_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold tracking-tight ' +
  'bg-cinema-elevated text-ink-primary border border-[rgba(255,255,255,0.12)] ' +
  'shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ' +
  'transition-colors duration-150 ease-out hover:bg-[#222b3d] hover:border-[rgba(255,255,255,0.2)] active:bg-[#171d2a] ' +
  'cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ' +
  FOCUS_RING;

/**
 * High-emphasis cinema orange CTA — marquee orange (#ff8000) with deep espresso ink (#140a02)
 * for AAA contrast (~8.3:1), tailored for Lowest Rated locks and competitive highlights.
 */
export const BUTTON_ACCENT_ORANGE =
  'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold tracking-tight ' +
  'bg-lb-orange text-[#140a02] ' +
  'shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_20px_-8px_rgba(0,0,0,0.65)] ' +
  'transition-colors duration-150 ease-out hover:bg-[#ff901f] active:bg-lb-orange-dim ' +
  'cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ' +
  FOCUS_RING;

/**
 * Ghost action button — minimal low-chrome trigger for secondary toolbar actions.
 */
export const BUTTON_GHOST =
  'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium ' +
  'bg-transparent text-ink-secondary ' +
  'transition-colors duration-150 ease-out hover:bg-white/[0.06] hover:text-ink-primary active:bg-white/[0.09] ' +
  'cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ' +
  FOCUS_RING;

/**
 * Base text input preset — elevated obsidian control with recessed shadow and crisp focus ring.
 */
export const INPUT_BASE =
  'w-full rounded-xl bg-cinema-elevated px-4 py-3 text-sm text-ink-primary placeholder:text-ink-muted ' +
  'border border-[rgba(255,255,255,0.12)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)] ' +
  'transition-colors duration-150 ease-out hover:border-[rgba(255,255,255,0.2)] focus:border-[rgba(255,255,255,0.28)] ' +
  'disabled:cursor-not-allowed disabled:opacity-50 ' +
  FOCUS_RING;

/**
 * Primary screening-room card surface (backed by `.cinema-card` in `theme.css`).
 */
export const CARD_SURFACE = 'cinema-card rounded-2xl';

/**
 * Higher-elevation card surface for dropdowns, search popovers, and dialogs
 * (backed by `.cinema-card-elevated` in `theme.css`).
 */
export const CARD_ELEVATED = 'cinema-card-elevated rounded-2xl';

/**
 * Semantic presentation tokens keyed by round challenge direction.
 * - `'highest'` -> Letterboxd emerald green (#00e054)
 * - `'lowest'`  -> Cinema marquee orange (#ff8000)
 */
export const CHALLENGE_THEME: Readonly<Record<ChallengeMode, ChallengeThemeConfig>> = {
  highest: {
    key: 'highest',
    label: 'Highest Rated',
    shortLabel: 'HIGHEST',
    prompt: 'Pick their highest-rated movie on Letterboxd',
    hint: 'Higher Letterboxd rating earns more points',
    accentHex: '#00e054',
    textClass: 'text-lb-green',
    bgClass: 'bg-lb-green',
    bgSoftClass: 'bg-lb-green/12',
    badgeClass: 'inline-flex items-center gap-1.5 rounded-lg bg-lb-green/15 px-2.5 py-1 text-xs font-semibold tracking-wide text-lb-green',
    barClass: 'bg-lb-green',
    buttonClass: BUTTON_PRIMARY,
    surfaceWashClass: 'bg-gradient-to-b from-[#00e054]/[0.07] to-transparent',
    directionSymbol: '▲',
  },
  lowest: {
    key: 'lowest',
    label: 'Lowest Rated',
    shortLabel: 'LOWEST',
    prompt: 'Pick their lowest-rated movie on Letterboxd',
    hint: 'Lower Letterboxd rating earns more points',
    accentHex: '#ff8000',
    textClass: 'text-lb-orange',
    bgClass: 'bg-lb-orange',
    bgSoftClass: 'bg-lb-orange/12',
    badgeClass: 'inline-flex items-center gap-1.5 rounded-lg bg-lb-orange/15 px-2.5 py-1 text-xs font-semibold tracking-wide text-lb-orange',
    barClass: 'bg-lb-orange',
    buttonClass: BUTTON_ACCENT_ORANGE,
    surfaceWashClass: 'bg-gradient-to-b from-[#ff8000]/[0.07] to-transparent',
    directionSymbol: '▼',
  },
};

/**
 * Human-friendly labels and concise descriptions for lobby actor-pool difficulty presets.
 */
export const DIFFICULTY_LABELS: Readonly<Record<DifficultyLevel, DifficultyMeta>> = {
  easy: {
    label: 'Easy',
    tagline: 'Household names',
    description: 'Iconic A-list stars with blockbuster filmographies.',
    badgeClass: 'inline-flex items-center rounded-md bg-lb-green/15 px-2 py-0.5 text-xs font-semibold text-lb-green',
  },
  medium: {
    label: 'Medium',
    tagline: 'Cinephile staples',
    description: 'Acclaimed leads, character actors, and prestige favorites.',
    badgeClass: 'inline-flex items-center rounded-md bg-white/[0.08] px-2 py-0.5 text-xs font-semibold text-ink-primary',
  },
  hard: {
    label: 'Hard',
    tagline: 'Deep cuts',
    description: 'Arthouse regulars, cult legends, and sprawling filmographies.',
    badgeClass: 'inline-flex items-center rounded-md bg-lb-orange/15 px-2 py-0.5 text-xs font-semibold text-lb-orange',
  },
  mixed: {
    label: 'Mixed',
    tagline: 'Full festival slate',
    description: 'A balanced shuffle spanning marquee icons and deep cuts.',
    badgeClass: 'inline-flex items-center rounded-md bg-lb-gold/15 px-2 py-0.5 text-xs font-semibold text-lb-gold',
  },
};

/**
 * Formats a numeric Letterboxd rating to exactly 2 decimal places (e.g. `4.32`, `1.85`).
 * Non-finite inputs safely fall back to `"0.00"`.
 */
export function formatRating(rating: number): string {
  if (!Number.isFinite(rating)) {
    return '0.00';
  }
  const normalized = Math.abs(rating) < 0.005 ? 0 : rating;
  return normalized.toFixed(2);
}

/**
 * Converts a 0–5 Letterboxd rating into whole, half, and empty stars on a 5-star scale.
 * Values are clamped to `[0, 5]` and rounded to the nearest `0.5` increment.
 * Invariant: `full + (half ? 1 : 0) + empty === 5`.
 */
export function ratingToStars(rating: number): StarRatingBreakdown {
  const clamped = Number.isFinite(rating) ? Math.min(5, Math.max(0, rating)) : 0;
  const rounded = Math.round(clamped * 2) / 2;
  const full = Math.floor(rounded);
  const half = rounded - full >= 0.5;
  const empty = 5 - full - (half ? 1 : 0);

  return { full, half, empty };
}

function formatOrdinal(rank: number): string {
  const safeRank = Number.isFinite(rank) && rank >= 1 ? Math.floor(rank) : 0;
  if (safeRank === 0) {
    return '—';
  }
  const mod100 = safeRank % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return `${safeRank}th`;
  }
  switch (safeRank % 10) {
    case 1:
      return `${safeRank}st`;
    case 2:
      return `${safeRank}nd`;
    case 3:
      return `${safeRank}rd`;
    default:
      return `${safeRank}th`;
  }
}

/**
 * Returns podium/leaderboard styling and ordinal label for a 1-indexed placement.
 * - 1st: Gold (`#f5b942`)
 * - 2nd: Silver (`#e2e8f0`)
 * - 3rd: Bronze / cinema orange (`#ff8000`)
 * - 4th+: Muted slate ash
 */
export function getRankAccent(rank: number): RankAccent {
  const normalizedRank = Number.isFinite(rank) ? Math.floor(rank) : 0;
  const label = formatOrdinal(normalizedRank);

  switch (normalizedRank) {
    case 1:
      return {
        label,
        badgeClass:
          'inline-flex items-center justify-center rounded-lg bg-lb-gold/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-lb-gold',
      };
    case 2:
      return {
        label,
        badgeClass:
          'inline-flex items-center justify-center rounded-lg bg-[#cbd5e1]/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-[#e2e8f0]',
      };
    case 3:
      return {
        label,
        badgeClass:
          'inline-flex items-center justify-center rounded-lg bg-lb-orange/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-lb-orange',
      };
    default:
      return {
        label,
        badgeClass:
          'inline-flex items-center justify-center rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-medium tabular-nums text-ink-secondary',
      };
  }
}

/**
 * Lightweight class-name composition helper with zero external dependencies.
 */
export function cn(...classes: ReadonlyArray<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}
