// Pure playback policies, ruler hit-testing and transport step targets
// included; they describe clock behavior, never own clock state.

// Formatters and generated script lines work in deciseconds; this bound keeps
// `t * 10` an exact integer, far beyond any plausible recording.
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

// Paused event seeks land just after the event so age-based visuals are
// visible, while staying strictly before the next distinct event.
export function landBetween(t: number, nextT?: number): number {
  if (nextT == null) return Math.min(MAX_SAFE_PLAYBACK_SECONDS, t + 0.5);
  const gap = nextT - t;
  return Math.min(
    MAX_SAFE_PLAYBACK_SECONDS,
    t + Math.min(0.5, Math.max(gap - 0.05, gap / 2)),
  );
}

// Fine transport step (Shift+←/→): to the next tenth on the decisecond grid the
// readout shows, so every press moves the display by exactly 0.1s. Float ±0.1
// would stick or skip a tenth (0.3 - 0.1 floors to 0.1); the epsilon absorbs
// that noise in the playhead itself. Clamped to 0…duration.
export function stepTenth(time: number, dir: -1 | 1, duration: number): number {
  const deci = dir > 0 ? Math.floor(time * 10 + 1e-6) + 1 : Math.ceil(time * 10 - 1e-6) - 1;
  return Math.min(duration, Math.max(0, deci / 10));
}

// Event step (Alt+←/→) over time-sorted events: the index to seek, or -1.
// Next is the first event later than the playhead. Previous is the reached
// event itself, unless the playhead is parked on it (from its timestamp
// through its paused landing, `landBetween`), in which case it is the event
// before. Events sharing a timestamp are one stop, named by its first index.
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

// Round an interval up to a readable 1/2/5 × 10^n step.
function niceInterval(minimum: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(minimum));
  const normalized = minimum / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

export function timelineTicks(duration: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  const minimumInterval = duration / (MAX_TIMELINE_TICKS - 1);
  const interval = Math.max(
    baseTickInterval(duration),
    niceInterval(minimumInterval),
  );
  const ticks: number[] = [];
  const count = Math.min(MAX_TIMELINE_TICKS - 1, Math.floor(duration / interval));
  for (let i = 0; i <= count; i++) {
    const t = i * interval;
    ticks.push(t <= MAX_SAFE_PLAYBACK_SECONDS ? Math.round(t * 10) / 10 : t);
  }
  return ticks;
}

// The ruler pin a pointer at `x` means: the nearest pin center in its lane,
// the earlier on a tie. Pins overlap on a dense ruler, so the pin the browser
// hit-tests (the DOM-last one) is not necessarily the one aimed at. Distance
// is bounded by the pin's own hit box, which a press must land in first.
export function nearestPin(centers: readonly number[], x: number): number {
  let best = -1;
  for (let i = 0; i < centers.length; i++) {
    if (best === -1 || Math.abs(centers[i] - x) < Math.abs(centers[best] - x)) best = i;
  }
  return best;
}
