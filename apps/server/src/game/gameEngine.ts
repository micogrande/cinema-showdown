import {
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  toActorPublic,
  toMovieSummary,
  validateRoomSettingsPatch,
  type ActiveRoundPublic,
  type CatalogActor,
  type CatalogMovie,
  type ChallengeType,
  type Difficulty,
  type GameMode,
  type LeaderboardEntry,
  type MovieRevealed,
  type MovieSummary,
  type PlayerPublic,
  type PublicTurnSubmission,
  type ResolvedSubmissionStatus,
  type RoomPhase,
  type RoomPublicState,
  type RoomSettings,
  type RoundRevealPublic,
  type SubmissionStatus,
  type SubmitErrorCode,
} from '@cinema-showdown/shared';
import { scoreRoundSubmissions } from './scoring.js';
import {
  buildRoundTurnOrder,
  findNextPendingTurnIndex,
  getSeatedPlayerIds,
} from './turnOrder.js';

export { buildRoundTurnOrder } from './turnOrder.js';
export { scoreRoundSubmissions } from './scoring.js';

export interface GameCatalogPort {
  getMovieById(id: string): CatalogMovie | undefined;
  isActorInMovie(actorId: string, movieId: string): boolean;
  pickRandomActor(
    difficulty: Difficulty,
    excludeActorIds: ReadonlySet<string>,
    rng?: () => number,
  ): CatalogActor;
  getOptimalMovies(
    actorId: string,
    challenge: ChallengeType,
  ): {
    bestPossibleMovie: MovieRevealed;
    allOptimalMovies: MovieRevealed[];
    optimalMovieIds: ReadonlySet<string>;
  };
}

export interface PlayerInternal {
  id: string;
  name: string;
  sessionToken: string;
  socketId: string | null;
  isHost: boolean;
  score: number;
  lastRoundDelta: number;
  optimalHits: number;
  roundsWon: number;
  connected: boolean;
  seatIndex: number;
}

export interface RoundSubmissionInternal {
  playerId: string;
  playerName: string;
  status: SubmissionStatus;
  movie: CatalogMovie | null;
  submittedAt: number | null;
}

export interface RoundInternalState {
  roundNumber: number;
  actor: CatalogActor;
  challenge: ChallengeType;
  gameMode: GameMode;
  turnOrder: string[];
  activeTurnIndex: number;
  activePlayerId: string | null;
  timerEndsAt: number | null;
  timerDurationSec: number;
  submissions: Map<string, RoundSubmissionInternal>;
  pickedMovieIds: string[]; // turn_based only, ordered
}

export interface RoomInternalState {
  roomCode: string;
  phase: RoomPhase;
  hostPlayerId: string;
  settings: RoomSettings;
  players: PlayerInternal[];
  usedActorIds: Set<string>;
  currentRound: RoundInternalState | null;
  lastReveal: RoundRevealPublic | null;
  roundHistoryCount: number;
  createdAt: number;
  updatedAt: number;
}

export type EngineActionResult<T = void> =
  | ({ ok: true } & (T extends void ? {} : T))
  | { ok: false; error: string };

export type SubmitMovieEngineResult =
  | { ok: true; movie: MovieSummary; roundCompleted: boolean }
  | { ok: false; code: SubmitErrorCode; message: string };

