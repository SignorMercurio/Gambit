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

export const HALO_SECONDS = 1;
export const HALO_RING = 90;
export const HALO_PUSH = 7;
export const HALO_LENS_STEPS = 64;
const HALO_START = 20;
const HALO_SPAN = 4;
const HALO_STOPS = 32;
const HALO_GAIN = 0.3;
const HALO_GROWTH_REST = 1 - 2 ** -9;

type Rgb = readonly [number, number, number];
export type HaloStop = { offset: number; color: string; opacity: number };
export type Halo = { strength: number; extent: number; stops: HaloStop[]; lens: number[] };

export function haloRadius(age: number, reach: number): number {
  const grown = (1 - 2 ** (-9 * clamp01(age / HALO_SECONDS))) / HALO_GROWTH_REST;
  return HALO_START + (reach + HALO_RING - HALO_START) * grown;
}

export function haloStrength(age: number): number {
  const t = age / HALO_SECONDS;
  if (!(t > 0 && t < 1)) return 0;
  return Math.min(1, t / 0.03) * (1 - t ** 2.2);
}

function haloColor(x: number, rings: readonly Rgb[]): string {
  const mix = [0, 0, 0];
  let total = 0;
  rings.forEach((ring, i) => {
    const weight = Math.exp(-(((x - (i - (rings.length - 1) / 2)) / 0.8) ** 2));
    total += weight;
    ring.forEach((channel, c) => (mix[c] += channel * weight));
  });
  return `rgb(${mix.map((channel) => Math.round(channel / total)).join(' ')})`;
}

export function haloLens(radius: number, span: number): number[] {
  return Array.from({ length: HALO_LENS_STEPS + 1 }, (_, i) => {
    const z = (((i / HALO_LENS_STEPS) * span - radius) / HALO_RING) * 0.75;
    return 0.5 + 0.5 * 2.33 * z * Math.exp(-z * z);
  });
}

export function haloAt(age: number, reach: number, span: number, rings: readonly Rgb[]): Halo | null {
  const strength = haloStrength(age);
  if (strength <= 0) return null;
  const radius = haloRadius(age, reach);
  const extent = radius + HALO_SPAN * HALO_RING;
  const stops: HaloStop[] = [];
  for (let i = 0; i <= HALO_STOPS; i++) {
    const x = -HALO_SPAN + (2 * HALO_SPAN * i) / HALO_STOPS;
    const at = radius + x * HALO_RING;
    if (at < 0) continue;
    stops.push({
      offset: at / extent,
      color: haloColor(x, rings),
      opacity: i === HALO_STOPS ? 0 : strength * Math.exp(-1.1 * (x / 2) ** 2) * HALO_GAIN,
    });
  }
  return { strength, extent, stops, lens: haloLens(radius, span) };
}
