import type {
  ActorDifficulty,
  ChallengeType,
  Difficulty,
  GameMode,
  RoomPhase,
  RoomSettings,
} from './types.js';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;

export const ROOM_CODE_LENGTH = 6;
/** Unambiguous uppercase alphanumeric alphabet (omits 0, O, 1, I). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const MIN_ROUNDS = 1;
export const MAX_ROUNDS = 15;
export const ALLOWED_ROUND_PRESETS = [3, 5, 7, 10] as const;

export const MIN_TURN_DURATION_SEC = 15;
export const MAX_TURN_DURATION_SEC = 90;
export const ALLOWED_TURN_DURATIONS = [15, 20, 30, 45, 60] as const;

export const DEFAULT_SETTINGS: Readonly<RoomSettings> = Object.freeze({
  totalRounds: 5,
  turnDurationSec: 30,
  difficulty: 'mixed',
  gameMode: 'turn_based',
});

/** Points awarded by competition placement: 1st = 100, 2nd = 75, 3rd = 50. */
export const PLACEMENT_POINTS = [100, 75, 50] as const;
export const OTHER_VALID_POINTS = 25;
export const INVALID_OR_TIMEOUT_POINTS = 0;
export const OPTIMAL_BONUS_POINTS = 50;

export const MIN_USERNAME_LENGTH = 2;
export const MAX_USERNAME_LENGTH = 20;

export const REVEAL_DURATION_SEC = 12;
/** Grace window (ms) before migrating host on sudden disconnect. */
export const HOST_RECONNECT_GRACE_MS = 12000;

export const GAME_MODES: readonly GameMode[] = ['turn_based', 'simultaneous'] as const;
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard', 'mixed'] as const;
export const ACTOR_DIFFICULTIES: readonly ActorDifficulty[] = ['easy', 'medium', 'hard'] as const;
export const CHALLENGE_TYPES: readonly ChallengeType[] = ['highest', 'lowest'] as const;
export const ROOM_PHASES: readonly RoomPhase[] = [
  'lobby',
  'round_active',
  'round_reveal',
  'game_over',
] as const;

export const MAX_SEARCH_QUERY_LENGTH = 80;
export const DEFAULT_SEARCH_LIMIT = 15;
export const MAX_SEARCH_LIMIT = 30;