function mergeValidInitialSettings(
  patch: Partial<RoomSettings> | undefined,
): RoomSettings {
  const settings: RoomSettings = { ...DEFAULT_SETTINGS };
  if (patch === undefined) {
    return settings;
  }

  const fullValidation = validateRoomSettingsPatch(patch);
  if (fullValidation.ok) {
    return { ...settings, ...fullValidation.value };
  }

  // Apply individually valid keys defensively if a partial patch has mixed values.
  if (patch.totalRounds !== undefined) {
    const check = validateRoomSettingsPatch({ totalRounds: patch.totalRounds });
    if (check.ok && check.value.totalRounds !== undefined) {
      settings.totalRounds = check.value.totalRounds;
    }
  }
  if (patch.turnDurationSec !== undefined) {
    const check = validateRoomSettingsPatch({ turnDurationSec: patch.turnDurationSec });
    if (check.ok && check.value.turnDurationSec !== undefined) {
      settings.turnDurationSec = check.value.turnDurationSec;
    }
  }
  if (patch.difficulty !== undefined) {
    const check = validateRoomSettingsPatch({ difficulty: patch.difficulty });
    if (check.ok && check.value.difficulty !== undefined) {
      settings.difficulty = check.value.difficulty;
    }
  }
  if (patch.gameMode !== undefined) {
    const check = validateRoomSettingsPatch({ gameMode: patch.gameMode });
    if (check.ok && check.value.gameMode !== undefined) {
      settings.gameMode = check.value.gameMode;
    }
  }

  return settings;
}

function cloneMovieRevealed(movie: MovieRevealed): MovieRevealed {
  return {
    id: movie.id,
    title: movie.title,
    year: movie.year,
    posterUrl: movie.posterUrl,
    rating: movie.rating,
    genres: [...movie.genres],
    directors: [...movie.directors],
    runtime: movie.runtime,
    letterboxdUrl: movie.letterboxdUrl,
  };
}

function cloneRoundReveal(reveal: RoundRevealPublic | null): RoundRevealPublic | null {
  if (reveal === null) {
    return null;
  }

  return {
    roundNumber: reveal.roundNumber,
    totalRounds: reveal.totalRounds,
    actor: {
      id: reveal.actor.id,
      name: reveal.actor.name,
      photoUrl: reveal.actor.photoUrl,
      difficulty: reveal.actor.difficulty,
      notableEra: reveal.actor.notableEra,
      filmCount: reveal.actor.filmCount,
    },
    challenge: reveal.challenge,
    gameMode: reveal.gameMode,
    submissions: reveal.submissions.map((sub) => ({
      playerId: sub.playerId,
      playerName: sub.playerName,
      status: sub.status,
      movie: sub.movie !== null ? cloneMovieRevealed(sub.movie) : null,
      placement: sub.placement,
      basePoints: sub.basePoints,
      optimalBonus: sub.optimalBonus,
      totalRoundPoints: sub.totalRoundPoints,
      isOptimalAnswer: sub.isOptimalAnswer,
    })),
    bestPossibleMovie: cloneMovieRevealed(reveal.bestPossibleMovie),
    allOptimalMovies: reveal.allOptimalMovies.map(cloneMovieRevealed),
    isLastRound: reveal.isLastRound,
  };
}

function areAllSubmissionsResolved(round: RoundInternalState): boolean {
  for (const playerId of round.turnOrder) {
    const submission = round.submissions.get(playerId);
    if (submission === undefined || submission.status === 'pending') {
      return false;
    }
  }
  return true;
}

