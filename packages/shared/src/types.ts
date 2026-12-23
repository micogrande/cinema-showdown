/**
 * Public domain types and strict anti-leak DTOs shared between server and client.
 *
 * SECURITY INVARIANT:
 * Types sent to clients during lobby and `round_active` phases (`ActorPublic`,
 * `MovieSummary`, `PublicTurnSubmission`, `ActiveRoundPublic`) MUST NEVER carry
 * Letterboxd ratings, cast/eligibility lists, or optimal-answer flags.
 * Ratings and extended movie metadata exist ONLY on `MovieRevealed`, which is
 * transmitted exclusively inside `RoundRevealPublic` during `round_reveal` and
 * `game_over` phases.
 */

export type GameMode = 'turn_based' | 'simultaneous';

export type Difficulty = 'easy' | 'medium' | 'hard' | 'mixed';

export type ActorDifficulty = 'easy' | 'medium' | 'hard';

export type ChallengeType = 'highest' | 'lowest';

export type RoomPhase = 'lobby' | 'round_active' | 'round_reveal' | 'game_over';

export interface RoomSettings {
  totalRounds: number;
  turnDurationSec: number;
  difficulty: Difficulty;
  gameMode: GameMode;
}

export interface PlayerPublic {
  id: string;
  name: string;
  isHost: boolean;
  score: number;
  connected: boolean;
  seatIndex: number;
}

/**
 * Public actor prompt shown to players.
 * Strictly omits `eligibleMovieIds`, optimal movie IDs, and rating bounds.
 */
export interface ActorPublic {
  id: string;
  name: string;
  photoUrl: string;
  difficulty: ActorDifficulty;
  notableEra: string;
  filmCount: number;
}

/**
 * Safe movie representation used in autocomplete search results, active-round
 * turn submissions, and picked-movie lists.
 * STRICTLY NO rating, NO cast, NO optimal flag.
 */
export interface MovieSummary {
  id: string;
  title: string;
  year: number;
  posterUrl: string | null;
}

/**
 * Full revealed movie details transmitted ONLY after a round ends (`round_reveal` / `game_over`).
 */
export interface MovieRevealed extends MovieSummary {
  rating: number;
  genres: string[];
  directors: string[];
  runtime: number;
  letterboxdUrl: string;
}

export type SubmissionStatus = 'pending' | 'submitted' | 'timed_out' | 'skipped';

export type ResolvedSubmissionStatus = 'submitted' | 'timed_out' | 'skipped';

/**
 * Public per-player submission status during `round_active`.
 * - In `simultaneous` mode while `round_active`, `movie` MUST always be `null`
 *   so players cannot see each other's locked-in picks before reveal.
 * - In `turn_based` mode while `round_active`, `movie` is a rating-free `MovieSummary`.
 */
export interface PublicTurnSubmission {
  playerId: string;
  playerName: string;
  status: SubmissionStatus;
  movie: MovieSummary | null;
  submittedAt: number | null;
}

/**
 * Per-recipient public view of an active round (`phase === 'round_active'`).
 */
export interface ActiveRoundPublic {
  roundNumber: number;
  totalRounds: number;
  actor: ActorPublic;
  challenge: ChallengeType;
  gameMode: GameMode;
  /** Ordered `playerId[]` for this round; rotates first player every round. */
  turnOrder: string[];
  /** Currently acting player ID in `turn_based` mode; `null` in `simultaneous` mode. */
  activePlayerId: string | null;
  activeTurnIndex: number;
  /** Epoch milliseconds on server clock when the current turn/round timer expires. */
  timerEndsAt: number | null;
  timerDurationSec: number;
  /**
   * Submission statuses for all players in this round.
   * In `simultaneous` mode, every entry has `movie: null` until reveal.
   */
  submissions: PublicTurnSubmission[];
  /**
   * Movies already chosen this round (rating-free).
   * In `turn_based` mode, lists locked picks so players avoid duplicates.
   * In `simultaneous` mode, always `[]` until reveal.
   */
  pickedMovies: MovieSummary[];
  /**
   * Recipient-scoped confirmation of the calling player's own submitted movie
   * (especially useful in `simultaneous` mode while other players' picks stay hidden).
   */
  mySubmittedMovie: MovieSummary | null;
}

/**
 * Single player's scored submission shown during `round_reveal`.
 */
export interface RevealedSubmission {
  playerId: string;
  playerName: string;
  status: ResolvedSubmissionStatus;
  movie: MovieRevealed | null;
  /**
   * 1-indexed competition placement (1, 2, 3, ...) for valid submissions with
   * standard competition ties (e.g., two players tied for 1st both receive
   * `placement = 1` and 100 base points). `null` if timed out or skipped.
   */
  placement: number | null;
  basePoints: number;
  optimalBonus: number;
  totalRoundPoints: number;
  isOptimalAnswer: boolean;
}

/**
 * Full round reveal payload transmitted once `phase` transitions to `round_reveal` or `game_over`.
 */
export interface RoundRevealPublic {
  roundNumber: number;
  totalRounds: number;
  actor: ActorPublic;
  challenge: ChallengeType;
  gameMode: GameMode;
  /** Ordered best-to-worst for dramatic reveal. */
  submissions: RevealedSubmission[];
  bestPossibleMovie: MovieRevealed;
  allOptimalMovies: MovieRevealed[];
  isLastRound: boolean;
}

export interface LeaderboardEntry {
  playerId: string;
  playerName: string;
  totalScore: number;
  lastRoundDelta: number;
  rank: number;
  connected: boolean;
  isHost: boolean;
  optimalHits: number;
  roundsWon: number;
}

export interface RoomPublicState {
  roomCode: string;
  phase: RoomPhase;
  hostPlayerId: string;
  settings: RoomSettings;
  players: PlayerPublic[];
  leaderboard: LeaderboardEntry[];
  currentRound: ActiveRoundPublic | null;
  lastReveal: RoundRevealPublic | null;
  roundHistoryCount: number;
  serverNow: number;
}
