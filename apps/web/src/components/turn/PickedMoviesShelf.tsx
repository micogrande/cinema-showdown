import { useEffect, useState } from 'react';
import { EyeOff, Film, Lock } from 'lucide-react';
import type {
  ActiveRoundPublic,
  MovieSummary,
  PublicTurnSubmission,
} from '@cinema-showdown/shared';
import { CARD_SURFACE, cn } from '../../styles/ui';

export interface PickedMoviesShelfProps {
  round: ActiveRoundPublic;
}

interface MiniMoviePosterProps {
  movie: MovieSummary;
}

function MiniMoviePoster({ movie }: MiniMoviePosterProps): JSX.Element {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [movie.posterUrl]);

  const showImage = Boolean(movie.posterUrl) && !hasError;

  return (
    <div className="relative aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-md border border-[rgba(255,255,255,0.1)] bg-cinema-elevated">
      {showImage && movie.posterUrl ? (
        <img
          src={movie.posterUrl}
          alt={`${movie.title} (${movie.year}) poster`}
          loading="lazy"
          onError={() => setHasError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center bg-gradient-to-b from-white/[0.04] to-transparent text-ink-muted"
        >
          <Film className="h-4 w-4" />
        </div>
      )}
    </div>
  );
}

export function PickedMoviesShelf({
  round,
}: PickedMoviesShelfProps): JSX.Element {
  if (round.gameMode === 'simultaneous') {
    return (
      <section
        id="picked-movies-shelf"
        aria-label="Secret Ballot Active"
        className={cn(CARD_SURFACE, 'px-4 py-3.5 sm:px-5 sm:py-4')}
      >
        <div className="flex items-start gap-3.5">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[rgba(255,255,255,0.08)] bg-white/[0.04] text-ink-secondary"
          >
            <Lock className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold tracking-tight text-ink-primary">
              Secret Ballot Active
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary sm:text-[13px]">
              All picks stay hidden until everyone submits or the timer
              expires. Duplicate movie picks are allowed in this mode.
            </p>
          </div>
        </div>
      </section>
    );
  }

  // Build quick lookup from movie.id -> submission to attribute each locked pick
  const submissionByMovieId = new Map<string, PublicTurnSubmission>();
  for (const submission of round.submissions) {
    if (submission.movie !== null) {
      submissionByMovieId.set(submission.movie.id, submission);
    }
  }

  const pickedCount = round.pickedMovies.length;

  return (
    <section
      id="picked-movies-shelf"
      aria-label="Selected This Round"
      className={cn(CARD_SURFACE, 'px-4 py-3.5 sm:px-5 sm:py-4')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-ink-primary">
          Selected This Round
        </h2>
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-ink-secondary tabular-nums">
          <EyeOff className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
          {pickedCount} taken · Ratings hidden
        </span>
      </div>

      {pickedCount === 0 ? (
        <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-[rgba(255,255,255,0.06)] bg-white/[0.02] px-3.5 py-3 text-xs text-ink-secondary sm:text-[13px]">
          <Film className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
          <span>No movies selected yet — first player sets the pace.</span>
        </div>
      ) : (
        <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {round.pickedMovies.map((movie) => {
            const submission = submissionByMovieId.get(movie.id);

            return (
              <li
                key={movie.id}
                className="flex items-center gap-3 rounded-xl border border-[rgba(255,255,255,0.08)] bg-white/[0.03] p-2.5"
              >
                <MiniMoviePoster movie={movie} />

                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span
                      title={movie.title}
                      className="truncate text-sm font-semibold leading-snug text-ink-primary"
                    >
                      {movie.title}
                    </span>
                    <span className="shrink-0 font-mono text-xs text-ink-secondary tabular-nums">
                      {movie.year}
                    </span>
                  </div>

                  <p className="mt-1 truncate text-xs text-ink-muted">
                    {submission ? (
                      <>
                        Picked by{' '}
                        <span className="font-medium text-ink-secondary">
                          {submission.playerName}
                        </span>
                      </>
                    ) : (
                      'Already picked'
                    )}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default PickedMoviesShelf;
