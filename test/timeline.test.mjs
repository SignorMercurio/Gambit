import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';

const {
  lastEventIndexAt,
  parseScript,
  parseScriptLine,
  parseTime,
  fmtTime,
  rewriteScriptLineTime,
  splitSanAnnotation,
  ANNOTATION_MARKS,
  MAX_SCRIPT_LINES,
} = await load('/src/lib/timeline.ts');
const { MAX_SCRIPT_TIMESTAMP_SECONDS } = await load('/src/lib/playback.ts');

test('rp and replay parse as one kind, with an optional step', async () => {
  const replayAliases = parseScript('[1] rp\n[2] replay\n[3] replay 1');
  assert.deepEqual(replayAliases.map((event) => event.kind), ['replay', 'replay', 'replay']);
  assert.deepEqual(replayAliases.map((event) => event.step), [undefined, undefined, 1]);
});

test('script lines parse and retime through one grammar', async () => {
  assert.deepEqual(parseScriptLine('  [ 0:05.1 ]   hl e4 pin  '), {
    t: 5.1,
    body: 'hl e4 pin',
  });
  assert.equal(
    rewriteScriptLineTime('  [ 0:05.1 ]   hl e4 pin  ', 7.2),
    '  [00:07.2]   hl e4 pin  ',
  );
  assert.equal(parseScriptLine('// [00:01] e4'), null);
  assert.equal(parseScriptLine('[1::2] e4'), null);
  assert.equal(rewriteScriptLineTime('[00:05]   ', 7), null);
  assert.equal(rewriteScriptLineTime('[00:05] e4', Number.NaN), null);
  assert.match(parseScript('[1::2] e4')[0].error, /invalid timestamp/i);
});

test('timestamps keep seconds under 60 and stop at the authored ceiling', async () => {
  assert.ok(Number.isNaN(parseTime('00:60')), 'colon timestamps keep seconds below 60');
  assert.equal(parseTime('60'), 60, 'plain seconds remain a supported shorthand');
  assert.match(parseScript('[00:99] e4')[0].error, /invalid timestamp/i);
  assert.ok(
    Number.isNaN(parseTime(`1${'0'.repeat(308)}`)),
    'timestamps beyond safe decisecond arithmetic fail visibly',
  );
  assert.equal(
    parseTime(String(MAX_SCRIPT_TIMESTAMP_SECONDS)),
    MAX_SCRIPT_TIMESTAMP_SECONDS,
  );
  assert.ok(Number.isNaN(parseTime(String(MAX_SCRIPT_TIMESTAMP_SECONDS + 1))));
});

test('hl deduplicates repeated squares', async () => {
  const dedupedHighlight = parseScript('[00:01] hl e4,E4,e4,d5')[0];
  assert.deepEqual(dedupedHighlight.squares, ['e4', 'd5']);
});

test('a script over the line limit is a single error', async () => {
  const oversizedScript = Array.from(
    { length: MAX_SCRIPT_LINES + 1 },
    (_, index) => `# ${index}`,
  ).join('\n');
  const oversizedEvents = parseScript(oversizedScript);
  assert.equal(oversizedEvents.length, 1);
  assert.match(oversizedEvents[0].error, /line limit/i);
});

test('a script over the character limit is a single error', async () => {
  const oversizedByCharacters = parseScript('x'.repeat(1_000_001));
  assert.equal(oversizedByCharacters.length, 1);
  assert.match(oversizedByCharacters[0].error, /1,000,000-character limit/);
  assert.match(
    parseScript('x'.repeat(1_000_000))[0].error,
    /^Missing \[mm:ss\] timestamp$/,
    'a script exactly at the limit reaches the line grammar',
  );
});

const sortedLines = (text) => parseScript(text).map((event) => event.line);

test('a line without a usable timestamp names what is wrong with it', async () => {
  assert.equal(parseScript('foo bar')[0].error, 'Missing [mm:ss] timestamp');
  assert.equal(parseScript('[00:37 e4')[0].error, 'Unclosed timestamp bracket');
  assert.equal(parseScript('[00:99] e4')[0].error, 'Invalid timestamp');
});

test('a timestamp with nothing after it is a timed error, not a missing timestamp', async () => {
  const [, bare, after] = parseScript('[1] e4\n[00:05]\nfoo');
  assert.deepEqual(
    [bare.t, bare.error, bare.untimed],
    [5, 'Missing event after timestamp', undefined],
    'the line has its time, so it sits and pins there',
  );
  assert.equal(after.t, 5, 'and lends that time to the untimed line after it');
  assert.equal(parseScript('[00:99]')[0].error, 'Invalid timestamp');
});

test('a trailing untimed error stays last', async () => {
  const events = parseScript('[1] e4\n[2] e5\n[00:37 e4\nfoo bar');
  assert.deepEqual(events.map((event) => event.line), [1, 2, 3, 4]);
  assert.deepEqual(
    events.slice(2).map((event) => [event.t, event.untimed]),
    [[2, true], [2, true]],
    'an untimed error borrows the preceding timed line\'s time, for order and the ruler',
  );
});

