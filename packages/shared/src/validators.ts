import {
  DEFAULT_SEARCH_LIMIT,
  DIFFICULTIES,
  GAME_MODES,
  MAX_ROUNDS,
  MAX_SEARCH_LIMIT,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_TURN_DURATION_SEC,
  MAX_USERNAME_LENGTH,
  MIN_ROUNDS,
  MIN_TURN_DURATION_SEC,
  MIN_USERNAME_LENGTH,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from './constants.js';
import type { Difficulty, GameMode, RoomSettings } from './types.js';

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

// ASCII C0/C1 control characters and invisible zero-width / bidi override chars.
const UNSAFE_TEXT_CHARS_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

const ROOM_CODE_CHAR_SET: ReadonlySet<string> = new Set(ROOM_CODE_ALPHABET.split(''));
const DIFFICULTY_SET: ReadonlySet<string> = new Set<string>(DIFFICULTIES);
const GAME_MODE_SET: ReadonlySet<string> = new Set<string>(GAME_MODES);
const ALLOWED_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'totalRounds',
  'turnDurationSec',
  'difficulty',
  'gameMode',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && DIFFICULTY_SET.has(value);
}

export function isGameMode(value: unknown): value is GameMode {
  return typeof value === 'string' && GAME_MODE_SET.has(value);
}

/**
 * Cleans and validates a player display name.
 * Strips control/invisible characters, collapses internal whitespace, and enforces length limits.
 */
export function sanitizeUsername(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Username must be a string.' };
  }

  const cleaned = raw
    .replace(UNSAFE_TEXT_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length === 0) {
    return { ok: false, error: 'Please enter a display name.' };
  }

  if (cleaned.length < MIN_USERNAME_LENGTH) {
    return {
      ok: false,
      error: `Display name must be at least ${MIN_USERNAME_LENGTH} characters.`,
    };
  }

  if (cleaned.length > MAX_USERNAME_LENGTH) {
    return {
      ok: false,
      error: `Display name must be at most ${MAX_USERNAME_LENGTH} characters.`,
    };
  }

  return { ok: true, value: cleaned };
}

/**
 * Normalizes and validates a room code against `ROOM_CODE_LENGTH` and `ROOM_CODE_ALPHABET`.
 * Tolerates surrounding whitespace, internal spaces, hyphens, and lowercase input.
 */
export function normalizeRoomCode(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Room code must be a string.' };
  }

  const normalized = raw
    .replace(UNSAFE_TEXT_CHARS_RE, '')
    .replace(/[\s-]+/g, '')
    .toUpperCase();

  if (normalized.length !== ROOM_CODE_LENGTH) {
    return {
      ok: false,
      error: `Room code must be ${ROOM_CODE_LENGTH} characters.`,
    };
  }

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charAt(i);
    if (!ROOM_CODE_CHAR_SET.has(ch)) {
      return {
        ok: false,
        error:
          'Room code contains invalid characters (use letters A–Z excluding I/O and digits 2–9).',
      };
    }
  }

  return { ok: true, value: normalized };
}

/**
 * Validates a partial room-settings update payload.
 * Rejects non-objects, unknown keys, out-of-range numeric values, and invalid enum values.
 */
export function validateRoomSettingsPatch(
  patch: unknown,
): ValidationResult<Partial<RoomSettings>> {
  if (!isPlainObject(patch)) {
    return { ok: false, error: 'Settings update must be a plain object.' };
  }

  const sanitized: Partial<RoomSettings> = {};

  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (value === undefined) {
      continue;
    }

    if (!ALLOWED_SETTINGS_KEYS.has(key)) {
      return { ok: false, error: `Unknown setting "${key}".` };
    }

    switch (key) {
      case 'totalRounds': {
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < MIN_ROUNDS ||
          value > MAX_ROUNDS
        ) {
          return {
            ok: false,
            error: `Total rounds must be an integer between ${MIN_ROUNDS} and ${MAX_ROUNDS}.`,
          };
        }
        sanitized.totalRounds = value;
        break;
      }

      case 'turnDurationSec': {
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < MIN_TURN_DURATION_SEC ||
          value > MAX_TURN_DURATION_SEC
        ) {
          return {
            ok: false,
            error: `Turn duration must be an integer between ${MIN_TURN_DURATION_SEC} and ${MAX_TURN_DURATION_SEC} seconds.`,
          };
        }
        sanitized.turnDurationSec = value;
        break;
      }

      case 'difficulty': {
        if (!isDifficulty(value)) {
          return {
            ok: false,
            error: `Difficulty must be one of: ${DIFFICULTIES.join(', ')}.`,
          };
        }
        sanitized.difficulty = value;
        break;
      }

      case 'gameMode': {
        if (!isGameMode(value)) {
          return {
            ok: false,
            error: `Game mode must be one of: ${GAME_MODES.join(', ')}.`,
          };
        }
        sanitized.gameMode = value;
        break;
      }
    }
  }

  return { ok: true, value: sanitized };
}

/**
 * Sanitizes a catalog movie search query string.
 * Non-string inputs normalize to `''`; trims, collapses whitespace, strips control chars,
 * and caps length to prevent oversized search inputs.
 */
export function validateSearchQuery(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }

  return raw
    .replace(UNSAFE_TEXT_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SEARCH_QUERY_LENGTH);
}

/**
 * Normalizes an optional movie search result limit into a safe integer bound.
 */
export function clampSearchLimit(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_SEARCH_LIMIT;
  }
  const intVal = Math.floor(raw);
  if (intVal < 1) {
    return 1;
  }
  if (intVal > MAX_SEARCH_LIMIT) {
    return MAX_SEARCH_LIMIT;
  }
  return intVal;
}
