import { clamp01, timedProgress } from './animation';

export type MindWorld = {
  since: number;
  touches: ReadonlyMap<string, number>;
  held: ReadonlySet<string>;
};

type MindFrame = {
  touches: ReadonlyMap<string, number>;
  rehearsed: ReadonlySet<string>;
};

const FRESH_SECONDS = 1.5;
const FORGET_SECONDS = 3;
const SINK_SECONDS = 0.6;
const REVEAL_SECONDS = 0.45;

export function mindSink(mind: MindWorld | null, revealedAt: number, time: number): number {
  if (mind) return timedProgress(time - mind.since, SINK_SECONDS);
  return 1 - timedProgress(time - revealedAt, SINK_SECONDS);
}

export function mindRevealStrength(revealedAt: number, time: number): number {
  return timedProgress(time - revealedAt, REVEAL_SECONDS);
}

export function mindPieceStrength(frame: MindFrame, square: string, time: number): number {
  if (frame.rehearsed.has(square)) return 1;
  const touched = frame.touches.get(square);
  if (touched == null) return 0;
  const age = time - touched;
  if (age < FRESH_SECONDS) return 1;
  return clamp01(1 - (age - FRESH_SECONDS) / (FORGET_SECONDS - FRESH_SECONDS));
}
