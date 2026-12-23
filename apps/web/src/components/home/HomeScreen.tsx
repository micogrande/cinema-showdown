import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, Loader2 } from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  MAX_USERNAME_LENGTH,
  ROOM_CODE_LENGTH,
  normalizeRoomCode,
  sanitizeUsername,
  type GameMode,
} from '@cinema-showdown/shared';
import { useGame } from '../../state/gameStore';
import { loadSavedUsername, saveLastUsername } from '../../state/sessionStorage';
import {
  BUTTON_PRIMARY,
  CARD_SURFACE,
  FOCUS_RING,
  INPUT_BASE,
  cn,
} from '../../styles/ui';

type HomeTab = 'create' | 'join';

function cleanRoomCodeInput(raw: string): string {
  const trimmed = raw.trim();
  const urlMatch = trimmed.match(/[?&]room=([A-Za-z0-9\s-]+)/i);
  const candidate = urlMatch ? urlMatch[1] : trimmed;
  return candidate
    .replace(/[\s-]+/g, '')
    .toUpperCase()
    .slice(0, ROOM_CODE_LENGTH);
}

function readInviteCodeFromUrl(): string {
  if (typeof window === 'undefined') {
    return '';
  }
  const param = new URLSearchParams(window.location.search).get('room');
  return param ? cleanRoomCodeInput(param) : '';
}

const MODE_OPTIONS: ReadonlyArray<{
  readonly id: GameMode;
  readonly label: string;
  readonly summary: string;
}> = [
  {
    id: 'turn_based',
    label: 'Turn-Based',
    summary: 'Draft unique films one by one. No duplicates.',
  },
  {
    id: 'simultaneous',
    label: 'Simultaneous',
    summary: 'Pick secretly together and reveal all at once.',
  },
];

const HOW_IT_WORKS_STEPS: ReadonlyArray<{
  readonly num: string;
  readonly numClass: string;
  readonly title: string;
  readonly description: string;
}> = [
  {
    num: '01',
    numClass: 'text-lb-green',
    title: 'The Actor & Prompt',
    description:
      'Every round puts one actor on screen and sets the target: aim for their Highest Rated triumph or hunt down their Lowest Rated miss.',
  },
  {
    num: '02',
    numClass: 'text-lb-orange',
    title: 'Pick a Feature Film',
    description:
      'Search the film catalog before time runs out. Ratings stay locked in the vault until every player commits — pick an unlisted film and retry.',
  },
  {
    num: '03',
    numClass: 'text-lb-gold',
    title: 'Reveal Real Letterboxd Ratings',
    description:
      'Authentic community ratings drop simultaneously. Top the table for 100 points and claim a +50 bonus whenever you nail the optimal film.',
  },
];

