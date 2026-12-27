// Whether the phone's last position can still be trusted for what's on screen.
// Pure, so it can be tested. The last fix is kept when GPS stops (a tunnel,
// location switched off, back from the background before a new fix), so
// anything that shows the road, limit or speed must check it here first
// (review of 27 Dec 2026: an old road and limit stayed on screen).

/** Moving at least this fast (m/s) when the fixes stopped: by now the car is somewhere else. */
const MOVING_MS = 2;
/** A moving car's fix older than this is lost. */
export const LOST_MOVING_MS = 10_000;
/**
 * Any fix older than this is lost. Longer, because a parked or slow phone may
 * not report again until it moves (iPhones pause updates when still; the 5 m
 * step outside Navigation and Pursuit).
 */
export const LOST_STILL_MS = 60_000;
/** A fix this rough (metres) can't say which road the car is on. */
export const ROUGH_M = 50;

export type FixState = "none" | "ok" | "rough" | "lost";

export function fixState(
  fix: { timestamp: number; speed: number | null; accuracy: number | null } | null | undefined,
  now: number,
): FixState {
  if (!fix) return "none";
  const age = now - fix.timestamp;
  const moving = fix.speed != null && fix.speed >= MOVING_MS;
  if (age > LOST_STILL_MS || (moving && age > LOST_MOVING_MS)) return "lost";
  if (fix.accuracy != null && fix.accuracy > ROUGH_M) return "rough";
  return "ok";
}

/** Fixes recent and close enough by the real clock to send for map matching. */
export function usableForMatching<T extends { timestamp: number; accuracy: number | null }>(
  fixes: readonly T[],
  now: number,
  maxAgeMs: number,
): T[] {
  return fixes.filter((f) => now - f.timestamp <= maxAgeMs && (f.accuracy == null || f.accuracy <= ROUGH_M));
}