function finalizeRound(
  room: RoomInternalState,
  catalog: GameCatalogPort,
  now: number,
): void {
  const round = room.currentRound;
  if (round === null) {
    return;
  }

  const entries = round.turnOrder.map((playerId) => {
    const submission = round.submissions.get(playerId);
    const resolvedStatus: ResolvedSubmissionStatus =
      submission !== undefined && submission.status !== 'pending'
        ? submission.status
        : 'timed_out';
    return {
      playerId,
      playerName: submission?.playerName ?? '',
      status: resolvedStatus,
      movie: resolvedStatus === 'submitted' ? (submission?.movie ?? null) : null,
    };
  });

  const { bestPossibleMovie, allOptimalMovies, optimalMovieIds } =
    catalog.getOptimalMovies(round.actor.id, round.challenge);

  const revealedSubmissions = scoreRoundSubmissions({
    challenge: round.challenge,
    entries,
    optimalMovieIds,
  });

  const revealedByPlayerId = new Map(
    revealedSubmissions.map((sub) => [sub.playerId, sub]),
  );

  for (const player of room.players) {
    const revealed = revealedByPlayerId.get(player.id);
    if (revealed !== undefined) {
      player.score += revealed.totalRoundPoints;
      player.lastRoundDelta = revealed.totalRoundPoints;
      if (revealed.isOptimalAnswer) {
        player.optimalHits += 1;
      }
      if (revealed.placement === 1) {
        player.roundsWon += 1;
      }
    } else {
      player.lastRoundDelta = 0;
    }
  }

  const isLastRound = round.roundNumber >= room.settings.totalRounds;

  room.lastReveal = {
    roundNumber: round.roundNumber,
    totalRounds: room.settings.totalRounds,
    actor: toActorPublic(round.actor),
    challenge: round.challenge,
    gameMode: round.gameMode,
    submissions: revealedSubmissions,
    bestPossibleMovie: cloneMovieRevealed(bestPossibleMovie),
    allOptimalMovies: allOptimalMovies.map(cloneMovieRevealed),
    isLastRound,
  };
  room.currentRound = null;
  room.phase = 'round_reveal';
  room.roundHistoryCount = Math.max(room.roundHistoryCount + 1, round.roundNumber);
  room.updatedAt = now;
}

