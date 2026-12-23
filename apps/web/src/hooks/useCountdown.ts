import { useEffect, useState } from 'react';

export interface CountdownState {
  remainingMs: number;
  remainingSec: number; // Math.ceil(remainingMs / 1000)
  progress: number;     // 0..1 remaining fraction
  isUrgent: boolean;    // remainingMs > 0 && remainingMs <= 8000
  isCritical: boolean;  // remainingMs > 0 && remainingMs <= 5000
  isExpired: boolean;   // timerEndsAt !== null && remainingMs === 0
}

const TICK_INTERVAL_MS = 100;
const URGENT_THRESHOLD_MS = 8000;
const CRITICAL_THRESHOLD_MS = 5000;

function computeRemainingMs(
  timerEndsAt: number | null,
  serverOffsetMs: number,
): number {
  if (timerEndsAt === null) {
    return 0;
  }
  const serverNow = Date.now() + serverOffsetMs;
  return Math.max(0, timerEndsAt - serverNow);
}

/**
 * Drift-free server-synced countdown timer hook.
 * Computes remaining time against `Date.now() + serverOffsetMs` and ticks
 * smoothly every 100ms while a timer is active.
 */
export function useCountdown(
  timerEndsAt: number | null,
  totalDurationSec: number,
  serverOffsetMs: number,
): CountdownState {
  const [, setTick] = useState<number>(0);

  useEffect(() => {
    if (timerEndsAt === null) {
      return;
    }

    if (Date.now() + serverOffsetMs >= timerEndsAt) {
      return;
    }

    const intervalId = window.setInterval(() => {
      setTick((prev) => (prev + 1) % 1_000_000);
      if (Date.now() + serverOffsetMs >= timerEndsAt) {
        window.clearInterval(intervalId);
      }
    }, TICK_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [timerEndsAt, serverOffsetMs]);

  const remainingMs = computeRemainingMs(timerEndsAt, serverOffsetMs);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const totalDurationMs = totalDurationSec * 1000;
  const progress =
    timerEndsAt === null || totalDurationMs <= 0
      ? 0
      : Math.min(1, Math.max(0, remainingMs / totalDurationMs));

  return {
    remainingMs,
    remainingSec,
    progress,
    isUrgent: remainingMs > 0 && remainingMs <= URGENT_THRESHOLD_MS,
    isCritical: remainingMs > 0 && remainingMs <= CRITICAL_THRESHOLD_MS,
    isExpired: timerEndsAt !== null && remainingMs === 0,
  };
}
