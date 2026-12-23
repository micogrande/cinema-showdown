import { useEffect, useState, type CSSProperties, type JSX } from 'react';
import {
  ArrowRight,
  Award,
  Clock,
  ExternalLink,
  Film,
  Loader2,
  SkipForward,
  Star,
  Trophy,
} from 'lucide-react';
import type {
  MovieRevealed,
  RevealedSubmission,
  RoundRevealPublic,
} from '@cinema-showdown/shared';
import {
  BUTTON_ACCENT_ORANGE,
  BUTTON_PRIMARY,
  CARD_ELEVATED,
  CARD_SURFACE,
  CHALLENGE_THEME,
  FOCUS_RING,
  cn,
  formatRating,
  getRankAccent,
} from '../../styles/ui';
import { StarMeter } from './StarMeter';

export interface RoundRevealScreenProps {
  reveal: RoundRevealPublic;
  myPlayerId: string | null;
  isHost: boolean;
  hostName: string;
  onNextRound: () => Promise<void>;
  isAdvancing?: boolean;
}

type RevealCardStyle = CSSProperties & {
  '--reveal-delay'?: string;
};

const REVEAL_STAGGER_MS = 160;

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) {
    return '?';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

function formatNameList(names: readonly string[]): string {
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

function formatCreditsLine(movie: MovieRevealed): string {
  const segments: string[] = [];
  if (movie.directors.length > 0) {
    segments.push(movie.directors[0]);
  }
  if (movie.genres.length > 0) {
    segments.push(movie.genres.slice(0, 2).join(' · '));
  }
  return segments.join(' · ');
}

interface ActorAvatarProps {
  name: string;
  photoUrl: string;
}

function ActorAvatar({ name, photoUrl }: ActorAvatarProps): JSX.Element {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [photoUrl]);

  const showImage = Boolean(photoUrl) && !imageFailed;

  return (
    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-full border border-white/[0.12] bg-cinema-elevated sm:h-16 sm:w-16">
      {showImage ? (
        <img
          src={photoUrl}
          alt={name}
          onError={() => setImageFailed(true)}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center bg-[#182030] font-display text-lg font-semibold tracking-tight text-ink-secondary"
          aria-hidden="true"
        >
          {getInitials(name)}
        </div>
      )}
    </div>
  );
}

interface MoviePosterProps {
  title: string;
  year: number;
  posterUrl: string | null;
  size: 'card' | 'spotlight';
}

function MoviePoster({ title, year, posterUrl, size }: MoviePosterProps): JSX.Element {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [posterUrl]);

  const showImage = Boolean(posterUrl) && !imageFailed;
  const widthClass =
    size === 'spotlight' ? 'w-24 sm:w-32 rounded-xl' : 'w-16 sm:w-[74px] rounded-lg';

  return (
    <div
      className={cn(
        'relative aspect-[2/3] shrink-0 overflow-hidden border border-white/[0.1] bg-[#0e131d]',
        widthClass,
      )}
    >
      {showImage && posterUrl ? (
        <img
          src={posterUrl}
          alt={`${title} (${year}) poster`}
          loading="lazy"
          onError={() => setImageFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-between bg-gradient-to-b from-[#171f2e] to-[#0d111a] p-2 text-center">
          <span className="font-mono text-[10px] tabular-nums text-ink-muted">{year}</span>
          <Film
            className={cn(
              'text-ink-muted/70',
              size === 'spotlight' ? 'h-7 w-7' : 'h-5 w-5',
            )}
            aria-hidden="true"
          />
          <span className="line-clamp-2 w-full text-[10px] font-medium leading-tight text-ink-secondary">
            {title}
          </span>
        </div>
      )}
    </div>
  );
}

interface WinnerCalloutProps {
  winners: readonly RevealedSubmission[];
  myPlayerId: string | null;
  roundNumber: number;
}

function WinnerCallout({
  winners,
  myPlayerId,
  roundNumber,
}: WinnerCalloutProps): JSX.Element {
  if (winners.length === 0) {
    return (
      <div className="flex items-center gap-3 md:justify-end">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-ink-muted">
          <Clock className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 md:text-right">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Round Result
          </p>
          <p className="text-sm font-semibold text-ink-secondary sm:text-base">
            No valid submissions this round
          </p>
        </div>
      </div>
    );
  }

  if (winners.length === 1) {
    const winner = winners[0];
    const isMe = winner.playerId === myPlayerId;
    const movie = winner.movie;

    return (
      <div className="flex items-center gap-3 md:justify-end">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lb-gold/15 text-lb-gold">
          <Trophy className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 md:text-right">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-lb-gold">
            Round {roundNumber} Winner
          </p>
          <p className="text-base font-semibold leading-snug text-ink-primary sm:text-lg">
            {winner.playerName}
            {isMe ? ' (You)' : ''} takes the round
          </p>
          {movie && (
            <p className="truncate text-xs text-ink-secondary">
              {movie.title}{' '}
              <span className="font-mono tabular-nums text-ink-primary">
                · {formatRating(movie.rating)} / 5
              </span>
            </p>
          )}
        </div>
      </div>
    );
  }

  const names = formatNameList(winners.map((w) => w.playerName));
  const winningRating = winners[0]?.movie?.rating;

  return (
    <div className="flex items-center gap-3 md:justify-end">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lb-gold/15 text-lb-gold">
        <Trophy className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 md:text-right">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-lb-gold">
          Tied for 1st Place
        </p>
        <p className="text-base font-semibold leading-snug text-ink-primary sm:text-lg">
          {names} split Round {roundNumber}
        </p>
        {typeof winningRating === 'number' && (
          <p className="font-mono text-xs tabular-nums text-ink-secondary">
            {formatRating(winningRating)} / 5 · +{winners[0].totalRoundPoints} pts each
          </p>
        )}
      </div>
    </div>
  );
}

interface SubmissionCardProps {
  submission: RevealedSubmission;
  index: number;
  reveal: RoundRevealPublic;
  isMe: boolean;
}

function SubmissionCard({
  submission,
  index,
  reveal,
  isMe,
}: SubmissionCardProps): JSX.Element {
  const cardDelayMs = index * REVEAL_STAGGER_MS;
  const revealStyle: RevealCardStyle = {
    '--reveal-delay': `${cardDelayMs}ms`,
  };

  if (submission.status !== 'submitted' || submission.movie === null) {
    const isSkipped = submission.status === 'skipped';
    const statusLabel = isSkipped ? 'Skipped' : 'Timed out';

    return (
      <li
        style={revealStyle}
        className={cn(
          'animate-reveal-card flex items-center justify-between gap-4 rounded-2xl border border-white/[0.06] bg-cinema-surface/65 px-4 py-3.5 sm:px-5',
          isMe && 'border-white/[0.12]',
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-ink-muted">
            {isSkipped ? (
              <SkipForward className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-sm font-semibold text-ink-secondary">
                {submission.playerName}
              </span>
              {isMe && (
                <span className="inline-flex items-center rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-primary">
                  You
                </span>
              )}
            </div>
            <p className="text-xs text-ink-muted">{statusLabel}</p>
          </div>
        </div>

        <span className="shrink-0 rounded-lg bg-white/[0.05] px-2.5 py-1 font-mono text-xs font-medium tabular-nums text-ink-muted">
          0 pts
        </span>
      </li>
    );
  }

  const movie = submission.movie;
  const placement = submission.placement ?? 0;
  const rankAccent = getRankAccent(placement);
  const isFirstPlace = placement === 1;
  const creditsLine = formatCreditsLine(movie);
  const hasOptimalBonus = submission.isOptimalAnswer || submission.optimalBonus > 0;
  const bonusAmount = submission.optimalBonus > 0 ? submission.optimalBonus : 50;

  return (
    <li
      style={revealStyle}
      className={cn(
        CARD_SURFACE,
        'animate-reveal-card relative overflow-hidden p-4 sm:p-5',
        isFirstPlace && 'border-lb-gold/30',
        !isFirstPlace && isMe && 'border-white/[0.18]',
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex min-w-0 flex-1 items-start gap-3.5 sm:gap-4">
          <MoviePoster
            key={movie.id}
            title={movie.title}
            year={movie.year}
            posterUrl={movie.posterUrl}
            size="card"
          />

          <div className="min-w-0 flex-1 space-y-2.5">
            {/* Player & placement header */}
            <div className="flex flex-wrap items-center gap-2">
              <span className={rankAccent.badgeClass}>{rankAccent.label}</span>
              <span className="truncate text-sm font-semibold text-ink-primary">
                {submission.playerName}
              </span>
              {isMe && (
                <span className="inline-flex items-center rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-primary">
                  You
                </span>
              )}
            </div>

            {/* Movie title, year, credits, Letterboxd link */}
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h3 className="text-lg font-semibold leading-snug text-ink-primary">
                  {movie.title}
                </h3>
                <span className="font-mono text-sm tabular-nums text-ink-secondary">
                  {movie.year}
                </span>
                {movie.letterboxdUrl && (
                  <a
                    href={movie.letterboxdUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`View ${movie.title} on Letterboxd`}
                    title="View on Letterboxd"
                    className={cn(
                      'inline-flex items-center self-center rounded-md p-1 text-ink-muted transition-colors hover:bg-white/[0.06] hover:text-ink-primary',
                      FOCUS_RING,
                    )}
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>

              {creditsLine && (
                <p className="truncate text-xs text-ink-secondary">{creditsLine}</p>
              )}
            </div>

            {/* Letterboxd animated StarMeter */}
            <div className="max-w-md pt-0.5">
              <StarMeter
                key={`${reveal.roundNumber}-${submission.playerId}-${movie.id}`}
                rating={movie.rating}
                challenge={reveal.challenge}
                animate
                delayMs={cardDelayMs + 180}
                size="md"
              />
            </div>
          </div>
        </div>

        {/* Score & Optimal Bonus column */}
        <div className="flex shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3 sm:flex-col sm:items-end sm:justify-center sm:border-t-0 sm:pt-0">
          <div
            className={cn(
              'inline-flex items-center rounded-xl px-3 py-1.5 font-mono text-sm font-bold tabular-nums sm:text-base',
              isFirstPlace || hasOptimalBonus
                ? 'bg-lb-gold/15 text-lb-gold'
                : 'bg-white/[0.07] text-ink-primary',
            )}
          >
            +{submission.totalRoundPoints} pts
          </div>

          {hasOptimalBonus && (
            <div className="inline-flex items-center gap-1.5 rounded-lg bg-lb-gold/15 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-lb-gold">
              <Star className="h-3.5 w-3.5 shrink-0 fill-current" aria-hidden="true" />
              <span>
                {submission.basePoints} + {bonusAmount} Optimal Bonus!
              </span>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export function RoundRevealScreen({
  reveal,
  myPlayerId,
  isHost,
  hostName,
  onNextRound,
  isAdvancing = false,
}: RoundRevealScreenProps): JSX.Element {
  const [localAdvancing, setLocalAdvancing] = useState(false);

  useEffect(() => {
    setLocalAdvancing(false);
  }, [reveal.roundNumber]);

  const advancing = isAdvancing || localAdvancing;
  const challengeTheme = CHALLENGE_THEME[reveal.challenge];
  const winners = reveal.submissions.filter(
    (sub) => sub.placement === 1 && sub.movie !== null,
  );
  const validCount = reveal.submissions.filter(
    (sub) => sub.status === 'submitted' && sub.movie !== null,
  ).length;
  const optimalHitters = reveal.submissions.filter((sub) => sub.isOptimalAnswer);

  const bestMovie = reveal.bestPossibleMovie;
  const tiedOptimalMovies = reveal.allOptimalMovies.filter(
    (movie) => movie.id !== bestMovie.id,
  );
  const bestDelayMs = reveal.submissions.length * REVEAL_STAGGER_MS;
  const spotlightStyle: RevealCardStyle = {
    '--reveal-delay': `${bestDelayMs + 90}ms`,
  };

  const nextButtonClass =
    reveal.challenge === 'lowest' ? BUTTON_ACCENT_ORANGE : BUTTON_PRIMARY;
  const nextButtonLabel = reveal.isLastRound
    ? 'Reveal Final Podium'
    : `Start Round ${reveal.roundNumber + 1}`;
  const advancingLabel = reveal.isLastRound
    ? 'Revealing Final Podium...'
    : `Starting Round ${reveal.roundNumber + 1}...`;

  const handleNextRound = async (): Promise<void> => {
    if (advancing) {
      return;
    }
    setLocalAdvancing(true);
    try {
      await onNextRound();
    } finally {
      setLocalAdvancing(false);
    }
  };

  const bestCreditsParts: string[] = [];
  if (bestMovie.directors.length > 0) {
    bestCreditsParts.push(`Directed by ${bestMovie.directors.join(', ')}`);
  }
  if (bestMovie.genres.length > 0) {
    bestCreditsParts.push(bestMovie.genres.slice(0, 3).join(' · '));
  }
  if (bestMovie.runtime > 0) {
    bestCreditsParts.push(`${bestMovie.runtime} min`);
  }

  return (
    <section
      id="round-reveal-screen"
      aria-label={`Round ${reveal.roundNumber} rating reveal`}
      className="mx-auto w-full max-w-5xl space-y-6 pb-8"
    >
      {/* Top Summary Strip */}
      <header
        className={cn(
          CARD_SURFACE,
          challengeTheme.surfaceWashClass,
          'animate-spotlight-in overflow-hidden px-5 py-5 sm:px-6',
        )}
      >
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <ActorAvatar
              key={reveal.actor.id}
              name={reveal.actor.name}
              photoUrl={reveal.actor.photoUrl}
            />

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-medium uppercase tracking-wider tabular-nums text-ink-secondary">
                  Round {reveal.roundNumber} of {reveal.totalRounds}
                </span>
                <span className={challengeTheme.badgeClass}>
                  <span aria-hidden="true">{challengeTheme.directionSymbol}</span>
                  {challengeTheme.label}
                </span>
              </div>

              <h1 className="truncate font-display text-2xl font-semibold tracking-tight text-ink-primary sm:text-3xl">
                {reveal.actor.name}
              </h1>
            </div>
          </div>

          <div className="border-t border-white/[0.08] pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-6">
            <WinnerCallout
              winners={winners}
              myPlayerId={myPlayerId}
              roundNumber={reveal.roundNumber}
            />
          </div>
        </div>
      </header>

      {/* Staggered Animated Submissions List */}
      <div className="space-y-3">
        <div className="flex items-baseline justify-between px-1">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-ink-secondary">
            Player Submissions
          </h2>
          <span className="font-mono text-xs tabular-nums text-ink-muted">
            {validCount} of {reveal.submissions.length} valid
          </span>
        </div>

        <ol className="space-y-3" aria-label="Ranked round submissions">
          {reveal.submissions.map((submission, index) => (
            <SubmissionCard
              key={`${reveal.roundNumber}-${submission.playerId}`}
              submission={submission}
              index={index}
              reveal={reveal}
              isMe={submission.playerId === myPlayerId}
            />
          ))}
        </ol>
      </div>

      {/* Best Possible Answer Spotlight */}
      <section
        id="best-possible-answer-card"
        style={spotlightStyle}
        aria-label="Best possible answer"
        className={cn(
          CARD_ELEVATED,
          'animate-reveal-card overflow-hidden border-lb-gold/25 p-5 sm:p-6',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-lb-gold">
              <Award className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Best Possible Answer</span>
            </div>
            <p className="text-xs text-ink-secondary sm:text-sm">
              {challengeTheme.label} eligible film on Letterboxd for {reveal.actor.name}
            </p>
          </div>

          {optimalHitters.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-lb-gold/15 px-3 py-1.5 text-xs font-semibold text-lb-gold">
              <Trophy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Nailed by {formatNameList(optimalHitters.map((s) => s.playerName))}!
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center rounded-lg bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-ink-secondary">
              Nobody found the #1 answer
            </span>
          )}
        </div>

        <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-6">
          <MoviePoster
            key={bestMovie.id}
            title={bestMovie.title}
            year={bestMovie.year}
            posterUrl={bestMovie.posterUrl}
            size="spotlight"
          />

          <div className="min-w-0 flex-1 space-y-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <h2 className="font-display text-2xl font-semibold tracking-tight text-ink-primary sm:text-3xl">
                  {bestMovie.title}
                </h2>
                <span className="font-mono text-base tabular-nums text-ink-secondary">
                  {bestMovie.year}
                </span>
              </div>

              {bestCreditsParts.length > 0 && (
                <p className="text-xs leading-relaxed text-ink-secondary sm:text-sm">
                  {bestCreditsParts.join(' · ')}
                </p>
              )}
            </div>

            <div className="max-w-lg">
              <StarMeter
                key={`${reveal.roundNumber}-best-${bestMovie.id}`}
                rating={bestMovie.rating}
                challenge={reveal.challenge}
                animate
                delayMs={bestDelayMs + 250}
                size="lg"
              />
            </div>

            {bestMovie.letterboxdUrl && (
              <div>
                <a
                  href={bestMovie.letterboxdUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold text-ink-secondary transition-colors hover:text-ink-primary',
                    FOCUS_RING,
                  )}
                >
                  <span>View on Letterboxd</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>
        </div>

        {tiedOptimalMovies.length > 0 && (
          <div className="mt-5 border-t border-white/[0.08] pt-3.5 text-xs text-ink-secondary">
            <span className="font-semibold text-ink-primary">Tied with: </span>
            {tiedOptimalMovies.map((movie, idx) => (
              <span key={movie.id}>
                {idx > 0 && ', '}
                {movie.letterboxdUrl ? (
                  <a
                    href={movie.letterboxdUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      'inline-flex items-baseline gap-1 text-ink-secondary underline decoration-white/20 underline-offset-2 transition-colors hover:text-ink-primary hover:decoration-white/50',
                      FOCUS_RING,
                    )}
                  >
                    <span>
                      {movie.title} ({movie.year})
                    </span>
                  </a>
                ) : (
                  <span>
                    {movie.title} ({movie.year})
                  </span>
                )}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Footer CTA */}
      <footer className="flex flex-col items-stretch justify-between gap-3 pt-1 sm:flex-row sm:items-center">
        <p className="text-xs text-ink-muted">
          {reveal.isLastRound
            ? `Final round complete — all ${reveal.totalRounds} rounds scored.`
            : `Round ${reveal.roundNumber} of ${reveal.totalRounds} scored.`}
        </p>

        {isHost ? (
          <button
            id="btn-next-round"
            type="button"
            disabled={advancing}
            onClick={() => {
              void handleNextRound();
            }}
            className={cn(nextButtonClass, 'px-6 py-3.5 text-sm sm:min-w-[220px]')}
          >
            {advancing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>{advancingLabel}</span>
              </>
            ) : (
              <>
                {reveal.isLastRound && (
                  <Trophy className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{nextButtonLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </>
            )}
          </button>
        ) : (
          <div
            role="status"
            aria-live="polite"
            className="inline-flex items-center justify-center gap-2.5 rounded-xl border border-white/[0.08] bg-cinema-surface px-4 py-3 text-sm text-ink-secondary"
          >
            <Clock className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            <span>Waiting for {hostName} to continue...</span>
          </div>
        )}
      </footer>
    </section>
  );
}