export function createInitialRoomState(
  roomCode: string,
  hostPlayer: {
    id: string;
    name: string;
    sessionToken: string;
    socketId: string | null;
  },
  settingsPatch: Partial<RoomSettings> | undefined,
  now: number,
): RoomInternalState {
  const host: PlayerInternal = {
    id: hostPlayer.id,
    name: hostPlayer.name,
    sessionToken: hostPlayer.sessionToken,
    socketId: hostPlayer.socketId,
    isHost: true,
    score: 0,
    lastRoundDelta: 0,
    optimalHits: 0,
    roundsWon: 0,
    connected: true,
    seatIndex: 0,
  };

  return {
    roomCode,
    phase: 'lobby',
    hostPlayerId: host.id,
    settings: mergeValidInitialSettings(settingsPatch),
    players: [host],
    usedActorIds: new Set<string>(),
    currentRound: null,
    lastReveal: null,
    roundHistoryCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function addPlayerToRoom(
  room: RoomInternalState,
  player: {
    id: string;
    name: string;
    sessionToken: string;
    socketId: string | null;
  },
  now: number,
): EngineActionResult<{ player: PlayerInternal }> {
  if (room.phase !== 'lobby') {
    return {
      ok: false,
      error: 'Cannot join a room after the game has started.',
    };
  }

  if (room.players.length >= MAX_PLAYERS) {
    return {
      ok: false,
      error: `Room is full (maximum ${MAX_PLAYERS} players).`,
    };
  }

  if (room.players.some((existing) => existing.id === player.id)) {
    return {
      ok: false,
      error: 'Player is already in this room.',
    };
  }

  const normalizedName = player.name.trim().toLowerCase();
  const hasDuplicateName = room.players.some(
    (existing) => existing.name.trim().toLowerCase() === normalizedName,
  );
  if (hasDuplicateName) {
    return {
      ok: false,
      error: 'That display name is already taken in this room.',
    };
  }

  const nextSeatIndex =
    room.players.reduce((maxSeat, existing) => Math.max(maxSeat, existing.seatIndex), -1) +
    1;
  const shouldBeHost = room.players.length === 0;

  const addedPlayer: PlayerInternal = {
    id: player.id,
    name: player.name,
    sessionToken: player.sessionToken,
    socketId: player.socketId,
    isHost: shouldBeHost,
    score: 0,
    lastRoundDelta: 0,
    optimalHits: 0,
    roundsWon: 0,
    connected: true,
    seatIndex: nextSeatIndex,
  };

  room.players.push(addedPlayer);
  if (shouldBeHost) {
    room.hostPlayerId = addedPlayer.id;
  }
  room.updatedAt = now;

  return { ok: true, player: addedPlayer };
}

export function transferHost(
  room: RoomInternalState,
  now: number,
): PlayerInternal | null {
  if (room.players.length === 0) {
    room.hostPlayerId = '';
    room.updatedAt = now;
    return null;
  }

  const playersBySeat = [...room.players].sort((a, b) => a.seatIndex - b.seatIndex);
  const currentHostStillInRoom = playersBySeat.some(
    (player) => player.id === room.hostPlayerId,
  );

  // Prefer the lowest-seat connected player other than the current host.
  let candidate =
    playersBySeat.find(
      (player) => player.connected && player.id !== room.hostPlayerId,
    ) ?? null;

  // If the previous host was removed and nobody is currently connected, fall back
  // to the earliest seated remaining player so `hostPlayerId` always stays valid.
  if (candidate === null && !currentHostStillInRoom) {
    candidate = playersBySeat[0] ?? null;
  }

  if (candidate === null) {
    return null;
  }

  for (const player of room.players) {
    player.isHost = player.id === candidate.id;
  }
  room.hostPlayerId = candidate.id;
  room.updatedAt = now;

  return candidate;
}

export function removePlayerFromRoom(
  room: RoomInternalState,
  playerId: string,
  catalog: GameCatalogPort,
  now: number,
): {
  removedPlayer: PlayerInternal | null;
  newHost: PlayerInternal | null;
  roundCompleted: boolean;
  turnAdvanced: boolean;
  roomEmpty: boolean;
} {
  const playerIndex = room.players.findIndex((player) => player.id === playerId);
  if (playerIndex === -1) {
    return {
      removedPlayer: null,
      newHost: null,
      roundCompleted: false,
      turnAdvanced: false,
      roomEmpty: room.players.length === 0,
    };
  }

  const removedPlayer = room.players[playerIndex]!;
  const wasHost = room.hostPlayerId === playerId;
  room.players.splice(playerIndex, 1);
  removedPlayer.connected = false;
  removedPlayer.socketId = null;
  removedPlayer.isHost = false;
  room.updatedAt = now;

  const roomEmpty = room.players.length === 0;
  if (roomEmpty) {
    room.hostPlayerId = '';
    if (room.phase === 'round_active' && room.currentRound !== null) {
      const leavingSub = room.currentRound.submissions.get(playerId);
      if (leavingSub !== undefined && leavingSub.status === 'pending') {
        leavingSub.status = 'skipped';
        leavingSub.movie = null;
        leavingSub.submittedAt = null;
      }
      room.currentRound.activePlayerId = null;
      room.currentRound.activeTurnIndex = -1;
      room.currentRound.timerEndsAt = null;
    }

    return {
      removedPlayer,
      newHost: null,
      roundCompleted: false,
      turnAdvanced: false,
      roomEmpty: true,
    };
  }

  const newHost = wasHost ? transferHost(room, now) : null;
  let roundCompleted = false;
  let turnAdvanced = false;

  if (room.phase === 'round_active' && room.currentRound !== null) {
    const round = room.currentRound;
    const leavingSub = round.submissions.get(playerId);
    if (leavingSub !== undefined && leavingSub.status === 'pending') {
      leavingSub.status = 'skipped';
      leavingSub.movie = null;
      leavingSub.submittedAt = null;
    }

    if (round.gameMode === 'turn_based') {
      if (round.activePlayerId === playerId) {
        const nextIndex = findNextPendingTurnIndex(
          round.turnOrder,
          round.activeTurnIndex + 1,
          (pid) => round.submissions.get(pid)?.status === 'pending',
        );
        if (nextIndex !== -1) {
          round.activeTurnIndex = nextIndex;
          round.activePlayerId = round.turnOrder[nextIndex] ?? null;
          round.timerEndsAt = now + round.timerDurationSec * 1000;
          turnAdvanced = true;
        } else {
          finalizeRound(room, catalog, now);
          roundCompleted = true;
        }
      } else if (areAllSubmissionsResolved(round)) {
        finalizeRound(room, catalog, now);
        roundCompleted = true;
      }
    } else if (areAllSubmissionsResolved(round)) {
      finalizeRound(room, catalog, now);
      roundCompleted = true;
    }
  }

  return {
    removedPlayer,
    newHost,
    roundCompleted,
    turnAdvanced,
    roomEmpty: false,
  };
}

export function updateRoomSettings(
  room: RoomInternalState,
  actorPlayerId: string,
  patch: Partial<RoomSettings>,
  now: number,
): EngineActionResult {
  if (actorPlayerId !== room.hostPlayerId) {
    return { ok: false, error: 'Only the host can update room settings.' };
  }

  if (room.phase !== 'lobby') {
    return { ok: false, error: 'Settings can only be changed in the lobby.' };
  }

  const validated = validateRoomSettingsPatch(patch);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  room.settings = {
    ...room.settings,
    ...validated.value,
  };
  room.updatedAt = now;

  return { ok: true };
}

export function startGame(
  room: RoomInternalState,
  actorPlayerId: string,
  catalog: GameCatalogPort,
  now: number,
  rng?: () => number,
): EngineActionResult {
  if (actorPlayerId !== room.hostPlayerId) {
    return { ok: false, error: 'Only the host can start the game.' };
  }

  if (room.phase !== 'lobby') {
    return { ok: false, error: 'Game has already started.' };
  }

  const connectedPlayers = room.players.filter((player) => player.connected);
  if (connectedPlayers.length < MIN_PLAYERS) {
    return {
      ok: false,
      error: `At least ${MIN_PLAYERS} connected players are required to start.`,
    };
  }

  room.usedActorIds.clear();
  room.roundHistoryCount = 0;
  room.currentRound = null;
  room.lastReveal = null;

  for (const player of room.players) {
    player.score = 0;
    player.lastRoundDelta = 0;
    player.optimalHits = 0;
    player.roundsWon = 0;
  }

  startNextRound(room, catalog, now, rng);

  return { ok: true };
}

export function startNextRound(
  room: RoomInternalState,
  catalog: GameCatalogPort,
  now: number,
  rng: () => number = Math.random,
): void {
  const roundNumber = room.roundHistoryCount + 1;
  const actor = catalog.pickRandomActor(
    room.settings.difficulty,
    room.usedActorIds,
    rng,
  );
  room.usedActorIds.add(actor.id);

  const challenge: ChallengeType = rng() < 0.5 ? 'highest' : 'lowest';
  const seatedPlayerIds = getSeatedPlayerIds(room.players);
  const turnOrder = buildRoundTurnOrder(seatedPlayerIds, roundNumber);

  const playerById = new Map(room.players.map((player) => [player.id, player]));
  const submissions = new Map<string, RoundSubmissionInternal>();
  for (const playerId of turnOrder) {
    const player = playerById.get(playerId);
    submissions.set(playerId, {
      playerId,
      playerName: player?.name ?? '',
      status: 'pending',
      movie: null,
      submittedAt: null,
    });
  }

  const gameMode = room.settings.gameMode;
  const isTurnBased = gameMode === 'turn_based';
  const timerDurationSec = room.settings.turnDurationSec;
  const timerEndsAt = turnOrder.length > 0 ? now + timerDurationSec * 1000 : null;

  room.phase = 'round_active';
  room.lastReveal = null;
  room.currentRound = {
    roundNumber,
    actor,
    challenge,
    gameMode,
    turnOrder,
    activeTurnIndex: isTurnBased && turnOrder.length > 0 ? 0 : -1,
    activePlayerId: isTurnBased ? (turnOrder[0] ?? null) : null,
    timerEndsAt,
    timerDurationSec,
    submissions,
    pickedMovieIds: [],
  };
  room.updatedAt = now;
}

export function submitMovie(
  room: RoomInternalState,
  playerId: string,
  movieId: string,
  catalog: GameCatalogPort,
  now: number,
): SubmitMovieEngineResult {
  if (room.phase !== 'round_active' || room.currentRound === null) {
    return {
      ok: false,
      code: 'ROUND_NOT_ACTIVE',
      message: 'No active round to submit a movie to.',
    };
  }

  const round = room.currentRound;
  const isPlayerInRoom = room.players.some((player) => player.id === playerId);
  const submission = round.submissions.get(playerId);
  if (!isPlayerInRoom || submission === undefined) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'You are not a participant in this round.',
    };
  }

  if (submission.status !== 'pending') {
    return {
      ok: false,
      code: 'ALREADY_SUBMITTED',
      message: 'You have already locked in a pick for this round.',
    };
  }

  if (round.gameMode === 'turn_based' && round.activePlayerId !== playerId) {
    return {
      ok: false,
      code: 'NOT_YOUR_TURN',
      message: 'Wait for your turn before submitting a film.',
    };
  }

  const movie = catalog.getMovieById(movieId);
  if (movie === undefined) {
    return {
      ok: false,
      code: 'MOVIE_NOT_FOUND',
      message: 'Selected movie was not found in the catalog.',
    };
  }

  // Option B Invalid Submission Rule: reject without advancing turn or timing out.
  if (!catalog.isActorInMovie(round.actor.id, movie.id)) {
    return {
      ok: false,
      code: 'ACTOR_NOT_IN_MOVIE',
      message: `${round.actor.name} wasn't credited in "${movie.title}" (${movie.year}). Try another film!`,
    };
  }

  // Duplicate picks are rejected only in turn_based mode (without advancing turn).
  if (round.gameMode === 'turn_based' && round.pickedMovieIds.includes(movie.id)) {
    return {
      ok: false,
      code: 'MOVIE_ALREADY_PICKED',
      message: `"${movie.title}" (${movie.year}) was already selected this round. Pick another!`,
    };
  }

  submission.status = 'submitted';
  submission.movie = movie;
  submission.submittedAt = now;
  room.updatedAt = now;

  if (round.gameMode === 'turn_based') {
    round.pickedMovieIds.push(movie.id);
  }

  let roundCompleted = false;
  if (round.gameMode === 'turn_based') {
    const nextIndex = findNextPendingTurnIndex(
      round.turnOrder,
      round.activeTurnIndex + 1,
      (pid) => round.submissions.get(pid)?.status === 'pending',
    );
    if (nextIndex !== -1) {
      round.activeTurnIndex = nextIndex;
      round.activePlayerId = round.turnOrder[nextIndex] ?? null;
      round.timerEndsAt = now + round.timerDurationSec * 1000;
    } else {
      finalizeRound(room, catalog, now);
      roundCompleted = true;
    }
  } else if (areAllSubmissionsResolved(round)) {
    finalizeRound(room, catalog, now);
    roundCompleted = true;
  }

  return {
    ok: true,
    movie: toMovieSummary(movie),
    roundCompleted,
  };
}

