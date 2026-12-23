import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Film,
  Loader2,
  Lock,
  Search,
  X,
} from 'lucide-react';
import type {
  ChallengeType,
  GameMode,
  MovieSummary,
  SubmitErrorCode,
} from '@cinema-showdown/shared';
import { useMovieSearch } from '../../hooks/useMovieSearch';
import { useGame } from '../../state/gameStore';
import {
  CARD_ELEVATED,
  CARD_SURFACE,
  CHALLENGE_THEME,
  FOCUS_RING,
  INPUT_BASE,
  cn,
} from '../../styles/ui';

export interface MovieSearchInputProps {
  actorName: string;
  challenge: ChallengeType;
  gameMode: GameMode;
  disabled: boolean;
  disabledReason?: string;
  pickedMovieIds: ReadonlySet<string>;
  mySubmittedMovie: MovieSummary | null;
}

interface SubmitErrorState {
  id: number;
  code: SubmitErrorCode;
  message: string;
}

interface MoviePosterThumbProps {
  posterUrl: string | null;
  size: 'sm' | 'md';
  muted?: boolean;
}

function MoviePosterThumb({
  posterUrl,
  size,
  muted = false,
}: MoviePosterThumbProps): JSX.Element {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [posterUrl]);

  const sizeClass = size === 'sm' ? 'h-12 w-8' : 'h-[60px] w-10';
  const iconClass = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const showImage = Boolean(posterUrl && posterUrl.trim().length > 0 && !hasError);

  return (
    <div
      className={cn(
        'relative shrink-0 overflow-hidden rounded-md border border-white/[0.1] bg-cinema-surface',
        sizeClass,
        muted && 'grayscale',
      )}
    >
      {showImage ? (
        <img
          src={posterUrl ?? undefined}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setHasError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center bg-cinema-surface text-ink-muted"
        >
          <Film className={iconClass} />
        </div>
      )}
    </div>
  );
}

function getOptionId(index: number): string {
  return `movie-search-option-${index}`;
}

function matchesSelectedTitle(query: string, movie: MovieSummary): boolean {
  return query.trim().toLowerCase() === movie.title.trim().toLowerCase();
}

