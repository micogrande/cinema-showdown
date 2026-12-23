import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  toMovieRevealed,
  type CatalogActor,
  type CatalogMovie,
  type ChallengeType,
  type Difficulty,
} from '@cinema-showdown/shared';
import {
  addPlayerToRoom,
  advanceFromReveal,
  buildLeaderboard,
  buildRoundTurnOrder,
  createInitialRoomState,
  handleTimerExpired,
  projectRoomPublicState,
  removePlayerFromRoom,
  resetForPlayAgain,
  scoreRoundSubmissions,
  startGame,
  startNextRound,
  submitMovie,
  transferHost,
  updateRoomSettings,
  type GameCatalogPort,
  type RoomInternalState,
} from './gameEngine.js';
import { getSeatedPlayerIds } from './turnOrder.js';

// ---------------------------------------------------------------------------
// Deterministic test catalog fixture
// ---------------------------------------------------------------------------

function makeMovie(overrides: Partial<CatalogMovie> & { id: string; title: string; rating: number }): CatalogMovie {
  return {
    id: overrides.id,
    slug: overrides.slug ?? overrides.id,
    title: overrides.title,
    year: overrides.year ?? 2010,
    runtime: overrides.runtime ?? 120,
    rating: overrides.rating,
    genres: overrides.genres ?? ['Drama'],
    directors: overrides.directors ?? ['Test Director'],
    posterUrl: overrides.posterUrl ?? `https://posters.test/${overrides.id}.jpg`,
    letterboxdUrl: overrides.letterboxdUrl ?? `https://letterboxd.com/film/${overrides.id}/`,
    popularityRank: overrides.popularityRank ?? 10,
    cast: overrides.cast ?? [],
  };
}

function createFixtureCatalog(): {
  catalog: GameCatalogPort;
  movies: Record<string, CatalogMovie>;
  actors: CatalogActor[];
} {
  const movies: Record<string, CatalogMovie> = {
    m_best_a: makeMovie({
      id: 'm_best_a',
      title: 'Apex Cinema',
      year: 1999,
      rating: 4.5,
      cast: ['actor_1'],
    }),
    m_best_b: makeMovie({
      id: 'm_best_b',
      title: 'Twin Masterpiece',
      year: 2004,
      rating: 4.5,
      cast: ['actor_1'],
    }),
    m_great: makeMovie({
      id: 'm_great',
      title: 'Great Film',
      year: 2008,
      rating: 4.1,
      cast: ['actor_1', 'actor_2'],
    }),
    m_mid: makeMovie({
      id: 'm_mid',
      title: 'Solid Picture',
      year: 2012,
      rating: 3.8,
      cast: ['actor_1', 'actor_2'],
    }),
    m_weak: makeMovie({
      id: 'm_weak',
      title: 'Forgettable Sequel',
      year: 2015,
      rating: 2.4,
      cast: ['actor_1', 'actor_2'],
    }),
    m_worst: makeMovie({
      id: 'm_worst',
      title: 'Disasterpiece',
      year: 2019,
      rating: 1.7,
      cast: ['actor_1', 'actor_2'],
    }),
    m_other_only: makeMovie({
      id: 'm_other_only',
      title: 'Unrelated Movie',
      year: 2021,
      rating: 4.3,
      cast: ['actor_2'],
    }),
  };

  const actors: CatalogActor[] = [
    {
      id: 'actor_1',
      name: 'Willem Dafoe',
      photoUrl: 'https://photos.test/actor_1.jpg',
      difficulty: 'easy',
      notableEra: '1980s–2020s',
      filmCount: 6,
      eligibleMovieIds: ['m_best_a', 'm_best_b', 'm_great', 'm_mid', 'm_weak', 'm_worst'],
      bestHighestMovieIds: ['m_best_a', 'm_best_b'],
      bestLowestMovieIds: ['m_worst'],
      highestRating: 4.5,
      lowestRating: 1.7,
    },
    {
      id: 'actor_2',
      name: 'Emma Stone',
      photoUrl: 'https://photos.test/actor_2.jpg',
      difficulty: 'medium',
      notableEra: '2000s–2020s',
      filmCount: 5,
      eligibleMovieIds: ['m_other_only', 'm_great', 'm_mid', 'm_weak', 'm_worst'],
      bestHighestMovieIds: ['m_other_only'],
      bestLowestMovieIds: ['m_worst'],
      highestRating: 4.3,
      lowestRating: 1.7,
    },
    {
      id: 'actor_3',
      name: 'Tilda Swinton',
      photoUrl: 'https://photos.test/actor_3.jpg',
      difficulty: 'hard',
      notableEra: '1990s–2020s',
      filmCount: 3,
      eligibleMovieIds: ['m_great', 'm_mid', 'm_weak'],
      bestHighestMovieIds: ['m_great'],
      bestLowestMovieIds: ['m_weak'],
      highestRating: 4.1,
      lowestRating: 2.4,
    },
  ];

  const actorById = new Map(actors.map((a) => [a.id, a]));

  const catalog: GameCatalogPort = {
    getMovieById(id: string): CatalogMovie | undefined {
      return movies[id];
    },
    isActorInMovie(actorId: string, movieId: string): boolean {
      const actor = actorById.get(actorId);
      if (!actor) return false;
      return actor.eligibleMovieIds.includes(movieId);
    },
    pickRandomActor(
      difficulty: Difficulty,
      excludeActorIds: ReadonlySet<string>,
      rng: () => number = Math.random,
    ): CatalogActor {
      const pool = actors.filter(
        (a) =>
          (difficulty === 'mixed' || a.difficulty === difficulty) &&
          !excludeActorIds.has(a.id),
      );
      const candidates = pool.length > 0 ? pool : actors;
      const idx = Math.floor(rng() * candidates.length) % candidates.length;
      return candidates[idx]!;
    },
    getOptimalMovies(actorId: string, challenge: ChallengeType) {
      const actor = actorById.get(actorId);
      if (!actor) {
        throw new Error(`Unknown actor ${actorId}`);
      }
      const ids =
        challenge === 'highest'
          ? actor.bestHighestMovieIds
          : actor.bestLowestMovieIds;
      const revealed = ids.map((id) => toMovieRevealed(movies[id]!));
      return {
        bestPossibleMovie: revealed[0]!,
        allOptimalMovies: revealed,
        optimalMovieIds: new Set(ids),
      };
    },
  };

  return { catalog, movies, actors };
}

function collectAllKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectAllKeys(item, keys);
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      keys.add(k);
      collectAllKeys(v, keys);
    }
  }
  return keys;
}

function setupLobby(
  playerNames: string[],
  settingsPatch?: Parameters<typeof createInitialRoomState>[2],
  now = 10_000,
): RoomInternalState {
  const room = createInitialRoomState(
    'CINEMA',
    {
      id: 'p1',
      name: playerNames[0]!,
      sessionToken: 'secret-token-p1',
      socketId: 'sock-p1',
    },
    settingsPatch,
    now,
  );
  for (let i = 1; i < playerNames.length; i += 1) {
    const id = `p${i + 1}`;
    const res = addPlayerToRoom(
      room,
      {
        id,
        name: playerNames[i]!,
        sessionToken: `secret-token-${id}`,
        socketId: `sock-${id}`,
      },
      now + i,
    );
    expect(res.ok).toBe(true);
  }
  return room;
}

// ---------------------------------------------------------------------------
// 1. Turn Order Rotation
// ---------------------------------------------------------------------------

describe('turnOrder', () => {
  it('returns empty array for empty player list', () => {
    expect(buildRoundTurnOrder([], 1)).toEqual([]);
  });

  it('rotates starting player every round for 2 players', () => {
    const seats = ['A', 'B'];
    expect(buildRoundTurnOrder(seats, 1)).toEqual(['A', 'B']);
    expect(buildRoundTurnOrder(seats, 2)).toEqual(['B', 'A']);
    expect(buildRoundTurnOrder(seats, 3)).toEqual(['A', 'B']);
    expect(buildRoundTurnOrder(seats, 4)).toEqual(['B', 'A']);
  });

  it('rotates starting player every round for 3 players', () => {
    const seats = ['A', 'B', 'C'];
    expect(buildRoundTurnOrder(seats, 1)).toEqual(['A', 'B', 'C']);
    expect(buildRoundTurnOrder(seats, 2)).toEqual(['B', 'C', 'A']);
    expect(buildRoundTurnOrder(seats, 3)).toEqual(['C', 'A', 'B']);
    expect(buildRoundTurnOrder(seats, 4)).toEqual(['A', 'B', 'C']);
  });

  it('rotates starting player cleanly across full 8-player cycle', () => {
    const seats = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
    const firstPlayers: string[] = [];
    for (let round = 1; round <= 8; round += 1) {
      const order = buildRoundTurnOrder(seats, round);
      expect(order).toHaveLength(8);
      firstPlayers.push(order[0]!);
    }
    expect(firstPlayers).toEqual(seats);
    expect(buildRoundTurnOrder(seats, 9)).toEqual(seats);
  });

  it('sorts players stably by seatIndex ascending', () => {
    const ids = getSeatedPlayerIds([
      { id: 'c', seatIndex: 5 },
      { id: 'a', seatIndex: 0 },
      { id: 'b', seatIndex: 2 },
    ]);
    expect(ids).toEqual(['a', 'b', 'c']);
  });
});

// ---------------------------------------------------------------------------
// 2. Tie-Aware Scoring & Optimal Bonus
// ---------------------------------------------------------------------------

