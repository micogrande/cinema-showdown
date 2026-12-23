import { useCallback, useEffect, useRef, useState } from 'react';
import type { MovieSummary } from '@cinema-showdown/shared';
import { useGame } from '../state/gameStore';

export interface UseMovieSearchResult {
  query: string;
  setQuery: (q: string) => void;
  results: MovieSummary[];
  isLoading: boolean;
  error: string | null;
  clear: () => void;
}

const DEFAULT_DEBOUNCE_MS = 150;

/**
 * Debounced movie autocomplete search hook backed by `useGame().searchMovies`.
 * Automatically cancels stale out-of-order responses and clears results when
 * input is empty or searching is disabled.
 */
export function useMovieSearch(options?: {
  debounceMs?: number;
  limit?: number;
  enabled?: boolean;
}): UseMovieSearchResult {
  const debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const limit = options?.limit;
  const enabled = options?.enabled ?? true;

  const { searchMovies } = useGame();

  const [query, setQueryState] = useState<string>('');
  const [results, setResults] = useState<MovieSummary[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const requestIdRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setQuery = useCallback((nextQuery: string) => {
    setQueryState(nextQuery);
    if (nextQuery.trim().length === 0) {
      requestIdRef.current += 1;
      setResults([]);
      setIsLoading(false);
      setError(null);
    }
  }, []);

  const clear = useCallback(() => {
    requestIdRef.current += 1;
    setQueryState('');
    setResults([]);
    setIsLoading(false);
    setError(null);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();

    if (!enabled || trimmed.length === 0) {
      requestIdRef.current += 1;
      setResults([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);

    const timerId = window.setTimeout(() => {
      void searchMovies(trimmed, limit)
        .then((movies) => {
          if (!mountedRef.current || requestIdRef.current !== requestId) {
            return;
          }
          setResults(movies);
          setIsLoading(false);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || requestIdRef.current !== requestId) {
            return;
          }
          setResults([]);
          setIsLoading(false);
          setError(
            err instanceof Error && err.message.length > 0
              ? err.message
              : 'Failed to search movies.',
          );
        });
    }, Math.max(0, debounceMs));

    return () => {
      window.clearTimeout(timerId);
    };
  }, [query, enabled, debounceMs, limit, searchMovies]);

  return {
    query,
    setQuery,
    results,
    isLoading,
    error,
    clear,
  };
}
