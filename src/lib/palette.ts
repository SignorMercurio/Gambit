import { parseTime } from './timeline';

export type Command = { title: string; keys?: string; run: () => void };

export const KEYS = {
  palette: 'Mod+K',
  play: 'Space',
  rewind: '0',
  prevEvent: 'Alt+ArrowLeft',
  nextEvent: 'Alt+ArrowRight',
  slower: '[',
  faster: ']',
  present: 'P',
  flip: 'F',
  sound: 'M',
  exportPng: 'E',
  script: '1',
  setup: '2',
  undo: 'Mod+Z',
  redo: 'Shift+Mod+Z',
  nextError: 'F8',
  seekLine: 'Mod+Enter',
  panel: 'Mod+\\',
} as const;

const MAC =
  typeof navigator !== 'undefined' && /Mac|iP(?:hone|ad)/.test(navigator.platform ?? '');

const KEY_GLYPHS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', Enter: '↵' };
const MAC_GLYPHS: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥' };

export function formatKeys(keys: string, mac = MAC): string {
  const parts = keys.split('+').map((k) => KEY_GLYPHS[k] ?? k);
  return mac
    ? parts.map((k) => MAC_GLYPHS[k] ?? k).join('')
    : parts.map((k) => (k === 'Mod' ? 'Ctrl' : k)).join('+');
}

export const keyHint = (id: keyof typeof KEYS): string => ` (${formatKeys(KEYS[id])})`;

type KeyPress = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
};

export function shortcutOf(e: KeyPress): string | null {
  if (e.altKey || ['Shift', 'Meta', 'Control', 'Alt', ' '].includes(e.key)) return null;
  const mod = e.metaKey || e.ctrlKey;
  const named = e.key.length > 1;
  const shift = e.shiftKey && (mod || named);
  return `${shift ? 'Shift+' : ''}${mod ? 'Mod+' : ''}${named ? e.key : e.key.toUpperCase()}`;
}

export function matchCommands<T extends { title: string }>(commands: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  const scored: { command: T; score: number }[] = [];
  for (const command of commands) {
    const title = command.title.toLowerCase();
    const at = words.map((w) => title.indexOf(w));
    if (at.some((i) => i < 0)) continue;
    const wordStarts = at.filter((i) => i === 0 || title[i - 1] === ' ').length;
    scored.push({ command, score: wordStarts * 1000 - at[0] });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.command);
}

type Intent = { kind: 'time'; t: number } | { kind: 'line'; line: number };

export function parseIntent(query: string): Intent | null {
  const text = query.trim();
  const line = text.match(/^(?:line\s*|l|:)(\d{1,6})$/i);
  if (line) return Number(line[1]) > 0 ? { kind: 'line', line: Number(line[1]) } : null;
  const t = parseTime(text);
  return Number.isFinite(t) ? { kind: 'time', t } : null;
}

type ImportKind = 'script' | 'subtitles' | 'narration';

const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'weba']);
const SRT_HEAD_RE = /^\uFEFF?\s*\d+[ \t]*\r?\n[ \t]*\d+:\d\d:\d\d[,.]\d{1,3}[ \t]*-->/;

export function classifyImport(name: string, type: string, text?: string): ImportKind | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (type.startsWith('audio/') || AUDIO_EXTENSIONS.has(ext)) return 'narration';
  if (ext === 'srt' || type === 'application/x-subrip') return 'subtitles';
  if (ext === 'gambit') return 'script';
  if (ext !== 'txt' && type !== 'text/plain') return null;
  return text !== undefined && SRT_HEAD_RE.test(text) ? 'subtitles' : 'script';
}