export function handleTimerExpired(
  room: RoomInternalState,
  catalog: GameCatalogPort,
  now: number,
): {
  timedOutPlayerIds: string[];
  roundCompleted: boolean;
  turnAdvanced: boolean;
} {
  if (room.phase !== 'round_active' || room.currentRound === null) {
    return {
      timedOutPlayerIds: [],
      roundCompleted: false,
      turnAdvanced: false,
    };
  }

  const round = room.currentRound;
  const timedOutPlayerIds: string[] = [];

  if (round.gameMode === 'turn_based') {
    const activeId = round.activePlayerId;
    if (activeId !== null) {
      const activeSub = round.submissions.get(activeId);
      if (activeSub !== undefined && activeSub.status === 'pending') {
        activeSub.status = 'timed_out';
        activeSub.movie = null;
        activeSub.submittedAt = null;
        timedOutPlayerIds.push(activeId);
      }
    }

    const nextIndex = findNextPendingTurnIndex(
      round.turnOrder,
      round.activeTurnIndex + 1,
      (pid) => round.submissions.get(pid)?.status === 'pending',
    );

    if (nextIndex !== -1) {
      round.activeTurnIndex = nextIndex;
      round.activePlayerId = round.turnOrder[nextIndex] ?? null;
      round.timerEndsAt = now + round.timerDurationSec * 1000;
      room.updatedAt = now;
      return {
        timedOutPlayerIds,
        roundCompleted: false,
        turnAdvanced: true,
      };
    }

    finalizeRound(room, catalog, now);
    return {
      timedOutPlayerIds,
      roundCompleted: true,
      turnAdvanced: false,
    };
  }

  // Simultaneous mode: time out all remaining pending players and end the round.
  for (const playerId of round.turnOrder) {
    const submission = round.submissions.get(playerId);
    if (submission !== undefined && submission.status === 'pending') {
      submission.status = 'timed_out';
      submission.movie = null;
      submission.submittedAt = null;
      timedOutPlayerIds.push(playerId);
    }
  }

  finalizeRound(room, catalog, now);
  return {
    timedOutPlayerIds,
    roundCompleted: true,
    turnAdvanced: false,
  };
}

