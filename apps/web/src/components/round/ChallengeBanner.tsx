import { ArrowDownCircle, ArrowUpCircle, ListOrdered, Users } from 'lucide-react';
import type { ChallengeType, GameMode } from '@cinema-showdown/shared';
import { CARD_SURFACE, CHALLENGE_THEME, cn } from '../../styles/ui';

export interface ChallengeBannerProps {
  challenge: ChallengeType;
  roundNumber: number;
  totalRounds: number;
  gameMode: GameMode;
}

const MODE_META: Readonly<
  Record<GameMode, { readonly label: string; readonly description: string }>
> = {
  turn_based: {
    label: 'Turn-Based',
    description: 'Players pick one at a time',
  },
  simultaneous: {
    label: 'Simultaneous',
    description: 'All players pick in secret',
  },
};

export function ChallengeBanner({
  challenge,
  roundNumber,
  totalRounds,
  gameMode,
}: ChallengeBannerProps): JSX.Element {
  const theme = CHALLENGE_THEME[challenge];
  const modeMeta = MODE_META[gameMode];
  const isHighest = challenge === 'highest';
  const ChallengeIcon = isHighest ? ArrowUpCircle : ArrowDownCircle;
  const ModeIcon = gameMode === 'turn_based' ? ListOrdered : Users;
  const heading = isHighest ? 'HIGHEST RATED' : 'LOWEST RATED';

  return (
    <section
      id="challenge-banner"
      data-challenge={challenge}
      aria-label={`Round ${roundNumber} of ${totalRounds}: ${theme.label}`}
      className={cn(CARD_SURFACE, 'relative overflow-hidden')}
    >
      {/* Subtle top wash tinted to the active challenge direction */}
      <div
        aria-hidden="true"
        className={cn('pointer-events-none absolute inset-0', theme.surfaceWashClass)}
      />

      {/* Crisp 4px solid editorial accent bar along the left edge (zero glow) */}
      <div
        aria-hidden="true"
        className={cn('absolute inset-y-0 left-0 w-1', theme.bgClass)}
      />

      <div className="relative flex flex-col gap-3 py-3.5 pl-5 pr-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:py-4 sm:pl-6 sm:pr-5">
        {/* Round progress & mode metadata: top row on mobile, right-anchored on desktop */}
        <div className="order-1 flex items-center justify-between gap-2.5 sm:order-2 sm:shrink-0 sm:flex-col sm:items-end sm:justify-center sm:gap-1.5">
          <span className="font-mono text-xs font-semibold tracking-wide text-ink-primary tabular-nums sm:text-[13px]">
            Round {roundNumber} of {totalRounds}
          </span>
          <span
            title={modeMeta.description}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-cinema-elevated/85 px-2.5 py-0.5 text-[11px] font-medium tracking-wide text-ink-secondary"
          >
            <ModeIcon className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>{modeMeta.label}</span>
          </span>
        </div>

        {/* Challenge direction headline & concise prompt */}
        <div className="order-2 flex min-w-0 items-start gap-3 sm:order-1 sm:items-center sm:gap-3.5">
          <ChallengeIcon
            className={cn('mt-0.5 h-7 w-7 shrink-0 sm:mt-0 sm:h-8 sm:w-8', theme.textClass)}
            strokeWidth={2.1}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2
              className={cn(
                'font-display text-xl font-bold leading-tight tracking-tight sm:text-2xl',
                theme.textClass,
              )}
            >
              {heading}
            </h2>
            <p className="mt-0.5 text-sm leading-snug text-ink-secondary sm:text-[15px]">
              {theme.prompt}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