export function HomeScreen() {
  const { createLobby, joinLobby, isReconnectingSession } = useGame();

  const [initialInviteCode] = useState<string>(() => readInviteCodeFromUrl());
  const [activeTab, setActiveTab] = useState<HomeTab>(() =>
    initialInviteCode.length > 0 ? 'join' : 'create',
  );
  const [username, setUsername] = useState<string>(() => loadSavedUsername());
  const [roomCode, setRoomCode] = useState<string>(() => initialInviteCode);
  const [selectedMode, setSelectedMode] = useState<GameMode>(
    DEFAULT_SETTINGS.gameMode,
  );
  const [prefilledFromLink, setPrefilledFromLink] = useState<boolean>(
    () => initialInviteCode.length > 0,
  );
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const roomCodeInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const inviteCode = readInviteCodeFromUrl();
    if (inviteCode.length > 0) {
      setActiveTab('join');
      setRoomCode(inviteCode);
      setPrefilledFromLink(true);
    }
  }, []);

  const handleSwitchTab = (nextTab: HomeTab) => {
    setActiveTab(nextTab);
    setError(null);
  };

  const handleRoomCodeChange = (rawValue: string) => {
    setRoomCode(cleanRoomCodeInput(rawValue));
    setPrefilledFromLink(false);
    if (error) {
      setError(null);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting || isReconnectingSession) {
      return;
    }

    const nameResult = sanitizeUsername(username);
    if (!nameResult.ok) {
      setError(nameResult.error);
      usernameInputRef.current?.focus();
      return;
    }

    if (activeTab === 'join') {
      const codeResult = normalizeRoomCode(roomCode);
      if (!codeResult.ok) {
        setError(codeResult.error);
        roomCodeInputRef.current?.focus();
        return;
      }

      setError(null);
      setIsSubmitting(true);
      saveLastUsername(nameResult.value);

      try {
        const ack = await joinLobby(codeResult.value, nameResult.value);
        if (!ack.ok) {
          setError(ack.error);
        }
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setError(null);
    setIsSubmitting(true);
    saveLastUsername(nameResult.value);

    try {
      const ack = await createLobby(nameResult.value, {
        gameMode: selectedMode,
      });
      if (!ack.ok) {
        setError(ack.error);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const trimmedNameLength = username.trim().length;

  return (
    <main
      id="home-screen"
      className="mx-auto w-full max-w-5xl px-4 pb-16 pt-10 sm:px-6 sm:pb-24 sm:pt-16"
    >
      {/* Active session reconnect splash banner */}
      {isReconnectingSession && (
        <div
          id="reconnecting-session-banner"
          role="status"
          aria-live="polite"
          className="cinema-card-elevated mx-auto mb-8 flex max-w-xl items-center justify-center gap-3 rounded-xl px-4 py-3.5 text-sm text-ink-primary"
        >
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-lb-green"
            aria-hidden="true"
          />
          <span>Restoring your active screening room session...</span>
        </div>
      )}

      {/* Editorial dark theater hero */}
      <section className="mx-auto max-w-2xl text-center">
        <h1 className="font-display text-5xl font-bold tracking-tight text-ink-primary sm:text-6xl">
          Cinema Showdown
        </h1>
        <p className="mx-auto mt-4 max-w-lg text-base leading-relaxed text-ink-secondary sm:text-lg">
          Compete live with friends on authentic Letterboxd ratings. Name an
          actor&apos;s greatest masterpiece—or their biggest misfire—before the
          clock runs out.
        </p>
      </section>

      {/* Main action card */}
      <section
        aria-label="Create or join a game lobby"
        className={cn(CARD_SURFACE, 'mx-auto mt-9 max-w-xl p-6 sm:mt-11 sm:p-8')}
      >
        {/* 2-tab switcher */}
        <div
          role="tablist"
          aria-label="Lobby action"
          className="grid grid-cols-2 gap-1.5 rounded-xl border border-[rgba(255,255,255,0.07)] bg-cinema-bg/70 p-1"
        >
          <button
            id="tab-create-game"
            type="button"
            role="tab"
            aria-selected={activeTab === 'create'}
            aria-controls="panel-create-game"
            onClick={() => handleSwitchTab('create')}
            className={cn(
              'cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors duration-150',
              activeTab === 'create'
                ? 'bg-cinema-elevated text-ink-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'text-ink-secondary hover:text-ink-primary',
              FOCUS_RING,
            )}
          >
            Create Game
          </button>
          <button
            id="tab-join-game"
            type="button"
            role="tab"
            aria-selected={activeTab === 'join'}
            aria-controls="panel-join-game"
            onClick={() => handleSwitchTab('join')}
            className={cn(
              'cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors duration-150',
              activeTab === 'join'
                ? 'bg-cinema-elevated text-ink-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'text-ink-secondary hover:text-ink-primary',
              FOCUS_RING,
            )}
          >
            Join Game
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
          {/* Shared Display Name input */}
          <div>
            <div className="mb-2 flex items-baseline justify-between">
              <label
                htmlFor="input-username"
                className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-secondary"
              >
                Display Name
              </label>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {trimmedNameLength}/{MAX_USERNAME_LENGTH}
              </span>
            </div>
            <input
              ref={usernameInputRef}
              id="input-username"
              name="username"
              type="text"
              autoComplete="nickname"
              maxLength={MAX_USERNAME_LENGTH}
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
                if (error) {
                  setError(null);
                }
              }}
              placeholder="e.g. KubrickFan"
              aria-invalid={error !== null ? 'true' : undefined}
              aria-describedby={error ? 'home-form-error' : undefined}
              disabled={isSubmitting || isReconnectingSession}
              className={INPUT_BASE}
            />
          </div>

          {/* Tab-specific controls */}
          {activeTab === 'create' ? (
            <div
              id="panel-create-game"
              role="tabpanel"
              aria-labelledby="tab-create-game"
              className="space-y-5"
            >
              <div>
                <span className="mb-2.5 block text-xs font-semibold uppercase tracking-[0.14em] text-ink-secondary">
                  Quick Mode
                </span>
                <div
                  role="radiogroup"
                  aria-label="Game mode"
                  className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                >
                  {MODE_OPTIONS.map((option) => {
                    const isSelected = selectedMode === option.id;
                    return (
                      <button
                        key={option.id}
                        id={`home-mode-${option.id}`}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={isSubmitting || isReconnectingSession}
                        onClick={() => setSelectedMode(option.id)}
                        className={cn(
                          'flex cursor-pointer flex-col items-start rounded-xl border px-4 py-3 text-left transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
                          isSelected
                            ? 'border-[rgba(255,255,255,0.24)] bg-cinema-elevated text-ink-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                            : 'border-[rgba(255,255,255,0.08)] bg-cinema-bg/50 text-ink-secondary hover:border-[rgba(255,255,255,0.16)] hover:text-ink-primary',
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
                              'h-2 w-2 rounded-full transition-colors',
                              isSelected ? 'bg-lb-green' : 'bg-white/15',
                            )}
                          />
                        </div>
                        <span className="mt-1 text-xs leading-relaxed text-ink-secondary">
                          {option.summary}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {error && (
                <div
                  id="home-form-error"
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl bg-lb-danger/12 px-3.5 py-3 text-sm text-[#fca5a5]"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-lb-danger"
                    aria-hidden="true"
                  />
                  <span>{error}</span>
                </div>
              )}

              <button
                id="btn-create-game"
                type="submit"
                disabled={isSubmitting || isReconnectingSession}
                className={cn(BUTTON_PRIMARY, 'w-full py-3.5 text-base')}
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Creating Lobby...</span>
                  </>
                ) : (
                  <>
                    <span>Create Private Lobby</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          ) : (
            <div
              id="panel-join-game"
              role="tabpanel"
              aria-labelledby="tab-join-game"
              className="space-y-5"
            >
              <div>
                <div className="mb-2 flex items-baseline justify-between">
                  <label
                    htmlFor="input-room-code"
                    className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-secondary"
                  >
                    Room Code
                  </label>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {roomCode.length}/{ROOM_CODE_LENGTH}
                  </span>
                </div>
                <input
                  ref={roomCodeInputRef}
                  id="input-room-code"
                  name="roomCode"
                  type="text"
                  inputMode="text"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={ROOM_CODE_LENGTH}
                  value={roomCode}
                  onChange={(event) => handleRoomCodeChange(event.target.value)}
                  placeholder="AB3K9Z"
                  aria-invalid={error !== null ? 'true' : undefined}
                  aria-describedby={
                    error
                      ? 'home-form-error'
                      : prefilledFromLink
                        ? 'invite-prefill-hint'
                        : undefined
                  }
                  disabled={isSubmitting || isReconnectingSession}
                  className={cn(
                    INPUT_BASE,
                    'py-3.5 text-center font-mono text-xl font-semibold uppercase tracking-[0.22em] tabular-nums',
                  )}
                />
                {prefilledFromLink && !error && (
                  <p
                    id="invite-prefill-hint"
                    className="mt-2 text-center text-xs text-lb-green"
                  >
                    Invite code detected from link — enter your name to step in.
                  </p>
                )}
              </div>

              {error && (
                <div
                  id="home-form-error"
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl bg-lb-danger/12 px-3.5 py-3 text-sm text-[#fca5a5]"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-lb-danger"
                    aria-hidden="true"
                  />
                  <span>{error}</span>
                </div>
              )}

              <button
                id="btn-join-game"
                type="submit"
                disabled={isSubmitting || isReconnectingSession}
                className={cn(BUTTON_PRIMARY, 'w-full py-3.5 text-base')}
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Joining Lobby...</span>
                  </>
                ) : (
                  <>
                    <span>Join Lobby</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Below the fold: sleek 3-column typographic How It Works strip */}
      <section
        aria-labelledby="how-it-works-heading"
        className="mx-auto mt-14 max-w-4xl border-t border-[rgba(255,255,255,0.08)] pt-10 sm:mt-16 sm:pt-12"
      >
        <h2
          id="how-it-works-heading"
          className="mb-7 text-xs font-semibold uppercase tracking-[0.18em] text-ink-muted"
        >
          How It Works
        </h2>
        <ol className="grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-10">
          {HOW_IT_WORKS_STEPS.map((step) => (
            <li key={step.num} className="space-y-2.5">
              <div
                className={cn(
                  'font-mono text-xs font-semibold tracking-[0.2em] tabular-nums',
                  step.numClass,
                )}
              >
                {step.num}
              </div>
              <h3 className="font-display text-lg font-semibold tracking-tight text-ink-primary">
                {step.title}
              </h3>
              <p className="text-sm leading-relaxed text-ink-secondary">
                {step.description}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

export default HomeScreen;