describe('scoreRoundSubmissions', () => {
  it('uses standard competition ranking on exact ties for Highest Rated ([4.50, 4.50, 4.10, 3.80])', () => {
    const m1 = makeMovie({ id: 'm1', title: 'One', rating: 4.5 });
    const m2 = makeMovie({ id: 'm2', title: 'Two', rating: 4.500000000000001 });
    const m3 = makeMovie({ id: 'm3', title: 'Three', rating: 4.1 });
    const m4 = makeMovie({ id: 'm4', title: 'Four', rating: 3.8 });

    const result = scoreRoundSubmissions({
      challenge: 'highest',
      entries: [
        { playerId: 'p4', playerName: 'Dana', status: 'submitted', movie: m4 },
        { playerId: 'p1', playerName: 'Alice', status: 'submitted', movie: m1 },
        { playerId: 'p3', playerName: 'Cara', status: 'submitted', movie: m3 },
        { playerId: 'p2', playerName: 'Bob', status: 'submitted', movie: m2 },
      ],
      optimalMovieIds: new Set(['m_unpicked_optimal']),
    });

    expect(result.map((r) => r.playerId)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(result.map((r) => r.placement)).toEqual([1, 1, 3, 4]);
    expect(result.map((r) => r.basePoints)).toEqual([100, 100, 50, 25]);
    expect(result.map((r) => r.optimalBonus)).toEqual([0, 0, 0, 0]);
    expect(result.map((r) => r.totalRoundPoints)).toEqual([100, 100, 50, 25]);
  });

  it('ranks Lowest Rated in ascending rating order with ties and +50 optimal bonus', () => {
    const mLow1 = makeMovie({ id: 'low1', title: 'Terrible 1', rating: 1.7 });
    const mLow2 = makeMovie({ id: 'low2', title: 'Terrible 2', rating: 1.7 });
    const mMid = makeMovie({ id: 'mid', title: 'Mediocre', rating: 2.5 });
    const mHigh = makeMovie({ id: 'high', title: 'Too Good', rating: 4.4 });

    const result = scoreRoundSubmissions({
      challenge: 'lowest',
      entries: [
        { playerId: 'p1', playerName: 'Alice', status: 'submitted', movie: mHigh },
        { playerId: 'p2', playerName: 'Bob', status: 'submitted', movie: mLow1 },
        { playerId: 'p3', playerName: 'Cara', status: 'submitted', movie: mMid },
        { playerId: 'p4', playerName: 'Dana', status: 'submitted', movie: mLow2 },
      ],
      optimalMovieIds: new Set(['low1', 'low2']),
    });

    expect(result.map((r) => r.playerId)).toEqual(['p2', 'p4', 'p3', 'p1']);
    expect(result.map((r) => r.placement)).toEqual([1, 1, 3, 4]);
    expect(result.map((r) => r.basePoints)).toEqual([100, 100, 50, 25]);
    expect(result.map((r) => r.optimalBonus)).toEqual([50, 50, 0, 0]);
    expect(result.map((r) => r.totalRoundPoints)).toEqual([150, 150, 50, 25]);
    expect(result.map((r) => r.isOptimalAnswer)).toEqual([true, true, false, false]);
  });

  it('handles 2nd-place ties and 4th+ valid submissions cleanly (up to 8 players)', () => {
    const ratings = [4.6, 4.2, 4.2, 3.9, 3.5, 3.2, 2.8, 2.1];
    const entries = ratings.map((rating, idx) => ({
      playerId: `p${idx + 1}`,
      playerName: `Player ${idx + 1}`,
      status: 'submitted' as const,
      movie: makeMovie({ id: `m${idx + 1}`, title: `Film ${idx + 1}`, rating }),
    }));

    const result = scoreRoundSubmissions({
      challenge: 'highest',
      entries,
      optimalMovieIds: new Set(['m1']),
    });

    expect(result.map((r) => r.placement)).toEqual([1, 2, 2, 4, 5, 6, 7, 8]);
    expect(result.map((r) => r.basePoints)).toEqual([100, 75, 75, 25, 25, 25, 25, 25]);
    expect(result.map((r) => r.totalRoundPoints)).toEqual([150, 75, 75, 25, 25, 25, 25, 25]);
  });

  it('gives 0 points and null placement to timed_out and skipped players and strips catalog-only keys', () => {
    const movie = makeMovie({
      id: 'm1',
      title: 'Great',
      rating: 4.5,
      cast: ['actor_secret'],
      slug: 'secret-slug',
      popularityRank: 42,
    });

    const result = scoreRoundSubmissions({
      challenge: 'highest',
      entries: [
        { playerId: 'p1', playerName: 'TimedOut', status: 'timed_out', movie: null },
        { playerId: 'p2', playerName: 'Winner', status: 'submitted', movie },
        { playerId: 'p3', playerName: 'Skipped', status: 'skipped', movie: null },
      ],
      optimalMovieIds: new Set(['m1']),
    });

    expect(result[0]).toMatchObject({
      playerId: 'p2',
      placement: 1,
      basePoints: 100,
      optimalBonus: 50,
      totalRoundPoints: 150,
      isOptimalAnswer: true,
    });
    expect(result[1]).toEqual({
      playerId: 'p1',
      playerName: 'TimedOut',
      status: 'timed_out',
      movie: null,
      placement: null,
      basePoints: 0,
      optimalBonus: 0,
      totalRoundPoints: 0,
      isOptimalAnswer: false,
    });
    expect(result[2]).toEqual({
      playerId: 'p3',
      playerName: 'Skipped',
      status: 'skipped',
      movie: null,
      placement: null,
      basePoints: 0,
      optimalBonus: 0,
      totalRoundPoints: 0,
      isOptimalAnswer: false,
    });

    const revealedKeys = collectAllKeys(result[0]!.movie);
    expect(revealedKeys.has('cast')).toBe(false);
    expect(revealedKeys.has('slug')).toBe(false);
    expect(revealedKeys.has('popularityRank')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. Lobby Lifecycle, Validation & Settings
// ---------------------------------------------------------------------------

describe('lobby, settings, and game start validation', () => {
  it('initializes room state with defaults and merges valid partial settings', () => {
    const room = createInitialRoomState(
      'ROOM42',
      { id: 'p1', name: 'Alice', sessionToken: 'tok1', socketId: 's1' },
      { totalRounds: 7, gameMode: 'simultaneous' },
      1000,
    );

    expect(room.phase).toBe('lobby');
    expect(room.hostPlayerId).toBe('p1');
    expect(room.settings).toEqual({
      ...DEFAULT_SETTINGS,
      totalRounds: 7,
      gameMode: 'simultaneous',
    });
    expect(room.players).toHaveLength(1);
    expect(room.players[0]!.isHost).toBe(true);
    expect(room.players[0]!.connected).toBe(true);
    expect(room.players[0]!.seatIndex).toBe(0);
  });

  it('rejects duplicate names (case-insensitive), full rooms (>8), and joins outside lobby', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice']);

    const dup = addPlayerToRoom(
      room,
      { id: 'p2', name: '  aLiCe ', sessionToken: 't2', socketId: 's2' },
      1001,
    );
    expect(dup.ok).toBe(false);

    for (let i = 2; i <= MAX_PLAYERS; i += 1) {
      const added = addPlayerToRoom(
        room,
        { id: `p${i}`, name: `Player ${i}`, sessionToken: `t${i}`, socketId: `s${i}` },
        1000 + i,
      );
      expect(added.ok).toBe(true);
    }

    const overflow = addPlayerToRoom(
      room,
      { id: 'p9', name: 'Too Many', sessionToken: 't9', socketId: 's9' },
      1020,
    );
    expect(overflow.ok).toBe(false);

    // Start game and confirm join is rejected when not in lobby.
    removePlayerFromRoom(room, 'p8', catalog, 1025);
    expect(startGame(room, 'p1', catalog, 1030, () => 0.1).ok).toBe(true);

    const lateJoin = addPlayerToRoom(
      room,
      { id: 'pLate', name: 'Latecomer', sessionToken: 'tLate', socketId: 'sLate' },
      1035,
    );
    expect(lateJoin.ok).toBe(false);
  });

  it('restricts settings updates to host in lobby and validates settings values', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob']);

    expect(updateRoomSettings(room, 'p2', { totalRounds: 3 }, 2000).ok).toBe(false);
    expect(updateRoomSettings(room, 'p1', { totalRounds: 99 }, 2001).ok).toBe(false);
    expect(
      updateRoomSettings(
        room,
        'p1',
        { totalRounds: 3, turnDurationSec: 45, difficulty: 'easy', gameMode: 'simultaneous' },
        2002,
      ).ok,
    ).toBe(true);
    expect(room.settings).toEqual({
      totalRounds: 3,
      turnDurationSec: 45,
      difficulty: 'easy',
      gameMode: 'simultaneous',
    });

    expect(startGame(room, 'p1', catalog, 2005, () => 0.1).ok).toBe(true);
    expect(updateRoomSettings(room, 'p1', { totalRounds: 5 }, 2010).ok).toBe(false);
  });

  it('requires host and at least 2 connected players to startGame', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice']);

    // Only 1 player
    expect(startGame(room, 'p1', catalog, 3000, () => 0.1).ok).toBe(false);

    addPlayerToRoom(
      room,
      { id: 'p2', name: 'Bob', sessionToken: 't2', socketId: 's2' },
      3001,
    );

    // Non-host rejected
    expect(startGame(room, 'p2', catalog, 3002, () => 0.1).ok).toBe(false);

    // Disconnected 2nd player -> only 1 connected player -> rejected
    room.players[1]!.connected = false;
    expect(startGame(room, 'p1', catalog, 3003, () => 0.1).ok).toBe(false);

    // Reconnect -> succeeds
    room.players[1]!.connected = true;
    expect(startGame(room, 'p1', catalog, 3004, () => 0.1).ok).toBe(true);
    expect(room.phase).toBe('round_active');
    expect(room.currentRound?.roundNumber).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 4. Turn-Based Mode: Option B Invalid Retry, Duplicates & Turn Progression
// ---------------------------------------------------------------------------

describe('turn_based gameplay', () => {
  it('enforces turn ownership, Option B invalid retry, duplicate rejection, and completes round', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob', 'Cara'], {
      totalRounds: 3,
      turnDurationSec: 30,
      difficulty: 'mixed',
      gameMode: 'turn_based',
    });

    // rng = 0.0 => picks actor_1 (Willem Dafoe) and challenge = 'highest'
    expect(startGame(room, 'p1', catalog, 10_000, () => 0.0).ok).toBe(true);
    expect(room.currentRound?.actor.id).toBe('actor_1');
    expect(room.currentRound?.challenge).toBe('highest');
    expect(room.currentRound?.turnOrder).toEqual(['p1', 'p2', 'p3']);
    expect(room.currentRound?.activePlayerId).toBe('p1');
    const initialTimerEndsAt = room.currentRound?.timerEndsAt;
    expect(initialTimerEndsAt).toBe(40_000);

    // Out-of-turn player rejected
    const notYourTurn = submitMovie(room, 'p2', 'm_great', catalog, 12_000);
    expect(notYourTurn).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });

    // Unknown movie rejected
    const missing = submitMovie(room, 'p1', 'does_not_exist', catalog, 12_500);
    expect(missing).toMatchObject({ ok: false, code: 'MOVIE_NOT_FOUND' });

    // Option B invalid submission: actor not in movie -> DOES NOT advance turn or time out!
    const wrongActor = submitMovie(room, 'p1', 'm_other_only', catalog, 13_000);
    expect(wrongActor).toEqual({
      ok: false,
      code: 'ACTOR_NOT_IN_MOVIE',
      message: `Willem Dafoe wasn't credited in "Unrelated Movie" (2021). Try another film!`,
    });
    expect(room.currentRound?.activePlayerId).toBe('p1');
    expect(room.currentRound?.submissions.get('p1')?.status).toBe('pending');
    expect(room.currentRound?.timerEndsAt).toBe(initialTimerEndsAt);

    // Alice retries with valid optimal movie -> succeeds & advances to Bob
    const p1Ok = submitMovie(room, 'p1', 'm_best_a', catalog, 15_000);
    expect(p1Ok).toEqual({
      ok: true,
      movie: {
        id: 'm_best_a',
        title: 'Apex Cinema',
        year: 1999,
        posterUrl: 'https://posters.test/m_best_a.jpg',
      },
      roundCompleted: false,
    });
    expect(room.currentRound?.activePlayerId).toBe('p2');
    expect(room.currentRound?.activeTurnIndex).toBe(1);
    expect(room.currentRound?.pickedMovieIds).toEqual(['m_best_a']);
    expect(room.currentRound?.timerEndsAt).toBe(45_000);

    // Alice trying to submit again gets ALREADY_SUBMITTED
    expect(submitMovie(room, 'p1', 'm_great', catalog, 16_000)).toMatchObject({
      ok: false,
      code: 'ALREADY_SUBMITTED',
    });

    // Bob picks duplicate movie -> rejected WITHOUT advancing turn!
    const dupPick = submitMovie(room, 'p2', 'm_best_a', catalog, 17_000);
    expect(dupPick).toEqual({
      ok: false,
      code: 'MOVIE_ALREADY_PICKED',
      message: `"Apex Cinema" (1999) was already selected this round. Pick another!`,
    });
    expect(room.currentRound?.activePlayerId).toBe('p2');
    expect(room.currentRound?.submissions.get('p2')?.status).toBe('pending');
    expect(room.currentRound?.timerEndsAt).toBe(45_000);

    // Bob picks the OTHER tied optimal movie -> succeeds & advances to Cara
    const p2Ok = submitMovie(room, 'p2', 'm_best_b', catalog, 18_000);
    expect(p2Ok.ok).toBe(true);
    if (p2Ok.ok) expect(p2Ok.roundCompleted).toBe(false);
    expect(room.currentRound?.activePlayerId).toBe('p3');

    // Cara picks m_great -> completes round!
    const p3Ok = submitMovie(room, 'p3', 'm_great', catalog, 20_000);
    expect(p3Ok.ok).toBe(true);
    if (p3Ok.ok) expect(p3Ok.roundCompleted).toBe(true);

    expect(room.phase).toBe('round_reveal');
    expect(room.currentRound).toBeNull();
    expect(room.roundHistoryCount).toBe(1);
    expect(room.lastReveal?.isLastRound).toBe(false);
    expect(room.lastReveal?.submissions.map((s) => ({
      playerId: s.playerId,
      placement: s.placement,
      totalRoundPoints: s.totalRoundPoints,
      isOptimalAnswer: s.isOptimalAnswer,
    }))).toEqual([
      { playerId: 'p1', placement: 1, totalRoundPoints: 150, isOptimalAnswer: true },
      { playerId: 'p2', placement: 1, totalRoundPoints: 150, isOptimalAnswer: true },
      { playerId: 'p3', placement: 3, totalRoundPoints: 50, isOptimalAnswer: false },
    ]);

    // Scores and stats updated on players
    expect(room.players.find((p) => p.id === 'p1')).toMatchObject({
      score: 150,
      lastRoundDelta: 150,
      optimalHits: 1,
      roundsWon: 1,
    });
    expect(room.players.find((p) => p.id === 'p2')).toMatchObject({
      score: 150,
      lastRoundDelta: 150,
      optimalHits: 1,
      roundsWon: 1,
    });
    expect(room.players.find((p) => p.id === 'p3')).toMatchObject({
      score: 50,
      lastRoundDelta: 50,
      optimalHits: 0,
      roundsWon: 0,
    });
  });

  it('rotates turn order across rounds 1, 2, 3 in full match', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob', 'Cara'], {
      totalRounds: 3,
      gameMode: 'turn_based',
    });

    expect(startGame(room, 'p1', catalog, 1000, () => 0.0).ok).toBe(true);
    expect(room.currentRound?.turnOrder).toEqual(['p1', 'p2', 'p3']);
    expect(room.currentRound?.activePlayerId).toBe('p1');

    // Finish R1 via timeouts
    handleTimerExpired(room, catalog, 2000);
    handleTimerExpired(room, catalog, 3000);
    handleTimerExpired(room, catalog, 4000);
    expect(room.phase).toBe('round_reveal');

    // Advance to R2
    expect(advanceFromReveal(room, 'p1', catalog, 5000, () => 0.0).ok).toBe(true);
    expect(room.currentRound?.roundNumber).toBe(2);
    expect(room.currentRound?.turnOrder).toEqual(['p2', 'p3', 'p1']);
    expect(room.currentRound?.activePlayerId).toBe('p2');

    // Finish R2
    handleTimerExpired(room, catalog, 6000);
    handleTimerExpired(room, catalog, 7000);
    handleTimerExpired(room, catalog, 8000);
    expect(room.phase).toBe('round_reveal');

    // Advance to R3
    expect(advanceFromReveal(room, 'p1', catalog, 9000, () => 0.0).ok).toBe(true);
    expect(room.currentRound?.roundNumber).toBe(3);
    expect(room.currentRound?.turnOrder).toEqual(['p3', 'p1', 'p2']);
    expect(room.currentRound?.activePlayerId).toBe('p3');
  });
});