export function advanceFromReveal(
  room: RoomInternalState,
  actorPlayerId: string,
  catalog: GameCatalogPort,
  now: number,
  rng?: () => number,
): EngineActionResult<{ phase: RoomPhase }> {
  if (room.phase !== 'round_reveal' || room.lastReveal === null) {
    return {
      ok: false,
      error: 'Room is not in the round reveal phase.',
    };
  }

  if (actorPlayerId !== room.hostPlayerId) {
    return {
      ok: false,
      error: 'Only the host can advance to the next round.',
    };
  }

  if (room.lastReveal.isLastRound) {
    room.phase = 'game_over';
    room.currentRound = null;
    room.updatedAt = now;
    return { ok: true, phase: 'game_over' };
  }

  startNextRound(room, catalog, now, rng);
  return { ok: true, phase: 'round_active' };
}

export function resetForPlayAgain(
  room: RoomInternalState,
  actorPlayerId: string,
  now: number,
): EngineActionResult {
  if (actorPlayerId !== room.hostPlayerId) {
    return {
      ok: false,
      error: 'Only the host can reset the room for a new game.',
    };
  }

  if (room.phase !== 'game_over') {
    return {
      ok: false,
      error: 'Play Again is only available once the game has finished.',
    };
  }

  for (const player of room.players) {
    player.score = 0;
    player.lastRoundDelta = 0;
    player.optimalHits = 0;
    player.roundsWon = 0;
  }

  room.phase = 'lobby';
  room.currentRound = null;
  room.lastReveal = null;
  room.roundHistoryCount = 0;
  room.usedActorIds.clear();
  room.updatedAt = now;

  return { ok: true };
}

