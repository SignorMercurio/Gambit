import { parseSANSuffix } from './chess';
import { COMMAND_PARSERS, parseArrow } from './commands';
import {
  isValidScriptTimestamp,
  MAX_SAFE_PLAYBACK_SECONDS,
  MAX_SCRIPT_TIMESTAMP_SECONDS,
} from './playback';

export type MoveAnnotation = 'brilliant' | 'great' | 'mistake' | 'blunder';

export const ANNOTATION_MARKS: Record<MoveAnnotation, string> = {
  brilliant: '!!',
  great: '!',
  mistake: '?',
  blunder: '??',
};
const ANNOTATION_BY_MARK = Object.fromEntries(
  Object.entries(ANNOTATION_MARKS).map(([annotation, mark]) => [mark, annotation]),
) as Record<string, MoveAnnotation>;

const TIMESTAMP = String.raw`\[\s*([0-9:.]+)\s*\]`;
const SCRIPT_LINE_RE = new RegExp(String.raw`^(\s*)${TIMESTAMP}(\s*)(\S(?:.*\S)?)(\s*)$`);

const BARE_TIMESTAMP_RE = new RegExp(`^${TIMESTAMP}$`);

function isSkippedLine(raw: string): boolean {
  return !raw || raw.startsWith('#') || raw.startsWith('//');
}

type ScriptLine = { t: number; body: string };
type ScriptLineMatch = ScriptLine & {
  indent: string;
  gap: string;
  trailing: string;
};

function matchScriptLine(line: string): ScriptLineMatch | null {
  const match = line.match(SCRIPT_LINE_RE);
  if (!match) return null;
  return {
    indent: match[1],
    t: parseTime(match[2]),
    gap: match[3],
    body: match[4],
    trailing: match[5],
  };
}

export function parseScriptLine(line: string): ScriptLine | null {
  const match = matchScriptLine(line);
  return match && Number.isFinite(match.t) ? { t: match.t, body: match.body } : null;
}

export function rewriteScriptLineTime(line: string, t: number): string | null {
  const match = matchScriptLine(line);
  if (!match || !isValidScriptTimestamp(match.t) || !isValidScriptTimestamp(t)) return null;
  return `${match.indent}${formatScriptTime(t)}${match.gap}${match.body}${match.trailing}`;
}

export function splitSanAnnotation(san: string): { text: string } & (
  | { mark: string; annotation: MoveAnnotation }
  | { mark: null; annotation?: undefined }
) {
  const suffix = parseSANSuffix(san);
  if (!suffix?.annotation) return { text: san, mark: null };
  return {
    text: suffix.san,
    mark: suffix.annotation,
    annotation: ANNOTATION_BY_MARK[suffix.annotation],
  };
}

const MAX_SCRIPT_CHARACTERS = 1_000_000;
export const MAX_SCRIPT_LINES = 5_000;

type EventSource = { t: number; line: number; raw: string };

export type EventFields =
  | { kind: 'move'; san: string; annotation?: MoveAnnotation }
  | { kind: 'highlight'; squares: string[]; pinned?: boolean }
  | { kind: 'arrow'; from: string; to: string; pinned?: boolean }
  | { kind: 'clear' }
  | { kind: 'reset' }
  | { kind: 'start' }
  | { kind: 'fen'; fen: string }
  | { kind: 'branch' }
  | { kind: 'mainline' }
  | { kind: 'replay'; step?: number }
  | { kind: 'mind' }
  | { kind: 'reveal' }
  | { kind: 'ask'; seconds: number; text: string };

export type ParsedEvent = EventSource & EventFields;

export type ErrorEvent = EventSource & { error: string; kind?: undefined; untimed?: true };

export type TimelineEvent = ParsedEvent | ErrorEvent;

export function parseTime(s: string): number {
  const text = s.trim();
  const match = text.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return NaN;
  const minutes = match[1] ? parseInt(match[1], 10) : 0;
  const seconds = parseFloat(match[2]);
  if (match[1] && seconds >= 60) return NaN;
  const total = minutes * 60 + seconds;
  return isValidScriptTimestamp(total) ? total : NaN;
}

function safeTimelineTime(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return Math.min(MAX_SAFE_PLAYBACK_SECONDS, Math.max(0, t));
}

export function fmtTime(t: number, fine: 'never' | 'auto' | 'always' = 'never'): string {
  return fmtDeci(Math.floor(safeTimelineTime(t) * 10), fine);
}

