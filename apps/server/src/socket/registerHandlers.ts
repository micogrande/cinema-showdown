import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  BasicAck,
  ClientToServerEvents,
  JoinOrCreateAck,
  RoomToastPayload,
  SearchMoviesAck,
  ServerToClientEvents,
  SubmitMovieAck,
} from '@cinema-showdown/shared';
import type { ICatalogService } from '../catalog/catalogService.js';
import {
  projectRoomPublicState,
  type RoomInternalState,
} from '../game/gameEngine.js';
import type { RoomManager } from '../lobby/roomManager.js';

export type TypedSocketServer = SocketIOServer<
  ClientToServerEvents,
  ServerToClientEvents
>;

export type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export type RoomBroadcastEventName =
  | 'room:state'
  | 'round:started'
  | 'round:revealed'
  | 'game:finished';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeAck<T>(cb: unknown, payload: T): void {
  if (typeof cb === 'function') {
    try {
      (cb as (res: T) => void)(payload);
    } catch (err) {
      console.error('[Socket] Error invoking ack callback:', err);
    }
  }
}

function leaveOtherSocketRooms(socket: TypedSocket, keepRoomCode?: string): void {
  for (const roomName of socket.rooms) {
    if (roomName === socket.id) {
      continue;
    }
    if (keepRoomCode !== undefined && roomName === keepRoomCode) {
      continue;
    }
    void socket.leave(roomName);
  }
}

/**
 * Projects and emits room state individually per connected recipient so
 * recipient-scoped fields (such as `mySubmittedMovie` in simultaneous mode)
 * never leak to other players.
 */
export function broadcastRoomState(
  io: TypedSocketServer,
  room: RoomInternalState,
  eventName: RoomBroadcastEventName,
  now: number = Date.now(),
): void {
  for (const player of room.players) {
    if (!player.connected || player.socketId === null) {
      continue;
    }

    const projected = projectRoomPublicState(room, player.id, now);
    if (eventName === 'room:state') {
      io.to(player.socketId).emit('room:state', projected);
    } else {
      io.to(player.socketId).emit(eventName, { room: projected });
    }
  }
}

/**
 * Delivers a room toast notification to all currently connected players in a room.
 */
export function broadcastToast(
  io: TypedSocketServer,
  roomManager: RoomManager,
  roomCode: string,
  payload: RoomToastPayload,
): void {
  const room = roomManager.getRoom(roomCode);
  if (room === undefined) {
    io.to(roomCode).emit('room:toast', payload);
    return;
  }

  for (const player of room.players) {
    if (player.connected && player.socketId !== null) {
      io.to(player.socketId).emit('room:toast', payload);
    }
  }
}

