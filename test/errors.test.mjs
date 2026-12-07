// The wording every error surface shares: the errors band tags each row with
// its line, so a message states the fault and nothing else.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, worldFrom } from './support.mjs';

const { COMMANDS } = await load('/src/lib/commands.ts');
const { parseSrt } = await load('/src/lib/subtitles.ts');
const { setupFromFen } = await load('/src/lib/world.ts');
const { parseScript } = await load('/src/lib/timeline.ts');

const words = COMMANDS.flatMap((c) => c.words ?? []);

// Sentence case, no trailing period, no line number. A message that opens with
// a script token keeps the token as the author wrote it.
const assertWording = (message, source) => {
  const opener = message.split(/[\s:]/)[0];
  assert.ok(/^[A-Z]/.test(message) || words.includes(opener), `${source}: "${message}" is not sentence case`);
  assert.doesNotMatch(message, /\.$/, `${source}: "${message}" ends with a period`);
  assert.doesNotMatch(message, /\bline \d/i, `${source}: "${message}" names a line; the row tag does that`);
};

const MALFORMED = [
  'e4',
  '[00:01',
  '[xx:yy] e4',
  '[00:01]',
  '[00:01] Qh9',
  '[00:01] Nxe5',
  '[00:01] e5',
  '[00:01] hl z9',
  '[00:01] a1->z9',
  '[00:01] fen not-a-fen',
  '[00:01] ml',
  '[00:01] rp',
  '[00:01] br\n[00:02] e4\n[00:03] rp',
  '[00:01] mind\n[00:02] e4\n[00:03] rp',
  '[00:01] e4\n[00:01.5] rp 9\n[00:02] e5',
  '[00:01] ask',
  '[00:01] ask 99 Why?',
  '[00:01] ask 2.5 Why?',
  '[99:99] e4',
  ...words.flatMap((w) => [`[00:01] ${w} ??`, `[00:01] ${w} 1 2 3 4 5 6 7 8 9`]),
];

test('every script error states its fault in sentence case, without a period or line number', async () => {
  let seen = 0;
  for (const text of MALFORMED) {
    for (const { error } of worldFrom(text).scriptErrors) {
      assertWording(error, JSON.stringify(text));
      seen++;
    }
  }
  assert.ok(seen >= MALFORMED.length, `the corpus produced ${seen} errors; every input should fail`);
});

test('FEN and SRT errors share the script wording', async () => {
  for (const fen of ['nope', '8/8/8/8/8/8/8/8 w - - 0 1', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq e3 0 1']) {
    const { error } = setupFromFen(fen);
    assert.ok(error, `${fen} is rejected`);
    assertWording(error, fen);
  }
  for (const srt of ['1\n00:00:01,000 --> nope\nHi', '1\n00:00:04,000 --> 00:00:01,000\nBackwards', 'x']) {
    for (const { error } of parseSrt(srt).errors) assertWording(error, JSON.stringify(srt));
  }
});

test('no timestamp parses to NaN', async () => {
  for (const stamp of ['', ':', '1:', ':1', '1:2:3', '00:60', '-1', '1e3', 'NaN', 'Infinity', '0x10', '01:02.345', ' 1 ']) {
    const [event] = parseScript(`[${stamp}] e4`);
    assert.ok(Number.isFinite(event.t), `[${stamp}] produced t=${event.t}`);
  }
});
