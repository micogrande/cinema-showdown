import { Check, ChevronRight, Clock, SkipForward } from 'lucide-react';
import type {
  ActiveRoundPublic,
  PlayerPublic,
  PublicTurnSubmission,
  SubmissionStatus,
} from '@cinema-showdown/shared';
import { CARD_SURFACE, cn } from '../../styles/ui';

export interface TurnOrderBarProps {
  round: ActiveRoundPublic;
  players: PlayerPublic[];
  myPlayerId: string | null;
}

interface OrderedPlayerEntry {
  playerId: string;
  turnNumber: number;
  name: string;
  connected: boolean;
  status: SubmissionStatus;
  isMe: boolean;
}

function buildOrderedEntries(
  round: ActiveRoundPublic,
  players: PlayerPublic[],
  myPlayerId: string | null,
): OrderedPlayerEntry[] {
  const playersById = new Map<string, PlayerPublic>();
  for (const player of players) {
    playersById.set(player.id, player);
  }

  const submissionsById = new Map<string, PublicTurnSubmission>();
  for (const submission of round.submissions) {
    submissionsById.set(submission.playerId, submission);
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();

  for (const id of round.turnOrder) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  for (const submission of round.submissions) {
    if (!seen.has(submission.playerId)) {
      seen.add(submission.playerId);
      orderedIds.push(submission.playerId);
    }
  }

  if (orderedIds.length === 0) {
    for (const player of players) {
      if (!seen.has(player.id)) {
        seen.add(player.id);
        orderedIds.push(player.id);
      }
    }
  }

  return orderedIds.map((playerId, index) => {
    const player = playersById.get(playerId);
    const submission = submissionsById.get(playerId);

    return {
      playerId,
      turnNumber: index + 1,
      name: player?.name ?? submission?.playerName ?? 'Player',
      connected: player ? player.connected : true,
      status: submission?.status ?? 'pending',
      isMe: myPlayerId !== null && playerId === myPlayerId,
    };
  });
}

function findUpNextPlayerId(
  entries: ReadonlyArray<OrderedPlayerEntry>,
  activePlayerId: string | null,
  activeTurnIndex: number,
): string | null {
  const activeIdx =
    activePlayerId !== null
      ? entries.findIndex((entry) => entry.playerId === activePlayerId)
      : activeTurnIndex;

  if (activeIdx >= 0) {
    for (let i = activeIdx + 1; i < entries.length; i += 1) {
      const candidate = entries[i];
      if (candidate.status === 'pending' && candidate.playerId !== activePlayerId) {
        return candidate.playerId;
      }
    }
  }

  for (const candidate of entries) {
    if (candidate.status === 'pending' && candidate.playerId !== activePlayerId) {
      return candidate.playerId;
    }
  }

  return null;
}

export function TurnOrderBar({
  round,
  players,
  myPlayerId,
}: TurnOrderBarProps): JSX.Element {
  const entries = buildOrderedEntries(round, players, myPlayerId);

  if (round.gameMode === 'simultaneous') {
    const totalCount = entries.length;
    const submittedCount = entries.filter(
      (entry) => entry.status === 'submitted',
    ).length;
    const progressPct =
      totalCount > 0
        ? Math.min(100, Math.round((submittedCount / totalCount) * 100))
        : 0;

    return (
      <section
        id="turn-order-bar"
        aria-label="Simultaneous round status"
        className={cn(CARD_SURFACE, 'px-4 py-3.5 sm:px-5 sm:py-4')}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-ink-primary">
              Simultaneous Round
            </h2>
            <span className="text-xs text-ink-muted tabular-nums">
              Round {round.roundNumber}
            </span>
          </div>
          <span className="font-mono text-xs font-semibold text-lb-green tabular-nums">
            {submittedCount} / {totalCount} locked in
          </span>
        </div>

        {/* Thin emerald progress bar */}
        <div
          role="progressbar"
          aria-label="Players locked in"
          aria-valuenow={submittedCount}
          aria-valuemin={0}
          aria-valuemax={totalCount}
          className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]"
        >
          <div
            className="h-full rounded-full bg-lb-green transition-[width] duration-300 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Compact player status chip row (strictly status only — never movie titles) */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {entries.map((entry) => {
            const isLockedIn = entry.status === 'submitted';
            const isTimedOut = entry.status === 'timed_out';
            const isSkipped = entry.status === 'skipped';

            return (
              <div
                key={entry.playerId}
                className={cn(
                  'inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition-colors duration-150',
                  isLockedIn
                    ? 'border-[rgba(255,255,255,0.1)] bg-white/[0.04]'
                    : isTimedOut || isSkipped
                      ? 'border-[rgba(255,255,255,0.06)] bg-white/[0.02] opacity-80'
                      : 'border-[rgba(255,255,255,0.07)] bg-white/[0.025]',
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {!entry.connected && (
                    <>
                      <span
                        aria-hidden="true"
                        title="Offline"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-lb-danger"
                      />
                      <span className="sr-only">Offline</span>
                    </>
                  )}
                  <span
                    title={entry.name}
                    className={cn(
                      'max-w-[8.5rem] truncate font-medium',
                      isLockedIn ? 'text-ink-primary' : 'text-ink-secondary',
                    )}
                  >
                    {entry.name}
                  </span>
                  {entry.isMe && (
                    <span className="shrink-0 rounded bg-white/[0.09] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-primary">
                      You
                    </span>
                  )}
                </span>

                <span
                  aria-hidden="true"
                  className="h-3 w-px shrink-0 bg-white/[0.09]"
                />

                {isLockedIn ? (
                  <span className="inline-flex shrink-0 items-center gap-1 font-medium text-lb-green">
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Locked in
                  </span>
                ) : isTimedOut ? (
                  <span className="inline-flex shrink-0 items-center gap-1 font-medium text-lb-orange/80">
                    <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Timed out
                  </span>
                ) : isSkipped ? (
                  <span className="inline-flex shrink-0 items-center gap-1 font-medium text-lb-orange/80">
                    <SkipForward
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    Skipped
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-ink-muted">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-ink-muted/70"
                    />
                    Thinking...
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  // Turn-based mode
  const isHighest = round.challenge === 'highest';
  const activeIndicatorPillClass = isHighest
    ? 'bg-lb-green/15 text-lb-green'
    : 'bg-lb-orange/15 text-lb-orange';
  const activeSolidBadgeClass = isHighest
    ? 'bg-lb-green text-[#07110b]'
    : 'bg-lb-orange text-[#140a02]';
  const activeDotClass = isHighest ? 'bg-lb-green' : 'bg-lb-orange';

  const upNextPlayerId = findUpNextPlayerId(
    entries,
    round.activePlayerId,
    round.activeTurnIndex,
  );

  return (
    <section
      id="turn-order-bar"
      aria-label={`Turn Order, Round ${round.roundNumber}`}
      className={cn(CARD_SURFACE, 'px-4 py-3.5 sm:px-5 sm:py-4')}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold tracking-tight text-ink-primary tabular-nums">
          Turn Order · Round {round.roundNumber}
        </h2>
        <span className="text-xs text-ink-muted">
          Starter rotates every round
        </span>
      </div>

      <ol className="cinema-scrollbar mt-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1.5 md:flex-wrap md:overflow-visible md:pb-0">
        {entries.map((entry, index) => {
          const isActive =
            entry.playerId === round.activePlayerId && entry.status === 'pending';
          const isSubmitted = entry.status === 'submitted';
          const isTimedOut = entry.status === 'timed_out';
          const isSkipped = entry.status === 'skipped';
          const isUpNext = !isActive && entry.playerId === upNextPlayerId;

          return (
            <li
              key={entry.playerId}
              className="flex shrink-0 items-center gap-1.5"
            >
              <div
                aria-current={isActive ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-xl border px-3 py-2 transition-colors duration-150',
                  isActive
                    ? 'border-[rgba(255,255,255,0.18)] bg-cinema-elevated shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_10px_22px_-12px_rgba(0,0,0,0.75)]'
                    : isSubmitted
                      ? 'border-[rgba(255,255,255,0.08)] bg-white/[0.03]'
                      : isTimedOut || isSkipped
                        ? 'border-[rgba(255,255,255,0.06)] bg-white/[0.02] opacity-80'
                        : isUpNext
                          ? 'border-[rgba(255,255,255,0.1)] bg-white/[0.035]'
                          : 'border-[rgba(255,255,255,0.06)] bg-white/[0.02]',
                )}
              >
                {/* Numbered turn badge */}
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold tabular-nums',
                    isActive
                      ? activeSolidBadgeClass
                      : isSubmitted
                        ? 'bg-lb-green/15 text-lb-green'
                        : isTimedOut || isSkipped
                          ? 'bg-lb-orange/12 text-lb-orange/80'
                          : 'bg-white/[0.07] text-ink-secondary',
                  )}
                >
                  {entry.turnNumber}
                </span>

                {/* Name + status sublabel */}
                <div className="flex min-w-0 flex-col">
                  <div className="flex items-center gap-1.5">
                    {!entry.connected && (
                      <>
                        <span
                          aria-hidden="true"
                          title="Offline"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-lb-danger"
                        />
                        <span className="sr-only">Offline</span>
                      </>
                    )}
                    <span
                      title={entry.name}
                      className={cn(
                        'max-w-[8.5rem] truncate text-xs leading-tight sm:text-[13px]',
                        isActive
                          ? 'font-bold text-ink-primary'
                          : isSubmitted || isUpNext
                            ? 'font-medium text-ink-primary'
                            : 'font-medium text-ink-secondary',
                      )}
                    >
                      {entry.name}
                    </span>
                    {entry.isMe && (
                      <span className="shrink-0 rounded bg-white/[0.09] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-primary">
                        You
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex items-center">
                    {isActive ? (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-none',
                          activeIndicatorPillClass,
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'h-1.5 w-1.5 shrink-0 rounded-full',
                            activeDotClass,
                          )}
                        />
                        Picking now
                      </span>
                    ) : isSubmitted ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium leading-none text-lb-green">
                        <Check
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                        Picked
                      </span>
                    ) : isTimedOut ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium leading-none text-lb-orange/80">
                        <Clock
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                        Timed out
                      </span>
                    ) : isSkipped ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium leading-none text-lb-orange/80">
                        <SkipForward
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                        Skipped
                      </span>
                    ) : isUpNext ? (
                      <span className="text-[11px] font-medium leading-none text-ink-secondary">
                        Up next
                      </span>
                    ) : (
                      <span className="text-[11px] leading-none text-ink-muted">
                        Waiting
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {index < entries.length - 1 && (
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-ink-muted/60"
                  aria-hidden="true"
                />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export default TurnOrderBar;
