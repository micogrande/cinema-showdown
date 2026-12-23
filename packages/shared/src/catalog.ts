import type {
  ActorDifficulty,
  ActorPublic,
  MovieRevealed,
  MovieSummary,
} from './types.js';

/**
 * Server-only catalog record for a movie in the Letterboxd dataset.
 * NEVER serialize or transmit `CatalogMovie` directly to clients.
 */
export interface CatalogMovie {
  id: string;
  slug: string;
  title: string;
  year: number;
  runtime: number;
  rating: number;
  genres: string[];
  directors: string[];
  posterUrl: string;
  letterboxdUrl: string;
  popularityRank: number;
  cast: string[];
}

/**
 * Server-only catalog record for an actor in the Letterboxd dataset.
 * NEVER serialize or transmit `CatalogActor` directly to clients — it contains
 * full cast eligibility lists and precomputed optimal answers.
 */
export interface CatalogActor {
  id: string;
  name: string;
  photoUrl: string;
  difficulty: ActorDifficulty;
  notableEra: string;
  filmCount: number;
  eligibleMovieIds: string[];
  bestHighestMovieIds: string[];
  bestLowestMovieIds: string[];
  highestRating: number;
  lowestRating: number;
}

/**
 * Metadata emitted by the catalog build pipeline.
 */
export interface CatalogMetadata {
  source: string;
  generatedAt: string;
  movieCount: number;
  actorCount: number;
  tierCounts: Record<ActorDifficulty, number>;
  decades: number[];
  genres: string[];
  minRating: number;
  maxRating: number;
}

/**
 * Root JSON structure of the server-side Letterboxd catalog dataset.
 */
export interface CatalogData {
  metadata: CatalogMetadata;
  movies: CatalogMovie[];
  actors: CatalogActor[];
}

/**
 * Explicitly projects a server-only `CatalogActor` to a leak-safe `ActorPublic`.
 */
export function toActorPublic(actor: CatalogActor): ActorPublic {
  return {
    id: actor.id,
    name: actor.name,
    photoUrl: actor.photoUrl,
    difficulty: actor.difficulty,
    notableEra: actor.notableEra,
    filmCount: actor.filmCount,
  };
}

/**
 * Explicitly projects a server-only `CatalogMovie` to a rating-free `MovieSummary`.
 */
export function toMovieSummary(movie: CatalogMovie): MovieSummary {
  return {
    id: movie.id,
    title: movie.title,
    year: movie.year,
    posterUrl: movie.posterUrl.length > 0 ? movie.posterUrl : null,
  };
}

/**
 * Explicitly projects a server-only `CatalogMovie` to a `MovieRevealed` for
 * post-round reveal payloads only.
 */
export function toMovieRevealed(movie: CatalogMovie): MovieRevealed {
  return {
    id: movie.id,
    title: movie.title,
    year: movie.year,
    posterUrl: movie.posterUrl.length > 0 ? movie.posterUrl : null,
    rating: movie.rating,
    genres: [...movie.genres],
    directors: [...movie.directors],
    runtime: movie.runtime,
    letterboxdUrl: movie.letterboxdUrl,
  };
}
