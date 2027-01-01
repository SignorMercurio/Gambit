import { ease } from './easing';

export function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

function easeOutQuart(n: number): number {
  const p = clamp01(n);
  return 1 - Math.pow(1 - p, 4);
}

export function timedProgress(age: number, duration: number): number {
  return easeOutQuart(age / duration);
}

export function arriving(age: number, duration: number): number {
  return ease.out(age / duration);
}

export function leaving(age: number, duration: number): number {
  return ease.in(age / duration);
}

export function shifting(age: number, duration: number): number {
  return ease.inOut(age / duration);
}

export const overshoot = ease.overshoot;

const SETTLE_STIFFNESS = 8;
const settleRaw = (p: number) => 1 - (1 + SETTLE_STIFFNESS * p) * Math.exp(-SETTLE_STIFFNESS * p);
const SETTLE_REST = settleRaw(1);

export function springSettle(n: number): number {
  return settleRaw(clamp01(n)) / SETTLE_REST;
}

export function moveDuration(df: number, dr: number): number {
  return Math.min(0.56, Math.max(0.36, 0.34 + Math.hypot(df, dr) * 0.028));
}

type MoveSquares = { fromF: number; fromR: number; toF: number; toR: number };

export function moveSpan(move: MoveSquares): number {
  return moveDuration(move.toF - move.fromF, move.toR - move.fromR);
}

export const MOVE_IMPACT = 0.3;
export const MOVE_BADGE = 0.42;
export const MOVE_LANDING = 0.5;
