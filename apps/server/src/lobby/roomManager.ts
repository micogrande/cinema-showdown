import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  HOST_RECONNECT_GRACE_MS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  normalizeRoomCode,
  sanitizeUsername,
  validateRoomSettingsPatch,
  type BasicAck,
  type JoinOrCreateAck,
  type RoomPublicState,
  type RoomToastPayload,
  type SubmitMovieAck,
} from '@cinema-showdown/shared';
import type { ICatalogService } from '../catalog/catalogService.js';
import {
  addPlayerToRoom,
  advanceFromReveal,
  createInitialRoomState,
  handleTimerExpired,
  projectRoomPublicState,
  removePlayerFromRoom,
  resetForPlayAgain,
  startGame as engineStartGame,
  submitMovie as engineSubmitMovie,
  transferHost,
  updateRoomSettings,
  type RoomInternalState,
} from '../game/gameEngine.js';

const DEFAULT_EMPTY_ROOM_TTL_MS = 5 * 60 * 1000;
const MAX_ROOM_CODE_GENERATION_ATTEMPTS = 128;

export interface SocketRoomMembership {
  roomCode: string;
  playerId: string;
}

export type ReconnectLobbyResult =
  | {
      ok: true;
      room: RoomPublicState;
      playerId: string;
      sessionToken: string;
      serverNow: number;
      replacedSocketId?: string;
    }
  | {
      ok: false;
      error: string;
    };

export type LeaveLobbyResult =
  | {
      ok: true;
      roomCode: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface RoomManagerOptions {
  catalog: ICatalogService;
  hostReconnectGraceMs?: number;
  emptyRoomTtlMs?: number;
  rng?: () => number;
  onRoomStateChanged: (room: RoomInternalState) => void;
  onRoundStarted: (room: RoomInternalState) => void;
  onRoundRevealed: (room: RoomInternalState) => void;
  onGameFinished: (room: RoomInternalState) => void;
  onToast: (roomCode: string, payload: RoomToastPayload) => void;
}

function constantTimeTokenEqual(expected: string, actual: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, actualBuf);
}

export class RoomManager {
  private readonly catalog: ICatalogService;
  private readonly hostReconnectGraceMs: number;
  private readonly emptyRoomTtlMs: number;
  private readonly rng?: () => number;
  private readonly onRoomStateChanged: (room: RoomInternalState) => void;
  private readonly onRoundStarted: (room: RoomInternalState) => void;
  private readonly onRoundRevealed: (room: RoomInternalState) => void;
  private readonly onGameFinished: (room: RoomInternalState) => void;
  private readonly onToast: (roomCode: string, payload: RoomToastPayload) => void;

