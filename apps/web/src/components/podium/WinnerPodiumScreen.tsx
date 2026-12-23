import { useState, type CSSProperties, type JSX } from 'react';
import {
  Award,
  Crown,
  Loader2,
  LogOut,
  Medal,
  RotateCcw,
  Trophy,
} from 'lucide-react';
import type { LeaderboardEntry, RoomPublicState } from '@cinema-showdown/shared';
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  CARD_SURFACE,
  DIFFICULTY_LABELS,
  cn,
  getRankAccent,
} from '../../styles/ui';

export interface WinnerPodiumScreenProps {
  room: RoomPublicState;
  myPlayerId: string | null;
  isHost: boolean;
  onPlayAgain: () => Promise<void>;
  onLeaveRoom: () => Promise<void>;
  isResetting?: boolean;
}

interface PodiumStyle extends CSSProperties {
  '--podium-delay': string;
}

interface PodiumSlot {
  readonly entry: LeaderboardEntry;
  readonly visualSlot: 1 | 2 | 3;
  readonly delayMs: number;
}

function getPlayerInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return '??';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

function formatChampionNames(champions: readonly LeaderboardEntry[]): string {
  const names = champions.map((c) => c.playerName);
  if (names.length === 0) {
    return '';
  }
  if (names.length === 1) {
    return names[0];
  }
  if (names.length === 2) {
    return `${names[0]} & ${names[1]}`;
  }
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

function buildPodiumSlots(standings: readonly LeaderboardEntry[]): PodiumSlot[] {
  if (standings.length === 0) {
    return [];
  }
  if (standings.length === 1) {
    return [{ entry: standings[0], visualSlot: 1, delayMs: 0 }];
  }
  if (standings.length === 2) {
    // 2-player match: 2nd on left (150ms), 1st tallest elevated (0ms)
    return [
      { entry: standings[1], visualSlot: 2, delayMs: 150 },
      { entry: standings[0], visualSlot: 1, delayMs: 0 },
    ];
  }
  // 3+ players: classic awards order — 2nd (left, 150ms), 1st (center, 0ms), 3rd (right, 300ms)
  return [
    { entry: standings[1], visualSlot: 2, delayMs: 150 },
    { entry: standings[0], visualSlot: 1, delayMs: 0 },
    { entry: standings[2], visualSlot: 3, delayMs: 300 },
  ];
}

function getPodiumTone(rank: number, visualSlot: 1 | 2 | 3) {
  // Reflect true tie-rank accents while keeping classic podium visual cues
  const effectiveTier = rank === 1 ? 1 : rank === 2 ? 2 : rank === 3 ? 3 : visualSlot;

  if (effectiveTier === 1) {
    return {
      topBarClass: 'bg-lb-gold',
      plinthSurfaceClass:
        'border-[rgba(255,255,255,0.14)] bg-cinema-elevated bg-gradient-to-b from-[#f5b942]/[0.11] via-[#f5b942]/[0.03] to-transparent',
      avatarClass:
        'border border-lb-gold/35 bg-lb-gold/15 text-lb-gold',
      scoreClass: 'text-ink-primary',
      iconColorClass: 'text-lb-gold',
      iconKind: 'crown' as const,
    };
  }

  if (effectiveTier === 2) {
    return {
      topBarClass: 'bg-[#cbd5e1]/70',
      plinthSurfaceClass:
        'border-[rgba(255,255,255,0.1)] bg-cinema-surface bg-gradient-to-b from-[#cbd5e1]/[0.07] to-transparent',
      avatarClass:
        'border border-[#cbd5e1]/30 bg-[#cbd5e1]/15 text-[#e2e8f0]',
      scoreClass: 'text-ink-primary',
      iconColorClass: 'text-[#e2e8f0]',
      iconKind: 'medal' as const,
    };
  }

  return {
    topBarClass: 'bg-lb-orange',
    plinthSurfaceClass:
      'border-[rgba(255,255,255,0.09)] bg-cinema-surface bg-gradient-to-b from-[#ff8000]/[0.09] to-transparent',
    avatarClass:
      'border border-lb-orange/35 bg-lb-orange/15 text-lb-orange',
    scoreClass: 'text-ink-primary',
    iconColorClass: 'text-lb-orange',
    iconKind: 'award' as const,
  };
}

export function WinnerPodiumScreen({
  room,
  myPlayerId,
  isHost,
  onPlayAgain,
  onLeaveRoom,
  isResetting = false,
}: WinnerPodiumScreenProps): JSX.Element {
  const [isSubmittingPlayAgain, setIsSubmittingPlayAgain] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);

  const standings = room.leaderboard;
  const champions =
    standings.filter((entry) => entry.rank === 1).length > 0
      ? standings.filter((entry) => entry.rank === 1)
      : standings.slice(0, 1);

  const isTie = champions.length > 1;
  const primaryChampion = champions[0];
  const totalRounds = room.settings.totalRounds;
  const roundsLabel = totalRounds === 1 ? 'round' : 'rounds';
  const modeLabel =
    room.settings.gameMode === 'turn_based' ? 'Turn-Based' : 'Simultaneous';
  const difficultyMeta = DIFFICULTY_LABELS[room.settings.difficulty];

  const hostPlayer =
    room.players.find((player) => player.id === room.hostPlayerId) ??
    room.players.find((player) => player.isHost);
  const hostName = hostPlayer?.name ?? 'the host';

  const podiumSlots = buildPodiumSlots(standings);
  const isPlayAgainBusy = isResetting || isSubmittingPlayAgain;

  const headlineText =
    champions.length === 0
      ? 'Match Complete'
      : isTie
        ? `Co-Champions: ${formatChampionNames(champions)}`
        : `${primaryChampion.playerName} Wins!`;

  const subtitleText =
    primaryChampion !== undefined
      ? isTie
        ? `Tied at ${primaryChampion.totalScore} ${primaryChampion.totalScore === 1 ? 'point' : 'points'} across ${totalRounds} ${roundsLabel}`
        : `${primaryChampion.totalScore} ${primaryChampion.totalScore === 1 ? 'point' : 'points'} across ${totalRounds} ${roundsLabel}`
      : `${totalRounds} ${roundsLabel} completed`;

  const handlePlayAgainClick = async () => {
    if (isPlayAgainBusy || isLeaving) {
      return;
    }
    setIsSubmittingPlayAgain(true);
    try {
      await onPlayAgain();
    } finally {
      setIsSubmittingPlayAgain(false);
    }
  };

  const handleLeaveClick = async () => {
    if (isLeaving || isPlayAgainBusy) {
      return;
    }
    setIsLeaving(true);
    try {
      await onLeaveRoom();
    } finally {
      setIsLeaving(false);
    }
  };

  return (
    <section
      id="winner-podium-screen"
      aria-label="Final Winner Podium"
      className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-6 sm:pb-20 sm:pt-10"
    >
      {/* Champion Headline */}
      <header className="animate-spotlight-in text-center">
        <div className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-lb-gold">
          <Trophy className="h-4 w-4" aria-hidden="true" />
          <span>Final Awards</span>
        </div>

        <h1 className="mx-auto max-w-3xl font-display text-4xl font-bold tracking-tight text-ink-primary sm:text-5xl">
          {headlineText}
        </h1>

        <p className="mt-3 text-base text-ink-secondary tabular-nums sm:text-lg">
          {subtitleText}
        </p>
      </header>

      {/* Animated Visual Podium Stage */}
      {podiumSlots.length > 0 && (
        <section
          id="podium-stage"
          aria-label="Winners Podium"
          className="mt-9 sm:mt-12"
        >
          <div
            className={cn(
              'mx-auto grid items-end border-b border-[rgba(255,255,255,0.1)] pb-0',
              podiumSlots.length === 1 && 'max-w-xs grid-cols-1',
              podiumSlots.length === 2 && 'max-w-lg grid-cols-2 gap-3 sm:gap-6',
              podiumSlots.length === 3 && 'max-w-3xl grid-cols-3 gap-2 sm:gap-5',
            )}
          >
            {podiumSlots.map(({ entry, visualSlot, delayMs }) => {
              const isMe = myPlayerId !== null && entry.playerId === myPlayerId;
              const tone = getPodiumTone(entry.rank, visualSlot);
              const rankAccent = getRankAccent(entry.rank);
              const initials = getPlayerInitials(entry.playerName);
              const isFirstVisual = visualSlot === 1;
              const isTallPlinth = isFirstVisual || entry.rank === 1;

              const plinthHeightClass = isTallPlinth
                ? 'min-h-[158px] sm:min-h-[192px]'
                : visualSlot === 2
                  ? 'min-h-[126px] sm:min-h-[152px]'
                  : 'min-h-[104px] sm:min-h-[124px]';

              const podiumStyle: PodiumStyle = {
                '--podium-delay': `${delayMs}ms`,
              };

              return (
                <div
                  key={entry.playerId}
                  style={podiumStyle}
                  data-podium-rank={entry.rank}
                  className="animate-podium-rise flex min-w-0 flex-col items-center"
                >
                  {/* Player crest above the plinth */}
                  <div className="mb-3 flex w-full flex-col items-center text-center sm:mb-4">
                    <div
                      className={cn(
                        'mb-1.5 flex items-center justify-center',
                        tone.iconColorClass,
                      )}
                      aria-hidden="true"
                    >
                      {tone.iconKind === 'crown' ? (
                        <Crown className="h-5 w-5 sm:h-6 sm:w-6" />
                      ) : tone.iconKind === 'medal' ? (
                        <Medal className="h-4 w-4 sm:h-5 sm:w-5" />
                      ) : (
                        <Award className="h-4 w-4 sm:h-5 sm:w-5" />
                      )}
                    </div>

                    <div
                      aria-hidden="true"
                      className={cn(
                        'flex items-center justify-center rounded-full font-bold tracking-wide',
                        tone.avatarClass,
                        isTallPlinth
                          ? 'h-11 w-11 text-sm sm:h-14 sm:w-14 sm:text-base'
                          : 'h-9 w-9 text-xs sm:h-12 sm:w-12 sm:text-sm',
                      )}
                    >
                      {initials}
                    </div>

                    <div className="mt-2 flex w-full items-center justify-center gap-1 px-0.5">
                      <span
                        className={cn(
                          'truncate font-semibold text-ink-primary',
                          isTallPlinth
                            ? 'text-xs sm:text-base'
                            : 'text-xs sm:text-sm',
                        )}
                        title={entry.playerName}
                      >
                        {entry.playerName}
                      </span>
                      {isMe && (
                        <span className="hidden shrink-0 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary sm:inline-flex">
                          You
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Architectural podium plinth */}
                  <div
                    className={cn(
                      'relative flex w-full flex-col items-center justify-between overflow-hidden rounded-t-2xl border border-b-0 px-2 pb-3.5 pt-3 text-center sm:px-4 sm:pb-5 sm:pt-4',
                      'shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_14px_34px_-16px_rgba(0,0,0,0.75)]',
                      tone.plinthSurfaceClass,
                      plinthHeightClass,
                    )}
                  >
                    {/* Crisp top accent bar */}
                    <div
                      aria-hidden="true"
                      className={cn(
                        'absolute inset-x-0 top-0 h-1',
                        tone.topBarClass,
                      )}
                    />

                    <span
                      className={cn(
                        rankAccent.badgeClass,
                        'px-2 py-0.5 text-[11px] sm:px-2.5 sm:text-xs',
                      )}
                    >
                      {rankAccent.label}
                    </span>

                    <div className="my-2">
                      <div
                        className={cn(
                          'font-mono text-2xl font-bold leading-none tabular-nums sm:text-3xl',
                          tone.scoreClass,
                        )}
                      >
                        {entry.totalScore}
                      </div>
                      <div className="mt-1 text-[10px] font-medium uppercase tracking-[0.14em] text-ink-muted sm:text-[11px]">
                        pts
                      </div>
                    </div>

                    <div className="space-y-0.5 text-[10px] leading-tight text-ink-secondary tabular-nums sm:text-xs">
                      <p>
                        <span className="sm:hidden">
                          {entry.roundsWon}{' '}
                          {entry.roundsWon === 1 ? 'win' : 'wins'}
                        </span>
                        <span className="hidden sm:inline">
                          {entry.roundsWon}{' '}
                          {entry.roundsWon === 1 ? 'round won' : 'rounds won'}
                        </span>
                      </p>
                      {entry.optimalHits > 0 && (
                        <p className="text-ink-muted">
                          <span className="text-lb-gold" aria-hidden="true">
                            ★
                          </span>{' '}
                          {entry.optimalHits} optimal
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Match Recap Strip */}
      <section
        aria-label="Match Summary"
        className="mt-7 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-xs text-ink-secondary sm:mt-8 sm:text-sm"
      >
        <span className="font-mono font-semibold text-ink-primary tabular-nums">
          {totalRounds} {totalRounds === 1 ? 'Round' : 'Rounds'}
        </span>
        <span aria-hidden="true" className="text-ink-muted">
          ·
        </span>
        <span className="font-medium text-ink-primary">{modeLabel}</span>
        <span aria-hidden="true" className="text-ink-muted">
          ·
        </span>
        <span className={difficultyMeta.badgeClass}>
          {difficultyMeta.label}
        </span>
      </section>

      {/* Complete Final Standings Table */}
      <section
        aria-labelledby="final-standings-heading"
        className={cn(CARD_SURFACE, 'mt-6 overflow-hidden sm:mt-7')}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[rgba(255,255,255,0.08)] px-4 py-3.5 sm:px-6 sm:py-4">
          <h2
            id="final-standings-heading"
            className="font-display text-lg font-semibold tracking-tight text-ink-primary sm:text-xl"
          >
            Final Standings
          </h2>
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            {standings.length} {standings.length === 1 ? 'player' : 'players'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[rgba(255,255,255,0.07)] text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">
                <th scope="col" className="px-3 py-3 sm:px-6">
                  Rank
                </th>
                <th scope="col" className="px-2 py-3 sm:px-4">
                  Player
                </th>
                <th
                  scope="col"
                  className="px-2 py-3 text-right sm:px-4"
                >
                  <span className="sm:hidden">Won</span>
                  <span className="hidden sm:inline">Rounds Won</span>
                </th>
                <th
                  scope="col"
                  className="px-2 py-3 text-right sm:px-4"
                >
                  <span className="sm:hidden">Optimal</span>
                  <span className="hidden sm:inline">Optimal Bonuses</span>
                </th>
                <th
                  scope="col"
                  className="px-3 py-3 text-right sm:px-6"
                >
                  <span className="sm:hidden">Score</span>
                  <span className="hidden sm:inline">Final Score</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[rgba(255,255,255,0.06)]">
              {standings.map((entry) => {
                const isMe = myPlayerId !== null && entry.playerId === myPlayerId;
                const rankAccent = getRankAccent(entry.rank);

                return (
                  <tr
                    key={entry.playerId}
                    className={cn(
                      'transition-colors duration-150',
                      isMe ? 'bg-white/[0.04]' : 'hover:bg-white/[0.02]',
                      !entry.connected && 'opacity-70',
                    )}
                  >
                    <td className="whitespace-nowrap px-3 py-3 sm:px-6 sm:py-3.5">
                      <span
                        className={cn(
                          rankAccent.badgeClass,
                          'min-w-[2.5rem] px-2 py-0.5',
                        )}
                      >
                        {rankAccent.label}
                      </span>
                    </td>

                    <td className="px-2 py-3 sm:px-4 sm:py-3.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="max-w-[120px] truncate text-sm font-semibold text-ink-primary sm:max-w-[240px]"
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
                            <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        )}

                        {isMe && (
                          <span className="shrink-0 rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium leading-none text-ink-secondary">
                            You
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
                    </td>

                    <td className="whitespace-nowrap px-2 py-3 text-right font-mono text-sm text-ink-secondary tabular-nums sm:px-4 sm:py-3.5">
                      {entry.roundsWon}
                    </td>

                    <td className="whitespace-nowrap px-2 py-3 text-right font-mono text-sm tabular-nums sm:px-4 sm:py-3.5">
                      {entry.optimalHits > 0 ? (
                        <span className="text-ink-primary">
                          <span className="text-lb-gold" aria-hidden="true">
                            ★
                          </span>{' '}
                          {entry.optimalHits}
                        </span>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-sm font-bold text-ink-primary tabular-nums sm:px-6 sm:py-3.5 sm:text-base">
                      {entry.totalScore}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Play Again & Leave Footer */}
      <footer className="mt-6 sm:mt-8">
        {isHost ? (
          <div
            className={cn(
              CARD_SURFACE,
              'flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6',
            )}
          >
            <p className="text-sm text-ink-secondary">
              Ready for an encore? Return everyone to the lobby for another showdown.
            </p>

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center">
              <button
                id="btn-podium-leave"
                type="button"
                disabled={isLeaving || isPlayAgainBusy}
                onClick={handleLeaveClick}
                className={cn(BUTTON_SECONDARY, 'w-full sm:w-auto')}
              >
                {isLeaving ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Leave Lobby</span>
              </button>

              <button
                id="btn-play-again"
                type="button"
                disabled={isPlayAgainBusy || isLeaving}
                onClick={handlePlayAgainClick}
                className={cn(
                  BUTTON_PRIMARY,
                  'w-full sm:w-auto sm:min-w-[176px]',
                )}
              >
                {isPlayAgainBusy ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Resetting...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Play Again</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              CARD_SURFACE,
              'flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6',
            )}
          >
            <div className="flex items-center gap-2.5 text-sm font-medium text-ink-primary">
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-lb-gold"
              />
              <span>Waiting for {hostName} to start a new game...</span>
            </div>

            <button
              id="btn-podium-leave"
              type="button"
              disabled={isLeaving}
              onClick={handleLeaveClick}
              className={cn(BUTTON_SECONDARY, 'w-full sm:w-auto')}
            >
              {isLeaving ? (
                <Loader2
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <LogOut className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Leave Lobby</span>
            </button>
          </div>
        )}
      </footer>
    </section>
  );
}

export default WinnerPodiumScreen;
