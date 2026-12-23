import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clampSearchLimit,
  toMovieRevealed,
  toMovieSummary,
  validateSearchQuery,
  type ActorDifficulty,
  type CatalogActor,
  type CatalogData,
  type CatalogMetadata,
  type CatalogMovie,
  type ChallengeType,
  type Difficulty,
  type MovieRevealed,
  type MovieSummary,
} from '@cinema-showdown/shared';

export interface OptimalMoviesResult {
  bestPossibleMovie: MovieRevealed;
  allOptimalMovies: MovieRevealed[];
  optimalMovieIds: ReadonlySet<string>;
}

export interface ICatalogService {
  getMetadata(): CatalogMetadata;
  getMovieById(id: string): CatalogMovie | undefined;
  getActorById(id: string): CatalogActor | undefined;
  searchMovies(rawQuery: string, rawLimit?: number): MovieSummary[];
  isActorInMovie(actorId: string, movieId: string): boolean;
  pickRandomActor(
    difficulty: Difficulty,
    excludeActorIds: ReadonlySet<string>,
    rng?: () => number,
  ): CatalogActor;
  getOptimalMovies(actorId: string, challenge: ChallengeType): OptimalMoviesResult;
}

interface IndexedMovie {
  readonly movie: CatalogMovie;
  readonly norm: string;
  readonly normNoArticle: string;
  readonly compact: string;
  readonly compactNoArticle: string;
  readonly words: readonly string[];
  readonly year: number;
  readonly popularityRank: number;
}

interface NormalizedQueryPart {
  readonly norm: string;
  readonly compact: string;
  readonly words: readonly string[];
  readonly wordsByLengthDesc: readonly string[];
}

interface ParsedSearchQuery extends NormalizedQueryPart {
  readonly yearToken: number | null;
  readonly titleWithoutYear: NormalizedQueryPart | null;
}

interface ScoredMatch {
  readonly tier: number;
  readonly entry: IndexedMovie;
}

const COMBINING_DIACRITICS_RE = /[\u0300-\u036f]/g;
const APOSTROPHE_RE = /['’`ʼ]/g;
const NON_ALNUM_RE = /[^\p{L}\p{N}]+/gu;
const LEADING_ARTICLE_RE = /^(?:the|a|an) (.+)$/;
const YEAR_TOKEN_RE = /^(?:19\d{2}|20\d{2})$/;

const SPECIAL_LATIN_MAP: Readonly<Record<string, string>> = {
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ł: 'l',
  ß: 'ss',
  đ: 'd',
  ð: 'd',
  þ: 'th',
};

const SPECIAL_LATIN_RE = /[æœøłßđðþ]/g;

// Score tiers (lower is better; tie-broken strictly by popularityRank ascending).
const TIER_EXACT = 10;
const TIER_EXACT_COMPACT = 11;
const TIER_EXACT_NO_ARTICLE = 20;
const TIER_EXACT_COMPACT_NO_ARTICLE = 21;
const TIER_STARTS_WITH = 30;
const TIER_STARTS_WITH_COMPACT = 31;
const TIER_ALL_TOKENS_PREFIX = 40;
const TIER_MIXED_TOKENS = 45;
const TIER_SUBSTRING = 50;
const TIER_YEAR_ONLY = 60;
const YEAR_MATCH_SPLIT_OFFSET = 2;
const YEAR_MISMATCH_SPLIT_OFFSET = 100;

function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(COMBINING_DIACRITICS_RE, '')
    .toLowerCase()
    .replace(SPECIAL_LATIN_RE, (ch) => SPECIAL_LATIN_MAP[ch] ?? ch)
    .replace(APOSTROPHE_RE, '')
    .replace(NON_ALNUM_RE, ' ')
    .trim();
}

function stripLeadingArticle(normalized: string): string {
  const match = LEADING_ARTICLE_RE.exec(normalized);
  return match?.[1] ?? normalized;
}

function buildQueryPart(words: readonly string[]): NormalizedQueryPart {
  const norm = words.join(' ');
  const compact = words.join('');
  const wordsByLengthDesc =
    words.length <= 1 ? words : [...words].sort((a, b) => b.length - a.length);
  return { norm, compact, words, wordsByLengthDesc };
}

