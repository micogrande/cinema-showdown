import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Crown,
  Link2,
  Loader2,
  Lock,
  Minus,
  Play,
  Plus,
} from 'lucide-react';
import {
  ALLOWED_ROUND_PRESETS,
  ALLOWED_TURN_DURATIONS,
  DIFFICULTIES,
  MAX_PLAYERS,
  MAX_ROUNDS,
  MIN_PLAYERS,
  MIN_ROUNDS,
  type Difficulty,
  type GameMode,
  type RoomSettings,
} from '@cinema-showdown/shared';
import { useGame } from '../../state/gameStore';
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  CARD_SURFACE,
  DIFFICULTY_LABELS,
  FOCUS_RING,
  cn,
} from '../../styles/ui';

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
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

const GAME_MODE_OPTIONS: ReadonlyArray<{
  readonly mode: GameMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: 'turn_based',
    label: 'Turn-Based',
    description:
      'Individual turns with a rotating starter each round. No duplicate movies; auto-skip on timeout.',
  },
  {
    mode: 'simultaneous',
    label: 'Simultaneous',
    description:
      'Everyone picks at once in secret. Duplicates allowed, with all picks revealed together.',
  },
];

export function LobbyScreen() {
  const { room, playerId, isHost, updateSettings, startGame, pushToast } =
    useGame();

  const [copiedTarget, setCopiedTarget] = useState<'code' | 'link' | null>(
    null,
  );
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const copyResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  if (!room) {
    return null;
  }

  const { settings } = room;
  const sortedPlayers = [...room.players].sort(
    (a, b) => a.seatIndex - b.seatIndex,
  );
  const connectedPlayersCount = sortedPlayers.filter((p) => p.connected).length;
  const hostPlayer =
    sortedPlayers.find((p) => p.id === room.hostPlayerId) ??
    sortedPlayers.find((p) => p.isHost);
  const hostName = hostPlayer?.name ?? 'the host';
  const canStart = isHost && connectedPlayersCount >= MIN_PLAYERS && !isStarting;

  const visibleSlotTarget = Math.min(
    MAX_PLAYERS,
    Math.max(MIN_PLAYERS, sortedPlayers.length + 1),
  );
  const openSlotIndices = Array.from(
    { length: Math.max(0, visibleSlotTarget - sortedPlayers.length) },
    (_, offset) => sortedPlayers.length + offset,
  );

  const scheduleCopiedReset = (target: 'code' | 'link') => {
    setCopiedTarget(target);
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setCopiedTarget(null);
      copyResetTimerRef.current = null;
    }, 1800);
  };

  const handleCopyCode = async () => {
    const ok = await copyTextToClipboard(room.roomCode);
    if (ok) {
      scheduleCopiedReset('code');
      pushToast('success', 'Room code copied to clipboard.');
    } else {
      pushToast('error', 'Could not copy room code automatically.');
    }
  };

  const handleCopyInviteLink = async () => {
    const inviteUrl = `${window.location.origin}/?room=${room.roomCode}`;
    const ok = await copyTextToClipboard(inviteUrl);
    if (ok) {
      scheduleCopiedReset('link');
      pushToast('success', 'Invite link copied to clipboard.');
    } else {
      pushToast('error', 'Could not copy invite link automatically.');
    }
  };

  const handleSettingPatch = async (patch: Partial<RoomSettings>) => {
    if (!isHost) {
      return;
    }
    setStartError(null);
    const ack = await updateSettings(patch);
    if (!ack.ok) {
      pushToast('error', ack.error);
    }
  };

  const handleModeSelect = (mode: GameMode) => {
    if (!isHost || settings.gameMode === mode) {
      return;
    }
    void handleSettingPatch({ gameMode: mode });
  };

  const handleRoundsChange = (nextRounds: number) => {
    const clamped = Math.min(MAX_ROUNDS, Math.max(MIN_ROUNDS, nextRounds));
    if (!isHost || settings.totalRounds === clamped) {
      return;
    }
    void handleSettingPatch({ totalRounds: clamped });
  };

  const handleTimerSelect = (durationSec: number) => {
    if (!isHost || settings.turnDurationSec === durationSec) {
      return;
    }
    void handleSettingPatch({ turnDurationSec: durationSec });
  };

  const handleDifficultySelect = (difficulty: Difficulty) => {
    if (!isHost || settings.difficulty === difficulty) {
      return;
    }
    void handleSettingPatch({ difficulty });
  };

  const handleStartGame = async () => {
    if (!canStart) {
      return;
    }
    setStartError(null);
    setIsStarting(true);
    try {
      const ack = await startGame();
      if (!ack.ok) {
        setStartError(ack.error);
        pushToast('error', ack.error);
      }
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <main
      id="lobby-screen"
      className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pb-20 sm:pt-8"
    >
      {/* Screen heading */}
      <div className="mb-6 flex flex-col gap-1 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-primary sm:text-3xl">
            Screening Room Lobby
          </h1>
          <p className="mt-1 text-sm text-ink-secondary tabular-nums">
            {settings.totalRounds}{' '}
            {settings.totalRounds === 1 ? 'Round' : 'Rounds'} ·{' '}
            {settings.turnDurationSec}s Timer ·{' '}
            {DIFFICULTY_LABELS[settings.difficulty].label} Pool ·{' '}
            {settings.gameMode === 'turn_based' ? 'Turn-Based' : 'Simultaneous'}
          </p>
        </div>
      </div>

      {/* Main 2-column responsive grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left column (5 cols): Room Invite & Player Roster */}
        <section
          aria-label="Room invite and players"
          className={cn(CARD_SURFACE, 'p-6 lg:col-span-5')}
        >
          {/* Room code showcase */}
          <div>
            <span className="block text-xs font-semibold uppercase tracking-[0.16em] text-ink-muted">
              Invite Room Code
            </span>
            <div
              id="lobby-room-code"
              className="mt-2 select-all font-mono text-4xl font-bold tracking-[0.22em] text-ink-primary tabular-nums"
            >
              {room.roomCode}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                id="btn-copy-code"
                type="button"
                onClick={handleCopyCode}
                className={cn(BUTTON_SECONDARY, 'px-3 py-2.5 text-xs sm:text-sm')}
              >
                {copiedTarget === 'code' ? (
                  <>
                    <Check
                      className="h-4 w-4 text-lb-green"
                      aria-hidden="true"
                    />
                    <span className="text-lb-green">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>

              <button
                id="btn-copy-link"
                type="button"
                onClick={handleCopyInviteLink}
                className={cn(BUTTON_SECONDARY, 'px-3 py-2.5 text-xs sm:text-sm')}
              >
                {copiedTarget === 'link' ? (
                  <>
                    <Check
                      className="h-4 w-4 text-lb-green"
                      aria-hidden="true"
                    />
                    <span className="text-lb-green">Link Copied</span>
                  </>
                ) : (
                  <>
                    <Link2 className="h-4 w-4" aria-hidden="true" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Player roster */}
          <div className="mt-6 border-t border-[rgba(255,255,255,0.08)] pt-6">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink-primary">
                Players{' '}
                <span className="mx-1 font-normal text-ink-muted">·</span>
                <span className="font-mono text-ink-secondary tabular-nums">
                  {sortedPlayers.length} / {MAX_PLAYERS}
                </span>
              </h2>
              {connectedPlayersCount < sortedPlayers.length && (
                <span className="text-xs text-lb-orange tabular-nums">
                  {connectedPlayersCount} online
                </span>
              )}
            </div>

            <ul id="lobby-player-list" className="space-y-2">
              {sortedPlayers.map((player) => {
                const isMe = player.id === playerId;
                const initials = getPlayerInitials(player.name);

                return (
                  <li
                    key={player.id}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5',
                      isMe
                        ? 'border-[rgba(255,255,255,0.14)] bg-cinema-elevated/80'
                        : 'border-[rgba(255,255,255,0.07)] bg-cinema-bg/55',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        aria-hidden="true"
                        className={cn(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold tracking-wide',
                          player.isHost
                            ? 'bg-lb-gold/15 text-lb-gold'
                            : isMe
                              ? 'bg-lb-green/15 text-lb-green'
                              : 'bg-white/[0.08] text-ink-primary',
                        )}
                      >
                        {initials}
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-ink-primary">
                            {player.name}
                          </span>
                          {player.isHost && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-lb-gold/15 px-1.5 py-0.5 text-[11px] font-semibold text-lb-gold">
                              <Crown className="h-3 w-3" aria-hidden="true" />
                              Host
                            </span>
                          )}
                          {isMe && (
                            <span className="inline-flex items-center rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                              You
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {player.connected ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 rounded-full bg-lb-green"
                          />
                          <span className="sr-only sm:not-sr-only">Ready</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-lb-orange">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 animate-pulse rounded-full bg-lb-orange"
                          />
                          <span>Reconnecting</span>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}

              {/* Subtle dashed open slots (2 minimum / 8 max) */}
              {openSlotIndices.map((slotIndex) => {
                const isMinimumSlot = slotIndex < MIN_PLAYERS;
                return (
                  <li
                    key={`open-slot-${slotIndex}`}
                    className="flex items-center justify-between rounded-xl border border-dashed border-[rgba(255,255,255,0.12)] px-3.5 py-3 text-xs text-ink-muted"
                  >
                    <span>
                      {isMinimumSlot
                        ? 'Waiting for a friend to join...'
                        : 'Open seat'}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums">
                      Seat {slotIndex + 1}/{MAX_PLAYERS}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* Right column (7 cols): Game Configuration */}
        <section
          aria-labelledby="match-settings-heading"
          className={cn(CARD_SURFACE, 'p-6 sm:p-7 lg:col-span-7')}
        >
          <div className="mb-6 flex items-center justify-between gap-3">
            <h2
              id="match-settings-heading"
              className="font-display text-xl font-semibold tracking-tight text-ink-primary"
            >
              {isHost ? (
                'Match Settings'
              ) : (
                <>
                  Match Settings{' '}
                  <span className="ml-1 font-sans text-xs font-medium text-ink-muted">
                    · Host controls
                  </span>
                </>
              )}
            </h2>
            {!isHost && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] px-2.5 py-1 text-xs text-ink-muted">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>View only</span>
              </span>
            )}
          </div>

          <div className="space-y-6">
            {/* Game Mode */}
            <div>
              <span className="mb-2.5 block text-xs font-semibold uppercase tracking-[0.14em] text-ink-secondary">
                Game Mode
              </span>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {GAME_MODE_OPTIONS.map((option) => {
                  const isSelected = settings.gameMode === option.mode;
                  return (
                    <button
                      key={option.mode}
                      id={`setting-mode-${option.mode}`}
                      type="button"
                      disabled={!isHost}
                      aria-pressed={isSelected}
                      onClick={() => handleModeSelect(option.mode)}
                      className={cn(
                        'flex flex-col items-start rounded-xl border p-4 text-left transition-colors duration-150',
                        isSelected
                          ? 'border-[rgba(255,255,255,0.24)] bg-cinema-elevated text-ink-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                          : 'border-[rgba(255,255,255,0.08)] bg-cinema-bg/50 text-ink-secondary',
                        isHost
                          ? 'cursor-pointer hover:border-[rgba(255,255,255,0.18)] hover:text-ink-primary'
                          : isSelected
                            ? 'cursor-default'
                            : 'cursor-default opacity-60',
                        FOCUS_RING,
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-ink-primary">
                          {option.label}
                        </span>
                        <span
                          aria-hidden="true"
                          className={cn(
                            'h-2.5 w-2.5 rounded-full transition-colors',
                            isSelected ? 'bg-lb-green' : 'bg-white/15',
                          )}
                        />
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                        {option.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Rounds */}
            <div>
              <div className="mb-2.5 flex items-baseline justify-between">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-secondary">
                  Rounds
                </span>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {MIN_ROUNDS}–{MAX_ROUNDS} rounds
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {ALLOWED_ROUND_PRESETS.map((preset) => {
                    const isSelected = settings.totalRounds === preset;
                    return (
                      <button
                        key={preset}
                        id={`setting-rounds-${preset}`}
                        type="button"
                        disabled={!isHost}
                        aria-pressed={isSelected}
                        onClick={() => handleRoundsChange(preset)}
                        className={cn(
                          'min-w-[3.25rem] rounded-xl border px-3.5 py-2 font-mono text-sm font-semibold tabular-nums transition-colors duration-150',
                          isSelected
                            ? 'border-[rgba(255,255,255,0.24)] bg-cinema-elevated text-lb-green shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                            : 'border-[rgba(255,255,255,0.08)] bg-cinema-bg/50 text-ink-secondary',
                          isHost
                            ? 'cursor-pointer hover:border-[rgba(255,255,255,0.18)] hover:text-ink-primary'
                            : isSelected
                              ? 'cursor-default'
                              : 'cursor-default opacity-60',
                          FOCUS_RING,
                        )}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>

                {/* Custom stepper (1–15) */}
                <div className="inline-flex items-center rounded-xl border border-[rgba(255,255,255,0.1)] bg-cinema-bg/60 p-1">
                  <button
                    id="setting-rounds-dec"
                    type="button"
                    disabled={!isHost || settings.totalRounds <= MIN_ROUNDS}
                    onClick={() => handleRoundsChange(settings.totalRounds - 1)}
                    aria-label="Decrease rounds"
                    className={cn(
                      'inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-white/[0.07] hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-35',
                      isHost && 'cursor-pointer',
                      FOCUS_RING,
                    )}
                  >
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <span
                    id="setting-rounds-value"
                    aria-live="polite"
                    className="min-w-[3rem] text-center font-mono text-sm font-semibold text-ink-primary tabular-nums"
                  >
                    {settings.totalRounds}
                  </span>
                  <button
                    id="setting-rounds-inc"
                    type="button"
                    disabled={!isHost || settings.totalRounds >= MAX_ROUNDS}
                    onClick={() => handleRoundsChange(settings.totalRounds + 1)}
                    aria-label="Increase rounds"
                    className={cn(
                      'inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-white/[0.07] hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-35',
                      isHost && 'cursor-pointer',
                      FOCUS_RING,
                    )}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {/* Turn Timer */}
            <div>
              <span className="mb-2.5 block text-xs font-semibold uppercase tracking-[0.14em] text-ink-secondary">
                Turn Timer
              </span>
              <div className="grid grid-cols-5 gap-2">
                {ALLOWED_TURN_DURATIONS.map((durationSec) => {
                  const isSelected = settings.turnDurationSec === durationSec;
                  return (
                    <button
                      key={durationSec}
                      id={`setting-timer-${durationSec}`}
                      type="button"
                      disabled={!isHost}
                      aria-pressed={isSelected}
                      onClick={() => handleTimerSelect(durationSec)}
                      className={cn(
                        'rounded-xl border px-2 py-2.5 font-mono text-sm font-semibold tabular-nums transition-colors duration-150',
                        isSelected
                          ? 'border-[rgba(255,255,255,0.24)] bg-cinema-elevated text-lb-green shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                          : 'border-[rgba(255,255,255,0.08)] bg-cinema-bg/50 text-ink-secondary',
                        isHost
                          ? 'cursor-pointer hover:border-[rgba(255,255,255,0.18)] hover:text-ink-primary'
                          : isSelected
                            ? 'cursor-default'
                            : 'cursor-default opacity-60',
                        FOCUS_RING,
                      )}
                    >
                      {durationSec}s
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Actor Difficulty */}
            <div>
              <span className="mb-2.5 block text-xs font-semibold uppercase tracking-[0.14em] text-ink-secondary">
                Actor Difficulty
              </span>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {DIFFICULTIES.map((difficulty) => {
                  const meta = DIFFICULTY_LABELS[difficulty];
                  const isSelected = settings.difficulty === difficulty;
                  return (
                    <button
                      key={difficulty}
                      id={`setting-difficulty-${difficulty}`}
                      type="button"
                      disabled={!isHost}
                      aria-pressed={isSelected}
                      onClick={() => handleDifficultySelect(difficulty)}
                      className={cn(
                        'flex flex-col items-start rounded-xl border px-3.5 py-3 text-left transition-colors duration-150',
                        isSelected
                          ? 'border-[rgba(255,255,255,0.24)] bg-cinema-elevated text-ink-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                          : 'border-[rgba(255,255,255,0.08)] bg-cinema-bg/50 text-ink-secondary',
                        isHost
                          ? 'cursor-pointer hover:border-[rgba(255,255,255,0.18)] hover:text-ink-primary'
                          : isSelected
                            ? 'cursor-default'
                            : 'cursor-default opacity-60',
                        FOCUS_RING,
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={meta.badgeClass}>{meta.label}</span>
                          <span className="text-xs font-medium text-ink-primary">
                            {meta.tagline}
                          </span>
                        </div>
                        <span
                          aria-hidden="true"
                          className={cn(
                            'h-2 w-2 shrink-0 rounded-full transition-colors',
                            isSelected ? 'bg-lb-green' : 'bg-white/15',
                          )}
                        />
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                        {meta.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Footer CTA / Guest waiting bar */}
      <footer className="mt-6">
        {startError && (
          <div
            role="alert"
            className="mb-3 flex items-start gap-2.5 rounded-xl bg-lb-danger/12 px-4 py-3 text-sm text-[#fca5a5]"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-lb-danger"
              aria-hidden="true"
            />
            <span>{startError}</span>
          </div>
        )}

        {isHost ? (
          <div
            className={cn(
              CARD_SURFACE,
              'flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6',
            )}
          >
            <div>
              {connectedPlayersCount < MIN_PLAYERS ? (
                <p
                  id="lobby-start-helper"
                  className="text-sm text-ink-secondary"
                >
                  Invite at least 1 more friend to begin ({MIN_PLAYERS}–
                  {MAX_PLAYERS} players)
                </p>
              ) : (
                <p
                  id="lobby-start-helper"
                  className="text-sm text-ink-secondary tabular-nums"
                >
                  <span className="font-semibold text-ink-primary">
                    {connectedPlayersCount} players ready
                  </span>{' '}
                  · {settings.totalRounds}{' '}
                  {settings.totalRounds === 1 ? 'round' : 'rounds'} ·{' '}
                  {settings.turnDurationSec}s timer
                </p>
              )}
            </div>

            <button
              id="btn-start-game"
              type="button"
              disabled={!canStart}
              aria-describedby="lobby-start-helper"
              onClick={handleStartGame}
              className={cn(
                BUTTON_PRIMARY,
                'w-full py-3.5 text-base sm:w-auto sm:min-w-[220px]',
              )}
            >
              {isStarting ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Starting Showdown...</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Start Showdown</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <div
            id="lobby-guest-status"
            role="status"
            aria-live="polite"
            className={cn(
              CARD_SURFACE,
              'flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6',
            )}
          >
            <div className="flex items-center gap-2.5 text-sm font-medium text-ink-primary">
              <span
                aria-hidden="true"
                className="h-2 w-2 animate-pulse rounded-full bg-lb-gold"
              />
              <span>Waiting for {hostName} to start the game...</span>
            </div>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {connectedPlayersCount}{' '}
              {connectedPlayersCount === 1 ? 'player' : 'players'} ready
            </span>
          </div>
        )}
      </footer>
    </main>
  );
}

export default LobbyScreen;