export function buildLeaderboard(room: RoomInternalState): LeaderboardEntry[] {
  const sorted = [...room.players].sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.roundsWon !== a.roundsWon) {
      return b.roundsWon - a.roundsWon;
    }
    if (b.optimalHits !== a.optimalHits) {
      return b.optimalHits - a.optimalHits;
    }
    return a.seatIndex - b.seatIndex;
  });

  let previousScore: number | null = null;
  let previousRank = 0;

  return sorted.map((player, index) => {
    const rank =
      previousScore !== null && player.score === previousScore
        ? previousRank
        : index + 1;
    previousScore = player.score;
    previousRank = rank;

    return {
      playerId: player.id,
      playerName: player.name,
      totalScore: player.score,
      lastRoundDelta: player.lastRoundDelta,
      rank,
      connected: player.connected,
      isHost: player.isHost,
      optimalHits: player.optimalHits,
      roundsWon: player.roundsWon,
    };
  });
}

/**
 * Projects server-internal room state into a strict anti-leak `RoomPublicState`
 * tailored to `recipientPlayerId`.
 *
 * SECURITY INVARIANT:
 * - Never includes `sessionToken`, `socketId`, raw `CatalogActor`, or raw `CatalogMovie`.
 * - During `lobby` and `round_active`: `lastReveal` is ALWAYS `null`, and NO ratings,
 *   cast lists, or optimal movie lists exist anywhere in the output.
 * - During `round_active` in `simultaneous` mode: every `submissions[i].movie` is `null`
 *   and `pickedMovies` is `[]`; only `mySubmittedMovie` reflects `recipientPlayerId`'s own
 *   rating-free `MovieSummary`.
 */