function parseSearchQuery(sanitized: string): ParsedSearchQuery | null {
  const norm = normalizeText(sanitized);
  if (norm.length === 0) {
    return null;
  }

  const words = norm.split(' ');
  const base = buildQueryPart(words);

  let yearIdx = -1;
  for (let i = words.length - 1; i >= 0; i -= 1) {
    if (YEAR_TOKEN_RE.test(words[i]!)) {
      yearIdx = i;
      break;
    }
  }

  if (yearIdx === -1) {
    return {
      ...base,
      yearToken: null,
      titleWithoutYear: null,
    };
  }

  const yearToken = Number.parseInt(words[yearIdx]!, 10);
  if (words.length === 1) {
    return {
      ...base,
      yearToken,
      titleWithoutYear: null,
    };
  }

  const titleWords = words.filter((_, idx) => idx !== yearIdx);
  return {
    ...base,
    yearToken,
    titleWithoutYear: buildQueryPart(titleWords),
  };
}

/**
 * Checks whether every query token prefix-matches a distinct title word.
 * Query tokens are pre-sorted longest-first, which makes greedy matching exact
 * for prefix constraints without backtracking.
 */
function allTokensPrefixMatchWords(
  qWordsDesc: readonly string[],
  titleWords: readonly string[],
): boolean {
  const qLen = qWordsDesc.length;
  const tLen = titleWords.length;
  if (qLen === 0 || qLen > tLen) {
    return false;
  }

  if (qLen === 1) {
    const token = qWordsDesc[0]!;
    for (let i = 0; i < tLen; i += 1) {
      if (titleWords[i]!.startsWith(token)) {
        return true;
      }
    }
    return false;
  }

  if (tLen <= 31) {
    let usedMask = 0;
    for (let q = 0; q < qLen; q += 1) {
      const token = qWordsDesc[q]!;
      let matched = false;
      for (let w = 0; w < tLen; w += 1) {
        const bit = 1 << w;
        if ((usedMask & bit) === 0 && titleWords[w]!.startsWith(token)) {
          usedMask |= bit;
          matched = true;
          break;
        }
      }
      if (!matched) {
        return false;
      }
    }
    return true;
  }

  const used = new Array<boolean>(tLen).fill(false);
  for (let q = 0; q < qLen; q += 1) {
    const token = qWordsDesc[q]!;
    let matched = false;
    for (let w = 0; w < tLen; w += 1) {
      if (!used[w] && titleWords[w]!.startsWith(token)) {
        used[w] = true;
        matched = true;
        break;
      }
    }
    if (!matched) {
      return false;
    }
  }
  return true;
}

/**
 * Fallback for multi-word queries mixing a de-hyphenated compound token (e.g.
 * "spiderman") with standard title words (e.g. "verse").
 */
function allTokensMixedCompactMatch(
  qWordsDesc: readonly string[],
  titleWords: readonly string[],
  titleCompact: string,
): boolean {
  const qLen = qWordsDesc.length;
  const tLen = titleWords.length;
  let usedMask = 0;
  let usedOverflow: boolean[] | null = null;

  for (let q = 0; q < qLen; q += 1) {
    const token = qWordsDesc[q]!;
    let matched = false;

    if (tLen <= 31) {
      for (let w = 0; w < tLen; w += 1) {
        const bit = 1 << w;
        if ((usedMask & bit) === 0 && titleWords[w]!.startsWith(token)) {
          usedMask |= bit;
          matched = true;
          break;
        }
      }
    } else {
      usedOverflow ??= new Array<boolean>(tLen).fill(false);
      for (let w = 0; w < tLen; w += 1) {
        if (!usedOverflow[w] && titleWords[w]!.startsWith(token)) {
          usedOverflow[w] = true;
          matched = true;
          break;
        }
      }
    }

    if (!matched) {
      if (token.length >= 4 && titleCompact.includes(token)) {
        matched = true;
      } else {
        return false;
      }
    }
  }

  return true;
}

function matchesCompactStartsWith(entry: IndexedMovie, compactQuery: string): boolean {
  const len = compactQuery.length;
  if (len >= 3) {
    return (
      entry.compact.startsWith(compactQuery) ||
      entry.compactNoArticle.startsWith(compactQuery)
    );
  }
  // Allow 2-char compact starts-with only for initialisms like "E.T." -> ["e", "t", ...]
  if (
    len === 2 &&
    entry.words.length >= 2 &&
    entry.words[0]!.length === 1 &&
    entry.words[1]!.length === 1
  ) {
    return entry.compact.startsWith(compactQuery);
  }
  return false;
}

