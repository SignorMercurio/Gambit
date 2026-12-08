import {
  formatScriptTime,
  lastEventIndexAt,
  parseScriptLine,
  rewriteScriptLineTime,
  type ParsedEvent,
  type TimelineEvent,
} from './timeline';
import { isValidScriptTimestamp, MAX_SCRIPT_TIMESTAMP_SECONDS } from './playback';

const MAX_SCRIPT_DECI = Math.round(MAX_SCRIPT_TIMESTAMP_SECONDS * 10);
const capDeci = (limit: number): number =>
  Number.isFinite(limit) ? Math.round(limit * 10) : MAX_SCRIPT_DECI + 1;

function firstDeciAbove(t: number): number {
  if (!Number.isFinite(t)) return 0;
  const deci = Math.max(0, Math.round(t * 10));
  return deci / 10 > t ? deci : deci + 1;
}

function takenDeciseconds(text: string): Set<number> {
  const taken = new Set<number>();
  for (const line of text.split('\n')) {
    const lt = parseScriptLine(line)?.t;
    if (lt != null) taken.add(Math.round(lt * 10));
  }
  return taken;
}

function findSlots(
  taken: ReadonlySet<number>,
  from: number,
  gaps: number[],
  limit: number,
  floor: number,
  step = 0.1,
): number[] | null {
  if (!isValidScriptTimestamp(from)) return null;
  const limitDeci = capDeci(limit);
  const layout = (gapsDeci: number[], stepDeci: number): number[] | null => {
    const slots: number[] = [];
    let t = Math.max(Math.round(from * 10), firstDeciAbove(floor));
    for (let i = 0; i <= gapsDeci.length; i++) {
      while (taken.has(t)) t += stepDeci;
      if (t >= limitDeci) return null;
      slots.push(t);
      t += gapsDeci[i] ?? 0;
    }
    return slots;
  };
  const deciGaps = gaps.map((g) => Math.max(1, Math.round(g * 10)));
  const slots =
    layout(deciGaps, Math.max(1, Math.round(step * 10))) ??
    layout(deciGaps.map((g) => Math.max(1, Math.round(g / 2))), 1) ??
    layout(gaps.map(() => 1), 1);
  return slots ? slots.map((d) => d / 10) : null;
}

function nearestFreeTimeBelow(taken: ReadonlySet<number>, t: number, floor: number): number | null {
  const lowest = firstDeciAbove(floor);
  const start = Math.min(MAX_SCRIPT_DECI + 1, Math.round(t * 10)) - 1;
  for (let d = start; d >= lowest; d--) {
    if (!taken.has(d)) return d / 10;
  }
  return null;
}

function retimeLine(text: string, line: number, t: number): string | null {
  const lines = text.split('\n');
  const idx = line - 1;
  if (idx < 0 || idx >= lines.length) return null;
  const retimed = rewriteScriptLineTime(lines[idx], t);
  if (retimed == null) return null;
  lines[idx] = retimed;
  return lines.join('\n');
}

type LineTimeEdit = { text: string; line: number | null };

export function setLineTime(text: string, line: number, t: number): LineTimeEdit {
  if (!isValidScriptTimestamp(t)) return { text, line: null };
  const roundedT = Math.round(t * 10) / 10;
  const lines = text.split('\n');
  const idx = line - 1;
  if (idx < 0 || idx >= lines.length) return { text, line: null };
  let prev: number | null = null;
  for (let i = idx - 1; i >= 0 && prev == null; i--) prev = parseScriptLine(lines[i])?.t ?? null;
  let next: number | null = null;
  for (let i = idx + 1; i < lines.length && next == null; i++) {
    next = parseScriptLine(lines[i])?.t ?? null;
  }
  if ((prev == null || prev <= roundedT) && (next == null || roundedT <= next)) {
    const retimed = retimeLine(text, line, roundedT);
    return retimed == null ? { text, line: null } : { text: retimed, line };
  }
  const parsed = parseScriptLine(lines[idx]);
  if (!parsed) return { text, line: null };
  lines.splice(idx, 1);
  return insertScriptLineInto(lines, roundedT, parsed.body);
}

export function removeLines(text: string, targets: number[]): string {
  const lines = text.split('\n');
  const targetIndexes = new Set(targets.map((line) => line - 1));
  return lines.filter((_, index) => !targetIndexes.has(index)).join('\n');
}

function insertScriptLineInto(lines: string[], t: number, body: string): LineTimeEdit {
  const entry = `${formatScriptTime(t)} ${body}`;
  let insertAt = -1;
  let blockStart = 0;
  for (let i = 0; i < lines.length; i++) {
    const lt = parseScriptLine(lines[i])?.t;
    if (lt == null) continue;
    if (lt > t) {
      insertAt = blockStart > 0 ? blockStart : i;
      break;
    }
    blockStart = i + 1;
  }
  if (insertAt === -1) {
    insertAt = lines.length;
    while (insertAt > 0 && lines[insertAt - 1].trim() === '') insertAt--;
  }
  lines.splice(insertAt, 0, entry);
  return { text: lines.join('\n'), line: insertAt + 1 };
}

export type ScriptEditPlan =
  | { kind: 'edit'; text: string; t: number; nextT?: number }
  | { kind: 'conflict'; error: string };