test('a leading untimed error stays first', async () => {
  const events = parseScript('foo\n[0] e4\n[1] e5');
  assert.deepEqual(events.map((event) => event.line), [1, 2, 3]);
  assert.equal(events[0].t, 0, 'with nothing before it, an untimed error sits at 0');
});

test('an untimed error in the middle sits between its neighbours', async () => {
  assert.deepEqual(sortedLines('[1] e4\n[2] e5\nfoo\n[2] hl e4\n[3] Nf3'), [1, 2, 3, 4, 5]);
  assert.deepEqual(sortedLines('[5] e4\nfoo\n[1] e5\n[1.5] hl z9'), [3, 4, 1, 2]);
});

test('several untimed errors in a row keep script order', async () => {
  assert.deepEqual(
    sortedLines('[1] e4\nfoo\n[00:02 e5\n[1::2] Nf3\nbar\n[3] Nc6'),
    [1, 2, 3, 4, 5, 6],
  );
});

test('quality marks split off the SAN and name their badge', async () => {
  assert.deepEqual(splitSanAnnotation('Qxf7#!!'), {
    text: 'Qxf7#',
    annotation: 'brilliant',
  });
  assert.deepEqual(
    splitSanAnnotation('e4!?'),
    { text: 'e4!?' },
    'unsupported marks stay intact on the visible invalid SAN',
  );
  for (const [annotation, mark] of Object.entries(ANNOTATION_MARKS)) {
    assert.equal(
      parseScript(`[1] e4${mark}`)[0].annotation,
      annotation,
      `a parsed ${mark} suffix names the ${annotation} badge`,
    );
  }
});

test('an argument-free command rejects an argument by name', async () => {
  assert.match(parseScript('[1] cl e4')[0].error, /cl takes no arguments/i);
  assert.equal(parseScript('[1] cl e4')[0].error, 'cl takes no arguments');

  assert.match(parseScript('[1] mind x')[0].error, /mind takes no arguments/i);
});

test('a bare hl or fen names what is missing', async () => {
  for (const bare of ['hl', 'highlight', 'hl pin']) {
    assert.match(parseScript(`[1] ${bare}`)[0].error ?? '', /hl needs at least one square/, bare);
  }
  assert.equal(parseScript('[1] hl e4 z9')[0].error, 'Invalid highlight square: z9');
  for (const bare of ['fen', 'setfen', 'FEN']) {
    assert.equal(parseScript(`[1] ${bare}`)[0].error, 'Missing FEN', bare);
  }

  assert.equal(parseScript('[1] fen 8/8/8/8/8/8/8/8 w - - 0 1')[0].kind, 'fen');
});

test('an invalid rp step is a parse error', async () => {
  for (const bad of ['rp 0', 'rp 11', 'rp 0.85', 'rp abc', 'replay -1']) {
    const [event] = parseScript(`[1] ${bad}`);
    assert.match(
      event.error ?? '',
      /replay step/i,
      `'${bad}' must be rejected as an invalid replay step`,
    );
  }
});

test('the clock readout never formats Infinity or NaN', async () => {
  assert.doesNotMatch(fmtTime(Number.MAX_VALUE), /Infinity|NaN/);
});

test('arrow squares are validated before the board sees them', async () => {
  assert.equal(parseScript('[1] arrow a1->z9')[0].error, 'Invalid arrow');
});

test('a comment is a line that starts with #, and nothing else', async () => {
  const { isScriptComment } = await load('/src/lib/timeline.ts');
  const events = parseScript('# note\n  # indented\n\n[0:01] e4\n// aside\n[0:02] e5 # trailing');
  assert.deepEqual(events.map((e) => [e.line, e.kind ?? e.error]), [
    [4, 'move'],
    [5, 'Missing [mm:ss] timestamp'],
    [6, 'move'],
  ]);
  assert.equal(events[2].san, 'e5 # trailing', 'a # after an event is part of the event, not a comment');
  assert.ok(isScriptComment('  # indented'));
  assert.ok(!isScriptComment('// aside'));
});

test('a line resolves to the last entry at or above it, the later one on a shared line', async () => {
  const { lastAtLine } = await load('/src/lib/timeline.ts');
  const items = [{ line: 2, id: 'a' }, { line: 5, id: 'b' }, { line: 5, id: 'c' }, { line: 9, id: 'd' }];
  assert.equal(lastAtLine(items, 1), undefined, 'nothing is reached above the first entry');
  assert.equal(lastAtLine(items, 2).id, 'a');
  assert.equal(lastAtLine(items, 7).id, 'c');
  assert.equal(lastAtLine(items, 99).id, 'd');
  assert.equal(lastAtLine([{ line: 8, id: 'late' }, { line: 3, id: 'early' }], 9).id, 'late', 'script order, not array order');
});
