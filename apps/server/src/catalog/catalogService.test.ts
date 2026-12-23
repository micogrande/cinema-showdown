import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeAll } from 'vitest';
import {
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
  type ActorDifficulty,
  type CatalogData,
  type MovieSummary,
} from '@cinema-showdown/shared';
import {
  CatalogService,
  createCatalogService,
  createCatalogServiceFromData,
  type ICatalogService,
} from './catalogService.js';

const EXPECTED_SUMMARY_KEYS = ['id', 'title', 'year', 'posterUrl'];

function assertStrictMovieSummary(movie: MovieSummary): void {
  expect(Object.keys(movie)).toEqual(EXPECTED_SUMMARY_KEYS);
  const record = movie as unknown as Record<string, unknown>;
  expect('rating' in record).toBe(false);
  expect('cast' in record).toBe(false);
  expect('letterboxdUrl' in record).toBe(false);
  expect('popularityRank' in record).toBe(false);
  expect('genres' in record).toBe(false);
  expect('directors' in record).toBe(false);
  expect('runtime' in record).toBe(false);
  expect('slug' in record).toBe(false);
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe('CatalogService (real data/catalog.json)', () => {
  let catalog: ICatalogService;

  beforeAll(() => {
    catalog = createCatalogService();
  });

  describe('loading and metadata', () => {
    it('loads the real catalog with expected counts and tier distribution', () => {
      expect(catalog).toBeInstanceOf(CatalogService);

      const meta = catalog.getMetadata();
      expect(meta.movieCount).toBe(12601);
      expect(meta.actorCount).toBe(600);
      expect(meta.tierCounts).toEqual({
        easy: 200,
        medium: 200,
        hard: 200,
      });
      expect(meta.minRating).toBeGreaterThan(0);
      expect(meta.maxRating).toBeLessThanOrEqual(5);
      expect(meta.decades.length).toBeGreaterThan(0);
      expect(meta.genres.length).toBeGreaterThan(0);
    });

    it('resolves explicit catalogPath and CATALOG_PATH environment variable', () => {
      const explicitPath = resolve(
        fileURLToPath(new URL('../../../../data/catalog.json', import.meta.url)),
      );
      const fromArg = createCatalogService(explicitPath);
      expect(fromArg.getMetadata().movieCount).toBe(12601);

      const prevEnv = process.env.CATALOG_PATH;
      try {
        process.env.CATALOG_PATH = explicitPath;
        const fromEnv = createCatalogService();
        expect(fromEnv.getMetadata().actorCount).toBe(600);
      } finally {
        if (prevEnv === undefined) {
          delete process.env.CATALOG_PATH;
        } else {
          process.env.CATALOG_PATH = prevEnv;
        }
      }
    });

    it('throws when given a non-existent explicit catalog path', () => {
      expect(() =>
        createCatalogService('/nonexistent/path/to/catalog.json'),
      ).toThrow();
    });

    it('looks up movies and actors by ID', () => {
      const parasite = catalog.getMovieById('m-parasite-2019');
      expect(parasite).toBeDefined();
      expect(parasite?.title).toBe('Parasite');
      expect(parasite?.year).toBe(2019);

      const deNiro = catalog.getActorById('a-robert-de-niro');
      expect(deNiro).toBeDefined();
      expect(deNiro?.name).toBe('Robert De Niro');

      expect(catalog.getMovieById('m-does-not-exist')).toBeUndefined();
      expect(catalog.getActorById('a-does-not-exist')).toBeUndefined();
    });
  });

  describe('searchMovies autocomplete', () => {
    it('ranks iconic exact and article-stripped titles at #1', () => {
      const parasite = catalog.searchMovies('parasite');
      expect(parasite[0]?.title).toBe('Parasite');
      expect(parasite[0]?.year).toBe(2019);

      const godfather = catalog.searchMovies('godfather');
      expect(godfather[0]?.title).toBe('The Godfather');
      expect(godfather[0]?.year).toBe(1972);
      expect(godfather.slice(0, 3).map((m) => m.title)).toContain(
        'The Godfather Part II',
      );

      const fightClub = catalog.searchMovies('fight club');
      expect(fightClub[0]?.title).toBe('Fight Club');
      expect(fightClub[0]?.year).toBe(1999);

      const up = catalog.searchMovies('up');
      expect(up[0]?.title).toBe('Up');
      expect(up[0]?.year).toBe(2009);
    });

    it('normalizes diacritics, punctuation, apostrophes, and compound hyphenation', () => {
      const amelie = catalog.searchMovies('amelie');
      expect(amelie[0]?.title).toBe('Amélie');
      expect(amelie[0]?.year).toBe(2001);

      const se7en = catalog.searchMovies('se7en');
      expect(se7en[0]?.title).toBe('Se7en');
      expect(se7en[0]?.year).toBe(1995);

      const spidermanNoHyphen = catalog.searchMovies('spiderman');
      const spidermanHyphen = catalog.searchMovies('spider-man');
      expect(spidermanNoHyphen[0]?.title).toBe('Spider-Man');
      expect(spidermanHyphen[0]?.title).toBe('Spider-Man');
      expect(spidermanNoHyphen.some((m) => m.title.includes('Spider-Verse'))).toBe(
        true,
      );
      expect(spidermanHyphen.some((m) => m.title.includes('Spider-Verse'))).toBe(
        true,
      );

      const dontLookUp = catalog.searchMovies('dont look up');
      expect(dontLookUp[0]?.title).toBe("Don't Look Up");

      const wallE = catalog.searchMovies('walle');
      expect(wallE[0]?.title).toBe('WALL·E');
    });

    it('supports optional year tokens without breaking numeric movie titles', () => {
      const dune2024 = catalog.searchMovies('dune 2024');
      expect(dune2024[0]?.title).toBe('Dune: Part Two');
      expect(dune2024[0]?.year).toBe(2024);

      const dune1984 = catalog.searchMovies('dune 1984');
      expect(dune1984[0]?.title).toBe('Dune');
      expect(dune1984[0]?.year).toBe(1984);

      const godfather1972 = catalog.searchMovies('godfather 1972');
      expect(godfather1972[0]?.title).toBe('The Godfather');
      expect(godfather1972[0]?.year).toBe(1972);

      const bladeRunner2049 = catalog.searchMovies('blade runner 2049');
      expect(bladeRunner2049[0]?.title).toBe('Blade Runner 2049');
      expect(bladeRunner2049[0]?.year).toBe(2017);

      const movie1917 = catalog.searchMovies('1917');
      expect(movie1917[0]?.title).toBe('1917');
      expect(movie1917[0]?.year).toBe(2019);
    });

    it('returns empty results for empty, whitespace, or punctuation-only queries', () => {
      expect(catalog.searchMovies('')).toEqual([]);
      expect(catalog.searchMovies('    \t\n  ')).toEqual([]);
      expect(catalog.searchMovies('---!!!...')).toEqual([]);
    });

    it('clamps search result limits safely', () => {
      const defaultResults = catalog.searchMovies('the');
      expect(defaultResults.length).toBe(DEFAULT_SEARCH_LIMIT);

      const customResults = catalog.searchMovies('the', 5);
      expect(customResults.length).toBe(5);

      const minClamped = catalog.searchMovies('the', 0);
      expect(minClamped.length).toBe(1);

      const negativeClamped = catalog.searchMovies('the', -10);
      expect(negativeClamped.length).toBe(1);

      const maxClamped = catalog.searchMovies('the', 500);
      expect(maxClamped.length).toBe(MAX_SEARCH_LIMIT);
    });

    it('strictly enforces the anti-leak invariant on every search result', () => {
      const queries = [
        'parasite',
        'godfather',
        'amelie',
        'up',
        'dune 2024',
        'fight club',
        'spiderman',
      ];

      for (const query of queries) {
        const results = catalog.searchMovies(query, 15);
        expect(results.length).toBeGreaterThan(0);
        for (const item of results) {
          assertStrictMovieSummary(item);
        }
      }
    });

    it('executes queries across all 12,618 movies well under 50ms', () => {
      const queries = [
        'parasite',
        'godfather',
        'amelie',
        'up',
        'dune 2024',
        'fight club',
        'a',
        'spiderman',
      ];

      // Warm up JIT once before measuring.
      catalog.searchMovies('inception');

      for (const query of queries) {
        const start = performance.now();
        const results = catalog.searchMovies(query, 15);
        const elapsedMs = performance.now() - start;

        expect(results.length).toBeGreaterThan(0);
        expect(elapsedMs).toBeLessThan(50);
      }
    });
  });

  describe('isActorInMovie', () => {
    it('returns true for verified cast appearances and false otherwise', () => {
      expect(
        catalog.isActorInMovie('a-robert-de-niro', 'm-the-godfather-part-ii'),
      ).toBe(true);
      expect(catalog.isActorInMovie('a-robert-de-niro', 'm-taxi-driver')).toBe(
        true,
      );
      expect(
        catalog.isActorInMovie('a-samuel-l-jackson', 'm-pulp-fiction'),
      ).toBe(true);
      expect(
        catalog.isActorInMovie('a-samuel-l-jackson', 'm-do-the-right-thing'),
      ).toBe(true);

      // Negative cases
      expect(catalog.isActorInMovie('a-robert-de-niro', 'm-parasite-2019')).toBe(
        false,
      );
      expect(catalog.isActorInMovie('a-samuel-l-jackson', 'm-amelie')).toBe(
        false,
      );
      expect(catalog.isActorInMovie('a-unknown-actor', 'm-parasite-2019')).toBe(
        false,
      );
      expect(catalog.isActorInMovie('a-robert-de-niro', 'm-unknown-movie')).toBe(
        false,
      );
    });
  });

  describe('pickRandomActor', () => {
    it('respects difficulty tiers and guarantees zero repeats over 20 consecutive picks', () => {
      const tiers: readonly ActorDifficulty[] = ['easy', 'medium', 'hard'];

      for (const tier of tiers) {
        const rng = createSeededRng(42);
        const excluded = new Set<string>();

        for (let i = 0; i < 20; i += 1) {
          const picked = catalog.pickRandomActor(tier, excluded, rng);
          expect(picked.difficulty).toBe(tier);
          expect(excluded.has(picked.id)).toBe(false);
          excluded.add(picked.id);
        }

        expect(excluded.size).toBe(20);
      }
    });

    it('supports mixed difficulty with zero repeats over 20 consecutive picks', () => {
      const rng = createSeededRng(1337);
      const excluded = new Set<string>();
      const seenDifficulties = new Set<ActorDifficulty>();

      for (let i = 0; i < 20; i += 1) {
        const picked = catalog.pickRandomActor('mixed', excluded, rng);
        expect(excluded.has(picked.id)).toBe(false);
        excluded.add(picked.id);
        seenDifficulties.add(picked.difficulty);
      }

      expect(excluded.size).toBe(20);
      expect(seenDifficulties.size).toBeGreaterThan(1);
    });

    it('falls back gracefully when a tier or the entire catalog is exhausted', () => {
      const rng = createSeededRng(7);
      const allEasyIds = new Set<string>();
      for (let i = 0; i < 200; i += 1) {
        const actor = catalog.pickRandomActor('easy', allEasyIds, rng);
        expect(actor.difficulty).toBe('easy');
        allEasyIds.add(actor.id);
      }

      // 201st pick from 'easy' falls back to unused actors from medium/hard.
      const fallbackOtherTier = catalog.pickRandomActor('easy', allEasyIds, rng);
      expect(allEasyIds.has(fallbackOtherTier.id)).toBe(false);
      expect(fallbackOtherTier.difficulty).not.toBe('easy');

      // Exhaust all 600 actors, then verify pick falls back to the requested tier pool.
      const allActorIds = new Set<string>(allEasyIds);
      for (let i = 0; i < 400; i += 1) {
        const actor = catalog.pickRandomActor('mixed', allActorIds, rng);
        allActorIds.add(actor.id);
      }
      expect(allActorIds.size).toBe(600);

      const recycledEasy = catalog.pickRandomActor('easy', allActorIds, rng);
      expect(recycledEasy.difficulty).toBe('easy');
    });

    it('throws only when the catalog contains zero actors', () => {
      const emptyData: CatalogData = {
        metadata: {
          source: 'test',
          generatedAt: '2026-01-01T00:00:00Z',
          movieCount: 0,
          actorCount: 0,
          tierCounts: { easy: 0, medium: 0, hard: 0 },
          decades: [],
          genres: [],
          minRating: 0,
          maxRating: 0,
        },
        movies: [],
        actors: [],
      };
      const emptyCatalog = createCatalogServiceFromData(emptyData);
      expect(() =>
        emptyCatalog.pickRandomActor('mixed', new Set<string>()),
      ).toThrow();
    });
  });

  describe('getOptimalMovies', () => {
    it('matches actor.highestRating and actor.lowestRating for real actors', () => {
      const actorIds = ['a-robert-de-niro', 'a-samuel-l-jackson'];

      for (const actorId of actorIds) {
        const actor = catalog.getActorById(actorId);
        expect(actor).toBeDefined();

        const highest = catalog.getOptimalMovies(actorId, 'highest');
        expect(highest.allOptimalMovies.length).toBeGreaterThan(0);
        expect(highest.bestPossibleMovie).toEqual(highest.allOptimalMovies[0]);
        expect(highest.bestPossibleMovie.rating).toBe(actor!.highestRating);
        expect(highest.optimalMovieIds.size).toBe(highest.allOptimalMovies.length);
        for (const movie of highest.allOptimalMovies) {
          expect(movie.rating).toBe(actor!.highestRating);
          expect(highest.optimalMovieIds.has(movie.id)).toBe(true);
          expect(catalog.isActorInMovie(actorId, movie.id)).toBe(true);
        }

        const lowest = catalog.getOptimalMovies(actorId, 'lowest');
        expect(lowest.allOptimalMovies.length).toBeGreaterThan(0);
        expect(lowest.bestPossibleMovie).toEqual(lowest.allOptimalMovies[0]);
        expect(lowest.bestPossibleMovie.rating).toBe(actor!.lowestRating);
        expect(lowest.optimalMovieIds.size).toBe(lowest.allOptimalMovies.length);
        for (const movie of lowest.allOptimalMovies) {
          expect(movie.rating).toBe(actor!.lowestRating);
          expect(lowest.optimalMovieIds.has(movie.id)).toBe(true);
          expect(catalog.isActorInMovie(actorId, movie.id)).toBe(true);
        }
      }
    });

    it('sorts tied optimal movies by popularityRank ascending so bestPossibleMovie is most recognizable', () => {
      // Brad Pitt has a tie for highestRating (Se7en vs Inglourious Basterds).
      const brad = catalog.getActorById('a-brad-pitt');
      expect(brad).toBeDefined();
      expect(brad!.bestHighestMovieIds.length).toBeGreaterThan(1);

      const bradHighest = catalog.getOptimalMovies('a-brad-pitt', 'highest');
      expect(bradHighest.allOptimalMovies.length).toBe(
        brad!.bestHighestMovieIds.length,
      );
      for (let i = 1; i < bradHighest.allOptimalMovies.length; i += 1) {
        const prev = catalog.getMovieById(bradHighest.allOptimalMovies[i - 1]!.id)!;
        const curr = catalog.getMovieById(bradHighest.allOptimalMovies[i]!.id)!;
        expect(prev.popularityRank).toBeLessThanOrEqual(curr.popularityRank);
        expect(curr.rating).toBe(brad!.highestRating);
      }

      // Natalie Portman has a tie for lowestRating.
      const natalie = catalog.getActorById('a-natalie-portman');
      expect(natalie).toBeDefined();
      expect(natalie!.bestLowestMovieIds.length).toBeGreaterThan(1);

      const natalieLowest = catalog.getOptimalMovies('a-natalie-portman', 'lowest');
      expect(natalieLowest.allOptimalMovies.length).toBe(
        natalie!.bestLowestMovieIds.length,
      );
      for (let i = 1; i < natalieLowest.allOptimalMovies.length; i += 1) {
        const prev = catalog.getMovieById(
          natalieLowest.allOptimalMovies[i - 1]!.id,
        )!;
        const curr = catalog.getMovieById(natalieLowest.allOptimalMovies[i]!.id)!;
        expect(prev.popularityRank).toBeLessThanOrEqual(curr.popularityRank);
        expect(curr.rating).toBe(natalie!.lowestRating);
      }
    });

    it('throws for an unknown actor ID', () => {
      expect(() =>
        catalog.getOptimalMovies('a-nonexistent-actor', 'highest'),
      ).toThrow();
    });
  });
});