export function registerSocketHandlers(
  io: TypedSocketServer,
  roomManager: RoomManager,
  catalog: ICatalogService,
): void {
  io.on('connection', (socket: TypedSocket) => {
    socket.on('lobby:create', (payload, cb) => {
      try {
        if (!isRecord(payload)) {
          safeAck<JoinOrCreateAck>(cb, {
            ok: false,
            error: 'Invalid lobby creation payload.',
          });
          return;
        }

        const ack = roomManager.createLobby(
          socket.id,
          payload.username,
          payload.settings,
        );
        if (ack.ok) {
          leaveOtherSocketRooms(socket, ack.room.roomCode);
          void socket.join(ack.room.roomCode);
        }
        safeAck<JoinOrCreateAck>(cb, ack);
      } catch (err) {
        console.error('[Socket] lobby:create failed:', err);
        safeAck<JoinOrCreateAck>(cb, {
          ok: false,
          error: 'Failed to create lobby.',
        });
      }
    });

    socket.on('lobby:join', (payload, cb) => {
      try {
        if (!isRecord(payload)) {
          safeAck<JoinOrCreateAck>(cb, {
            ok: false,
            error: 'Invalid lobby join payload.',
          });
          return;
        }

        const ack = roomManager.joinLobby(
          socket.id,
          payload.roomCode,
          payload.username,
        );
        if (ack.ok) {
          leaveOtherSocketRooms(socket, ack.room.roomCode);
          void socket.join(ack.room.roomCode);
        }
        safeAck<JoinOrCreateAck>(cb, ack);
      } catch (err) {
        console.error('[Socket] lobby:join failed:', err);
        safeAck<JoinOrCreateAck>(cb, {
          ok: false,
          error: 'Failed to join lobby.',
        });
      }
    });

    socket.on('lobby:reconnect', (payload, cb) => {
      try {
        if (!isRecord(payload)) {
          safeAck<JoinOrCreateAck>(cb, {
            ok: false,
            error: 'Invalid reconnect payload.',
          });
          return;
        }

        const result = roomManager.reconnectLobby(
          socket.id,
          payload.roomCode,
          payload.sessionToken,
        );

        if (!result.ok) {
          safeAck<JoinOrCreateAck>(cb, { ok: false, error: result.error });
          return;
        }

        leaveOtherSocketRooms(socket, result.room.roomCode);
        void socket.join(result.room.roomCode);

        if (
          result.replacedSocketId !== undefined &&
          result.replacedSocketId !== socket.id
        ) {
          const staleSocket = io.sockets.sockets.get(result.replacedSocketId);
          if (staleSocket !== undefined) {
            void staleSocket.leave(result.room.roomCode);
            staleSocket.disconnect(true);
          }
        }

        safeAck<JoinOrCreateAck>(cb, {
          ok: true,
          room: result.room,
          playerId: result.playerId,
          sessionToken: result.sessionToken,
          serverNow: result.serverNow,
        });
      } catch (err) {
        console.error('[Socket] lobby:reconnect failed:', err);
        safeAck<JoinOrCreateAck>(cb, {
          ok: false,
          error: 'Failed to reconnect to lobby.',
        });
      }
    });

    socket.on('lobby:leave', (cb) => {
      try {
        const result = roomManager.leaveLobby(socket.id);
        if (result.ok) {
          void socket.leave(result.roomCode);
          safeAck<BasicAck>(cb, { ok: true });
        } else {
          safeAck<BasicAck>(cb, { ok: false, error: result.error });
        }
      } catch (err) {
        console.error('[Socket] lobby:leave failed:', err);
        safeAck<BasicAck>(cb, { ok: false, error: 'Failed to leave lobby.' });
      }
    });

    socket.on('lobby:updateSettings', (payload, cb) => {
      try {
        const ack = roomManager.updateSettings(socket.id, payload);
        safeAck<BasicAck>(cb, ack);
      } catch (err) {
        console.error('[Socket] lobby:updateSettings failed:', err);
        safeAck<BasicAck>(cb, {
          ok: false,
          error: 'Failed to update settings.',
        });
      }
    });

    socket.on('game:start', (cb) => {
      try {
        const ack = roomManager.startGame(socket.id);
        safeAck<BasicAck>(cb, ack);
      } catch (err) {
        console.error('[Socket] game:start failed:', err);
        safeAck<BasicAck>(cb, { ok: false, error: 'Failed to start game.' });
      }
    });

    socket.on('game:submitMovie', (payload, cb) => {
      try {
        if (!isRecord(payload)) {
          safeAck<SubmitMovieAck>(cb, {
            ok: false,
            code: 'MOVIE_NOT_FOUND',
            message: 'Invalid movie submission payload.',
          });
          return;
        }

        const ack = roomManager.submitMovie(socket.id, payload.movieId);
        safeAck<SubmitMovieAck>(cb, ack);
      } catch (err) {
        console.error('[Socket] game:submitMovie failed:', err);
        safeAck<SubmitMovieAck>(cb, {
          ok: false,
          code: 'MOVIE_NOT_FOUND',
          message: 'Failed to process movie submission.',
        });
      }
    });

    socket.on('game:nextRound', (cb) => {
      try {
        const ack = roomManager.nextRound(socket.id);
        safeAck<BasicAck>(cb, ack);
      } catch (err) {
        console.error('[Socket] game:nextRound failed:', err);
        safeAck<BasicAck>(cb, {
          ok: false,
          error: 'Failed to advance round.',
        });
      }
    });

    socket.on('game:playAgain', (cb) => {
      try {
        const ack = roomManager.playAgain(socket.id);
        safeAck<BasicAck>(cb, ack);
      } catch (err) {
        console.error('[Socket] game:playAgain failed:', err);
        safeAck<BasicAck>(cb, {
          ok: false,
          error: 'Failed to reset lobby.',
        });
      }
    });

    socket.on('catalog:search', (payload, cb) => {
      try {
        if (!isRecord(payload)) {
          safeAck<SearchMoviesAck>(cb, {
            ok: false,
            error: 'Invalid search payload.',
          });
          return;
        }

        const query = typeof payload.query === 'string' ? payload.query : '';
        const limit =
          typeof payload.limit === 'number' ? payload.limit : undefined;
        const results = catalog.searchMovies(query, limit);
        safeAck<SearchMoviesAck>(cb, { ok: true, results });
      } catch (err) {
        console.error('[Socket] catalog:search failed:', err);
        safeAck<SearchMoviesAck>(cb, {
          ok: false,
          error: 'Failed to search movie catalog.',
        });
      }
    });

    socket.on('disconnect', () => {
      try {
        roomManager.handleDisconnect(socket.id);
      } catch (err) {
        console.error('[Socket] disconnect handler failed:', err);
      }
    });
  });
}