type MoveGesturePlan =
  | { kind: 'seek'; t: number }
  | ScriptEditPlan;

const NO_FREE_SLOT_ERROR =
  'Cannot record this gesture: no free 0.1s slot before the next scripted event. Move the playhead or retime the neighboring event.';
const NO_VARIATION_ROOM_ERROR =
  'Cannot record this move: not enough free 0.1s slots to preserve the scripted main line. Move the playhead or retime the neighboring event.';

export function planLineInsert(
  events: TimelineEvent[],
  scriptText: string,
  time: number,
  body: string,
): ScriptEditPlan {
  const idx = lastEventIndexAt(events, time);
  const bound = events[idx + 1];
  const from = bound ? Math.min(time, (capDeci(bound.t) - 1) / 10) : time;
  const slot = findSlots(
    takenDeciseconds(scriptText),
    from,
    [],
    bound ? bound.t : Infinity,
    events[idx]?.t ?? -Infinity,
    0.5,
  );
  if (!slot) return { kind: 'conflict', error: NO_FREE_SLOT_ERROR };
  const [t] = slot;
  return {
    kind: 'edit',
    text: insertScriptLineInto(scriptText.split('\n'), t, body).text,
    t,
    nextT: bound?.t,
  };
}

export function planMoveGesture(
  events: TimelineEvent[],
  scriptText: string,
  time: number,
  san: string,
  matchesScripted: (scriptedSan: string) => boolean,
  rejectedEventIndexes: ReadonlySet<number>,
): MoveGesturePlan {
  const prevIdx = lastEventIndexAt(events, time);
  const prevT = events[prevIdx]?.t ?? -Infinity;
  let stateEv: ParsedEvent | null = null;
  let stateIdx = -1;
  for (let i = prevIdx + 1; i < events.length; i++) {
    const e = events[i];
    if ('error' in e) continue;
    if (rejectedEventIndexes.has(i) && e.kind === 'fen') continue;
    if (
      e.kind === 'move' ||
      e.kind === 'fen' ||
      e.kind === 'reset' ||
      e.kind === 'start' ||
      e.kind === 'branch' ||
      e.kind === 'mainline'
    ) {
      stateEv = e;
      stateIdx = i;
      break;
    }
  }

  if (!stateEv || stateEv.kind === 'fen' || stateEv.kind === 'reset' || stateEv.kind === 'start') {
    return planLineInsert(events, scriptText, time, san);
  }

  if (stateEv.kind === 'move' && matchesScripted(stateEv.san)) {
    return { kind: 'seek', t: stateEv.t };
  }

  const taken = takenDeciseconds(scriptText);

  if (stateEv.kind === 'mainline') {
    const mlCap = (events[stateIdx + 1]?.t ?? Infinity) - 0.1;
    const slot = findSlots(taken, time, [], mlCap, prevT);
    if (!slot) return { kind: 'conflict', error: NO_VARIATION_ROOM_ERROR };
    const [mvT] = slot;
    let text = scriptText;
    let mlT = stateEv.t;
    if (mlT <= mvT) {
      const pushed = Math.min(mvT + 1, mlCap);
      const free = nearestFreeTimeBelow(taken, pushed + 0.1, mvT);
      if (free == null) return { kind: 'conflict', error: NO_VARIATION_ROOM_ERROR };
      mlT = free;
      const retimed = retimeLine(text, stateEv.line, mlT);
      if (retimed == null) return { kind: 'conflict', error: NO_VARIATION_ROOM_ERROR };
      text = retimed;
    }
    const afterMv = events[lastEventIndexAt(events, mvT) + 1];
    const nextT = afterMv && afterMv !== stateEv ? Math.min(afterMv.t, mlT) : mlT;
    const { text: extended } = insertScriptLineInto(text.split('\n'), mvT, san);
    return { kind: 'edit', text: extended, t: mvT, nextT };
  }

  const boundT = events[prevIdx + 1]?.t ?? Infinity;
  let placed: { brT: number; mvT: number; mlT: number } | null = null;
  const pair = findSlots(taken, time, [1], boundT, prevT);
  if (pair) {
    const brT = nearestFreeTimeBelow(taken, pair[0], prevT);
    if (brT != null) placed = { brT, mvT: pair[0], mlT: pair[1] };
  }
  if (!placed) {
    const slots = findSlots(taken, time, [0.5, 1], boundT, prevT);
    if (slots) placed = { brT: slots[0], mvT: slots[1], mlT: slots[2] };
  }
  if (!placed) return { kind: 'conflict', error: NO_VARIATION_ROOM_ERROR };
  const lines = scriptText.split('\n');
  insertScriptLineInto(lines, placed.brT, 'br');
  insertScriptLineInto(lines, placed.mvT, san);
  const { text } = insertScriptLineInto(lines, placed.mlT, 'ml');
  return { kind: 'edit', text, t: placed.mvT, nextT: placed.mlT };
}

const UNDO_LIMIT = 100;
export function nextUndoStack(
  stack: string[],
  prior: string,
  next: string,
  mode?: 'push' | 'pop',
): string[] {
  if (mode === 'pop') return stack.slice(0, -1);
  if (mode !== 'push') return [];
  return next === prior ? stack : [...stack, prior].slice(-UNDO_LIMIT);
}