// ---------------------------------------------------------------------------
// 5. Simultaneous Mode: Hidden Picks, Duplicates Allowed & Early Completion
// ---------------------------------------------------------------------------

describe('simultaneous gameplay', () => {
  it('hides picks during active round, allows duplicate picks, supports Option B retry, and finishes early', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob', 'Cara'], {
      totalRounds: 2,
      gameMode: 'simultaneous',
    });

    expect(startGame(room, 'p1', catalog, 10_000, () => 0.0).ok).toBe(true);
    expect(room.currentRound?.activePlayerId).toBeNull();

    // Cara submits out of seat order — allowed in simultaneous mode
    const wrong = submitMovie(room, 'p3', 'm_other_only', catalog, 11_000);
    expect(wrong).toMatchObject({ ok: false, code: 'ACTOR_NOT_IN_MOVIE' });

    const p3Res = submitMovie(room, 'p3', 'm_best_a', catalog, 12_000);
    expect(p3Res.ok).toBe(true);
    if (p3Res.ok) expect(p3Res.roundCompleted).toBe(false);

    // Double submission rejected
    expect(submitMovie(room, 'p3', 'm_great', catalog, 12_500)).toMatchObject({
      ok: false,
      code: 'ALREADY_SUBMITTED',
    });

    // Check public projection while round is active
    const bobView = projectRoomPublicState(room, 'p2', 13_000);
    expect(bobView.lastReveal).toBeNull();
    expect(bobView.currentRound?.pickedMovies).toEqual([]);
    expect(bobView.currentRound?.mySubmittedMovie).toBeNull();
    for (const sub of bobView.currentRound?.submissions ?? []) {
      expect(sub.movie).toBeNull();
    }
    expect(
      bobView.currentRound?.submissions.find((s) => s.playerId === 'p3')?.status,
    ).toBe('submitted');

    const caraView = projectRoomPublicState(room, 'p3', 13_000);
    expect(caraView.currentRound?.mySubmittedMovie).toEqual({
      id: 'm_best_a',
      title: 'Apex Cinema',
      year: 1999,
      posterUrl: 'https://posters.test/m_best_a.jpg',
    });
    for (const sub of caraView.currentRound?.submissions ?? []) {
      expect(sub.movie).toBeNull();
    }

    // Alice submits the EXACT SAME movie as Cara -> allowed in simultaneous mode!
    const p1Res = submitMovie(room, 'p1', 'm_best_a', catalog, 14_000);
    expect(p1Res.ok).toBe(true);
    if (p1Res.ok) expect(p1Res.roundCompleted).toBe(false);

    // Bob submits last -> round completes early!
    const p2Res = submitMovie(room, 'p2', 'm_mid', catalog, 15_000);
    expect(p2Res.ok).toBe(true);
    if (p2Res.ok) expect(p2Res.roundCompleted).toBe(true);

    expect(room.phase).toBe('round_reveal');
    expect(room.lastReveal?.submissions.map((s) => ({
      playerId: s.playerId,
      movieId: s.movie?.id,
      placement: s.placement,
      total: s.totalRoundPoints,
    }))).toEqual([
      { playerId: 'p1', movieId: 'm_best_a', placement: 1, total: 150 },
      { playerId: 'p3', movieId: 'm_best_a', placement: 1, total: 150 },
      { playerId: 'p2', movieId: 'm_mid', placement: 3, total: 50 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// 6. Timeouts (handleTimerExpired)
// ---------------------------------------------------------------------------

describe('handleTimerExpired', () => {
  it('auto-skips timed-out turn_based players and completes round on final timeout', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob'], {
      turnDurationSec: 20,
      gameMode: 'turn_based',
    });

    startGame(room, 'p1', catalog, 1000, () => 0.0);

    const t1 = handleTimerExpired(room, catalog, 21_000);
    expect(t1).toEqual({
      timedOutPlayerIds: ['p1'],
      roundCompleted: false,
      turnAdvanced: true,
    });
    expect(room.currentRound?.submissions.get('p1')?.status).toBe('timed_out');
    expect(room.currentRound?.activePlayerId).toBe('p2');
    expect(room.currentRound?.timerEndsAt).toBe(41_000);

    const t2 = handleTimerExpired(room, catalog, 41_000);
    expect(t2).toEqual({
      timedOutPlayerIds: ['p2'],
      roundCompleted: true,
      turnAdvanced: false,
    });
    expect(room.phase).toBe('round_reveal');
    expect(room.lastReveal?.submissions.every((s) => s.status === 'timed_out')).toBe(true);
    expect(room.lastReveal?.submissions.every((s) => s.totalRoundPoints === 0)).toBe(true);
  });

  it('times out only remaining pending players in simultaneous mode and ends round', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob', 'Cara'], {
      turnDurationSec: 30,
      gameMode: 'simultaneous',
    });

    startGame(room, 'p1', catalog, 1000, () => 0.0);
    expect(submitMovie(room, 'p2', 'm_great', catalog, 5000).ok).toBe(true);

    const exp = handleTimerExpired(room, catalog, 31_000);
    expect(exp).toEqual({
      timedOutPlayerIds: ['p1', 'p3'],
      roundCompleted: true,
      turnAdvanced: false,
    });
    expect(room.phase).toBe('round_reveal');
    expect(room.lastReveal?.submissions).toMatchObject([
      { playerId: 'p2', status: 'submitted', placement: 1, totalRoundPoints: 100 },
      { playerId: 'p1', status: 'timed_out', placement: null, totalRoundPoints: 0 },
      { playerId: 'p3', status: 'timed_out', placement: null, totalRoundPoints: 0 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// 7. Player Removal & Host Migration
// ---------------------------------------------------------------------------

describe('removePlayerFromRoom and transferHost', () => {
  it('migrates host to lowest-seat connected player on leave or disconnect grace expiry', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob', 'Cara']);

    // Bob disconnects; Alice leaves -> Cara (lowest-seat connected) becomes host
    room.players[1]!.connected = false;
    const removed = removePlayerFromRoom(room, 'p1', catalog, 5000);
    expect(removed.removedPlayer?.id).toBe('p1');
    expect(removed.newHost?.id).toBe('p3');
    expect(removed.roomEmpty).toBe(false);
    expect(room.hostPlayerId).toBe('p3');
    expect(room.players.find((p) => p.id === 'p3')?.isHost).toBe(true);
    expect(room.players.find((p) => p.id === 'p2')?.isHost).toBe(false);

    // Bob reconnects; Cara disconnects and grace expires -> transferHost elects Bob
    room.players.find((p) => p.id === 'p2')!.connected = true;
    room.players.find((p) => p.id === 'p3')!.connected = false;
    const migrated = transferHost(room, 17_000);
    expect(migrated?.id).toBe('p2');
    expect(room.hostPlayerId).toBe('p2');
    expect(room.players.find((p) => p.id === 'p2')?.isHost).toBe(true);
    expect(room.players.find((p) => p.id === 'p3')?.isHost).toBe(false);
  });

  it('advances turn when active turn_based player leaves, and skips future leaving players', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob', 'Cara'], {
      turnDurationSec: 30,
      gameMode: 'turn_based',
    });

    startGame(room, 'p1', catalog, 1000, () => 0.0);

    // Future player Bob leaves -> marked skipped, Alice stays active
    const leaveBob = removePlayerFromRoom(room, 'p2', catalog, 2000);
    expect(leaveBob.turnAdvanced).toBe(false);
    expect(leaveBob.roundCompleted).toBe(false);
    expect(room.currentRound?.activePlayerId).toBe('p1');
    expect(room.currentRound?.submissions.get('p2')?.status).toBe('skipped');

    // Active player Alice leaves -> host migrates to Cara, turn advances directly to Cara (skipping Bob!)
    const leaveAlice = removePlayerFromRoom(room, 'p1', catalog, 3000);
    expect(leaveAlice.newHost?.id).toBe('p3');
    expect(leaveAlice.turnAdvanced).toBe(true);
    expect(leaveAlice.roundCompleted).toBe(false);
    expect(room.currentRound?.activePlayerId).toBe('p3');
    expect(room.currentRound?.timerEndsAt).toBe(33_000);

    // Cara submits -> round completes cleanly
    const caraSub = submitMovie(room, 'p3', 'm_great', catalog, 4000);
    expect(caraSub.ok).toBe(true);
    if (caraSub.ok) expect(caraSub.roundCompleted).toBe(true);
    expect(room.phase).toBe('round_reveal');
  });

  it('completes simultaneous round early when final pending player leaves, and marks room empty when last player leaves', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob'], { gameMode: 'simultaneous' });

    startGame(room, 'p1', catalog, 1000, () => 0.0);
    expect(submitMovie(room, 'p1', 'm_great', catalog, 2000).ok).toBe(true);

    // Bob (only remaining pending player) leaves -> round completes immediately
    const leaveBob = removePlayerFromRoom(room, 'p2', catalog, 3000);
    expect(leaveBob.roundCompleted).toBe(true);
    expect(leaveBob.roomEmpty).toBe(false);
    expect(room.phase).toBe('round_reveal');

    // Alice leaves -> roomEmpty = true
    const leaveAlice = removePlayerFromRoom(room, 'p1', catalog, 4000);
    expect(leaveAlice.roomEmpty).toBe(true);
    expect(leaveAlice.newHost).toBeNull();
    expect(room.hostPlayerId).toBe('');
  });
});

