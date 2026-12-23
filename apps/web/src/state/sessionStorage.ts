const SESSION_STORAGE_KEY = 'cinema_showdown_session';
const USERNAME_STORAGE_KEY = 'cinema_showdown_username';

export interface StoredSession {
  roomCode: string;
  sessionToken: string;
  playerId: string;
  username: string;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidStoredSession(value: unknown): value is StoredSession {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    isNonEmptyString(record.roomCode) &&
    isNonEmptyString(record.sessionToken) &&
    isNonEmptyString(record.playerId) &&
    isNonEmptyString(record.username)
  );
}

/**
 * Loads the tab-scoped active room session from `window.sessionStorage`.
 * Using `sessionStorage` ensures tab reloads reconnect automatically while
 * multiple side-by-side tabs remain independent players.
 */
export function loadStoredSession(): StoredSession | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isValidStoredSession(parsed)) {
      return null;
    }

    return {
      roomCode: parsed.roomCode.trim(),
      sessionToken: parsed.sessionToken.trim(),
      playerId: parsed.playerId.trim(),
      username: parsed.username.trim(),
    };
  } catch {
    return null;
  }
}

/**
 * Persists the active room session in `window.sessionStorage` for the current tab.
 */
export function saveStoredSession(session: StoredSession): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const payload: StoredSession = {
      roomCode: session.roomCode.trim(),
      sessionToken: session.sessionToken.trim(),
      playerId: session.playerId.trim(),
      username: session.username.trim(),
    };
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or sandboxed-browser security errors.
  }
}

/**
 * Removes any persisted active room session for the current tab.
 */
export function clearStoredSession(): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

/**
 * Loads the last-used player username from `window.localStorage` for prefill convenience.
 */
export function loadSavedUsername(): string {
  if (typeof window === 'undefined') {
    return '';
  }

  try {
    const raw = window.localStorage.getItem(USERNAME_STORAGE_KEY);
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Persists the player's last-used username in `window.localStorage`.
 */
export function saveLastUsername(username: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const trimmed = username.trim();
    if (trimmed.length > 0) {
      window.localStorage.setItem(USERNAME_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(USERNAME_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}
