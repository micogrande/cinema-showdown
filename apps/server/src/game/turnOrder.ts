/**
 * Pure deterministic turn-order utilities for Cinema Showdown.
 *
 * Rotates the starting player by one seat each round so every player gets an
 * equal share of first-mover turns across a match.
 */

export interface SeatedEntity {
  id: string;
  seatIndex: number;
}

/**
 * Returns player IDs sorted stably by ascending `seatIndex`.
 */
export function getSeatedPlayerIds(players: readonly SeatedEntity[]): string[] {
  return [...players]
    .sort((a, b) => a.seatIndex - b.seatIndex)
    .map((player) => player.id);
}

/**
 * Builds the round's ordered turn list by rotating `playerIdsInSeatOrder`
 * left by `(roundNumber - 1) % playerIdsInSeatOrder.length`.
 *
 * Examples:
 * - 3 players [A, B, C]:
 *   - Round 1 -> [A, B, C]
 *   - Round 2 -> [B, C, A]
 *   - Round 3 -> [C, A, B]
 *   - Round 4 -> [A, B, C]
 * - 2 players [A, B]:
 *   - Round 1 -> [A, B]
 *   - Round 2 -> [B, A]
 *   - Round 3 -> [A, B]
 */
export function buildRoundTurnOrder(
  playerIdsInSeatOrder: readonly string[],
  roundNumber: number,
): string[] {
  const count = playerIdsInSeatOrder.length;
  if (count === 0) {
    return [];
  }

  const normalizedRound = Number.isFinite(roundNumber)
    ? Math.max(1, Math.floor(roundNumber))
    : 1;
  const offset = (normalizedRound - 1) % count;

  if (offset === 0) {
    return [...playerIdsInSeatOrder];
  }

  return [
    ...playerIdsInSeatOrder.slice(offset),
    ...playerIdsInSeatOrder.slice(0, offset),
  ];
}

/**
 * Scans `turnOrder` starting from `startIndex` and returns the index of the
 * next player matching `isPending`, or `-1` if none remain.
 */
export function findNextPendingTurnIndex(
  turnOrder: readonly string[],
  startIndex: number,
  isPending: (playerId: string) => boolean,
): number {
  const safeStart = Math.max(0, startIndex);
  for (let i = safeStart; i < turnOrder.length; i += 1) {
    const playerId = turnOrder[i];
    if (playerId !== undefined && isPending(playerId)) {
      return i;
    }
  }
  return -1;
}
