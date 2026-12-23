import type { AddressInfo } from 'node:net';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  io as ioClient,
  type Socket as ClientSocket,
} from 'socket.io-client';
import {
  MAX_PLAYERS,
  OPTIMAL_BONUS_POINTS,
  OTHER_VALID_POINTS,
  PLACEMENT_POINTS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type BasicAck,
  type CatalogMovie,
  type ChallengeType,
  type ClientToServerEvents,
  type CreateLobbyPayload,
  type JoinLobbyPayload,
  type JoinOrCreateAck,
  type ReconnectLobbyPayload,
  type RoomEventPayload,
  type RoomPublicState,
  type RoomSettings,
  type RoomToastPayload,
  type SearchMoviesAck,
  type ServerToClientEvents,
  type SubmitMovieAck,
} from '@cinema-showdown/shared';
import {
  createCatalogService,
  type ICatalogService,
} from '../catalog/catalogService.js';
import {
  projectRoomPublicState,
  type RoomInternalState,
} from '../game/gameEngine.js';
import {
  createServerApp,
  type CreateServerAppOptions,
  type ServerAppInstance,
} from '../index.js';
import { RoomManager } from '../lobby/roomManager.js';

// ---------------------------------------------------------------------------
// Anti-leak wire inspection helpers
// ---------------------------------------------------------------------------

const ACTIVE_ROUND_FORBIDDEN_KEYS = [
  'rating',
  'cast',
  'bestHighestMovieIds',
  'bestLowestMovieIds',
  'eligibleMovieIds',
  'highestRating',
  'lowestRating',
  'sessionToken',
  'socketId',
] as const;

const ALWAYS_FORBIDDEN_KEYS = [
  'cast',
  'bestHighestMovieIds',
  'bestLowestMovieIds',
  'eligibleMovieIds',
  'highestRating',
  'lowestRating',
  'sessionToken',
  'socketId',
] as const;

function collectForbiddenKeyPaths(
  value: unknown,
  forbidden: ReadonlySet<string>,
  currentPath = '$',
  hits: string[] = [],
): string[] {
  if (value === null || value === undefined || typeof value !== 'object') {
    return hits;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      collectForbiddenKeyPaths(value[i], forbidden, `${currentPath}[${i}]`, hits);
    }
    return hits;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const nextPath = `${currentPath}.${key}`;
    if (forbidden.has(key)) {
      hits.push(nextPath);
    }
    collectForbiddenKeyPaths(record[key], forbidden, nextPath, hits);
  }

  return hits;
}

function findActiveRoundSecretLeaks(payload: unknown): string[] {
  const leaks: string[] = [];
  const json = JSON.stringify(payload);
  for (const key of ACTIVE_ROUND_FORBIDDEN_KEYS) {
    if (json.includes(`"${key}":`)) {
      leaks.push(`JSON key "${key}" present`);
    }
  }
  const pathHits = collectForbiddenKeyPaths(
    payload,
    new Set<string>(ACTIVE_ROUND_FORBIDDEN_KEYS),
  );
  for (const hit of pathHits) {
    leaks.push(`Object path ${hit}`);
  }
  return leaks;
}

function assertNoActiveRoundSecretLeaks(payload: unknown, context: string): void {
  const json = JSON.stringify(payload);
  for (const key of ACTIVE_ROUND_FORBIDDEN_KEYS) {
    expect(json, `${context} leaked "${key}" in JSON`).not.toContain(`"${key}":`);
  }
  const pathHits = collectForbiddenKeyPaths(
    payload,
    new Set<string>(ACTIVE_ROUND_FORBIDDEN_KEYS),
  );
  expect(pathHits, `${context} leaked forbidden object keys`).toEqual([]);
}

function assertNoAlwaysForbiddenKeys(payload: unknown, context: string): void {
  const json = JSON.stringify(payload);
  for (const key of ALWAYS_FORBIDDEN_KEYS) {
    expect(json, `${context} leaked "${key}" in JSON`).not.toContain(`"${key}":`);
  }
  const pathHits = collectForbiddenKeyPaths(
    payload,
    new Set<string>(ALWAYS_FORBIDDEN_KEYS),
  );
  expect(pathHits, `${context} leaked forbidden object keys`).toEqual([]);
}

// ---------------------------------------------------------------------------
// Deterministic RNG & real-catalog selection helpers
// ---------------------------------------------------------------------------

function createSequenceRng(sequence: readonly number[]): () => number {
  let index = 0;
  return () => {
    const value = sequence[index % sequence.length] ?? 0;
    index += 1;
    return value;
  };
}

function toRatingKey(rating: number): number {
  return Math.round(rating * 100);
}

function getEligibleMoviesForActor(
  catalog: ICatalogService,
  actorId: string,
): CatalogMovie[] {
  const actor = catalog.getActorById(actorId);
  if (actor === undefined) {
    throw new Error(`Expected actor "${actorId}" to exist in real catalog.`);
  }

  const seen = new Set<string>();
  const movies: CatalogMovie[] = [];
  for (const movieId of actor.eligibleMovieIds) {
    if (seen.has(movieId)) {
      continue;
    }
    const movie = catalog.getMovieById(movieId);
    if (movie !== undefined) {
      seen.add(movieId);
      movies.push(movie);
    }
  }
  return movies;
}

function sortByChallengeBestFirst(
  movies: readonly CatalogMovie[],
  challenge: ChallengeType,
): CatalogMovie[] {
  return [...movies].sort((a, b) => {
    const diff =
      challenge === 'highest'
        ? toRatingKey(b.rating) - toRatingKey(a.rating)
        : toRatingKey(a.rating) - toRatingKey(b.rating);
    if (diff !== 0) {
      return diff;
    }
    return a.popularityRank - b.popularityRank;
  });
}

function findInvalidMovieForActor(
  catalog: ICatalogService,
  actorId: string,
): CatalogMovie {
  const probeQueries = [
    'parasite',
    'spirited away',
    'your name',
    'oldboy',
    'the godfather',
    'inception',
    'amélie',
    'in the mood for love',
  ];

  for (const query of probeQueries) {
    const matches = catalog.searchMovies(query, 10);
    for (const summary of matches) {
      if (!catalog.isActorInMovie(actorId, summary.id)) {
        const full = catalog.getMovieById(summary.id);
        if (full !== undefined) {
          return full;
        }
      }
    }
  }

  throw new Error(`Failed to locate an invalid movie for actor "${actorId}".`);
}

function pickDistinctRatingMovies(
  catalog: ICatalogService,
  actorId: string,
  challenge: ChallengeType,
  count: number,
  options: { includeOptimal: boolean },
): CatalogMovie[] {
  const optimal = catalog.getOptimalMovies(actorId, challenge);
  const sorted = sortByChallengeBestFirst(
    getEligibleMoviesForActor(catalog, actorId),
    challenge,
  );

  const picked: CatalogMovie[] = [];
  const usedRatingKeys = new Set<number>();

  for (const movie of sorted) {
    const isOptimal = optimal.optimalMovieIds.has(movie.id);
    if (!options.includeOptimal && isOptimal) {
      continue;
    }
    if (options.includeOptimal && picked.length === 0 && !isOptimal) {
      continue;
    }

    const key = toRatingKey(movie.rating);
    if (usedRatingKeys.has(key)) {
      continue;
    }
    usedRatingKeys.add(key);
    picked.push(movie);
    if (picked.length === count) {
      return picked;
    }
  }

  throw new Error(
    `Could not find ${count} distinct-rating movies for actor "${actorId}" (${challenge}).`,
  );
}

function findNonOptimalTiedPair(
  catalog: ICatalogService,
  actorId: string,
  challenge: ChallengeType,
): [CatalogMovie, CatalogMovie] {
  const optimal = catalog.getOptimalMovies(actorId, challenge);
  const sorted = sortByChallengeBestFirst(
    getEligibleMoviesForActor(catalog, actorId),
    challenge,
  );

  const byRating = new Map<number, CatalogMovie[]>();
  for (const movie of sorted) {
    if (optimal.optimalMovieIds.has(movie.id)) {
      continue;
    }
    const key = toRatingKey(movie.rating);
    const group = byRating.get(key) ?? [];
    group.push(movie);
    byRating.set(key, group);
    if (group.length >= 2) {
      return [group[0]!, group[1]!];
    }
  }

  throw new Error(
    `Could not find a non-optimal tied rating pair for actor "${actorId}" (${challenge}).`,
  );
}

// ---------------------------------------------------------------------------
// Buffered Socket.IO TestClient harness
// ---------------------------------------------------------------------------

type TypedClientSocket = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

interface EventCursor {
  roomState: number;
  roundStarted: number;
  roundRevealed: number;
  gameFinished: number;
  toast: number;
}

class EventBuffer<T> {
  public readonly items: T[] = [];
  private waiters: Array<{
    fromIndex: number;
    predicate: (item: T) => boolean;
    resolve: (item: T) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  public push(item: T): void {
    const index = this.items.length;
    this.items.push(item);

    const remaining: typeof this.waiters = [];
    for (const waiter of this.waiters) {
      if (index >= waiter.fromIndex && waiter.predicate(item)) {
        clearTimeout(waiter.timer);
        waiter.resolve(item);
      } else {
        remaining.push(waiter);
      }
    }
    this.waiters = remaining;
  }

  public waitFor(
    predicate: (item: T) => boolean,
    fromIndex = 0,
    timeoutMs = 3000,
    label = 'event',
  ): Promise<T> {
    for (let i = fromIndex; i < this.items.length; i += 1) {
      const existing = this.items[i]!;
      if (predicate(existing)) {
        return Promise.resolve(existing);
      }
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer);
        reject(
          new Error(
            `Timed out after ${timeoutMs}ms waiting for ${label} (fromIndex=${fromIndex}, buffered=${this.items.length})`,
          ),
        );
      }, timeoutMs);

      this.waiters.push({ fromIndex, predicate, resolve, reject, timer });
    });
  }

  public clearWaiters(): void {
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
    }
    this.waiters = [];
  }
}