function scoreTitleMatch(
  entry: IndexedMovie,
  q: NormalizedQueryPart,
  maxTier: number,
): number | null {
  if (maxTier < TIER_EXACT) {
    return null;
  }

  // Every match tier requires each query token to appear in entry.compact.
  // Checking the longest (most selective) token first rejects >99% of movies in one scan.
  if (!entry.compact.includes(q.wordsByLengthDesc[0]!)) {
    return null;
  }

  if (entry.norm === q.norm) {
    return TIER_EXACT;
  }

  if (maxTier >= TIER_EXACT_COMPACT && entry.compact === q.compact) {
    return TIER_EXACT_COMPACT;
  }

  if (maxTier < TIER_EXACT_NO_ARTICLE) {
    return null;
  }

  if (entry.normNoArticle === q.norm) {
    return TIER_EXACT_NO_ARTICLE;
  }

  if (
    maxTier >= TIER_EXACT_COMPACT_NO_ARTICLE &&
    entry.compactNoArticle === q.compact
  ) {
    return TIER_EXACT_COMPACT_NO_ARTICLE;
  }

  if (maxTier < TIER_STARTS_WITH) {
    return null;
  }

  if (entry.norm.startsWith(q.norm) || entry.normNoArticle.startsWith(q.norm)) {
    return TIER_STARTS_WITH;
  }

  if (maxTier >= TIER_STARTS_WITH_COMPACT && matchesCompactStartsWith(entry, q.compact)) {
    return TIER_STARTS_WITH_COMPACT;
  }

  if (maxTier < TIER_ALL_TOKENS_PREFIX) {
    return null;
  }

  if (allTokensPrefixMatchWords(q.wordsByLengthDesc, entry.words)) {
    return TIER_ALL_TOKENS_PREFIX;
  }

  if (
    maxTier >= TIER_MIXED_TOKENS &&
    q.wordsByLengthDesc.length >= 2 &&
    allTokensMixedCompactMatch(q.wordsByLengthDesc, entry.words, entry.compact)
  ) {
    return TIER_MIXED_TOKENS;
  }

  if (maxTier < TIER_SUBSTRING) {
    return null;
  }

  if (
    entry.norm.includes(q.norm) ||
    (q.compact.length >= 3 && entry.compact.includes(q.compact))
  ) {
    return TIER_SUBSTRING;
  }

  return null;
}

function scoreMovieEntry(
  entry: IndexedMovie,
  query: ParsedSearchQuery,
  maxTier: number,
): number | null {
  if (maxTier < TIER_EXACT) {
    return null;
  }

  if (query.yearToken === null) {
    return scoreTitleMatch(entry, query, maxTier);
  }

  if (query.titleWithoutYear === null) {
    const titleScore = scoreTitleMatch(entry, query, maxTier);
    if (titleScore !== null) {
      return titleScore;
    }
    if (maxTier >= TIER_YEAR_ONLY && entry.year === query.yearToken) {
      return TIER_YEAR_ONLY;
    }
    return null;
  }

  // Query has both title terms and a 4-digit year token (e.g. "dune 2024" or "blade runner 2049").
  let bestTier = scoreTitleMatch(entry, query, maxTier);
  const splitMaxTier = bestTier !== null ? Math.min(maxTier, bestTier - 1) : maxTier;

  if (entry.year === query.yearToken) {
    const splitBase = scoreTitleMatch(
      entry,
      query.titleWithoutYear,
      splitMaxTier - YEAR_MATCH_SPLIT_OFFSET,
    );
    if (splitBase !== null) {
      const splitTier = splitBase + YEAR_MATCH_SPLIT_OFFSET;
      if (bestTier === null || splitTier < bestTier) {
        bestTier = splitTier;
      }
    }
  } else if (splitMaxTier >= TIER_EXACT + YEAR_MISMATCH_SPLIT_OFFSET) {
    const splitBase = scoreTitleMatch(
      entry,
      query.titleWithoutYear,
      splitMaxTier - YEAR_MISMATCH_SPLIT_OFFSET,
    );
    if (splitBase !== null) {
      const splitTier = splitBase + YEAR_MISMATCH_SPLIT_OFFSET;
      if (bestTier === null || splitTier < bestTier) {
        bestTier = splitTier;
      }
    }
  }

  return bestTier;
}

function compareMoviesByPopularity(a: CatalogMovie, b: CatalogMovie): number {
  if (a.popularityRank !== b.popularityRank) {
    return a.popularityRank - b.popularityRank;
  }
  const titleCmp = a.title.localeCompare(b.title);
  if (titleCmp !== 0) {
    return titleCmp;
  }
  if (a.year !== b.year) {
    return b.year - a.year;
  }
  return a.id.localeCompare(b.id);
}