export function fmtDeci(deci: number, fine: 'never' | 'auto' | 'always' = 'never'): string {
  const totalDeciseconds = Number.isFinite(deci)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(deci)))
    : 0;
  const totalSeconds = Math.floor(totalDeciseconds / 10);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  const tenths = totalDeciseconds % 10;
  const head = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (fine === 'never') return head;
  if (fine === 'auto' && tenths === 0) return head;
  return `${head}.${tenths}`;
}

export function formatScriptTime(t: number): string {
  const scriptTime = Math.min(MAX_SCRIPT_TIMESTAMP_SECONDS, safeTimelineTime(t));
  return `[${fmtDeci(Math.round(scriptTime * 10), 'auto')}]`;
}

export function eventBody(e: ParsedEvent): string {
  switch (e.kind) {
    case 'move':
      return e.san;
    case 'highlight':
      return e.squares.join(', ');
    case 'arrow':
      return `${e.from} → ${e.to}`;
    case 'clear':
      return 'cleared annotations';
    case 'reset':
      return 'board reset';
    case 'start':
      return 'initial position';
    case 'fen':
      return e.fen;
    case 'branch':
      return 'begin variation';
    case 'mainline':
      return 'end variation';
    case 'replay':
      return e.step != null ? `replay mainline · ${e.step}s/move` : 'replay mainline';
    case 'mind':
      return "mind's eye";
    case 'reveal':
      return 'reveal board';
    case 'ask':
      return `${e.text} · ${e.seconds}s`;
  }
}

export function parseScript(text: string): TimelineEvent[] {
  if (text.length > MAX_SCRIPT_CHARACTERS) {
    return [{
      t: 0,
      error: `Script exceeds the ${MAX_SCRIPT_CHARACTERS.toLocaleString('en-US')}-character limit`,
      line: 1,
      raw: '',
    }];
  }
  const events: TimelineEvent[] = [];
  const lines = text.split('\n', MAX_SCRIPT_LINES + 1);
  if (lines.length > MAX_SCRIPT_LINES) {
    return [{
      t: 0,
      error: `Script exceeds the ${MAX_SCRIPT_LINES.toLocaleString('en-US')}-line limit`,
      line: MAX_SCRIPT_LINES + 1,
      raw: lines[MAX_SCRIPT_LINES].trim(),
    }];
  }
  let lastT = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (isSkippedLine(raw)) continue;
    const line = i + 1;
    const fail = (t: number, error: string) => {
      events.push({ t, error, line, raw });
    };
    const failUntimed = (error: string) => {
      events.push({ t: lastT, error, line, raw, untimed: true });
    };
    const matched = matchScriptLine(raw);
    const bare = matched ? null : raw.match(BARE_TIMESTAMP_RE);
    if (!matched && !bare) {
      failUntimed(
        raw.startsWith('[') && !raw.includes(']')
          ? 'Unclosed timestamp bracket'
          : 'Missing [mm:ss] timestamp',
      );
      continue;
    }
    const t = matched ? matched.t : parseTime(bare![1]);
    if (!Number.isFinite(t)) {
      failUntimed('Invalid timestamp');
      continue;
    }
    lastT = t;
    if (!matched) {
      fail(t, 'Missing event after timestamp');
      continue;
    }
    const { body } = matched;
    const at = { t, line, raw };

    const word = body.split(/\s+/)[0].toLowerCase();
    const parse = COMMAND_PARSERS.get(word);
    const parsed: EventFields | string = parse
      ? parse(body.slice(word.length).trim(), word)
      : (parseArrow(body) ?? {
          kind: 'move',
          san: body,
          annotation: splitSanAnnotation(body).annotation,
        });
    if (typeof parsed === 'string') fail(t, parsed);
    else events.push({ ...at, ...parsed });
  }
  events.sort((a, b) => a.t - b.t);
  return events;
}

export function activeAskAt(
  events: TimelineEvent[],
  time: number,
): Extract<ParsedEvent, { kind: 'ask' }> | null {
  for (let i = lastEventIndexAt(events, time); i >= 0; i--) {
    const event = events[i];
    if (event.kind === 'ask') return time < event.t + event.seconds ? event : null;
  }
  return null;
}

export function currentEventIndex(events: TimelineEvent[], reached: number): number {
  let i = reached;
  while (i >= 0 && 'untimed' in events[i]) i--;
  return i;
}

export function lastEventIndexAt(events: TimelineEvent[], time: number): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid].t <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