function emitWithAck<T>(
  emitFn: (cb: (res: T) => void) => void,
  label: string,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for ack: ${label}`));
      }
    }, timeoutMs);

    emitFn((res) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(res);
      }
    });
  });
}

class TestClient {
  public readonly socket: TypedClientSocket;
  public readonly roomStates = new EventBuffer<RoomPublicState>();
  public readonly roundStarted = new EventBuffer<RoomEventPayload>();
  public readonly roundRevealed = new EventBuffer<RoomEventPayload>();
  public readonly gameFinished = new EventBuffer<RoomEventPayload>();
  public readonly toasts = new EventBuffer<RoomToastPayload>();
  public readonly leakViolations: string[] = [];
  public activeRoundWireChecks = 0;

  constructor(socket: TypedClientSocket) {
    this.socket = socket;

    this.socket.on('room:state', (state) => {
      if (state.phase === 'round_active') {
        this.activeRoundWireChecks += 1;
        const leaks = findActiveRoundSecretLeaks(state);
        for (const leak of leaks) {
          this.leakViolations.push(`room:state(round_active): ${leak}`);
        }
      }
      this.roomStates.push(state);
    });

    this.socket.on('round:started', (payload) => {
      this.activeRoundWireChecks += 1;
      const leaks = findActiveRoundSecretLeaks(payload);
      for (const leak of leaks) {
        this.leakViolations.push(`round:started: ${leak}`);
      }
      this.roundStarted.push(payload);
    });

    this.socket.on('round:revealed', (payload) => {
      this.roundRevealed.push(payload);
    });

    this.socket.on('game:finished', (payload) => {
      this.gameFinished.push(payload);
    });

    this.socket.on('room:toast', (payload) => {
      this.toasts.push(payload);
    });
  }

  public mark(): EventCursor {
    return {
      roomState: this.roomStates.items.length,
      roundStarted: this.roundStarted.items.length,
      roundRevealed: this.roundRevealed.items.length,
      gameFinished: this.gameFinished.items.length,
      toast: this.toasts.items.length,
    };
  }

  public waitForRoomState(
    predicate: (state: RoomPublicState) => boolean,
    fromIndex = 0,
    label = 'room:state',
  ): Promise<RoomPublicState> {
    return this.roomStates.waitFor(predicate, fromIndex, 3000, label);
  }

  public waitForRoundStarted(
    predicate: (payload: RoomEventPayload) => boolean = () => true,
    fromIndex = 0,
    label = 'round:started',
  ): Promise<RoomEventPayload> {
    return this.roundStarted.waitFor(predicate, fromIndex, 3000, label);
  }

  public waitForRoundRevealed(
    predicate: (payload: RoomEventPayload) => boolean = () => true,
    fromIndex = 0,
    label = 'round:revealed',
  ): Promise<RoomEventPayload> {
    return this.roundRevealed.waitFor(predicate, fromIndex, 3000, label);
  }

  public waitForGameFinished(
    predicate: (payload: RoomEventPayload) => boolean = () => true,
    fromIndex = 0,
    label = 'game:finished',
  ): Promise<RoomEventPayload> {
    return this.gameFinished.waitFor(predicate, fromIndex, 3000, label);
  }

  public waitForToast(
    predicate: (payload: RoomToastPayload) => boolean = () => true,
    fromIndex = 0,
    label = 'room:toast',
  ): Promise<RoomToastPayload> {
    return this.toasts.waitFor(predicate, fromIndex, 3000, label);
  }

  public createLobby(payload: CreateLobbyPayload): Promise<JoinOrCreateAck> {
    return emitWithAck<JoinOrCreateAck>(
      (cb) => this.socket.emit('lobby:create', payload, cb),
      'lobby:create',
    );
  }

  public joinLobby(payload: JoinLobbyPayload): Promise<JoinOrCreateAck> {
    return emitWithAck<JoinOrCreateAck>(
      (cb) => this.socket.emit('lobby:join', payload, cb),
      'lobby:join',
    );
  }

  public reconnectLobby(payload: ReconnectLobbyPayload): Promise<JoinOrCreateAck> {
    return emitWithAck<JoinOrCreateAck>(
      (cb) => this.socket.emit('lobby:reconnect', payload, cb),
      'lobby:reconnect',
    );
  }

  public leaveLobby(): Promise<BasicAck> {
    return emitWithAck<BasicAck>(
      (cb) => this.socket.emit('lobby:leave', cb),
      'lobby:leave',
    );
  }

  public updateSettings(patch: Partial<RoomSettings>): Promise<BasicAck> {
    return emitWithAck<BasicAck>(
      (cb) => this.socket.emit('lobby:updateSettings', patch, cb),
      'lobby:updateSettings',
    );
  }

  public startGame(): Promise<BasicAck> {
    return emitWithAck<BasicAck>(
      (cb) => this.socket.emit('game:start', cb),
      'game:start',
    );
  }

  public submitMovie(movieId: string): Promise<SubmitMovieAck> {
    return emitWithAck<SubmitMovieAck>(
      (cb) => this.socket.emit('game:submitMovie', { movieId }, cb),
      'game:submitMovie',
    );
  }

  public nextRound(): Promise<BasicAck> {
    return emitWithAck<BasicAck>(
      (cb) => this.socket.emit('game:nextRound', cb),
      'game:nextRound',
    );
  }

  public playAgain(): Promise<BasicAck> {
    return emitWithAck<BasicAck>(
      (cb) => this.socket.emit('game:playAgain', cb),
      'game:playAgain',
    );
  }

  public searchMovies(query: string, limit?: number): Promise<SearchMoviesAck> {
    return emitWithAck<SearchMoviesAck>(
      (cb) => this.socket.emit('catalog:search', { query, limit }, cb),
      'catalog:search',
    );
  }

  public async disconnect(): Promise<void> {
    this.roomStates.clearWaiters();
    this.roundStarted.clearWaiters();
    this.roundRevealed.clearWaiters();
    this.gameFinished.clearWaiters();
    this.toasts.clearWaiters();

    if (!this.socket.connected) {
      this.socket.close();
      return;
    }

    await new Promise<void>((resolve) => {
      const fallback = setTimeout(resolve, 500);
      this.socket.once('disconnect', () => {
        clearTimeout(fallback);
        resolve();
      });
      this.socket.disconnect();
    });
  }
}

// ---------------------------------------------------------------------------
// Integration Test Suite
// ---------------------------------------------------------------------------

describe('Cinema Showdown Multiplayer Integration', () => {
  let sharedCatalog: ICatalogService;

  beforeAll(() => {
    sharedCatalog = createCatalogService();
  });

  // -------------------------------------------------------------------------
  // Real Socket.IO Server Integration Tests
  // -------------------------------------------------------------------------

  describe('Real Socket.IO Server & Clients', () => {
    const activeServers: ServerAppInstance[] = [];
    const activeClients: TestClient[] = [];

    async function startServer(
      options: Partial<CreateServerAppOptions> = {},
    ): Promise<{ server: ServerAppInstance; url: string }> {
      const server = createServerApp({
        catalog: sharedCatalog,
        serveStatic: false,
        hostReconnectGraceMs: 250,
        ...options,
      });
      activeServers.push(server);

      await new Promise<void>((resolve, reject) => {
        server.httpServer.once('error', reject);
        server.httpServer.listen(0, '127.0.0.1', () => {
          server.httpServer.off('error', reject);
          resolve();
        });
      });

      const address = server.httpServer.address() as AddressInfo | null;
      if (address === null || typeof address === 'string') {
        throw new Error('Failed to bind ephemeral port.');
      }

      return {
        server,
        url: `http://127.0.0.1:${address.port}`,
      };
    }

    async function connectClient(url: string): Promise<TestClient> {
      const socket: TypedClientSocket = ioClient(url, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });

      const client = new TestClient(socket);
      activeClients.push(client);

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out connecting socket to ${url}`));
        }, 3000);

        socket.once('connect', () => {
          clearTimeout(timer);
          resolve();
        });
        socket.once('connect_error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      return client;
    }

    afterEach(async () => {
      const clientsToClose = activeClients.splice(0, activeClients.length);
      await Promise.all(clientsToClose.map((client) => client.disconnect()));

      const serversToClose = activeServers.splice(0, activeServers.length);
      await Promise.all(serversToClose.map((server) => server.close()));
    });

    // =======================================================================
    // 1. Lobby & Capacity (2–8 players)
    // =======================================================================

    describe('Lobby & Capacity (2–8 players)', () => {
      it('creates a 6-char room code, joins up to 8 concurrent clients, rejects 9th client, and rejects case-insensitive duplicate usernames', async () => {
        const { url } = await startServer();

        const host = await connectClient(url);
        const createAck = await host.createLobby({ username: 'Alice' });
        expect(createAck.ok).toBe(true);
        if (!createAck.ok) {
          throw new Error(createAck.error);
        }

        const { roomCode } = createAck.room;
        expect(roomCode).toHaveLength(ROOM_CODE_LENGTH);
        const alphabetSet = new Set(ROOM_CODE_ALPHABET.split(''));
        for (const ch of roomCode) {
          expect(alphabetSet.has(ch)).toBe(true);
        }
        expect(createAck.room.phase).toBe('lobby');
        expect(createAck.room.players).toHaveLength(1);
        expect(createAck.room.players[0]?.isHost).toBe(true);
        assertNoActiveRoundSecretLeaks(createAck.room, 'lobby:create ack room');

        // Cannot start with fewer than 2 players
        const soloStartAck = await host.startGame();
        expect(soloStartAck.ok).toBe(false);

        // Reject duplicate case-insensitive username ("aLiCe")
        const dupClient = await connectClient(url);
        const dupAck = await dupClient.joinLobby({
          roomCode: roomCode.toLowerCase(),
          username: 'aLiCe',
        });
        expect(dupAck.ok).toBe(false);
        if (!dupAck.ok) {
          expect(dupAck.error).toMatch(/already taken/i);
        }

        // Join 7 more concurrent clients (bringing total to MAX_PLAYERS = 8)
        const joiners = await Promise.all(
          Array.from({ length: MAX_PLAYERS - 1 }, () => connectClient(url)),
        );
        const hostMark = host.mark();

        const joinAcks = await Promise.all(
          joiners.map((client, idx) =>
            client.joinLobby({
              roomCode: idx % 2 === 0 ? roomCode.toLowerCase() : roomCode,
              username: `Player${idx + 2}`,
            }),
          ),
        );

        for (const ack of joinAcks) {
          expect(ack.ok).toBe(true);
          if (ack.ok) {
            assertNoActiveRoundSecretLeaks(ack.room, 'lobby:join ack room');
          }
        }

        const fullRoomState = await host.waitForRoomState(
          (state) => state.players.length === MAX_PLAYERS,
          hostMark.roomState,
          'full 8-player lobby state',
        );
        expect(fullRoomState.players).toHaveLength(MAX_PLAYERS);
        expect(fullRoomState.players.map((p) => p.seatIndex)).toEqual([
          0, 1, 2, 3, 4, 5, 6, 7,
        ]);

        // 9th client is cleanly rejected
        const ninthClient = await connectClient(url);
        const ninthAck = await ninthClient.joinLobby({
          roomCode,
          username: 'Player9',
        });
        expect(ninthAck.ok).toBe(false);
        if (!ninthAck.ok) {
          expect(ninthAck.error).toMatch(/full/i);
        }
      });

      it('rejects non-host settings updates and broadcasts host settings updates to all connected clients', async () => {
        const { url } = await startServer();

        const p1 = await connectClient(url);
        const p2 = await connectClient(url);
        const p3 = await connectClient(url);

        const c1 = await p1.createLobby({ username: 'HostOne' });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;

        const j2 = await p2.joinLobby({ roomCode, username: 'GuestTwo' });
        const j3 = await p3.joinLobby({ roomCode, username: 'GuestThree' });
        expect(j2.ok).toBe(true);
        expect(j3.ok).toBe(true);

        // Non-host cannot update settings
        const nonHostUpdate = await p2.updateSettings({
          totalRounds: 3,
          gameMode: 'simultaneous',
        });
        expect(nonHostUpdate.ok).toBe(false);
        if (!nonHostUpdate.ok) {
          expect(nonHostUpdate.error).toMatch(/only the host/i);
        }

        // Non-host cannot start the game
        const nonHostStart = await p2.startGame();
        expect(nonHostStart.ok).toBe(false);

        // Host updates settings -> all 3 clients receive updated room:state
        const marks = [p1.mark(), p2.mark(), p3.mark()];
        const hostUpdate = await p1.updateSettings({
          totalRounds: 3,
          turnDurationSec: 45,
          difficulty: 'easy',
          gameMode: 'simultaneous',
        });
        expect(hostUpdate.ok).toBe(true);

        const expectedSettings: RoomSettings = {
          totalRounds: 3,
          turnDurationSec: 45,
          difficulty: 'easy',
          gameMode: 'simultaneous',
        };

        const states = await Promise.all([
          p1.waitForRoomState(
            (s) =>
              s.settings.totalRounds === 3 &&
              s.settings.gameMode === 'simultaneous' &&
              s.settings.difficulty === 'easy' &&
              s.settings.turnDurationSec === 45,
            marks[0]!.roomState,
            'p1 updated settings',
          ),
          p2.waitForRoomState(
            (s) =>
              s.settings.totalRounds === 3 &&
              s.settings.gameMode === 'simultaneous' &&
              s.settings.difficulty === 'easy' &&
              s.settings.turnDurationSec === 45,
            marks[1]!.roomState,
            'p2 updated settings',
          ),
          p3.waitForRoomState(
            (s) =>
              s.settings.totalRounds === 3 &&
              s.settings.gameMode === 'simultaneous' &&
              s.settings.difficulty === 'easy' &&
              s.settings.turnDurationSec === 45,
            marks[2]!.roomState,
            'p3 updated settings',
          ),
        ]);

        for (const state of states) {
          expect(state.settings).toEqual(expectedSettings);
        }
      });
    });

    // =======================================================================
    // 2. Full 3-Player Turn-Based 3-Round Game (+ 4-Player 100/75/50/25 check)
    // =======================================================================

    describe('Turn-Based Multiplayer Game', () => {
      it('runs a full 3-player, 3-round game with turn rotation, non-repeating actors, Option B retry, duplicate blocking, zero leaks, tie scoring, +50 optimal bonus, game_over, and playAgain reset', async () => {
        // Deterministic sequence:
        // Round 1: actor index 0, challenge 'highest' (0.1 < 0.5)
        // Round 2: actor index 0 (from remaining pool), challenge 'lowest' (0.9 >= 0.5)
        // Round 3: actor index 0 (from remaining pool), challenge 'highest' (0.2 < 0.5)
        const { url } = await startServer({
          rng: createSequenceRng([0.0, 0.1, 0.0, 0.9, 0.0, 0.2]),
        });

        const p1 = await connectClient(url);
        const p2 = await connectClient(url);
        const p3 = await connectClient(url);
        const clients = [p1, p2, p3];

        const c1 = await p1.createLobby({
          username: 'Alice',
          settings: {
            totalRounds: 3,
            turnDurationSec: 30,
            difficulty: 'easy',
            gameMode: 'turn_based',
          },
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;
        const p1Id = c1.playerId;

        const j2 = await p2.joinLobby({ roomCode, username: 'Bob' });
        const j3 = await p3.joinLobby({ roomCode, username: 'Charlie' });
        expect(j2.ok).toBe(true);
        expect(j3.ok).toBe(true);
        if (!j2.ok || !j3.ok) throw new Error('Failed to join lobby');
        const p2Id = j2.playerId;
        const p3Id = j3.playerId;

        const clientByPlayerId = new Map<string, TestClient>([
          [p1Id, p1],
          [p2Id, p2],
          [p3Id, p3],
        ]);

        // Verify catalog:search over Socket.IO returns rating-free results with zero secret leaks
        const searchAck = await p1.searchMovies('godfather', 10);
        expect(searchAck.ok).toBe(true);
        if (!searchAck.ok) throw new Error(searchAck.error);
        expect(searchAck.results.length).toBeGreaterThan(0);
        expect(searchAck.results[0]?.title).toBe('The Godfather');
        assertNoActiveRoundSecretLeaks(searchAck, 'catalog:search ack');

        const seenActorIds: string[] = [];

        // -------------------------------------------------------------------
        // ROUND 1: [P1, P2, P3]
        // - P1 triggers Option B invalid retry -> retries with Optimal movie (+50 bonus)
        // - P2 triggers server-side duplicate rejection -> retries with tied movie A
        // - P3 submits tied movie B (same exact Letterboxd rating as P2 -> equal 2nd-place 75 pts)
        // -------------------------------------------------------------------
        const r1Marks = clients.map((c) => c.mark());
        const startAck = await p1.startGame();
        expect(startAck.ok).toBe(true);

        const r1StartedEvents = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundStarted(
              (ev) => ev.room.currentRound?.roundNumber === 1,
              r1Marks[idx]!.roundStarted,
              'round 1 started',
            ),
          ),
        );

        const r1 = r1StartedEvents[0]!.room.currentRound!;
        expect(r1.roundNumber).toBe(1);
        expect(r1.totalRounds).toBe(3);
        expect(r1.gameMode).toBe('turn_based');
        expect(r1.challenge).toBe('highest');
        expect(r1.turnOrder).toEqual([p1Id, p2Id, p3Id]);
        expect(r1.activePlayerId).toBe(p1Id);
        expect(r1.activeTurnIndex).toBe(0);
        seenActorIds.push(r1.actor.id);

        for (const ev of r1StartedEvents) {
          assertNoActiveRoundSecretLeaks(ev.room, 'round 1 started room');
        }

        // Out-of-turn submission rejected cleanly
        const r1Optimal = sharedCatalog.getOptimalMovies(r1.actor.id, r1.challenge);
        const outOfTurnAck = await p2.submitMovie(r1Optimal.bestPossibleMovie.id);
        expect(outOfTurnAck.ok).toBe(false);
        if (!outOfTurnAck.ok) {
          expect(outOfTurnAck.code).toBe('NOT_YOUR_TURN');
        }

        // Option B invalid submission: P1 picks a movie the actor is NOT in
        const invalidMovie = findInvalidMovieForActor(sharedCatalog, r1.actor.id);
        const invalidAck = await p1.submitMovie(invalidMovie.id);
        expect(invalidAck.ok).toBe(false);
        if (!invalidAck.ok) {
          expect(invalidAck.code).toBe('ACTOR_NOT_IN_MOVIE');
        }

        // Verify turn did NOT advance after Option B rejection (P2 is still blocked)
        const p2StillBlockedAck = await p2.submitMovie(r1Optimal.bestPossibleMovie.id);
        expect(p2StillBlockedAck.ok).toBe(false);
        if (!p2StillBlockedAck.ok) {
          expect(p2StillBlockedAck.code).toBe('NOT_YOUR_TURN');
        }

        // P1 retries with optimal movie and succeeds
        const afterInvalidMarks = clients.map((c) => c.mark());
        const p1RetryAck = await p1.submitMovie(r1Optimal.bestPossibleMovie.id);
        expect(p1RetryAck.ok).toBe(true);
        if (!p1RetryAck.ok) throw new Error(p1RetryAck.message);
        assertNoActiveRoundSecretLeaks(p1RetryAck, 'p1 submitMovie ack');

        const afterP1States = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoomState(
              (s) =>
                s.phase === 'round_active' &&
                s.currentRound?.activePlayerId === p2Id &&
                s.currentRound.pickedMovies.length === 1,
              afterInvalidMarks[idx]!.roomState,
              'turn advanced to P2',
            ),
          ),
        );
        expect(afterP1States[0]!.currentRound?.pickedMovies[0]?.id).toBe(
          r1Optimal.bestPossibleMovie.id,
        );

        // Server-side duplicate blocking: P2 submits the exact same movie ID as P1
        const dupPickAck = await p2.submitMovie(r1Optimal.bestPossibleMovie.id);
        expect(dupPickAck.ok).toBe(false);
        if (!dupPickAck.ok) {
          expect(dupPickAck.code).toBe('MOVIE_ALREADY_PICKED');
        }

        // Turn remains on P2 — verify P3 is still blocked before P2 submits tiedMovieA
        const [tiedMovieA, tiedMovieB] = findNonOptimalTiedPair(
          sharedCatalog,
          r1.actor.id,
          r1.challenge,
        );
        expect(tiedMovieA.id).not.toBe(tiedMovieB.id);
        expect(toRatingKey(tiedMovieA.rating)).toBe(toRatingKey(tiedMovieB.rating));

        const p3StillBlockedAck = await p3.submitMovie(tiedMovieB.id);
        expect(p3StillBlockedAck.ok).toBe(false);
        if (!p3StillBlockedAck.ok) {
          expect(p3StillBlockedAck.code).toBe('NOT_YOUR_TURN');
        }

        const afterDupMarks = clients.map((c) => c.mark());
        const p2Ack = await p2.submitMovie(tiedMovieA.id);
        expect(p2Ack.ok).toBe(true);

        await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoomState(
              (s) =>
                s.phase === 'round_active' &&
                s.currentRound?.activePlayerId === p3Id &&
                s.currentRound.pickedMovies.length === 2,
              afterDupMarks[idx]!.roomState,
              'turn advanced to P3',
            ),
          ),
        );

        // P3 submits tiedMovieB -> triggers round 1 reveal
        const r1RevealMarks = clients.map((c) => c.mark());
        const p3Ack = await p3.submitMovie(tiedMovieB.id);
        expect(p3Ack.ok).toBe(true);

        const r1Reveals = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundRevealed(
              (ev) => ev.room.lastReveal?.roundNumber === 1,
              r1RevealMarks[idx]!.roundRevealed,
              'round 1 revealed',
            ),
          ),
        );

        const reveal1 = r1Reveals[0]!.room.lastReveal!;
        expect(r1Reveals[0]!.room.phase).toBe('round_reveal');
        expect(reveal1.isLastRound).toBe(false);
        expect(reveal1.bestPossibleMovie.id).toBe(r1Optimal.bestPossibleMovie.id);
        expect(reveal1.bestPossibleMovie.rating).toBeGreaterThan(0);
        expect(reveal1.bestPossibleMovie.rating).toBeLessThanOrEqual(5);
        expect(reveal1.bestPossibleMovie.posterUrl).toBeTruthy();
        assertNoAlwaysForbiddenKeys(r1Reveals[0]!.room, 'round 1 reveal');

        const r1SubByPlayer = new Map(
          reveal1.submissions.map((sub) => [sub.playerId, sub]),
        );

        const r1P1 = r1SubByPlayer.get(p1Id)!;
        expect(r1P1.status).toBe('submitted');
        expect(r1P1.placement).toBe(1);
        expect(r1P1.basePoints).toBe(PLACEMENT_POINTS[0]);
        expect(r1P1.optimalBonus).toBe(OPTIMAL_BONUS_POINTS);
        expect(r1P1.totalRoundPoints).toBe(150);
        expect(r1P1.isOptimalAnswer).toBe(true);
        expect(r1P1.movie?.rating).toBe(r1Optimal.bestPossibleMovie.rating);
        expect(r1P1.movie?.posterUrl).toBeTruthy();

        const r1P2 = r1SubByPlayer.get(p2Id)!;
        const r1P3 = r1SubByPlayer.get(p3Id)!;
        expect(r1P2.placement).toBe(2);
        expect(r1P3.placement).toBe(2);
        expect(r1P2.basePoints).toBe(PLACEMENT_POINTS[1]);
        expect(r1P3.basePoints).toBe(PLACEMENT_POINTS[1]);
        expect(r1P2.optimalBonus).toBe(0);
        expect(r1P3.optimalBonus).toBe(0);
        expect(r1P2.totalRoundPoints).toBe(75);
        expect(r1P3.totalRoundPoints).toBe(75);
        expect(r1P2.movie?.rating).toBe(tiedMovieA.rating);
        expect(r1P3.movie?.rating).toBe(tiedMovieB.rating);

        // Non-host cannot advance round
        const nonHostNext = await p2.nextRound();
        expect(nonHostNext.ok).toBe(false);

        // -------------------------------------------------------------------
        // ROUND 2: Turn order rotates to [P2, P3, P1] (challenge: 'lowest')
        // -------------------------------------------------------------------
        const r2Marks = clients.map((c) => c.mark());
        const nextTo2Ack = await p1.nextRound();
        expect(nextTo2Ack.ok).toBe(true);

        const r2StartedEvents = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundStarted(
              (ev) => ev.room.currentRound?.roundNumber === 2,
              r2Marks[idx]!.roundStarted,
              'round 2 started',
            ),
          ),
        );

        const r2 = r2StartedEvents[0]!.room.currentRound!;
        expect(r2.roundNumber).toBe(2);
        expect(r2.challenge).toBe('lowest');
        expect(r2.turnOrder).toEqual([p2Id, p3Id, p1Id]);
        expect(r2.activePlayerId).toBe(p2Id);
        seenActorIds.push(r2.actor.id);

        // Pick 3 strictly distinct non-optimal ratings so P2=1st(100), P3=2nd(75), P1=3rd(50)
        const r2Movies = pickDistinctRatingMovies(
          sharedCatalog,
          r2.actor.id,
          r2.challenge,
          3,
          { includeOptimal: false },
        );

        const r2RevealMarks = clients.map((c) => c.mark());
        for (let i = 0; i < r2.turnOrder.length; i += 1) {
          const actingPlayerId = r2.turnOrder[i]!;
          const actingClient = clientByPlayerId.get(actingPlayerId)!;
          const submitAck = await actingClient.submitMovie(r2Movies[i]!.id);
          expect(submitAck.ok).toBe(true);
        }

        const r2Reveals = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundRevealed(
              (ev) => ev.room.lastReveal?.roundNumber === 2,
              r2RevealMarks[idx]!.roundRevealed,
              'round 2 revealed',
            ),
          ),
        );

        const reveal2 = r2Reveals[0]!.room.lastReveal!;
        expect(reveal2.isLastRound).toBe(false);
        const r2SubByPlayer = new Map(
          reveal2.submissions.map((sub) => [sub.playerId, sub]),
        );
        expect(r2SubByPlayer.get(p2Id)?.placement).toBe(1);
        expect(r2SubByPlayer.get(p2Id)?.totalRoundPoints).toBe(100);
        expect(r2SubByPlayer.get(p3Id)?.placement).toBe(2);
        expect(r2SubByPlayer.get(p3Id)?.totalRoundPoints).toBe(75);
        expect(r2SubByPlayer.get(p1Id)?.placement).toBe(3);
        expect(r2SubByPlayer.get(p1Id)?.totalRoundPoints).toBe(50);

        // -------------------------------------------------------------------
        // ROUND 3: Turn order rotates to [P3, P1, P2] (final round)
        // -------------------------------------------------------------------
        const r3Marks = clients.map((c) => c.mark());
        const nextTo3Ack = await p1.nextRound();
        expect(nextTo3Ack.ok).toBe(true);

        const r3StartedEvents = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundStarted(
              (ev) => ev.room.currentRound?.roundNumber === 3,
              r3Marks[idx]!.roundStarted,
              'round 3 started',
            ),
          ),
        );

        const r3 = r3StartedEvents[0]!.room.currentRound!;
        expect(r3.roundNumber).toBe(3);
        expect(r3.turnOrder).toEqual([p3Id, p1Id, p2Id]);
        expect(r3.activePlayerId).toBe(p3Id);
        seenActorIds.push(r3.actor.id);

        // Verify strictly non-repeating actors across all 3 rounds
        expect(new Set(seenActorIds).size).toBe(3);

        // P3 gets optimal (1st + 50 = 150), P1 gets 2nd (75), P2 gets 3rd (50)
        const r3Movies = pickDistinctRatingMovies(
          sharedCatalog,
          r3.actor.id,
          r3.challenge,
          3,
          { includeOptimal: true },
        );

        const r3RevealMarks = clients.map((c) => c.mark());
        for (let i = 0; i < r3.turnOrder.length; i += 1) {
          const actingPlayerId = r3.turnOrder[i]!;
          const actingClient = clientByPlayerId.get(actingPlayerId)!;
          const submitAck = await actingClient.submitMovie(r3Movies[i]!.id);
          expect(submitAck.ok).toBe(true);
        }

        const r3Reveals = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundRevealed(
              (ev) => ev.room.lastReveal?.roundNumber === 3,
              r3RevealMarks[idx]!.roundRevealed,
              'round 3 revealed',
            ),
          ),
        );

        const reveal3 = r3Reveals[0]!.room.lastReveal!;
        expect(reveal3.isLastRound).toBe(true);

        // Host calls game:nextRound after final reveal -> game:finished (phase === 'game_over')
        const finishMarks = clients.map((c) => c.mark());
        const finishAck = await p1.nextRound();
        expect(finishAck.ok).toBe(true);

        const finishedEvents = await Promise.all(
          clients.map((client, idx) =>
            client.waitForGameFinished(
              (ev) => ev.room.phase === 'game_over',
              finishMarks[idx]!.gameFinished,
              'game:finished',
            ),
          ),
        );

        const finalRoom = finishedEvents[0]!.room;
        expect(finalRoom.phase).toBe('game_over');
        expect(finalRoom.roundHistoryCount).toBe(3);
        // Cumulative totals:
        // P1: 150 + 50 + 75 = 275 (1 optimal hit, 1 round won)
        // P2: 75 + 100 + 50 = 225 (0 optimal hits, 1 round won)
        // P3: 75 + 75 + 150 = 300 (1 optimal hit, 1 round won)
        const scoreByPlayer = new Map(
          finalRoom.leaderboard.map((entry) => [entry.playerId, entry]),
        );
        expect(scoreByPlayer.get(p3Id)?.totalScore).toBe(300);
        expect(scoreByPlayer.get(p3Id)?.rank).toBe(1);
        expect(scoreByPlayer.get(p3Id)?.optimalHits).toBe(1);
        expect(scoreByPlayer.get(p1Id)?.totalScore).toBe(275);
        expect(scoreByPlayer.get(p1Id)?.rank).toBe(2);
        expect(scoreByPlayer.get(p1Id)?.optimalHits).toBe(1);
        expect(scoreByPlayer.get(p2Id)?.totalScore).toBe(225);
        expect(scoreByPlayer.get(p2Id)?.rank).toBe(3);
        expect(scoreByPlayer.get(p2Id)?.optimalHits).toBe(0);

        // Non-host cannot trigger playAgain
        const nonHostPlayAgain = await p2.playAgain();
        expect(nonHostPlayAgain.ok).toBe(false);

        // Host triggers game:playAgain -> all 3 players return to lobby, scores reset, settings preserved
        const resetMarks = clients.map((c) => c.mark());
        const playAgainAck = await p1.playAgain();
        expect(playAgainAck.ok).toBe(true);

        const resetStates = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoomState(
              (s) => s.phase === 'lobby',
              resetMarks[idx]!.roomState,
              'playAgain lobby reset',
            ),
          ),
        );

        for (const state of resetStates) {
          expect(state.phase).toBe('lobby');
          expect(state.players).toHaveLength(3);
          expect(state.players.every((p) => p.score === 0)).toBe(true);
          expect(
            state.leaderboard.every(
              (entry) =>
                entry.totalScore === 0 &&
                entry.lastRoundDelta === 0 &&
                entry.optimalHits === 0 &&
                entry.roundsWon === 0,
            ),
          ).toBe(true);
          expect(state.settings).toEqual({
            totalRounds: 3,
            turnDurationSec: 30,
            difficulty: 'easy',
            gameMode: 'turn_based',
          });
          expect(state.currentRound).toBeNull();
          expect(state.lastReveal).toBeNull();
          expect(state.roundHistoryCount).toBe(0);
        }

        // Assert zero active-round wire leaks across ALL clients & ALL active events
        const totalActiveChecks = clients.reduce(
          (sum, client) => sum + client.activeRoundWireChecks,
          0,
        );
        expect(totalActiveChecks).toBeGreaterThanOrEqual(27);
        for (const client of clients) {
          expect(client.leakViolations).toEqual([]);
        }
      });

      it('awards accurate 100 / 75 / 50 / 25 placements plus +50 optimal bonus in a 4-player round', async () => {
        const { url } = await startServer({
          rng: createSequenceRng([0.0, 0.1]),
        });

        const clients = await Promise.all([
          connectClient(url),
          connectClient(url),
          connectClient(url),
          connectClient(url),
        ]);
        const [p1, p2, p3, p4] = clients as [
          TestClient,
          TestClient,
          TestClient,
          TestClient,
        ];

        const c1 = await p1.createLobby({
          username: 'P1',
          settings: {
            totalRounds: 1,
            turnDurationSec: 30,
            difficulty: 'easy',
            gameMode: 'turn_based',
          },
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;

        const j2 = await p2.joinLobby({ roomCode, username: 'P2' });
        const j3 = await p3.joinLobby({ roomCode, username: 'P3' });
        const j4 = await p4.joinLobby({ roomCode, username: 'P4' });
        expect(j2.ok && j3.ok && j4.ok).toBe(true);
        if (!j2.ok || !j3.ok || !j4.ok) throw new Error('Failed to join 4p room');

        const startMark = p1.mark();
        expect((await p1.startGame()).ok).toBe(true);
        const started = await p1.waitForRoundStarted(
          () => true,
          startMark.roundStarted,
        );
        const round = started.room.currentRound!;

        const rankedMovies = pickDistinctRatingMovies(
          sharedCatalog,
          round.actor.id,
          round.challenge,
          4,
          { includeOptimal: true },
        );

        const revealMark = p1.mark();
        expect((await p1.submitMovie(rankedMovies[0]!.id)).ok).toBe(true);
        expect((await p2.submitMovie(rankedMovies[1]!.id)).ok).toBe(true);
        expect((await p3.submitMovie(rankedMovies[2]!.id)).ok).toBe(true);
        expect((await p4.submitMovie(rankedMovies[3]!.id)).ok).toBe(true);

        const revealed = await p1.waitForRoundRevealed(
          () => true,
          revealMark.roundRevealed,
        );
        const subs = revealed.room.lastReveal!.submissions;
        expect(subs).toHaveLength(4);

        expect(subs[0]!.placement).toBe(1);
        expect(subs[0]!.basePoints).toBe(PLACEMENT_POINTS[0]);
        expect(subs[0]!.optimalBonus).toBe(OPTIMAL_BONUS_POINTS);
        expect(subs[0]!.totalRoundPoints).toBe(150);
        expect(subs[0]!.isOptimalAnswer).toBe(true);

        expect(subs[1]!.placement).toBe(2);
        expect(subs[1]!.basePoints).toBe(PLACEMENT_POINTS[1]);
        expect(subs[1]!.optimalBonus).toBe(0);
        expect(subs[1]!.totalRoundPoints).toBe(75);

        expect(subs[2]!.placement).toBe(3);
        expect(subs[2]!.basePoints).toBe(PLACEMENT_POINTS[2]);
        expect(subs[2]!.optimalBonus).toBe(0);
        expect(subs[2]!.totalRoundPoints).toBe(50);

        expect(subs[3]!.placement).toBe(4);
        expect(subs[3]!.basePoints).toBe(OTHER_VALID_POINTS);
        expect(subs[3]!.optimalBonus).toBe(0);
        expect(subs[3]!.totalRoundPoints).toBe(25);

        for (const client of clients) {
          expect(client.leakViolations).toEqual([]);
        }
      });
    });

    // =======================================================================
    // 3. Full Simultaneous Mode Game
    // =======================================================================

    describe('Simultaneous Mode Game', () => {
      it('hides locked picks from other players, allows identical duplicate picks with tied points, and auto-reveals immediately when all players submit', async () => {
        const { url } = await startServer({
          rng: createSequenceRng([0.0, 0.1]),
        });

        const p1 = await connectClient(url);
        const p2 = await connectClient(url);
        const p3 = await connectClient(url);
        const clients = [p1, p2, p3];

        const c1 = await p1.createLobby({
          username: 'Alpha',
          settings: {
            totalRounds: 2,
            turnDurationSec: 45,
            difficulty: 'easy',
            gameMode: 'simultaneous',
          },
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;
        const p1Id = c1.playerId;

        const j2 = await p2.joinLobby({ roomCode, username: 'Bravo' });
        const j3 = await p3.joinLobby({ roomCode, username: 'Charlie' });
        expect(j2.ok && j3.ok).toBe(true);
        if (!j2.ok || !j3.ok) throw new Error('Join failed');
        const p2Id = j2.playerId;
        const p3Id = j3.playerId;

        const startMarks = clients.map((c) => c.mark());
        expect((await p1.startGame()).ok).toBe(true);

        const startedEvents = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundStarted(
              (ev) => ev.room.currentRound?.roundNumber === 1,
              startMarks[idx]!.roundStarted,
              'simultaneous round started',
            ),
          ),
        );

        const round = startedEvents[0]!.room.currentRound!;
        expect(round.gameMode).toBe('simultaneous');
        expect(round.activePlayerId).toBeNull();
        expect(round.activeTurnIndex).toBe(-1);
        expect(round.pickedMovies).toEqual([]);

        // Choose two valid movies with distinct ratings where movie1 has a distinctive title (>= 6 chars)
        const eligibleSorted = sortByChallengeBestFirst(
          getEligibleMoviesForActor(sharedCatalog, round.actor.id),
          round.challenge,
        );
        const movie1 = eligibleSorted.find(
          (m) => m.title.length >= 6 && !round.actor.name.includes(m.title),
        )!;
        const movie3 = eligibleSorted.find(
          (m) => toRatingKey(m.rating) !== toRatingKey(movie1.rating),
        )!;
        expect(movie1).toBeDefined();
        expect(movie3).toBeDefined();

        // Option B invalid submission retry also works in simultaneous mode
        const invalidMovie = findInvalidMovieForActor(sharedCatalog, round.actor.id);
        const invalidSimAck = await p1.submitMovie(invalidMovie.id);
        expect(invalidSimAck.ok).toBe(false);
        if (!invalidSimAck.ok) {
          expect(invalidSimAck.code).toBe('ACTOR_NOT_IN_MOVIE');
        }

        // Player 1 retries with valid movie1 while P2 and P3 are still pending
        const p1SubmitMarks = clients.map((c) => c.mark());
        const p1Ack = await p1.submitMovie(movie1.id);
        expect(p1Ack.ok).toBe(true);

        const [p1StateAfterP1, p2StateAfterP1, p3StateAfterP1] = await Promise.all([
          p1.waitForRoomState(
            (s) =>
              s.phase === 'round_active' &&
              s.currentRound?.submissions.some(
                (sub) => sub.playerId === p1Id && sub.status === 'submitted',
              ) === true,
            p1SubmitMarks[0]!.roomState,
            'p1 state after p1 submits',
          ),
          p2.waitForRoomState(
            (s) =>
              s.phase === 'round_active' &&
              s.currentRound?.submissions.some(
                (sub) => sub.playerId === p1Id && sub.status === 'submitted',
              ) === true,
            p1SubmitMarks[1]!.roomState,
            'p2 state after p1 submits',
          ),
          p3.waitForRoomState(
            (s) =>
              s.phase === 'round_active' &&
              s.currentRound?.submissions.some(
                (sub) => sub.playerId === p1Id && sub.status === 'submitted',
              ) === true,
            p1SubmitMarks[2]!.roomState,
            'p3 state after p1 submits',
          ),
        ]);

        // Assert Player 1's view: own pick visible in mySubmittedMovie, submissions[*].movie === null
        expect(p1StateAfterP1.currentRound?.mySubmittedMovie?.id).toBe(movie1.id);
        expect(p1StateAfterP1.currentRound?.pickedMovies).toEqual([]);
        for (const sub of p1StateAfterP1.currentRound?.submissions ?? []) {
          expect(sub.movie).toBeNull();
        }
        assertNoActiveRoundSecretLeaks(p1StateAfterP1, 'p1 simultaneous state');

        // Assert Player 2's view: mySubmittedMovie === null, pickedMovies === [], zero trace of movie1
        expect(p2StateAfterP1.currentRound?.mySubmittedMovie).toBeNull();
        expect(p2StateAfterP1.currentRound?.pickedMovies).toEqual([]);
        for (const sub of p2StateAfterP1.currentRound?.submissions ?? []) {
          expect(sub.movie).toBeNull();
        }
        const p2Json = JSON.stringify(p2StateAfterP1);
        expect(p2Json).not.toContain(movie1.id);
        expect(p2Json).not.toContain(movie1.title);
        assertNoActiveRoundSecretLeaks(p2StateAfterP1, 'p2 simultaneous state');

        // Assert Player 3's view likewise hides movie1 completely
        expect(p3StateAfterP1.currentRound?.mySubmittedMovie).toBeNull();
        expect(JSON.stringify(p3StateAfterP1)).not.toContain(movie1.id);
        expect(JSON.stringify(p3StateAfterP1)).not.toContain(movie1.title);

        // Player 1 cannot submit a second time in the same round
        const p1DoubleAck = await p1.submitMovie(movie3.id);
        expect(p1DoubleAck.ok).toBe(false);
        if (!p1DoubleAck.ok) {
          expect(p1DoubleAck.code).toBe('ALREADY_SUBMITTED');
        }

        // Player 2 submits the EXACT SAME movie as Player 1 -> allowed in simultaneous mode!
        const p2SubmitMarks = clients.map((c) => c.mark());
        const p2Ack = await p2.submitMovie(movie1.id);
        expect(p2Ack.ok).toBe(true);
        if (p2Ack.ok) {
          expect(p2Ack.movie.id).toBe(movie1.id);
        }

        const p2StateAfterP2 = await p2.waitForRoomState(
          (s) =>
            s.phase === 'round_active' &&
            s.currentRound?.mySubmittedMovie?.id === movie1.id,
          p2SubmitMarks[1]!.roomState,
          'p2 own submitted movie',
        );
        expect(p2StateAfterP2.currentRound?.pickedMovies).toEqual([]);
        expect(
          p2StateAfterP2.currentRound?.submissions.every((sub) => sub.movie === null),
        ).toBe(true);

        // Player 3 submits -> round automatically reveals IMMEDIATELY (well before 45s timer)
        const revealMarks = clients.map((c) => c.mark());
        const submittedAtMs = Date.now();
        const p3Ack = await p3.submitMovie(movie3.id);
        expect(p3Ack.ok).toBe(true);

        const revealedEvents = await Promise.all(
          clients.map((client, idx) =>
            client.waitForRoundRevealed(
              (ev) => ev.room.lastReveal?.roundNumber === 1,
              revealMarks[idx]!.roundRevealed,
              'simultaneous auto-reveal',
            ),
          ),
        );
        const revealElapsedMs = Date.now() - submittedAtMs;
        expect(revealElapsedMs).toBeLessThan(2000);

        const reveal = revealedEvents[0]!.room.lastReveal!;
        expect(revealedEvents[0]!.room.phase).toBe('round_reveal');

        const subByPlayer = new Map(
          reveal.submissions.map((sub) => [sub.playerId, sub]),
        );
        const subP1 = subByPlayer.get(p1Id)!;
        const subP2 = subByPlayer.get(p2Id)!;
        const subP3 = subByPlayer.get(p3Id)!;

        // P1 and P2 picked the exact same movie -> tied placement & equal base points!
        expect(subP1.movie?.id).toBe(movie1.id);
        expect(subP2.movie?.id).toBe(movie1.id);
        expect(subP1.placement).toBe(subP2.placement);
        expect(subP1.basePoints).toBe(subP2.basePoints);
        expect(subP1.totalRoundPoints).toBe(subP2.totalRoundPoints);

        // Verify standard competition ranking: if P1 & P2 tied for 1st, P3 is 3rd (50 pts)
        const movie1BeatsMovie3 =
          round.challenge === 'highest'
            ? toRatingKey(movie1.rating) > toRatingKey(movie3.rating)
            : toRatingKey(movie1.rating) < toRatingKey(movie3.rating);
        if (movie1BeatsMovie3) {
          expect(subP1.placement).toBe(1);
          expect(subP2.placement).toBe(1);
          expect(subP1.basePoints).toBe(100);
          expect(subP2.basePoints).toBe(100);
          expect(subP3.placement).toBe(3);
          expect(subP3.basePoints).toBe(50);
        } else {
          expect(subP3.placement).toBe(1);
          expect(subP3.basePoints).toBe(100);
          expect(subP1.placement).toBe(2);
          expect(subP2.placement).toBe(2);
          expect(subP1.basePoints).toBe(75);
          expect(subP2.basePoints).toBe(75);
        }

        for (const client of clients) {
          expect(client.leakViolations).toEqual([]);
        }
      });
    });

    // =======================================================================
    // 5. Reconnect After Disconnect + Automatic Host Migration
    // =======================================================================

    describe('Reconnect After Disconnect & Host Migration', () => {
      it('restores exact room state, active round, and score when a disconnected player reconnects mid-round', async () => {
        const { url } = await startServer({
          rng: createSequenceRng([0.0, 0.1, 0.0, 0.1]),
        });

        const p1 = await connectClient(url);
        const p2 = await connectClient(url);
        const p3 = await connectClient(url);

        const c1 = await p1.createLobby({
          username: 'HostOne',
          settings: {
            totalRounds: 3,
            turnDurationSec: 30,
            difficulty: 'easy',
            gameMode: 'turn_based',
          },
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;

        const j2 = await p2.joinLobby({ roomCode, username: 'ReconnectPlayer' });
        const j3 = await p3.joinLobby({ roomCode, username: 'WitnessThree' });
        expect(j2.ok && j3.ok).toBe(true);
        if (!j2.ok || !j3.ok) throw new Error('Join failed');
        const p2Id = j2.playerId;
        const p2Token = j2.sessionToken;

        // Play Round 1 so every player has a real non-zero score
        const r1StartMark = p1.mark();
        expect((await p1.startGame()).ok).toBe(true);
        const r1Started = await p1.waitForRoundStarted(
          () => true,
          r1StartMark.roundStarted,
        );
        const r1 = r1Started.room.currentRound!;
        const r1Movies = pickDistinctRatingMovies(
          sharedCatalog,
          r1.actor.id,
          r1.challenge,
          3,
          { includeOptimal: true },
        );

        const r1RevMark = p1.mark();
        expect((await p1.submitMovie(r1Movies[0]!.id)).ok).toBe(true);
        expect((await p2.submitMovie(r1Movies[1]!.id)).ok).toBe(true);
        expect((await p3.submitMovie(r1Movies[2]!.id)).ok).toBe(true);
        const r1Reveal = await p1.waitForRoundRevealed(
          () => true,
          r1RevMark.roundRevealed,
        );

        const p2ScoreAfterR1 =
          r1Reveal.room.players.find((p) => p.id === p2Id)?.score ?? 0;
        expect(p2ScoreAfterR1).toBe(75);

        // Advance to Round 2 (P2 is active starter!)
        const r2StartMarkP1 = p1.mark();
        const r2StartMarkP3 = p3.mark();
        expect((await p1.nextRound()).ok).toBe(true);
        const [r2StartedP1] = await Promise.all([
          p1.waitForRoundStarted(
            (ev) => ev.room.currentRound?.roundNumber === 2,
            r2StartMarkP1.roundStarted,
          ),
          p3.waitForRoundStarted(
            (ev) => ev.room.currentRound?.roundNumber === 2,
            r2StartMarkP3.roundStarted,
          ),
        ]);
        const r2ActorId = r2StartedP1.room.currentRound!.actor.id;
        const r2Challenge = r2StartedP1.room.currentRound!.challenge;
        expect(r2StartedP1.room.currentRound!.activePlayerId).toBe(p2Id);

        // Mid-round, Player 2 disconnects -> P1 and P3 see connected: false
        const dcMarkP1 = p1.mark();
        const dcMarkP3 = p3.mark();
        await p2.disconnect();

        const [p1SeesDc, p3SeesDc] = await Promise.all([
          p1.waitForRoomState(
            (s) => s.players.find((p) => p.id === p2Id)?.connected === false,
            dcMarkP1.roomState,
            'p1 sees p2 disconnected',
          ),
          p3.waitForRoomState(
            (s) => s.players.find((p) => p.id === p2Id)?.connected === false,
            dcMarkP3.roomState,
            'p3 sees p2 disconnected',
          ),
        ]);
        expect(p1SeesDc.players.find((p) => p.id === p2Id)?.connected).toBe(false);
        expect(p3SeesDc.players.find((p) => p.id === p2Id)?.connected).toBe(false);

        // Player 2 connects a fresh socket.io-client and emits lobby:reconnect
        const p2Fresh = await connectClient(url);

        // Invalid token is cleanly rejected
        const badReconnect = await p2Fresh.reconnectLobby({
          roomCode,
          sessionToken: 'invalid-token-value',
        });
        expect(badReconnect.ok).toBe(false);

        const rcMarkP1 = p1.mark();
        const rcMarkP3 = p3.mark();
        const reconnectAck = await p2Fresh.reconnectLobby({
          roomCode,
          sessionToken: p2Token,
        });
        expect(reconnectAck.ok).toBe(true);
        if (!reconnectAck.ok) throw new Error(reconnectAck.error);

        // Verify exact state, active round, and score restored without secret leaks
        expect(reconnectAck.playerId).toBe(p2Id);
        expect(reconnectAck.sessionToken).toBe(p2Token);
        expect(reconnectAck.room.roomCode).toBe(roomCode);
        expect(reconnectAck.room.phase).toBe('round_active');
        expect(reconnectAck.room.currentRound?.roundNumber).toBe(2);
        expect(reconnectAck.room.currentRound?.actor.id).toBe(r2ActorId);
        expect(reconnectAck.room.currentRound?.activePlayerId).toBe(p2Id);
        expect(
          reconnectAck.room.players.find((p) => p.id === p2Id)?.score,
        ).toBe(p2ScoreAfterR1);
        expect(
          reconnectAck.room.players.find((p) => p.id === p2Id)?.connected,
        ).toBe(true);
        assertNoActiveRoundSecretLeaks(reconnectAck.room, 'lobby:reconnect room');

        // Others see connected: true again
        const [p1SeesRc, p3SeesRc] = await Promise.all([
          p1.waitForRoomState(
            (s) => s.players.find((p) => p.id === p2Id)?.connected === true,
            rcMarkP1.roomState,
            'p1 sees p2 reconnected',
          ),
          p3.waitForRoomState(
            (s) => s.players.find((p) => p.id === p2Id)?.connected === true,
            rcMarkP3.roomState,
            'p3 sees p2 reconnected',
          ),
        ]);
        expect(p1SeesRc.players.find((p) => p.id === p2Id)?.connected).toBe(true);
        expect(p3SeesRc.players.find((p) => p.id === p2Id)?.connected).toBe(true);

        // Reconnected client can immediately submit its active turn pick!
        const r2Movies = pickDistinctRatingMovies(
          sharedCatalog,
          r2ActorId,
          r2Challenge,
          1,
          { includeOptimal: true },
        );
        const submitAfterReconnect = await p2Fresh.submitMovie(r2Movies[0]!.id);
        expect(submitAfterReconnect.ok).toBe(true);

        expect(p1.leakViolations).toEqual([]);
        expect(p3.leakViolations).toEqual([]);
        expect(p2Fresh.leakViolations).toEqual([]);
      });

      it('automatically transfers host privileges past hostReconnectGraceMs (250ms), broadcasts toast, and lets the new host advance the game', async () => {
        const { url } = await startServer({
          hostReconnectGraceMs: 250,
          rng: createSequenceRng([0.0, 0.1, 0.0, 0.1]),
        });

        const p1 = await connectClient(url);
        const p2 = await connectClient(url);
        const p3 = await connectClient(url);

        const c1 = await p1.createLobby({
          username: 'OriginalHost',
          settings: {
            totalRounds: 2,
            turnDurationSec: 30,
            difficulty: 'easy',
            gameMode: 'simultaneous',
          },
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;

        const j2 = await p2.joinLobby({ roomCode, username: 'NextHost' });
        const j3 = await p3.joinLobby({ roomCode, username: 'ThirdPlayer' });
        expect(j2.ok && j3.ok).toBe(true);
        if (!j2.ok || !j3.ok) throw new Error('Join failed');
        const p2Id = j2.playerId;

        // Play Round 1 to round_reveal so game:nextRound is required
        const startMark = p2.mark();
        expect((await p1.startGame()).ok).toBe(true);
        const started = await p2.waitForRoundStarted(
          () => true,
          startMark.roundStarted,
        );
        const r1 = started.room.currentRound!;
        const validMovie = getEligibleMoviesForActor(sharedCatalog, r1.actor.id)[0]!;

        const revMark = p2.mark();
        expect((await p1.submitMovie(validMovie.id)).ok).toBe(true);
        expect((await p2.submitMovie(validMovie.id)).ok).toBe(true);
        expect((await p3.submitMovie(validMovie.id)).ok).toBe(true);
        await p2.waitForRoundRevealed(() => true, revMark.roundRevealed);

        // Before host disconnects, P2 cannot call game:nextRound
        expect((await p2.nextRound()).ok).toBe(false);

        // Original host disconnects and stays disconnected past 250ms grace window
        const p2Mark = p2.mark();
        const p3Mark = p3.mark();
        await p1.disconnect();

        const [migratedStateP2, migratedStateP3, hostToastP2, hostToastP3] =
          await Promise.all([
            p2.waitForRoomState(
              (s) => s.hostPlayerId === p2Id,
              p2Mark.roomState,
              'p2 host migration state',
            ),
            p3.waitForRoomState(
              (s) => s.hostPlayerId === p2Id,
              p3Mark.roomState,
              'p3 host migration state',
            ),
            p2.waitForToast(
              (t) => t.message.includes('NextHost is now the host'),
              p2Mark.toast,
              'p2 host migration toast',
            ),
            p3.waitForToast(
              (t) => t.message.includes('NextHost is now the host'),
              p3Mark.toast,
              'p3 host migration toast',
            ),
          ]);

        expect(migratedStateP2.hostPlayerId).toBe(p2Id);
        expect(migratedStateP3.hostPlayerId).toBe(p2Id);
        expect(migratedStateP2.players.find((p) => p.id === p2Id)?.isHost).toBe(
          true,
        );
        expect(
          migratedStateP2.players.find((p) => p.id === c1.playerId)?.isHost,
        ).toBe(false);
        expect(hostToastP2.type).toBe('info');
        expect(hostToastP3.type).toBe('info');

        // NEW host (P2) can now call game:nextRound to start Round 2!
        const r2MarkP2 = p2.mark();
        const r2MarkP3 = p3.mark();
        const nextAck = await p2.nextRound();
        expect(nextAck.ok).toBe(true);

        const [r2P2, r2P3] = await Promise.all([
          p2.waitForRoundStarted(
            (ev) => ev.room.currentRound?.roundNumber === 2,
            r2MarkP2.roundStarted,
          ),
          p3.waitForRoundStarted(
            (ev) => ev.room.currentRound?.roundNumber === 2,
            r2MarkP3.roundStarted,
          ),
        ]);
        expect(r2P2.room.phase).toBe('round_active');
        expect(r2P3.room.currentRound?.roundNumber).toBe(2);
      });

      it('transfers host privileges in lobby past hostReconnectGraceMs (250ms) so the new host can call game:start', async () => {
        const { url } = await startServer({
          hostReconnectGraceMs: 250,
          rng: createSequenceRng([0.0, 0.1]),
        });

        const p1 = await connectClient(url);
        const p2 = await connectClient(url);
        const p3 = await connectClient(url);

        const c1 = await p1.createLobby({
          username: 'LobbyHost',
          settings: { totalRounds: 3, difficulty: 'easy', gameMode: 'turn_based' },
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;

        const j2 = await p2.joinLobby({ roomCode, username: 'PromotedHost' });
        const j3 = await p3.joinLobby({ roomCode, username: 'GuestThree' });
        expect(j2.ok && j3.ok).toBe(true);
        if (!j2.ok || !j3.ok) throw new Error('Join failed');
        const p2Id = j2.playerId;

        const p2Mark = p2.mark();
        await p1.disconnect();

        const [migratedState, toast] = await Promise.all([
          p2.waitForRoomState(
            (s) => s.hostPlayerId === p2Id,
            p2Mark.roomState,
            'lobby host migration',
          ),
          p2.waitForToast(
            (t) => t.message.includes('PromotedHost is now the host'),
            p2Mark.toast,
            'lobby host migration toast',
          ),
        ]);
        expect(migratedState.hostPlayerId).toBe(p2Id);
        expect(toast.type).toBe('info');

        // Promoted host can now call game:start
        const startMark = p2.mark();
        const startAck = await p2.startGame();
        expect(startAck.ok).toBe(true);

        const started = await p2.waitForRoundStarted(
          (ev) => ev.room.currentRound?.roundNumber === 1,
          startMark.roundStarted,
        );
        expect(started.room.phase).toBe('round_active');
      });

      it('immediately transfers host privileges when the host explicitly calls lobby:leave and allows the new host to start the game', async () => {
        const { url } = await startServer({
          // Use a very long grace period to prove lobby:leave transfers IMMEDIATELY
          hostReconnectGraceMs: 60_000,
        });

        const p1 = await connectClient(url);
        const p2 = await connectClient(url);
        const p3 = await connectClient(url);

        const c1 = await p1.createLobby({
          username: 'LeavingHost',
          settings: { totalRounds: 3, difficulty: 'easy' },
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) throw new Error(c1.error);
        const { roomCode } = c1.room;

        const j2 = await p2.joinLobby({ roomCode, username: 'ImmediateHost' });
        const j3 = await p3.joinLobby({ roomCode, username: 'RemainingGuest' });
        expect(j2.ok && j3.ok).toBe(true);
        if (!j2.ok || !j3.ok) throw new Error('Join failed');
        const p2Id = j2.playerId;

        const p2Mark = p2.mark();
        const p3Mark = p3.mark();
        const leftAtMs = Date.now();

        const leaveAck = await p1.leaveLobby();
        expect(leaveAck.ok).toBe(true);

        const [stateP2, stateP3, hostToast] = await Promise.all([
          p2.waitForRoomState(
            (s) => s.hostPlayerId === p2Id && s.players.length === 2,
            p2Mark.roomState,
            'immediate host transfer on p2',
          ),
          p3.waitForRoomState(
            (s) => s.hostPlayerId === p2Id && s.players.length === 2,
            p3Mark.roomState,
            'immediate host transfer on p3',
          ),
          p2.waitForToast(
            (t) => t.message.includes('ImmediateHost is now the host'),
            p2Mark.toast,
            'immediate host transfer toast',
          ),
        ]);

        // Confirmed immediate (nowhere near 60s grace window)
        expect(Date.now() - leftAtMs).toBeLessThan(1500);
        expect(stateP2.players.map((p) => p.id)).toEqual([p2Id, j3.playerId]);
        expect(stateP3.hostPlayerId).toBe(p2Id);
        expect(stateP2.players.find((p) => p.id === p2Id)?.isHost).toBe(true);
        expect(hostToast.type).toBe('info');

        // New host immediately starts the game
        const startMark = p2.mark();
        const startAck = await p2.startGame();
        expect(startAck.ok).toBe(true);

        const started = await p2.waitForRoundStarted(
          (ev) => ev.room.currentRound?.roundNumber === 1,
          startMark.roundStarted,
        );
        expect(started.room.phase).toBe('round_active');
        expect(started.room.currentRound?.turnOrder).toEqual([p2Id, j3.playerId]);
      });
    });
  });

  // -------------------------------------------------------------------------
  // 4. Authoritative Timeout Auto-Skip (Deterministic Fake Timers on RoomManager)
  // -------------------------------------------------------------------------

  describe('Authoritative Timeout Auto-Skip (RoomManager + Vitest Fake Timers)', () => {
    let roomManager: RoomManager;
    let onRoomStateChanged: ReturnType<typeof vi.fn<(room: RoomInternalState) => void>>;
    let onRoundStarted: ReturnType<typeof vi.fn<(room: RoomInternalState) => void>>;
    let onRoundRevealed: ReturnType<typeof vi.fn<(room: RoomInternalState) => void>>;
    let onGameFinished: ReturnType<typeof vi.fn<(room: RoomInternalState) => void>>;
    let onToast: ReturnType<typeof vi.fn<(roomCode: string, payload: RoomToastPayload) => void>>;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-15T12:00:00.000Z'));

      onRoomStateChanged = vi.fn();
      onRoundStarted = vi.fn();
      onRoundRevealed = vi.fn();
      onGameFinished = vi.fn();
      onToast = vi.fn();

      roomManager = new RoomManager({
        catalog: sharedCatalog,
        hostReconnectGraceMs: 250,
        rng: createSequenceRng([0.0, 0.1]),
        onRoomStateChanged,
        onRoundStarted,
        onRoundRevealed,
        onGameFinished,
        onToast,
      });
    });

    afterEach(() => {
      roomManager.dispose();
      vi.useRealTimers();
    });

    it('turn_based: marks active player timed_out (0 pts), advances turn automatically, and reveals round when final player times out', () => {
      const c1 = roomManager.createLobby('sock-1', 'Alice', {
        gameMode: 'turn_based',
        turnDurationSec: 15,
        totalRounds: 3,
        difficulty: 'easy',
      });
      expect(c1.ok).toBe(true);
      if (!c1.ok) throw new Error(c1.error);
      const { roomCode } = c1.room;
      const p1Id = c1.playerId;

      const j2 = roomManager.joinLobby('sock-2', roomCode, 'Bob');
      const j3 = roomManager.joinLobby('sock-3', roomCode, 'Charlie');
      expect(j2.ok && j3.ok).toBe(true);
      if (!j2.ok || !j3.ok) throw new Error('Join failed');
      const p2Id = j2.playerId;
      const p3Id = j3.playerId;

      expect(roomManager.startGame('sock-1').ok).toBe(true);
      const room = roomManager.getRoom(roomCode)!;
      expect(room.phase).toBe('round_active');
      expect(room.currentRound?.activePlayerId).toBe(p1Id);

      const actorId = room.currentRound!.actor.id;
      const validMovie = getEligibleMoviesForActor(sharedCatalog, actorId)[0]!;

      // Advance 14,999ms -> P1 has NOT timed out yet
      vi.advanceTimersByTime(14_999);
      expect(room.currentRound?.activePlayerId).toBe(p1Id);
      expect(room.currentRound?.submissions.get(p1Id)?.status).toBe('pending');

      // Advance final 1ms (15,000ms total) -> P1 times out, turn advances to P2
      vi.advanceTimersByTime(1);
      expect(room.phase).toBe('round_active');
      expect(room.currentRound?.submissions.get(p1Id)?.status).toBe('timed_out');
      expect(room.currentRound?.submissions.get(p1Id)?.movie).toBeNull();
      expect(room.currentRound?.activePlayerId).toBe(p2Id);
      expect(room.currentRound?.activeTurnIndex).toBe(1);
      expect(onRoundRevealed).not.toHaveBeenCalled();
      expect(onToast).toHaveBeenCalledWith(
        roomCode,
        expect.objectContaining({
          type: 'warning',
          message: expect.stringContaining('Alice ran out of time'),
        }),
      );

      // P2 submits valid movie 5 seconds into their turn -> advances to P3 with a fresh 15s timer
      vi.advanceTimersByTime(5_000);
      const p2Submit = roomManager.submitMovie('sock-2', validMovie.id);
      expect(p2Submit.ok).toBe(true);
      expect(room.phase).toBe('round_active');
      expect(room.currentRound?.activePlayerId).toBe(p3Id);
      expect(room.currentRound?.activeTurnIndex).toBe(2);

      // Verify zero rating leaks in projected state mid-round after timeout + submission
      const projected = projectRoomPublicState(room, p3Id, Date.now());
      assertNoActiveRoundSecretLeaks(projected, 'turn_based post-timeout projection');

      // Advance 10,000ms (15s since P2 started, 10s since P3 started) -> P3 must still be active
      vi.advanceTimersByTime(10_000);
      expect(room.phase).toBe('round_active');
      expect(room.currentRound?.activePlayerId).toBe(p3Id);

      // Advance remaining 5,000ms -> P3 (final player) times out and round reveals automatically!
      vi.advanceTimersByTime(5_000);
      expect(room.phase).toBe('round_reveal');
      expect(onRoundRevealed).toHaveBeenCalledTimes(1);
      expect(onToast).toHaveBeenCalledWith(
        roomCode,
        expect.objectContaining({
          type: 'warning',
          message: expect.stringContaining('Charlie ran out of time'),
        }),
      );

      const reveal = room.lastReveal!;
      const subByPlayer = new Map(
        reveal.submissions.map((sub) => [sub.playerId, sub]),
      );

      expect(subByPlayer.get(p2Id)?.status).toBe('submitted');
      expect(subByPlayer.get(p2Id)?.placement).toBe(1);
      expect(subByPlayer.get(p2Id)?.basePoints).toBe(100);

      for (const timedOutId of [p1Id, p3Id]) {
        const sub = subByPlayer.get(timedOutId)!;
        expect(sub.status).toBe('timed_out');
        expect(sub.movie).toBeNull();
        expect(sub.placement).toBeNull();
        expect(sub.basePoints).toBe(0);
        expect(sub.optimalBonus).toBe(0);
        expect(sub.totalRoundPoints).toBe(0);
      }
    });

    it('simultaneous: marks all remaining pending players timed_out (0 pts) and reveals round immediately when timer expires', () => {
      const c1 = roomManager.createLobby('sock-1', 'Alice', {
        gameMode: 'simultaneous',
        turnDurationSec: 20,
        totalRounds: 3,
        difficulty: 'easy',
      });
      expect(c1.ok).toBe(true);
      if (!c1.ok) throw new Error(c1.error);
      const { roomCode } = c1.room;
      const p1Id = c1.playerId;

      const j2 = roomManager.joinLobby('sock-2', roomCode, 'Bob');
      const j3 = roomManager.joinLobby('sock-3', roomCode, 'Charlie');
      expect(j2.ok && j3.ok).toBe(true);
      if (!j2.ok || !j3.ok) throw new Error('Join failed');
      const p2Id = j2.playerId;
      const p3Id = j3.playerId;

      expect(roomManager.startGame('sock-1').ok).toBe(true);
      const room = roomManager.getRoom(roomCode)!;
      expect(room.phase).toBe('round_active');

      const actorId = room.currentRound!.actor.id;
      const validMovie = getEligibleMoviesForActor(sharedCatalog, actorId)[0]!;

      // Only P1 submits before timer expires; P2 and P3 stay pending
      vi.advanceTimersByTime(6_000);
      expect(roomManager.submitMovie('sock-1', validMovie.id).ok).toBe(true);
      expect(room.phase).toBe('round_active');
      expect(onRoundRevealed).not.toHaveBeenCalled();

      // Advance to 1ms before expiry -> still active
      vi.advanceTimersByTime(13_999);
      expect(room.phase).toBe('round_active');
      expect(onRoundRevealed).not.toHaveBeenCalled();

      // Expire timer -> P2 and P3 marked timed_out (0 pts) and round reveals immediately!
      vi.advanceTimersByTime(1);
      expect(room.phase).toBe('round_reveal');
      expect(onRoundRevealed).toHaveBeenCalledTimes(1);
      expect(onToast).toHaveBeenCalledWith(
        roomCode,
        expect.objectContaining({
          type: 'warning',
          message: expect.stringContaining('Time is up'),
        }),
      );

      const reveal = room.lastReveal!;
      const subByPlayer = new Map(
        reveal.submissions.map((sub) => [sub.playerId, sub]),
      );

      expect(subByPlayer.get(p1Id)?.status).toBe('submitted');
      expect(subByPlayer.get(p1Id)?.placement).toBe(1);
      expect(subByPlayer.get(p1Id)?.basePoints).toBe(100);

      for (const timedOutId of [p2Id, p3Id]) {
        const sub = subByPlayer.get(timedOutId)!;
        expect(sub.status).toBe('timed_out');
        expect(sub.movie).toBeNull();
        expect(sub.placement).toBeNull();
        expect(sub.basePoints).toBe(0);
        expect(sub.optimalBonus).toBe(0);
        expect(sub.totalRoundPoints).toBe(0);
      }
    });

    it('simultaneous: handles zero submissions when every player times out cleanly', () => {
      const c1 = roomManager.createLobby('sock-1', 'Alice', {
        gameMode: 'simultaneous',
        turnDurationSec: 15,
        totalRounds: 1,
        difficulty: 'easy',
      });
      expect(c1.ok).toBe(true);
      if (!c1.ok) throw new Error(c1.error);
      const { roomCode } = c1.room;

      expect(roomManager.joinLobby('sock-2', roomCode, 'Bob').ok).toBe(true);
      expect(roomManager.startGame('sock-1').ok).toBe(true);

      vi.advanceTimersByTime(15_000);
      const room = roomManager.getRoom(roomCode)!;
      expect(room.phase).toBe('round_reveal');
      expect(onRoundRevealed).toHaveBeenCalledTimes(1);
      expect(room.lastReveal?.bestPossibleMovie.rating).toBeGreaterThan(0);
      expect(room.lastReveal?.submissions).toHaveLength(2);
      for (const sub of room.lastReveal?.submissions ?? []) {
        expect(sub.status).toBe('timed_out');
        expect(sub.movie).toBeNull();
        expect(sub.placement).toBeNull();
        expect(sub.totalRoundPoints).toBe(0);
      }
    });

    it('cancels pending host migration if original host reconnects before hostReconnectGraceMs expires', () => {
      const c1 = roomManager.createLobby('sock-1', 'OriginalHost');
      expect(c1.ok).toBe(true);
      if (!c1.ok) throw new Error(c1.error);
      const { roomCode } = c1.room;
      const hostId = c1.playerId;
      const hostToken = c1.sessionToken;

      const j2 = roomManager.joinLobby('sock-2', roomCode, 'StandbyGuest');
      expect(j2.ok).toBe(true);

      // Host disconnects -> grace timer (250ms) begins
      roomManager.handleDisconnect('sock-1');
      vi.advanceTimersByTime(150);

      // Host reconnects before grace window elapses
      const reconnect = roomManager.reconnectLobby('sock-1-new', roomCode, hostToken);
      expect(reconnect.ok).toBe(true);

      // Advance well past original 250ms window -> host MUST remain OriginalHost
      vi.advanceTimersByTime(500);
      const room = roomManager.getRoom(roomCode)!;
      expect(room.hostPlayerId).toBe(hostId);
      expect(room.players.find((p) => p.id === hostId)?.isHost).toBe(true);
      expect(room.players.find((p) => p.id === hostId)?.connected).toBe(true);
    });
  });
});