  private readonly rooms = new Map<string, RoomInternalState>();
  private readonly socketIndex = new Map<string, SocketRoomMembership>();
  private readonly roundTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly hostGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: RoomManagerOptions) {
    this.catalog = options.catalog;
    this.hostReconnectGraceMs =
      options.hostReconnectGraceMs ?? HOST_RECONNECT_GRACE_MS;
    this.emptyRoomTtlMs = options.emptyRoomTtlMs ?? DEFAULT_EMPTY_ROOM_TTL_MS;
    this.rng = options.rng;
    this.onRoomStateChanged = options.onRoomStateChanged;
    this.onRoundStarted = options.onRoundStarted;
    this.onRoundRevealed = options.onRoundRevealed;
    this.onGameFinished = options.onGameFinished;
    this.onToast = options.onToast;
  }

  public getRoom(roomCode: string): RoomInternalState | undefined {
    return this.rooms.get(roomCode);
  }

  public getSocketMembership(socketId: string): SocketRoomMembership | undefined {
    return this.socketIndex.get(socketId);
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public createLobby(
    socketId: string,
    username: unknown,
    settingsPatch?: unknown,
  ): JoinOrCreateAck {
    const nameResult = sanitizeUsername(username);
    if (!nameResult.ok) {
      return { ok: false, error: nameResult.error };
    }

    let validatedSettings = undefined;
    if (settingsPatch !== undefined) {
      const settingsResult = validateRoomSettingsPatch(settingsPatch);
      if (!settingsResult.ok) {
        return { ok: false, error: settingsResult.error };
      }
      validatedSettings = settingsResult.value;
    }

    if (this.socketIndex.has(socketId)) {
      this.leaveLobby(socketId);
    }

    if (this.rooms.size >= 500) {
      return {
        ok: false,
        error: 'Server is at room capacity. Please try again shortly.',
      };
    }

    const roomCode = this.generateUniqueRoomCode();
    const playerId = randomUUID();
    const sessionToken = randomBytes(24).toString('hex');
    const now = Date.now();

    const room = createInitialRoomState(
      roomCode,
      {
        id: playerId,
        name: nameResult.value,
        sessionToken,
        socketId,
      },
      validatedSettings,
      now,
    );

    this.rooms.set(roomCode, room);
    this.socketIndex.set(socketId, { roomCode, playerId });

    return {
      ok: true,
      room: projectRoomPublicState(room, playerId, now),
      playerId,
      sessionToken,
      serverNow: now,
    };
  }

  public joinLobby(
    socketId: string,
    rawRoomCode: unknown,
    username: unknown,
  ): JoinOrCreateAck {
    const codeResult = normalizeRoomCode(rawRoomCode);
    if (!codeResult.ok) {
      return { ok: false, error: codeResult.error };
    }

    const nameResult = sanitizeUsername(username);
    if (!nameResult.ok) {
      return { ok: false, error: nameResult.error };
    }

    const room = this.rooms.get(codeResult.value);
    if (room === undefined) {
      return { ok: false, error: 'Room not found.' };
    }

    const existingMembership = this.socketIndex.get(socketId);
    if (
      existingMembership !== undefined &&
      existingMembership.roomCode === room.roomCode
    ) {
      return { ok: false, error: 'You are already in this room.' };
    }

    const playerId = randomUUID();
    const sessionToken = randomBytes(24).toString('hex');
    const now = Date.now();

    const addResult = addPlayerToRoom(
      room,
      {
        id: playerId,
        name: nameResult.value,
        sessionToken,
        socketId,
      },
      now,
    );
    if (!addResult.ok) {
      return { ok: false, error: addResult.error };
    }

    // Leave any previous room only after successfully joining the new room.
    if (existingMembership !== undefined) {
      this.leaveLobby(socketId);
    }

    this.socketIndex.set(socketId, {
      roomCode: room.roomCode,
      playerId: addResult.player.id,
    });
    this.clearCleanupTimer(room.roomCode);

    // If the original host disconnected before this player joined, ensure host migration runs.
    const currentHost = room.players.find((p) => p.id === room.hostPlayerId);
    if (
      currentHost !== undefined &&
      !currentHost.connected &&
      !this.hostGraceTimers.has(room.roomCode)
    ) {
      this.scheduleHostGraceTimer(room.roomCode, currentHost.id);
    }

    this.onRoomStateChanged(room);
    this.onToast(room.roomCode, {
      type: 'info',
      message: `${addResult.player.name} joined the lobby`,
    });

    return {
      ok: true,
      room: projectRoomPublicState(room, addResult.player.id, now),
      playerId: addResult.player.id,
      sessionToken: addResult.player.sessionToken,
      serverNow: now,
    };
  }

  public reconnectLobby(
    socketId: string,
    rawRoomCode: unknown,
    sessionToken: unknown,
  ): ReconnectLobbyResult {
    const codeResult = normalizeRoomCode(rawRoomCode);
    if (!codeResult.ok) {
      return { ok: false, error: codeResult.error };
    }

    if (typeof sessionToken !== 'string' || sessionToken.trim().length === 0) {
      return { ok: false, error: 'Invalid session token.' };
    }

    const room = this.rooms.get(codeResult.value);
    if (room === undefined) {
      return { ok: false, error: 'Room not found.' };
    }

    const player = room.players.find((candidate) =>
      constantTimeTokenEqual(candidate.sessionToken, sessionToken),
    );
    if (player === undefined) {
      return { ok: false, error: 'Session not found or expired.' };
    }

    const existingMembership = this.socketIndex.get(socketId);
    if (
      existingMembership !== undefined &&
      (existingMembership.roomCode !== room.roomCode ||
        existingMembership.playerId !== player.id)
    ) {
      this.leaveLobby(socketId);
    }

    let replacedSocketId: string | undefined;
    if (player.socketId !== null && player.socketId !== socketId) {
      replacedSocketId = player.socketId;
      this.socketIndex.delete(replacedSocketId);
    }

    const now = Date.now();
    player.socketId = socketId;
    player.connected = true;
    room.updatedAt = now;

    this.socketIndex.set(socketId, {
      roomCode: room.roomCode,
      playerId: player.id,
    });

    this.clearCleanupTimer(room.roomCode);
    if (room.hostPlayerId === player.id) {
      this.clearHostGraceTimer(room.roomCode);
    } else {
      // If a non-host reconnects while the host is still disconnected and no grace
      // timer is running (e.g., everyone had disconnected previously), start one.
      const currentHost = room.players.find((p) => p.id === room.hostPlayerId);
      if (
        currentHost !== undefined &&
        !currentHost.connected &&
        !this.hostGraceTimers.has(room.roomCode)
      ) {
        this.scheduleHostGraceTimer(room.roomCode, currentHost.id);
      }
    }

    this.onRoomStateChanged(room);
    this.onToast(room.roomCode, {
      type: 'info',
      message: `${player.name} reconnected`,
    });

    return {
      ok: true,
      room: projectRoomPublicState(room, player.id, now),
      playerId: player.id,
      sessionToken: player.sessionToken,
      serverNow: now,
      ...(replacedSocketId !== undefined ? { replacedSocketId } : {}),
    };
  }

  public leaveLobby(socketId: string): LeaveLobbyResult {
    const membership = this.socketIndex.get(socketId);
    if (membership === undefined) {
      return { ok: false, error: 'You are not in a room.' };
    }

    this.socketIndex.delete(socketId);

    const room = this.rooms.get(membership.roomCode);
    if (room === undefined) {
      return { ok: false, error: 'Room not found.' };
    }

    const wasHost = room.hostPlayerId === membership.playerId;
    if (wasHost) {
      this.clearHostGraceTimer(room.roomCode);
    }

    const now = Date.now();
    const result = removePlayerFromRoom(
      room,
      membership.playerId,
      this.catalog,
      now,
    );

    if (result.removedPlayer === null) {
      return { ok: false, error: 'Player not found in room.' };
    }

    if (result.roomEmpty) {
      this.deleteRoom(room.roomCode);
      return { ok: true, roomCode: room.roomCode };
    }

    const anyConnected = room.players.some((p) => p.connected);
    if (!anyConnected) {
      this.clearHostGraceTimer(room.roomCode);
      this.scheduleCleanupTimer(room.roomCode);
    }

    this.onToast(room.roomCode, {
      type: 'info',
      message: `${result.removedPlayer.name} left the lobby`,
    });

    if (result.newHost !== null) {
      this.onToast(room.roomCode, {
        type: 'info',
        message: `${result.newHost.name} is now the host`,
      });
    }

    if (result.roundCompleted) {
      this.clearRoundTimer(room.roomCode);
      this.onRoundRevealed(room);
      this.onRoomStateChanged(room);
    } else if (result.turnAdvanced) {
      this.scheduleRoundTimer(room);
      this.onRoomStateChanged(room);
    } else {
      this.onRoomStateChanged(room);
    }

    return { ok: true, roomCode: room.roomCode };
  }

  public handleDisconnect(socketId: string): void {
    const membership = this.socketIndex.get(socketId);
    if (membership === undefined) {
      return;
    }

    this.socketIndex.delete(socketId);

    const room = this.rooms.get(membership.roomCode);
    if (room === undefined) {
      return;
    }

    const player = room.players.find((p) => p.id === membership.playerId);
    if (player === undefined) {
      return;
    }

    // Guard against stale socket disconnects after a successful reconnect.
    if (player.socketId !== socketId) {
      return;
    }

    player.connected = false;
    player.socketId = null;
    room.updatedAt = Date.now();

    const connectedCount = room.players.filter((p) => p.connected).length;

    if (connectedCount === 0) {
      this.clearHostGraceTimer(room.roomCode);
      this.scheduleCleanupTimer(room.roomCode);
    } else if (room.hostPlayerId === player.id) {
      this.scheduleHostGraceTimer(room.roomCode, player.id);
    }

    this.onRoomStateChanged(room);
    this.onToast(room.roomCode, {
      type: 'warning',
      message: `${player.name} disconnected (waiting for reconnect...)`,
    });
  }

  public updateSettings(socketId: string, patch: unknown): BasicAck {
    const context = this.resolveRoomAndPlayer(socketId);
    if (context === null) {
      return { ok: false, error: 'You are not in a room.' };
    }

    const validated = validateRoomSettingsPatch(patch);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    const result = updateRoomSettings(
      context.room,
      context.playerId,
      validated.value,
      Date.now(),
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.onRoomStateChanged(context.room);
    return { ok: true };
  }

  public startGame(socketId: string): BasicAck {
    const context = this.resolveRoomAndPlayer(socketId);
    if (context === null) {
      return { ok: false, error: 'You are not in a room.' };
    }

    const result = engineStartGame(
      context.room,
      context.playerId,
      this.catalog,
      Date.now(),
      this.rng,
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.scheduleRoundTimer(context.room);
    this.onRoundStarted(context.room);
    this.onRoomStateChanged(context.room);
    return { ok: true };
  }

  public submitMovie(socketId: string, movieId: unknown): SubmitMovieAck {
    const context = this.resolveRoomAndPlayer(socketId);
    if (context === null) {
      return {
        ok: false,
        code: 'ROOM_NOT_FOUND',
        message: 'You are not currently in a room.',
      };
    }

    if (typeof movieId !== 'string' || movieId.trim().length === 0) {
      return {
        ok: false,
        code: 'MOVIE_NOT_FOUND',
        message: 'Please select a valid movie.',
      };
    }

    const result = engineSubmitMovie(
      context.room,
      context.playerId,
      movieId.trim(),
      this.catalog,
      Date.now(),
    );
    if (!result.ok) {
      return {
        ok: false,
        code: result.code,
        message: result.message,
      };
    }

    if (result.roundCompleted) {
      this.clearRoundTimer(context.room.roomCode);
      this.onRoundRevealed(context.room);
      this.onRoomStateChanged(context.room);
    } else if (context.room.currentRound?.gameMode === 'turn_based') {
      this.scheduleRoundTimer(context.room);
      this.onRoomStateChanged(context.room);
    } else {
      this.onRoomStateChanged(context.room);
    }

    return { ok: true, movie: result.movie };
  }

  public nextRound(socketId: string): BasicAck {
    const context = this.resolveRoomAndPlayer(socketId);
    if (context === null) {
      return { ok: false, error: 'You are not in a room.' };
    }

    const result = advanceFromReveal(
      context.room,
      context.playerId,
      this.catalog,
      Date.now(),
      this.rng,
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    if (result.phase === 'game_over') {
      this.clearRoundTimer(context.room.roomCode);
      this.onGameFinished(context.room);
      this.onRoomStateChanged(context.room);
    } else if (result.phase === 'round_active') {
      this.scheduleRoundTimer(context.room);
      this.onRoundStarted(context.room);
      this.onRoomStateChanged(context.room);
    } else {
      this.onRoomStateChanged(context.room);
    }

    return { ok: true };
  }

  public playAgain(socketId: string): BasicAck {
    const context = this.resolveRoomAndPlayer(socketId);
    if (context === null) {
      return { ok: false, error: 'You are not in a room.' };
    }

    const result = resetForPlayAgain(context.room, context.playerId, Date.now());
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.clearRoundTimer(context.room.roomCode);
    this.onRoomStateChanged(context.room);
    this.onToast(context.room.roomCode, {
      type: 'success',
      message: 'Lobby reset — ready for another showdown!',
    });

    return { ok: true };
  }

  public dispose(): void {
    for (const timer of this.roundTimers.values()) {
      clearTimeout(timer);
    }
    for (const timer of this.hostGraceTimers.values()) {
      clearTimeout(timer);
    }
    for (const timer of this.cleanupTimers.values()) {
      clearTimeout(timer);
    }
    this.roundTimers.clear();
    this.hostGraceTimers.clear();
    this.cleanupTimers.clear();
    this.rooms.clear();
    this.socketIndex.clear();
  }

  private resolveRoomAndPlayer(
    socketId: string,
  ): { room: RoomInternalState; playerId: string } | null {
    const membership = this.socketIndex.get(socketId);
    if (membership === undefined) {
      return null;
    }

    const room = this.rooms.get(membership.roomCode);
    if (room === undefined) {
      this.socketIndex.delete(socketId);
      return null;
    }

    return { room, playerId: membership.playerId };
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < MAX_ROOM_CODE_GENERATION_ATTEMPTS; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        const index = randomInt(0, ROOM_CODE_ALPHABET.length);
        code += ROOM_CODE_ALPHABET.charAt(index);
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }

    throw new Error('Failed to generate a unique room code.');
  }

  private scheduleRoundTimer(room: RoomInternalState): void {
    const roomCode = room.roomCode;
    this.clearRoundTimer(roomCode);

    if (
      room.phase !== 'round_active' ||
      room.currentRound === null ||
      room.currentRound.timerEndsAt === null
    ) {
      return;
    }

    const expectedRoundNumber = room.currentRound.roundNumber;
    const expectedTurnIndex = room.currentRound.activeTurnIndex;
    const expectedTimerEndsAt = room.currentRound.timerEndsAt;
    const delayMs = Math.max(0, expectedTimerEndsAt - Date.now());

    const timer = setTimeout(() => {
      if (this.roundTimers.get(roomCode) === timer) {
        this.roundTimers.delete(roomCode);
      }

      try {
        const liveRoom = this.rooms.get(roomCode);
        if (
          liveRoom === undefined ||
          liveRoom.phase !== 'round_active' ||
          liveRoom.currentRound === null
        ) {
          return;
        }

        // Guard against stale timers firing after state already advanced.
        if (
          liveRoom.currentRound.roundNumber !== expectedRoundNumber ||
          liveRoom.currentRound.activeTurnIndex !== expectedTurnIndex ||
          liveRoom.currentRound.timerEndsAt !== expectedTimerEndsAt
        ) {
          return;
        }

        const gameMode = liveRoom.currentRound.gameMode;
        const result = handleTimerExpired(liveRoom, this.catalog, Date.now());

        if (result.timedOutPlayerIds.length > 0) {
          if (gameMode === 'turn_based') {
            const timedOutId = result.timedOutPlayerIds[0]!;
            const timedOutPlayer = liveRoom.players.find((p) => p.id === timedOutId);
            const displayName = timedOutPlayer?.name ?? 'A player';
            this.onToast(roomCode, {
              type: 'warning',
              message: `${displayName} ran out of time!`,
            });
          } else {
            this.onToast(roomCode, {
              type: 'warning',
              message: 'Time is up! Revealing ratings...',
            });
          }
        }

        if (result.roundCompleted) {
          this.clearRoundTimer(roomCode);
          this.onRoundRevealed(liveRoom);
          this.onRoomStateChanged(liveRoom);
        } else if (result.turnAdvanced) {
          this.scheduleRoundTimer(liveRoom);
          this.onRoomStateChanged(liveRoom);
        } else {
          this.onRoomStateChanged(liveRoom);
        }
      } catch (err) {
        console.error(`[RoomManager] Error in round timer for room ${roomCode}:`, err);
      }
    }, delayMs);

    this.roundTimers.set(roomCode, timer);
  }

  private scheduleHostGraceTimer(roomCode: string, disconnectedHostId: string): void {
    this.clearHostGraceTimer(roomCode);

    const timer = setTimeout(() => {
      if (this.hostGraceTimers.get(roomCode) === timer) {
        this.hostGraceTimers.delete(roomCode);
      }

      try {
        const room = this.rooms.get(roomCode);
        if (room === undefined) {
          return;
        }

        const host = room.players.find((p) => p.id === room.hostPlayerId);
        if (host === undefined || host.id !== disconnectedHostId || host.connected) {
          return;
        }

        const newHost = transferHost(room, Date.now());
        if (newHost !== null) {
          this.onRoomStateChanged(room);
          this.onToast(roomCode, {
            type: 'info',
            message: `${newHost.name} is now the host`,
          });
        }
      } catch (err) {
        console.error(`[RoomManager] Error in host grace timer for room ${roomCode}:`, err);
      }
    }, this.hostReconnectGraceMs);

    this.hostGraceTimers.set(roomCode, timer);
  }

  private scheduleCleanupTimer(roomCode: string): void {
    this.clearCleanupTimer(roomCode);

    const timer = setTimeout(() => {
      try {
        if (this.cleanupTimers.get(roomCode) === timer) {
          this.cleanupTimers.delete(roomCode);
        }

        const room = this.rooms.get(roomCode);
        if (room === undefined) {
          return;
        }

        const allDisconnected = room.players.every((p) => !p.connected);
        if (allDisconnected) {
          this.deleteRoom(roomCode);
        }
      } catch (err) {
        console.error('[RoomManager] cleanup timer failed:', err);
      }
    }, this.emptyRoomTtlMs);

    this.cleanupTimers.set(roomCode, timer);
  }

  private clearRoundTimer(roomCode: string): void {
    const timer = this.roundTimers.get(roomCode);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.roundTimers.delete(roomCode);
    }
  }

  private clearHostGraceTimer(roomCode: string): void {
    const timer = this.hostGraceTimers.get(roomCode);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.hostGraceTimers.delete(roomCode);
    }
  }

  private clearCleanupTimer(roomCode: string): void {
    const timer = this.cleanupTimers.get(roomCode);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.cleanupTimers.delete(roomCode);
    }
  }

  private deleteRoom(roomCode: string): void {
    this.clearRoundTimer(roomCode);
    this.clearHostGraceTimer(roomCode);
    this.clearCleanupTimer(roomCode);

    for (const [sockId, membership] of this.socketIndex.entries()) {
      if (membership.roomCode === roomCode) {
        this.socketIndex.delete(sockId);
      }
    }

    this.rooms.delete(roomCode);
  }
}