export function projectRoomPublicState(
  room: RoomInternalState,
  recipientPlayerId: string | null,
  now: number,
): RoomPublicState {
  const players: PlayerPublic[] = [...room.players]
    .sort((a, b) => a.seatIndex - b.seatIndex)
    .map((player) => ({
      id: player.id,
      name: player.name,
      isHost: player.isHost,
      score: player.score,
      connected: player.connected,
      seatIndex: player.seatIndex,
    }));

  let currentRound: ActiveRoundPublic | null = null;

  if (room.phase === 'round_active' && room.currentRound !== null) {
    const round = room.currentRound;
    const isSimultaneous = round.gameMode === 'simultaneous';

    const submissions: PublicTurnSubmission[] = round.turnOrder.map((playerId) => {
      const submission = round.submissions.get(playerId);
      if (submission === undefined) {
        return {
          playerId,
          playerName: '',
          status: 'pending',
          movie: null,
          submittedAt: null,
        };
      }

      return {
        playerId: submission.playerId,
        playerName: submission.playerName,
        status: submission.status,
        movie:
          isSimultaneous || submission.movie === null
            ? null
            : toMovieSummary(submission.movie),
        submittedAt: submission.submittedAt,
      };
    });

    let pickedMovies: MovieSummary[] = [];
    if (!isSimultaneous) {
      const submittedMovieById = new Map<string, CatalogMovie>();
      for (const submission of round.submissions.values()) {
        if (submission.movie !== null) {
          submittedMovieById.set(submission.movie.id, submission.movie);
        }
      }

      pickedMovies = round.pickedMovieIds
        .map((movieId) => submittedMovieById.get(movieId))
        .filter((movie): movie is CatalogMovie => movie !== undefined)
        .map(toMovieSummary);
    }

    let mySubmittedMovie: MovieSummary | null = null;
    if (recipientPlayerId !== null) {
      const recipientSub = round.submissions.get(recipientPlayerId);
      if (
        recipientSub !== undefined &&
        recipientSub.status === 'submitted' &&
        recipientSub.movie !== null
      ) {
        mySubmittedMovie = toMovieSummary(recipientSub.movie);
      }
    }

    currentRound = {
      roundNumber: round.roundNumber,
      totalRounds: room.settings.totalRounds,
      actor: toActorPublic(round.actor),
      challenge: round.challenge,
      gameMode: round.gameMode,
      turnOrder: [...round.turnOrder],
      activePlayerId: isSimultaneous ? null : round.activePlayerId,
      activeTurnIndex: isSimultaneous ? -1 : round.activeTurnIndex,
      timerEndsAt: round.timerEndsAt,
      timerDurationSec: round.timerDurationSec,
      submissions,
      pickedMovies,
      mySubmittedMovie,
    };
  }

  const lastReveal =
    room.phase === 'round_reveal' || room.phase === 'game_over'
      ? cloneRoundReveal(room.lastReveal)
      : null;

  return {
    roomCode: room.roomCode,
    phase: room.phase,
    hostPlayerId: room.hostPlayerId,
    settings: { ...room.settings },
    players,
    leaderboard: buildLeaderboard(room),
    currentRound,
    lastReveal,
    roundHistoryCount: room.roundHistoryCount,
    serverNow: now,
  };
}