function buildIndexedMovie(movie: CatalogMovie): IndexedMovie {
  const norm = normalizeText(movie.title);
  const normNoArticle = stripLeadingArticle(norm);
  const compact = norm.replace(/ /g, '');
  const compactNoArticle = normNoArticle.replace(/ /g, '');
  const words = norm.length > 0 ? norm.split(' ') : [];

  return {
    movie,
    norm,
    normNoArticle,
    compact,
    compactNoArticle,
    words,
    year: movie.year,
    popularityRank: movie.popularityRank,
  };
}

function resolveCatalogPath(catalogPath?: string): string {
  const explicitArg = catalogPath?.trim();
  if (explicitArg && explicitArg.length > 0) {
    return resolve(explicitArg);
  }

  const envPath = process.env.CATALOG_PATH?.trim();
  if (envPath && envPath.length > 0) {
    return resolve(envPath);
  }

  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(currentDir, '../../../../data/catalog.json'),
    resolve(process.cwd(), 'data/catalog.json'),
    resolve(process.cwd(), '../../data/catalog.json'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Unable to locate catalog.json. Checked: ${candidates.join(', ')}`,
  );
}

function isCatalogData(value: unknown): value is CatalogData {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.metadata === 'object' &&
    record.metadata !== null &&
    Array.isArray(record.movies) &&
    Array.isArray(record.actors)
  );
}

export class CatalogService implements ICatalogService {
  private readonly metadata: CatalogMetadata;
  private readonly movieById: Map<string, CatalogMovie>;
  private readonly actorById: Map<string, CatalogActor>;
  private readonly actorMovieIndex: Map<string, ReadonlySet<string>>;
  private readonly allActors: readonly CatalogActor[];
  private readonly actorsByDifficulty: Readonly<Record<ActorDifficulty, readonly CatalogActor[]>>;
  private readonly indexedMovies: readonly IndexedMovie[];

  constructor(data: CatalogData) {
    this.metadata = {
      ...data.metadata,
      tierCounts: { ...data.metadata.tierCounts },
      decades: [...data.metadata.decades],
      genres: [...data.metadata.genres],
    };

    this.movieById = new Map<string, CatalogMovie>();
    for (const movie of data.movies) {
      this.movieById.set(movie.id, movie);
    }

    // Pre-sort once by popularityRank ascending so scans naturally visit
    // higher-recognition titles first within every scoring tier.
    const sortedMovies = [...data.movies].sort(compareMoviesByPopularity);
    this.indexedMovies = sortedMovies.map(buildIndexedMovie);

    this.actorById = new Map<string, CatalogActor>();
    this.actorMovieIndex = new Map<string, ReadonlySet<string>>();

    const easy: CatalogActor[] = [];
    const medium: CatalogActor[] = [];
    const hard: CatalogActor[] = [];

    for (const actor of data.actors) {
      this.actorById.set(actor.id, actor);
      this.actorMovieIndex.set(actor.id, new Set<string>(actor.eligibleMovieIds));

      switch (actor.difficulty) {
        case 'easy':
          easy.push(actor);
          break;
        case 'medium':
          medium.push(actor);
          break;
        case 'hard':
          hard.push(actor);
          break;
      }
    }

    this.allActors = [...data.actors];
    this.actorsByDifficulty = { easy, medium, hard };
  }

  getMetadata(): CatalogMetadata {
    return {
      ...this.metadata,
      tierCounts: { ...this.metadata.tierCounts },
      decades: [...this.metadata.decades],
      genres: [...this.metadata.genres],
    };
  }

  getMovieById(id: string): CatalogMovie | undefined {
    return this.movieById.get(id);
  }

  getActorById(id: string): CatalogActor | undefined {
    return this.actorById.get(id);
  }

  searchMovies(rawQuery: string, rawLimit?: number): MovieSummary[] {
    const sanitized = validateSearchQuery(rawQuery);
    if (sanitized.length === 0) {
      return [];
    }

    const parsed = parseSearchQuery(sanitized);
    if (parsed === null) {
      return [];
    }

    const limit = clampSearchLimit(rawLimit);
    const topMatches: ScoredMatch[] = [];
    let maxTier = Number.POSITIVE_INFINITY;

    const movies = this.indexedMovies;
    for (let i = 0; i < movies.length; i += 1) {
      const entry = movies[i]!;
      const tier = scoreMovieEntry(entry, parsed, maxTier);
      if (tier === null || tier > maxTier) {
        continue;
      }

      // Insert after all existing entries with <= tier to preserve popularityRank order.
      let insertAt = topMatches.length;
      while (insertAt > 0 && topMatches[insertAt - 1]!.tier > tier) {
        insertAt -= 1;
      }
      topMatches.splice(insertAt, 0, { tier, entry });

      if (topMatches.length > limit) {
        topMatches.pop();
      }

      if (topMatches.length === limit) {
        const worstTier = topMatches[limit - 1]!.tier;
        maxTier = worstTier - 1;
        if (maxTier < TIER_EXACT) {
          break;
        }
      }
    }

    // Security invariant: strictly project every result via toMovieSummary.
    return topMatches.map(({ entry }) => toMovieSummary(entry.movie));
  }

  isActorInMovie(actorId: string, movieId: string): boolean {
    const eligible = this.actorMovieIndex.get(actorId);
    return eligible !== undefined && eligible.has(movieId);
  }

  pickRandomActor(
    difficulty: Difficulty,
    excludeActorIds: ReadonlySet<string>,
    rng: () => number = Math.random,
  ): CatalogActor {
    if (this.allActors.length === 0) {
      throw new Error('Cannot pick an actor from an empty catalog.');
    }

    const tierPool =
      difficulty === 'mixed'
        ? this.allActors
        : this.actorsByDifficulty[difficulty];

    const availableInTier = tierPool.filter(
      (actor) => !excludeActorIds.has(actor.id),
    );

    let pool: readonly CatalogActor[];
    if (availableInTier.length > 0) {
      pool = availableInTier;
    } else {
      const availableAll = this.allActors.filter(
        (actor) => !excludeActorIds.has(actor.id),
      );
      if (availableAll.length > 0) {
        pool = availableAll;
      } else if (tierPool.length > 0) {
        pool = tierPool;
      } else {
        pool = this.allActors;
      }
    }

    const raw = rng();
    const clamped = Number.isFinite(raw)
      ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON)
      : 0;
    const index = Math.floor(clamped * pool.length);
    return pool[index]!;
  }

  getOptimalMovies(actorId: string, challenge: ChallengeType): OptimalMoviesResult {
    const actor = this.actorById.get(actorId);
    if (!actor) {
      throw new Error(`Unknown actor ID: "${actorId}".`);
    }

    const rawOptimalIds =
      challenge === 'highest'
        ? actor.bestHighestMovieIds
        : actor.bestLowestMovieIds;

    const seenIds = new Set<string>();
    const resolvedMovies: CatalogMovie[] = [];

    for (const movieId of rawOptimalIds) {
      if (seenIds.has(movieId)) {
        continue;
      }
      const movie = this.movieById.get(movieId);
      if (movie) {
        seenIds.add(movieId);
        resolvedMovies.push(movie);
      }
    }

    // Defensive fallback if synthetic data omitted precomputed optimal IDs.
    if (resolvedMovies.length === 0) {
      let extremeRating =
        challenge === 'highest'
          ? Number.NEGATIVE_INFINITY
          : Number.POSITIVE_INFINITY;
      const eligibleMovies: CatalogMovie[] = [];

      for (const movieId of actor.eligibleMovieIds) {
        if (seenIds.has(movieId)) {
          continue;
        }
        const movie = this.movieById.get(movieId);
        if (!movie) {
          continue;
        }
        seenIds.add(movieId);
        eligibleMovies.push(movie);
        if (
          (challenge === 'highest' && movie.rating > extremeRating) ||
          (challenge === 'lowest' && movie.rating < extremeRating)
        ) {
          extremeRating = movie.rating;
        }
      }

      for (const movie of eligibleMovies) {
        if (movie.rating === extremeRating) {
          resolvedMovies.push(movie);
        }
      }
    }

    if (resolvedMovies.length === 0) {
      throw new Error(
        `No optimal movies resolved for actor "${actorId}" (challenge: "${challenge}").`,
      );
    }

    resolvedMovies.sort(compareMoviesByPopularity);

    const allOptimalMovies = resolvedMovies.map(toMovieRevealed);
    const bestPossibleMovie = allOptimalMovies[0]!;
    const optimalMovieIds: ReadonlySet<string> = new Set<string>(
      resolvedMovies.map((movie) => movie.id),
    );

    return {
      bestPossibleMovie,
      allOptimalMovies,
      optimalMovieIds,
    };
  }
}

export function createCatalogServiceFromData(data: CatalogData): CatalogService {
  return new CatalogService(data);
}

export function createCatalogService(catalogPath?: string): CatalogService {
  const resolvedPath = resolveCatalogPath(catalogPath);
  const rawJson = readFileSync(resolvedPath, 'utf8');
  const parsed: unknown = JSON.parse(rawJson);

  if (!isCatalogData(parsed)) {
    throw new Error(`Invalid catalog format in "${resolvedPath}".`);
  }

  return createCatalogServiceFromData(parsed);
}
