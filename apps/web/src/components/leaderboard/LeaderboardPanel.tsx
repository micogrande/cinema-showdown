import type { JSX } from 'react';
import { Crown, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '@cinema-showdown/shared';
import { CARD_SURFACE, cn, getRankAccent } from '../../styles/ui';

export interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  myPlayerId: string | null;
  roundNumber?: number;
  totalRounds?: number;
  compact?: boolean;
}

export function LeaderboardPanel({
  entries,
  myPlayerId,
  roundNumber,
  totalRounds,
  compact = false,
}: LeaderboardPanelProps): JSX.Element {
  const showRoundPill =
    typeof roundNumber === 'number' &&
    typeof totalRounds === 'number' &&
    roundNumber > 0 &&
    totalRounds > 0;

  return (
    <section
      id="live-leaderboard"
      aria-label="Live Standings"
      className={cn(
        CARD_SURFACE,
        compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5',
      )}
    >
      {/* Header */}
      <div
        className={cn(
          'flex items-center justify-between gap-2 border-b border-[rgba(255,255,255,0.08)]',
          compact ? 'pb-2.5' : 'pb-3.5',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Trophy
            className={cn(
              'shrink-0 text-lb-gold',
              compact ? 'h-4 w-4' : 'h-4 w-4 sm:h-[18px] sm:w-[18px]',
            )}
            aria-hidden="true"
          />
          <h2
            className={cn(
              'truncate font-display font-semibold tracking-tight text-ink-primary',
              compact ? 'text-sm' : 'text-base',
            )}
          >
            Live Standings
          </h2>
        </div>

        {showRoundPill && (
          <span className="shrink-0 rounded-lg bg-white/[0.06] px-2 py-0.5 font-mono text-xs font-medium text-ink-secondary tabular-nums">
            R{roundNumber}/{totalRounds}
          </span>
        )}
      </div>

      {/* Standings rows */}
      {entries.length === 0 ? (
        <p className="py-6 text-center text-xs text-ink-muted">
          Waiting for players to join...
        </p>
      ) : (
        <ol
          className={cn(
            compact ? 'mt-2 space-y-1' : 'mt-2.5 space-y-1.5',
          )}
        >
          {entries.map((entry) => {
            const isMe = myPlayerId !== null && entry.playerId === myPlayerId;
            const rankAccent = getRankAccent(entry.rank);
            const hasDelta = entry.lastRoundDelta > 0;
            const hasOptimalHits = entry.optimalHits > 0;

            return (
              <li
                key={entry.playerId}
                data-player-id={entry.playerId}
                className={cn(
                  'flex items-center justify-between gap-2.5 rounded-xl transition-colors duration-150',
                  compact ? 'px-2 py-2' : 'px-2.5 py-2.5',
                  isMe && 'bg-white/[0.04]',
                  !entry.connected && 'opacity-70',
                )}
              >
                {/* Left: Rank badge + Player identity */}
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className={cn(
                      rankAccent.badgeClass,
                      'shrink-0',
                      compact ? 'min-w-[2.15rem] px-1.5 py-0.5 text-[11px]' : 'min-w-[2.25rem] px-1.5 py-0.5 text-[11px]',
                    )}
                  >
                    {rankAccent.label}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span
                        className={cn(
                          'truncate font-semibold leading-snug',
                          compact ? 'text-xs sm:text-sm' : 'text-sm',
                          entry.connected ? 'text-ink-primary' : 'text-ink-secondary',
                        )}
                        title={entry.playerName}
                      >
                        {entry.playerName}
                      </span>

                      {entry.isHost && (
                        <span
                          className="inline-flex shrink-0 items-center text-lb-gold"
                          title="Host"
                          aria-label="Host"
                        >
                          <Crown className="h-3 w-3" aria-hidden="true" />
                        </span>
                      )}

                      {!entry.connected && (
                        <span
                          className="inline-flex shrink-0 items-center"
                          title="Disconnected"
                        >
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full bg-ink-muted"
                          />
                          <span className="sr-only">Disconnected</span>
                        </span>
                      )}
                    </div>

                    {(isMe || hasOptimalHits) && (
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] font-medium leading-tight text-ink-muted tabular-nums">
                        {isMe && (
                          <span className="rounded bg-white/[0.08] px-1 py-0.5 text-[10px] leading-none text-ink-secondary">
                            You
                          </span>
                        )}
                        {hasOptimalHits && (
                          <span>
                            <span className="text-lb-gold" aria-hidden="true">
                              ★
                            </span>{' '}
                            {entry.optimalHits} optimal
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Total score + stacked round delta */}
                <div className="flex shrink-0 flex-col items-end">
                  <span
                    className={cn(
                      'text-right font-mono font-bold leading-tight text-ink-primary tabular-nums',
                      compact ? 'text-sm' : 'text-sm sm:text-base',
                    )}
                    aria-label={`${entry.totalScore} total points`}
                  >
                    {entry.totalScore}
                  </span>

                  {hasDelta && (
                    <span
                      className="mt-0.5 inline-flex items-center rounded bg-lb-green/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-lb-green tabular-nums"
                      aria-label={`+${entry.lastRoundDelta} points last round`}
                    >
                      +{entry.lastRoundDelta}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export default LeaderboardPanel;