export function MovieSearchInput({
  actorName,
  challenge,
  gameMode,
  disabled,
  disabledReason,
  pickedMovieIds,
  mySubmittedMovie,
}: MovieSearchInputProps): JSX.Element {
  const { submitMovie } = useGame();
  const {
    query,
    setQuery,
    results,
    isLoading,
    error: searchError,
    clear,
  } = useMovieSearch({
    debounceMs: 140,
    limit: 10,
    enabled: !disabled && mySubmittedMovie === null,
  });

  const [selectedMovie, setSelectedMovie] = useState<MovieSummary | null>(null);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<SubmitErrorState | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLLIElement | null>>([]);
  const mountedRef = useRef<boolean>(true);
  const focusFrameRef = useRef<number | null>(null);
  const errorSeqRef = useRef<number>(0);
  const roundSessionRef = useRef<number>(0);
  const prevActorNameRef = useRef<string>(actorName);
  const prevSubmittedMovieRef = useRef<MovieSummary | null>(mySubmittedMovie);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (focusFrameRef.current !== null) {
        window.cancelAnimationFrame(focusFrameRef.current);
      }
    };
  }, []);

  const focusInput = useCallback(() => {
    if (focusFrameRef.current !== null) {
      window.cancelAnimationFrame(focusFrameRef.current);
    }
    focusFrameRef.current = window.requestAnimationFrame(() => {
      focusFrameRef.current = null;
      if (mountedRef.current) {
        inputRef.current?.focus();
      }
    });
  }, []);

  const isMoviePicked = useCallback(
    (movie: MovieSummary): boolean =>
      gameMode === 'turn_based' && pickedMovieIds.has(movie.id),
    [gameMode, pickedMovieIds],
  );

  const findNextSelectableIndex = useCallback(
    (items: ReadonlyArray<MovieSummary>, currentIndex: number, direction: 1 | -1): number => {
      const count = items.length;
      if (count === 0) {
        return -1;
      }

      const startIndex =
        currentIndex < 0 || currentIndex >= count
          ? direction === 1
            ? 0
            : count - 1
          : (currentIndex + direction + count) % count;

      for (let step = 0; step < count; step += 1) {
        const candidateIndex = (startIndex + step * direction + count) % count;
        const candidate = items[candidateIndex];
        if (candidate && !isMoviePicked(candidate)) {
          return candidateIndex;
        }
      }

      return -1;
    },
    [isMoviePicked],
  );

  // Reset search, staged selection, and inline error on new round transitions.
  useEffect(() => {
    const actorChanged = prevActorNameRef.current !== actorName;
    const submittedResetToNull =
      prevSubmittedMovieRef.current !== null && mySubmittedMovie === null;

    prevActorNameRef.current = actorName;
    prevSubmittedMovieRef.current = mySubmittedMovie;

    if (actorChanged || submittedResetToNull) {
      roundSessionRef.current += 1;
      clear();
      setSelectedMovie(null);
      setSubmitError(null);
      setIsOpen(false);
      setActiveIndex(-1);
      setIsSubmitting(false);
      return;
    }

    if (mySubmittedMovie !== null) {
      setSelectedMovie(null);
      setSubmitError(null);
      setIsOpen(false);
      setActiveIndex(-1);
      setIsSubmitting(false);
    }
  }, [actorName, mySubmittedMovie, clear]);

  // Keep active keyboard highlight valid whenever search results or picked movies update.
  useEffect(() => {
    optionRefs.current = optionRefs.current.slice(0, results.length);
    setActiveIndex((prev) => {
      if (prev < 0 || prev >= results.length) {
        return -1;
      }
      const item = results[prev];
      return item && !isMoviePicked(item) ? prev : -1;
    });
  }, [results, isMoviePicked]);

  const isDropdownVisible =
    isOpen && query.trim().length > 0 && selectedMovie === null && !disabled;

  // Scroll the keyboard-highlighted option into view smoothly.
  useEffect(() => {
    if (!isDropdownVisible || activeIndex < 0) {
      return;
    }
    optionRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, isDropdownVisible]);

  // Close dropdown when clicking outside the search container.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (
        containerRef.current &&
        target instanceof Node &&
        !containerRef.current.contains(target)
      ) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  const handleStageMovie = useCallback(
    (movie: MovieSummary) => {
      if (isMoviePicked(movie)) {
        return;
      }
      setSelectedMovie(movie);
      setQuery(movie.title);
      setIsOpen(false);
      setActiveIndex(-1);
      setSubmitError(null);
    },
    [isMoviePicked, setQuery],
  );

  const handleClear = useCallback(() => {
    if (isSubmitting) {
      return;
    }
    clear();
    setSelectedMovie(null);
    setSubmitError(null);
    setIsOpen(false);
    setActiveIndex(-1);
    focusInput();
  }, [clear, focusInput, isSubmitting]);

  const handleChangePick = useCallback(() => {
    if (isSubmitting) {
      return;
    }
    clear();
    setSelectedMovie(null);
    setSubmitError(null);
    setIsOpen(false);
    setActiveIndex(-1);
    focusInput();
  }, [clear, focusInput, isSubmitting]);

  const handleSubmit = useCallback(async () => {
    if (selectedMovie === null || isSubmitting || disabled) {
      return;
    }

    const sessionAtSubmit = roundSessionRef.current;
    const movieToSubmit = selectedMovie;

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const ack = await submitMovie(movieToSubmit.id);
      if (!mountedRef.current || roundSessionRef.current !== sessionAtSubmit) {
        return;
      }

      if (ack.ok) {
        clear();
        setSelectedMovie(null);
        setIsOpen(false);
        setActiveIndex(-1);
        setSubmitError(null);
        return;
      }

      errorSeqRef.current += 1;
      setSubmitError({
        id: errorSeqRef.current,
        code: ack.code,
        message: ack.message,
      });
      setSelectedMovie(null);
      clear();
      setIsOpen(false);
      setActiveIndex(-1);
      focusInput();
    } finally {
      if (mountedRef.current && roundSessionRef.current === sessionAtSubmit) {
        setIsSubmitting(false);
      }
    }
  }, [clear, disabled, focusInput, isSubmitting, selectedMovie, submitMovie]);

  const handleInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const nextValue = event.target.value;
      setQuery(nextValue);
      setSelectedMovie(null);
      setActiveIndex(-1);
      setIsOpen(nextValue.trim().length > 0);
    },
    [setQuery],
  );

  const handleInputFocus = useCallback(() => {
    if (selectedMovie === null && query.trim().length > 0) {
      setIsOpen(true);
    }
  }, [query, selectedMovie]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (isSubmitting) {
        if (event.key === 'Enter') {
          event.preventDefault();
        }
        return;
      }

      switch (event.key) {
        case 'ArrowDown': {
          if (selectedMovie !== null || query.trim().length === 0) {
            return;
          }
          event.preventDefault();
          if (!isOpen) {
            setIsOpen(true);
          }
          const nextIdx = findNextSelectableIndex(results, activeIndex, 1);
          setActiveIndex(nextIdx);
          return;
        }
        case 'ArrowUp': {
          if (selectedMovie !== null || query.trim().length === 0) {
            return;
          }
          event.preventDefault();
          if (!isOpen) {
            setIsOpen(true);
          }
          const prevIdx = findNextSelectableIndex(results, activeIndex, -1);
          setActiveIndex(prevIdx);
          return;
        }
        case 'Escape': {
          if (isOpen) {
            event.preventDefault();
            setIsOpen(false);
            setActiveIndex(-1);
          }
          return;
        }
        case 'Tab': {
          if (isOpen) {
            setIsOpen(false);
            setActiveIndex(-1);
          }
          return;
        }
        case 'Enter': {
          if (selectedMovie !== null && matchesSelectedTitle(query, selectedMovie)) {
            event.preventDefault();
            void handleSubmit();
            return;
          }

          if (isDropdownVisible) {
            event.preventDefault();
            if (activeIndex >= 0 && activeIndex < results.length) {
              const highlighted = results[activeIndex];
              if (highlighted && !isMoviePicked(highlighted)) {
                handleStageMovie(highlighted);
              }
              return;
            }

            if (!isLoading) {
              const firstSelectable = findNextSelectableIndex(results, -1, 1);
              if (firstSelectable !== -1) {
                const candidate = results[firstSelectable];
                if (candidate) {
                  handleStageMovie(candidate);
                }
              }
            }
            return;
          }

          if (selectedMovie === null && query.trim().length > 0) {
            event.preventDefault();
            setIsOpen(true);
          }
          return;
        }
        default:
          return;
      }
    },
    [
      activeIndex,
      findNextSelectableIndex,
      handleStageMovie,
      handleSubmit,
      isDropdownVisible,
      isLoading,
      isMoviePicked,
      isOpen,
      isSubmitting,
      query,
      results,
      selectedMovie,
    ],
  );

  // State 1: Player has already locked in a movie this round.
  if (mySubmittedMovie !== null) {
    const lockedCopy =
      gameMode === 'simultaneous'
        ? 'Submission locked in secretly — waiting for the rest of the room to finish.'
        : 'Your pick is locked in! Ratings stay hidden until the round ends.';

    return (
      <div
        id="submitted-movie-card"
        role="status"
        aria-live="polite"
        className={cn(
          CARD_SURFACE,
          'animate-spotlight-in relative overflow-hidden p-4 sm:p-5',
        )}
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1 bg-lb-green"
        />
        <div className="flex items-center gap-3.5 pl-1.5 sm:gap-4">
          <MoviePosterThumb posterUrl={mySubmittedMovie.posterUrl} size="md" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-lb-green">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Locked In</span>
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p className="truncate text-base font-semibold text-ink-primary sm:text-lg">
                {mySubmittedMovie.title}
              </p>
              <span className="font-mono text-sm tabular-nums text-ink-secondary">
                {mySubmittedMovie.year}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary sm:text-sm">
              {lockedCopy}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // State 2: Waiting for another player's turn (or input temporarily disabled).
  if (disabled) {
    const waitingText =
      disabledReason && disabledReason.trim().length > 0
        ? disabledReason
        : 'Waiting for your turn...';

    return (
      <div
        id="movie-search-waiting"
        role="status"
        aria-live="polite"
        className={cn(
          CARD_SURFACE,
          'flex items-center gap-3.5 px-4 py-3.5 sm:px-5 sm:py-4',
        )}
      >
        <span
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-cinema-elevated text-ink-secondary"
        >
          <Clock className="h-4 w-4" />
        </span>
        <p className="min-w-0 flex-1 text-sm font-medium leading-snug text-ink-secondary">
          {waitingText}
        </p>
      </div>
    );
  }

  // State 3: Active rating-free movie search & staged submission.
  const challengeTheme = CHALLENGE_THEME[challenge];
  const activeDescendantId =
    isDropdownVisible && activeIndex >= 0 ? getOptionId(activeIndex) : undefined;
  const showSpinner = isLoading && selectedMovie === null && !isSubmitting;
  const showClearButton =
    (query.length > 0 || selectedMovie !== null) && !isSubmitting;

  return (
    <div className="flex flex-col gap-3">
      {/* Combobox & Autocomplete Listbox */}
      <div ref={containerRef} className="relative">
        <label htmlFor="movie-search-input" className="sr-only">
          Search a movie starring {actorName}
        </label>

        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-3.5 h-4 w-4 text-ink-muted"
            aria-hidden="true"
          />

          <input
            ref={inputRef}
            id="movie-search-input"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isDropdownVisible}
            aria-controls="movie-search-listbox"
            aria-activedescendant={activeDescendantId}
            aria-invalid={submitError !== null ? true : undefined}
            aria-describedby={submitError !== null ? 'submit-error-banner' : undefined}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={isSubmitting}
            value={query}
            onChange={handleInputChange}
            onFocus={handleInputFocus}
            onKeyDown={handleKeyDown}
            placeholder={`Search a movie starring ${actorName}...`}
            className={cn(
              INPUT_BASE,
              'py-3.5 pl-10 text-sm sm:text-base',
              showSpinner && showClearButton ? 'pr-16' : 'pr-11',
            )}
          />

          {(showSpinner || showClearButton) && (
            <div className="absolute right-2.5 flex items-center gap-1">
              {showSpinner && (
                <Loader2
                  className="h-4 w-4 animate-spin text-ink-muted"
                  aria-hidden="true"
                />
              )}
              {showClearButton && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear movie search"
                  className={cn(
                    'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors duration-150 hover:bg-white/[0.08] hover:text-ink-primary',
                    FOCUS_RING,
                  )}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Rating-free Autocomplete Dropdown */}
        {isDropdownVisible && (
          <div
            className={cn(
              CARD_ELEVATED,
              'absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden',
            )}
          >
            <ul
              id="movie-search-listbox"
              role="listbox"
              aria-label="Movie suggestions"
              className="cinema-scrollbar max-h-80 divide-y divide-white/[0.05] overflow-y-auto py-1"
            >
              {searchError !== null && (
                <li
                  role="presentation"
                  className="flex items-center gap-2.5 px-4 py-3 text-sm text-lb-danger"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{searchError}</span>
                </li>
              )}

              {searchError === null && isLoading && results.length === 0 && (
                <li
                  role="presentation"
                  className="flex items-center gap-2.5 px-4 py-3.5 text-sm text-ink-secondary"
                >
                  <Loader2 className="h-4 w-4 animate-spin text-ink-muted" aria-hidden="true" />
                  <span>Searching movies...</span>
                </li>
              )}

              {searchError === null && !isLoading && results.length === 0 && (
                <li
                  role="presentation"
                  className="px-4 py-3.5 text-sm text-ink-muted"
                >
                  No movies found for &ldquo;{query.trim()}&rdquo;.
                </li>
              )}

              {results.map((movie, index) => {
                const picked = isMoviePicked(movie);
                const isActive = !picked && activeIndex === index;

                return (
                  <li
                    key={movie.id}
                    ref={(el) => {
                      optionRefs.current[index] = el;
                    }}
                    id={getOptionId(index)}
                    role="option"
                    aria-selected={isActive}
                    aria-disabled={picked ? 'true' : undefined}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onMouseEnter={() => {
                      if (!picked) {
                        setActiveIndex(index);
                      }
                    }}
                    onClick={() => {
                      if (!picked) {
                        handleStageMovie(movie);
                      }
                    }}
                    className={cn(
                      'flex items-center gap-3 px-3.5 py-2.5 transition-colors duration-100',
                      picked
                        ? 'cursor-not-allowed select-none opacity-50'
                        : 'cursor-pointer',
                      !picked && isActive && 'bg-white/[0.09]',
                      !picked && !isActive && 'hover:bg-white/[0.06]',
                    )}
                  >
                    <MoviePosterThumb
                      posterUrl={movie.posterUrl}
                      size="sm"
                      muted={picked}
                    />

                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          'truncate text-sm font-medium',
                          picked
                            ? 'text-ink-muted line-through decoration-white/25'
                            : 'text-ink-primary',
                        )}
                      >
                        {movie.title}
                      </p>
                      <p className="mt-0.5 font-mono text-xs tabular-nums text-ink-muted">
                        {movie.year}
                      </p>
                    </div>

                    {picked && (
                      <span className="shrink-0 rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                        Already picked
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {/* Option B Inline Retry Feedback Banner */}
      {submitError !== null && (
        <div
          key={submitError.id}
          id="submit-error-banner"
          role="alert"
          aria-live="assertive"
          className="animate-shake-error relative flex items-start gap-3 overflow-hidden rounded-xl border border-lb-danger/30 bg-lb-danger/[0.09] py-3 pl-4 pr-3 text-sm text-ink-primary"
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-1 bg-lb-danger"
          />
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-lb-danger"
            aria-hidden="true"
          />
          <p className="min-w-0 flex-1 leading-snug text-ink-primary">
            {submitError.message}
          </p>
          <button
            type="button"
            onClick={() => setSubmitError(null)}
            aria-label="Dismiss error"
            className={cn(
              '-mr-0.5 -mt-0.5 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors duration-150 hover:bg-white/[0.08] hover:text-ink-primary',
              FOCUS_RING,
            )}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Staged Movie Preview & Lock-In CTA */}
      {selectedMovie !== null && (
        <div
          id="staged-movie-preview"
          className={cn(
            CARD_SURFACE,
            'animate-spotlight-in flex flex-col gap-3.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4',
          )}
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <MoviePosterThumb posterUrl={selectedMovie.posterUrl} size="md" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Selected pick
              </p>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p className="truncate text-sm font-semibold text-ink-primary sm:text-base">
                  {selectedMovie.title}
                </p>
                <span className="font-mono text-xs tabular-nums text-ink-secondary sm:text-sm">
                  {selectedMovie.year}
                </span>
              </div>
              <button
                type="button"
                onClick={handleChangePick}
                disabled={isSubmitting}
                className={cn(
                  'mt-1 inline-flex cursor-pointer items-center rounded text-xs font-medium text-ink-secondary underline decoration-white/25 underline-offset-2 transition-colors hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-45',
                  FOCUS_RING,
                )}
              >
                Change
              </button>
            </div>
          </div>

          <button
            id="btn-submit-movie"
            type="button"
            onClick={() => void handleSubmit()}
            disabled={isSubmitting || disabled}
            className={cn(
              challengeTheme.buttonClass,
              'w-full shrink-0 sm:w-auto sm:min-w-[168px]',
            )}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Locking In...</span>
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>Lock In Movie</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}

export default MovieSearchInput;
