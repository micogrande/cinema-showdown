import type { MovieSummary, RoomPublicState, RoomSettings } from './types.js';

export type SubmitErrorCode =
  | 'ACTOR_NOT_IN_MOVIE'
  | 'MOVIE_ALREADY_PICKED'
  | 'NOT_YOUR_TURN'
  | 'ALREADY_SUBMITTED'
  | 'ROUND_NOT_ACTIVE'
  | 'MOVIE_NOT_FOUND'
  | 'ROOM_NOT_FOUND'
  | 'UNAUTHORIZED';

export type ToastType = 'info' | 'warning' | 'error' | 'success';

export interface RoomToastPayload {
  type: ToastType;
  message: string;
}

export interface CreateLobbyPayload {
  username: string;
  settings?: Partial<RoomSettings>;
}

export interface JoinLobbyPayload {
  roomCode: string;
  username: string;
}

export interface ReconnectLobbyPayload {
  roomCode: string;
  sessionToken: string;
}

export interface SubmitMoviePayload {
  movieId: string;
}

export interface SearchMoviesPayload {
  query: string;
  limit?: number;
}

export interface RoomEventPayload {
  room: RoomPublicState;
}

export type JoinOrCreateAck =
  | {
      ok: true;
      room: RoomPublicState;
      playerId: string;
      sessionToken: string;
      serverNow: number;
    }
  | {
      ok: false;
      error: string;
    };

export type BasicAck = { ok: true } | { ok: false; error: string };

export type SubmitMovieAck =
  | { ok: true; movie: MovieSummary }
  | { ok: false; code: SubmitErrorCode; message: string };

export type SearchMoviesAck =
  | { ok: true; results: MovieSummary[] }
  | { ok: false; error: string };

/**
 * Typed Socket.IO client-to-server event map.
 * Declared as a type alias (not interface) so it always satisfies Socket.IO's `EventsMap`.
 */
export type ClientToServerEvents = {
  'lobby:create': (
    payload: CreateLobbyPayload,
    cb: (res: JoinOrCreateAck) => void,
  ) => void;
  'lobby:join': (
    payload: JoinLobbyPayload,
    cb: (res: JoinOrCreateAck) => void,
  ) => void;
  'lobby:reconnect': (
    payload: ReconnectLobbyPayload,
    cb: (res: JoinOrCreateAck) => void,
  ) => void;
  'lobby:leave': (cb?: (res: BasicAck) => void) => void;
  'lobby:updateSettings': (
    payload: Partial<RoomSettings>,
    cb?: (res: BasicAck) => void,
  ) => void;
  'game:start': (cb?: (res: BasicAck) => void) => void;
  'game:submitMovie': (
    payload: SubmitMoviePayload,
    cb: (res: SubmitMovieAck) => void,
  ) => void;
  'game:nextRound': (cb?: (res: BasicAck) => void) => void;
  'game:playAgain': (cb?: (res: BasicAck) => void) => void;
  'catalog:search': (
    payload: SearchMoviesPayload,
    cb: (res: SearchMoviesAck) => void,
  ) => void;
};

/**
 * Typed Socket.IO server-to-client event map.
 * Declared as a type alias (not interface) so it always satisfies Socket.IO's `EventsMap`.
 */
export type ServerToClientEvents = {
  'room:state': (state: RoomPublicState) => void;
  'room:toast': (payload: RoomToastPayload) => void;
  'round:started': (payload: RoomEventPayload) => void;
  'round:revealed': (payload: RoomEventPayload) => void;
  'game:finished': (payload: RoomEventPayload) => void;
};
