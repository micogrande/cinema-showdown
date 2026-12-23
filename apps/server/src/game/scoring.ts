import {
  INVALID_OR_TIMEOUT_POINTS,
  OPTIMAL_BONUS_POINTS,
  OTHER_VALID_POINTS,
  PLACEMENT_POINTS,
  toMovieRevealed,
  type CatalogMovie,
  type ChallengeType,
  type ResolvedSubmissionStatus,
  type RevealedSubmission,
} from '@cinema-showdown/shared';

export interface ScoringSubmissionEntry {
  playerId: string;
  playerName: string;
  status: ResolvedSubmissionStatus;
  movie: CatalogMovie | null;
}

export interface ScoreRoundSubmissionsParams {
  challenge: ChallengeType;
  entries: ReadonlyArray<ScoringSubmissionEntry>;
  optimalMovieIds: ReadonlySet<string>;
}

/**
 * Normalizes a Letterboxd rating to an integer hundredths key (e.g. 4.50 -> 450)
 * so floating-point representation noise never breaks exact rating ties.
 */
export function toRatingComparisonKey(rating: number): number {
  return Math.round(rating * 100);
}

/**
 * Maps a 1-indexed standard competition placement to its base point value.
 * 1st -> 100, 2nd -> 75, 3rd -> 50, 4th+ -> 25.
 */
export function getBasePointsForPlacement(placement: number): number {
  if (placement <= 0) {
    return INVALID_OR_TIMEOUT_POINTS;
  }
  return PLACEMENT_POINTS[placement - 1] ?? OTHER_VALID_POINTS;
}

interface ValidIndexedEntry {
  entry: ScoringSubmissionEntry;
  movie: CatalogMovie;
  ratingKey: number;
  originalIndex: number;
}

/**
 * Scores all resolved submissions for a completed round using standard
 * competition ranking ("1224") on exact Letterboxd ratings plus the +50
 * optimal-answer bonus.
 *
 * Returns `RevealedSubmission[]` ordered best-to-worst for dramatic reveal,
 * with all valid submissions converted strictly via `toMovieRevealed`.
 */
export function scoreRoundSubmissions(
  params: ScoreRoundSubmissionsParams,
): RevealedSubmission[] {
  const { challenge, entries, optimalMovieIds } = params;

  const validEntries: ValidIndexedEntry[] = [];
  const unresolvedEntries: ScoringSubmissionEntry[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === undefined) {
      continue;
    }
    if (entry.status === 'submitted' && entry.movie !== null) {
      validEntries.push({
        entry,
        movie: entry.movie,
        ratingKey: toRatingComparisonKey(entry.movie.rating),
        originalIndex: i,
      });
    } else {
      unresolvedEntries.push(entry);
    }
  }

  validEntries.sort((a, b) => {
    if (a.ratingKey !== b.ratingKey) {
      return challenge === 'highest'
        ? b.ratingKey - a.ratingKey
        : a.ratingKey - b.ratingKey;
    }
    return a.originalIndex - b.originalIndex;
  });

  const scoredValid: RevealedSubmission[] = [];
  let previousRatingKey: number | null = null;
  let previousPlacement = 0;

  for (let i = 0; i < validEntries.length; i += 1) {
    const item = validEntries[i];
    if (item === undefined) {
      continue;
    }

    const placement =
      previousRatingKey !== null && item.ratingKey === previousRatingKey
        ? previousPlacement
        : i + 1;

    previousRatingKey = item.ratingKey;
    previousPlacement = placement;

    const basePoints = getBasePointsForPlacement(placement);
    const isOptimalAnswer = optimalMovieIds.has(item.movie.id);
    const optimalBonus = isOptimalAnswer ? OPTIMAL_BONUS_POINTS : 0;
    const totalRoundPoints = basePoints + optimalBonus;

    scoredValid.push({
      playerId: item.entry.playerId,
      playerName: item.entry.playerName,
      status: item.entry.status,
      movie: toMovieRevealed(item.movie),
      placement,
      basePoints,
      optimalBonus,
      totalRoundPoints,
      isOptimalAnswer,
    });
  }

  const scoredUnresolved: RevealedSubmission[] = unresolvedEntries.map((entry) => ({
    playerId: entry.playerId,
    playerName: entry.playerName,
    status: entry.status,
    movie: null,
    placement: null,
    basePoints: INVALID_OR_TIMEOUT_POINTS,
    optimalBonus: 0,
    totalRoundPoints: INVALID_OR_TIMEOUT_POINTS,
    isOptimalAnswer: false,
  }));

  return [...scoredValid, ...scoredUnresolved];
}