// ---------------------------------------------------------------------------
// 8. Final Round Reveal -> Game Over -> Play Again Reset & Leaderboard
// ---------------------------------------------------------------------------

describe('reveal flow, game over, leaderboard, and Play Again reset', () => {
  it('transitions final round to round_reveal (isLastRound=true), then game_over, then resets cleanly on Play Again', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob'], {
      totalRounds: 1,
      gameMode: 'simultaneous',
    });

    startGame(room, 'p1', catalog, 1000, () => 0.0);
    submitMovie(room, 'p1', 'm_best_a', catalog, 2000);
    const done = submitMovie(room, 'p2', 'm_mid', catalog, 2500);
    expect(done.ok).toBe(true);
    if (done.ok) expect(done.roundCompleted).toBe(true);

    // Final round MUST enter round_reveal first with isLastRound = true
    expect(room.phase).toBe('round_reveal');
    expect(room.lastReveal?.isLastRound).toBe(true);

    // Non-host cannot advance
    expect(advanceFromReveal(room, 'p2', catalog, 3000).ok).toBe(false);

    // Play Again rejected before game_over
    expect(resetForPlayAgain(room, 'p1', 3100).ok).toBe(false);

    // Host advances from final reveal -> game_over
    const adv = advanceFromReveal(room, 'p1', catalog, 4000);
    expect(adv).toEqual({ ok: true, phase: 'game_over' });
    expect(room.phase).toBe('game_over');
    expect(room.currentRound).toBeNull();
    expect(room.lastReveal).not.toBeNull();

    // Verify leaderboard ranking
    const lb = buildLeaderboard(room);
    expect(lb).toMatchObject([
      { playerId: 'p1', totalScore: 150, lastRoundDelta: 150, rank: 1, optimalHits: 1, roundsWon: 1 },
      { playerId: 'p2', totalScore: 75, lastRoundDelta: 75, rank: 2, optimalHits: 0, roundsWon: 0 },
    ]);

    // Non-host cannot reset
    expect(resetForPlayAgain(room, 'p2', 5000).ok).toBe(false);

    // Host resets for Play Again -> preserves players & settings, clears scores/history/usedActorIds
    expect(resetForPlayAgain(room, 'p1', 5100)).toEqual({ ok: true });
    expect(room.phase).toBe('lobby');
    expect(room.currentRound).toBeNull();
    expect(room.lastReveal).toBeNull();
    expect(room.roundHistoryCount).toBe(0);
    expect(room.usedActorIds.size).toBe(0);
    expect(room.settings.totalRounds).toBe(1);
    expect(room.settings.gameMode).toBe('simultaneous');
    expect(room.players.map((p) => p.id)).toEqual(['p1', 'p2']);
    for (const p of room.players) {
      expect(p.score).toBe(0);
      expect(p.lastRoundDelta).toBe(0);
      expect(p.optimalHits).toBe(0);
      expect(p.roundsWon).toBe(0);
    }

    // Can immediately start a fresh game!
    expect(startGame(room, 'p1', catalog, 6000, () => 0.0).ok).toBe(true);
    expect(room.phase).toBe('round_active');
    expect(room.currentRound?.roundNumber).toBe(1);
  });

  it('assigns tied competition ranks on buildLeaderboard', () => {
    const room = setupLobby(['Alice', 'Bob', 'Cara']);
    room.players[0]!.score = 200;
    room.players[1]!.score = 200;
    room.players[2]!.score = 100;

    const lb = buildLeaderboard(room);
    expect(lb.map((e) => ({ id: e.playerId, rank: e.rank }))).toEqual([
      { id: 'p1', rank: 1 },
      { id: 'p2', rank: 1 },
      { id: 'p3', rank: 3 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// 9. Strict JSON-Level Anti-Leak Security Assertions
// ---------------------------------------------------------------------------

describe('projectRoomPublicState anti-leak invariants', () => {
  const ALWAYS_FORBIDDEN_KEYS = [
    'sessionToken',
    'socketId',
    'eligibleMovieIds',
    'bestHighestMovieIds',
    'bestLowestMovieIds',
    'highestRating',
    'lowestRating',
    'cast',
    'slug',
    'popularityRank',
    'optimalMovieIds',
  ];

  const PRE_REVEAL_FORBIDDEN_KEYS = [
    ...ALWAYS_FORBIDDEN_KEYS,
    'rating',
    'genres',
    'directors',
    'runtime',
    'letterboxdUrl',
    'bestPossibleMovie',
    'allOptimalMovies',
    'isOptimalAnswer',
    'optimalBonus',
    'basePoints',
    'totalRoundPoints',
  ];

  it('never leaks ratings, optimal answers, cast lists, or secrets during lobby or turn_based active round', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob'], { gameMode: 'turn_based' });

    // Lobby projection
    const lobbyJson = JSON.stringify(projectRoomPublicState(room, 'p1', 1000));
    const lobbyKeys = collectAllKeys(JSON.parse(lobbyJson));
    for (const forbidden of PRE_REVEAL_FORBIDDEN_KEYS) {
      expect(lobbyKeys.has(forbidden), `lobby leaked key "${forbidden}"`).toBe(false);
    }
    expect(lobbyJson).not.toContain('secret-token');
    expect(lobbyJson).not.toContain('sock-p1');

    // Active round after Alice submits
    startGame(room, 'p1', catalog, 2000, () => 0.0);
    submitMovie(room, 'p1', 'm_best_a', catalog, 3000);

    const activeState = projectRoomPublicState(room, 'p2', 3500);
    expect(activeState.lastReveal).toBeNull();
    expect(activeState.currentRound?.pickedMovies).toEqual([
      {
        id: 'm_best_a',
        title: 'Apex Cinema',
        year: 1999,
        posterUrl: 'https://posters.test/m_best_a.jpg',
      },
    ]);

    const activeJson = JSON.stringify(activeState);
    const activeKeys = collectAllKeys(JSON.parse(activeJson));
    for (const forbidden of PRE_REVEAL_FORBIDDEN_KEYS) {
      expect(activeKeys.has(forbidden), `round_active leaked key "${forbidden}"`).toBe(false);
    }
    expect(activeJson).not.toContain('4.5');
    expect(activeJson).not.toContain('secret-token');
  });

  it('completely hides opponent movie titles/IDs in simultaneous mode JSON payloads', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob'], { gameMode: 'simultaneous' });

    startGame(room, 'p1', catalog, 1000, () => 0.0);
    submitMovie(room, 'p1', 'm_best_a', catalog, 2000);

    // Bob's JSON MUST NOT mention Alice's pick anywhere
    const bobState = projectRoomPublicState(room, 'p2', 2500);
    const bobJson = JSON.stringify(bobState);
    expect(bobJson).not.toContain('m_best_a');
    expect(bobJson).not.toContain('Apex Cinema');
    const bobKeys = collectAllKeys(JSON.parse(bobJson));
    for (const forbidden of PRE_REVEAL_FORBIDDEN_KEYS) {
      expect(bobKeys.has(forbidden), `simultaneous bob leaked key "${forbidden}"`).toBe(false);
    }

    // Anonymous / null recipient also sees zero picks
    const anonJson = JSON.stringify(projectRoomPublicState(room, null, 2500));
    expect(anonJson).not.toContain('m_best_a');
    expect(anonJson).not.toContain('Apex Cinema');

    // Alice's JSON contains her own movie ONLY inside mySubmittedMovie (rating-free)
    const aliceState = projectRoomPublicState(room, 'p1', 2500);
    expect(aliceState.currentRound?.mySubmittedMovie?.id).toBe('m_best_a');
    expect(aliceState.currentRound?.pickedMovies).toEqual([]);
    expect(aliceState.currentRound?.submissions.every((s) => s.movie === null)).toBe(true);
    const aliceKeys = collectAllKeys(JSON.parse(JSON.stringify(aliceState)));
    for (const forbidden of PRE_REVEAL_FORBIDDEN_KEYS) {
      expect(aliceKeys.has(forbidden), `simultaneous alice leaked key "${forbidden}"`).toBe(false);
    }
  });

  it('never leaks internal actor/movie/session fields during round_reveal and game_over', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob'], { totalRounds: 1, gameMode: 'simultaneous' });

    startGame(room, 'p1', catalog, 1000, () => 0.0);
    submitMovie(room, 'p1', 'm_best_a', catalog, 2000);
    submitMovie(room, 'p2', 'm_mid', catalog, 2500);

    // Round reveal
    const revealJson = JSON.stringify(projectRoomPublicState(room, 'p1', 3000));
    const revealKeys = collectAllKeys(JSON.parse(revealJson));
    for (const forbidden of ALWAYS_FORBIDDEN_KEYS) {
      expect(revealKeys.has(forbidden), `round_reveal leaked key "${forbidden}"`).toBe(false);
    }
    expect(revealKeys.has('rating')).toBe(true);
    expect(revealKeys.has('bestPossibleMovie')).toBe(true);
    expect(revealJson).not.toContain('secret-token');

    // Game over
    advanceFromReveal(room, 'p1', catalog, 4000);
    const gameOverJson = JSON.stringify(projectRoomPublicState(room, 'p1', 4500));
    const gameOverKeys = collectAllKeys(JSON.parse(gameOverJson));
    for (const forbidden of ALWAYS_FORBIDDEN_KEYS) {
      expect(gameOverKeys.has(forbidden), `game_over leaked key "${forbidden}"`).toBe(false);
    }
    expect(gameOverJson).not.toContain('secret-token');
  });

  it('keeps disconnected players seated across startNextRound so reconnect works seamlessly', () => {
    const { catalog } = createFixtureCatalog();
    const room = setupLobby(['Alice', 'Bob', 'Cara'], {
      totalRounds: 2,
      gameMode: 'turn_based',
    });

    startGame(room, 'p1', catalog, 1000, () => 0.0);
    // Complete R1
    handleTimerExpired(room, catalog, 2000);
    handleTimerExpired(room, catalog, 3000);
    handleTimerExpired(room, catalog, 4000);

    // Bob temporarily disconnects before R2 starts
    room.players[1]!.connected = false;
    room.players[1]!.socketId = null;

    startNextRound(room, catalog, 5000, () => 0.0);
    expect(room.currentRound?.turnOrder).toEqual(['p2', 'p3', 'p1']);
    expect(room.currentRound?.submissions.has('p2')).toBe(true);

    // Bob reconnects and submits on his turn!
    room.players[1]!.connected = true;
    room.players[1]!.socketId = 'sock-p2-new';
    const res = submitMovie(room, 'p2', 'm_great', catalog, 6000);
    expect(res.ok).toBe(true);
  });
});
