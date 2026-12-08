export const MAX_SAFE_PLAYBACK_SECONDS = Number.MAX_SAFE_INTEGER / 10;
const SCRIPT_TAIL_SECONDS = 3;
const SUBTITLE_TAIL_SECONDS = 1;
export const MAX_SCRIPT_TIMESTAMP_SECONDS =
  MAX_SAFE_PLAYBACK_SECONDS - SCRIPT_TAIL_SECONDS;
export const MAX_SUBTITLE_TIMESTAMP_SECONDS =
  MAX_SAFE_PLAYBACK_SECONDS - SUBTITLE_TAIL_SECONDS;

export function isValidScriptTimestamp(time: number): boolean {
  return Number.isFinite(time) && time >= 0 && time <= MAX_SCRIPT_TIMESTAMP_SECONDS;
}

export function playbackDuration(
  lastEventTime = 0,
  subtitleEnd = 0,
  narrationDuration = 0,
): number {
  return Math.min(
    MAX_SAFE_PLAYBACK_SECONDS,
    Math.max(
      30,
      lastEventTime + SCRIPT_TAIL_SECONDS,
      subtitleEnd + SUBTITLE_TAIL_SECONDS,
      narrationDuration,
    ),
  );
}

export function landBetween(t: number, nextT?: number): number {
  if (nextT == null) return Math.min(MAX_SAFE_PLAYBACK_SECONDS, t + 0.5);
  const gap = nextT - t;
  return Math.min(
    MAX_SAFE_PLAYBACK_SECONDS,
    t + Math.min(0.5, Math.max(gap - 0.05, gap / 2)),
  );
}

export function stepTenth(time: number, dir: -1 | 1, duration: number): number {
  const deci = dir > 0 ? Math.floor(time * 10 + 1e-6) + 1 : Math.ceil(time * 10 - 1e-6) - 1;
  return Math.min(duration, Math.max(0, deci / 10));
}

export function stepEventIndex(
  events: readonly { t: number }[],
  time: number,
  dir: -1 | 1,
): number {
  let after = 0;
  while (after < events.length && events[after].t <= time) after++;
  if (dir > 0) return after < events.length ? after : -1;
  if (after === 0) return -1;
  const reachedT = events[after - 1].t;
  let targetT = reachedT;
  if (time <= landBetween(reachedT, events[after]?.t)) {
    let i = after - 1;
    while (i >= 0 && events[i].t === reachedT) i--;
    if (i < 0) return -1;
    targetT = events[i].t;
  }
  return events.findIndex((e) => e.t === targetT);
}

const MAX_TIMELINE_TICKS = 24;

function baseTickInterval(duration: number): number {
  if (duration > 180) return 60;
  if (duration > 90) return 30;
  if (duration > 60) return 15;
  if (duration > 30) return 10;
  return 5;
}

function niceInterval(minimum: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(minimum));
  const normalized = minimum / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

export const TIMELINE_ZOOMS = [1, 2, 4, 8] as const;
export type TimelineZoom = (typeof TIMELINE_ZOOMS)[number];

export function timelineTicks(duration: number, zoom = 1): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  const maxTicks = MAX_TIMELINE_TICKS * zoom;
  const minimumInterval = duration / (maxTicks - 1);
  const interval = Math.max(
    baseTickInterval(duration / zoom),
    niceInterval(minimumInterval),
  );
  const ticks: number[] = [];
  const count = Math.min(maxTicks - 1, Math.floor(duration / interval));
  for (let i = 0; i <= count; i++) {
    const t = i * interval;
    ticks.push(t <= MAX_SAFE_PLAYBACK_SECONDS ? Math.round(t * 10) / 10 : t);
  }
  return ticks;
}

export function playheadScroll(
  x: number,
  scrollLeft: number,
  view: number,
  playing: boolean,
  from?: number,
): number | null {
  const inView = (at: number) => at >= scrollLeft && at <= scrollLeft + view;
  if (inView(x)) return null;
  if (playing) {
    return from !== undefined && !inView(from) ? null : Math.max(0, x - view / 10);
  }
  const margin = Math.min(48, view / 4);
  return Math.max(0, x < scrollLeft ? x - margin : x - view + margin);
}

export function nearestPin(centers: readonly number[], x: number): number {
  let best = -1;
  for (let i = 0; i < centers.length; i++) {
    if (best === -1 || Math.abs(centers[i] - x) < Math.abs(centers[best] - x)) best = i;
  }
  return best;
}

export type TransportKey = {
  code: string;
  repeat: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
};

export type TransportAction =
  | { type: 'toggle' }
  | { type: 'hold' }
  | { type: 'step'; unit: 'second' | 'tenth' | 'event'; dir: -1 | 1 };

export function transportAction(e: TransportKey): TransportAction | null {
  if (e.code === 'Space') return { type: e.repeat ? 'hold' : 'toggle' };
  if (e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') return null;
  if (e.metaKey || e.ctrlKey || (e.shiftKey && e.altKey)) return null;
  return {
    type: 'step',
    unit: e.altKey ? 'event' : e.shiftKey ? 'tenth' : 'second',
    dir: e.code === 'ArrowLeft' ? -1 : 1,
  };
}
