import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, worldWithEvents, worldFrom } from './support.mjs';

const { parseScript, parseScriptLine, formatScriptTime } = await load('/src/lib/timeline.ts');
const {
  EMPTY_HISTORY,
  eraseAnnotation,
  lineSplice,
  nextHistory,
  planLineInsert,
  planMoveGesture,
} = await load('/src/lib/scriptEdit.ts');
const {
  MAX_SAFE_PLAYBACK_SECONDS,
  MAX_SCRIPT_TIMESTAMP_SECONDS,
} = await load('/src/lib/playback.ts');

const saturated = '[00:00.0] e4\n[00:00.1] e5';
const mainline = '[00:01.0] e4\n[00:03.0] Nc6';
const variation = '[00:01.0] e4\n[00:02.0] br\n[00:03.0] Nf6\n[00:04.0] ml\n[00:06.0] Nc6';
const planLine = (text, t, body) => planLineInsert(parseScript(text), text, t, body);
const planMove = (text, t, san, rejected = new Set(), isNext = () => false) =>
  planMoveGesture(parseScript(text), text, t, san, isNext, rejected);
const noErrors = (text) => assert.deepEqual(parseScript(text).filter((e) => 'error' in e), []);

test('a saturated grid is a conflict for lines and moves alike', async () => {
  const linePlan = planLine(saturated, 0.05, 'hl e4');
  assert.equal(linePlan.kind, 'conflict');
  assert.match(linePlan.error, /no free 0\.1s slot/i);

  const movePlan = planMove(saturated, 0.05, 'Nf3');
  assert.equal(movePlan.kind, 'conflict');
});

test('a line insert takes the next free slot and reports its landing bound', async () => {
  const roomy = '[00:00.0] e4\n[00:01.0] e5';
  const roomyPlan = planLine(roomy, 0.05, 'hl e4');
  assert.equal(roomyPlan.kind, 'edit');
  assert.equal(roomyPlan.t, 0.1);
  assert.equal(roomyPlan.nextT, 1, 'the paused landing stops short of the next scripted event');
});

test('a playhead parked just under the next event still finds the slot below', async () => {
  const parked = '[00:00.0] e4\n[00:00.5] e5';
  const parkedPlan = planLine(parked, 0.45, 'hl e4');
  assert.equal(parkedPlan.kind, 'edit');
  assert.equal(
    parkedPlan.t,
    0.4,
    'a playhead parked just under the next event must still find the slot below it',
  );
});

test('a stamp never sorts before the previous event', async () => {
  const offGrid = '[0:05.16] Nf3\n[0:05.24] hl e4';
  const offGridPlan = planLine(offGrid, 5.2, 'hl d5');
  assert.equal(
    offGridPlan.kind,
    'conflict',
    'a stamp must never sort before the previous scripted event',
  );
});

test('replaying the scripted next move only seeks', async () => {
  assert.deepEqual(planMove(mainline, 2, 'Nc6', new Set(), (san) => san === 'Nc6'), {
    kind: 'seek',
    t: 3,
  });
});

test('a different move wraps itself in a br/ml variation', async () => {
  const wrapPlan = planMove(mainline, 2, 'c5');
  assert.equal(wrapPlan.kind, 'edit');
  assert.equal(wrapPlan.t, 2);
  assert.equal(wrapPlan.text.split('\n').length, mainline.split('\n').length + 3);
  assert.match(wrapPlan.text, /^\[00:01\.9\] br$/m);
  assert.match(wrapPlan.text, /^\[00:02\] c5$/m);
  assert.match(wrapPlan.text, /^\[00:02\.5\] ml$/m);
  noErrors(wrapPlan.text);
});

test('a wrap with no room is a conflict, never a plain insert', async () => {
  const pinchedMainline = '[1.95] e4\n[2.2] e5';
  const pinchedPlan = planMove(pinchedMainline, 2, 'c5');
  assert.equal(pinchedPlan.kind, 'conflict');
});

test('a rejected FEN does not cut continuity', async () => {
  const rejectedFenScript = '[1] e4\n[3] fen bad\n[4] e5';
  const rejectedFenPlan = planMove(rejectedFenScript, 2, 'c5', new Set([1]));
  assert.equal(rejectedFenPlan.kind, 'edit');
  assert.match(rejectedFenPlan.text, /^\[00:02\] c5$/m);
  assert.match(rejectedFenPlan.text, /\bbr$/m);
  assert.match(rejectedFenPlan.text, /\bml$/m);
});

test('a rejected SAN still protects the line after it', async () => {
  const rejectedMoveScript = '[3] e5';
  const rejectedMoveWorld = worldFrom(rejectedMoveScript);
  assert.deepEqual([...rejectedMoveWorld.rejectedEventIndexes], [0]);
  const rejectedMovePlan = planMove(rejectedMoveScript, 2, 'e4', rejectedMoveWorld.rejectedEventIndexes);
  assert.equal(rejectedMovePlan.kind, 'edit');
  assert.match(rejectedMovePlan.text, /\bbr$/m);
  assert.match(rejectedMovePlan.text, /\bml$/m);
  const { events: rejectedMoveAfterEvents, world: rejectedMoveAfterWorld } =
    worldWithEvents(rejectedMovePlan.text);
  const originalMoveIndex = rejectedMoveAfterEvents.findIndex(
    (event) => !('error' in event) && event.kind === 'move' && event.san === 'e5',
  );
  assert.ok(
    rejectedMoveAfterWorld.rejectedEventIndexes.has(originalMoveIndex),
    'the originally rejected SAN must remain rejected after the gesture edit',
  );
});

test('a move inside an open variation extends it and pushes its ml', async () => {
  const extendPlan = planMove(variation, 3.95, 'd4');
  assert.equal(extendPlan.kind, 'edit');
  assert.equal(extendPlan.t, 4.1);
  assert.equal(extendPlan.nextT, 5.1, 'the paused landing must stop short of the pushed ml');
  assert.match(extendPlan.text, /^\[00:04\.1\] d4$/m);
  assert.match(extendPlan.text, /^\[00:05\.1\] ml$/m);
  noErrors(extendPlan.text);
});

test('an open variation cannot overflow its restore boundary', async () => {
  const saturatedVariation =
    '[1.8] br\n[1.85] e4\n[2.0] hl a1\n[2.1] hl b1\n[2.2] ml\n[2.3] e5';
  assert.equal(
    planMove(saturatedVariation, 1.9, 'c5').kind,
    'conflict',
    'an open variation must not overflow its mainline restore boundary',
  );
});

test("a gesture line lands strictly between mind's-eye events", async () => {
  const mindScript = '[00:01] mind\n[00:02] e4\n[00:05] reveal';
  const mindEvents = parseScript(mindScript);
  assert.deepEqual(
    mindEvents.map((e) => e.kind),
    ['mind', 'move', 'reveal'],
  );
  const mindInsert = planLine(mindScript, 3, 'hl e4');
  assert.equal(mindInsert.kind, 'edit');
  assert.ok(
    mindInsert.t > 2 && mindInsert.t < 5,
    'a gesture stamp stays strictly between the move and the reveal',
  );
});

test('planners never emit a timestamp the parser rejects', async () => {
  assert.equal(
    planLineInsert([], '', MAX_SCRIPT_TIMESTAMP_SECONDS + 1, 'hl e4').kind,
    'conflict',
    'gesture planners never emit a timestamp their parser rejects',
  );
  assert.equal(
    parseScriptLine(`${formatScriptTime(MAX_SAFE_PLAYBACK_SECONDS)} hl e4`)?.t,
    MAX_SCRIPT_TIMESTAMP_SECONDS,
    'defensive timestamp formatting stays inside the authored ceiling',
  );
});

const { visibleArrow, visibleHighlight, worldFrameAtTime } = await load('/src/lib/world.ts');

const redraw = (text, time, body) => {
  const { events, world } = worldWithEvents(text);
  const { highlights, arrows } = worldFrameAtTime(world, events, time).snapshot;
  const [, sq] = body.match(/^hl (\w+)$/) ?? [];
  const [, from, to] = body.match(/^(\w+)->(\w+)$/) ?? [];
  const shown = sq ? visibleHighlight(highlights, sq, time) : visibleArrow(arrows, from, to, time);
  return shown ? eraseAnnotation(events, text, shown) : null;
};

test('repeating an annotation gesture removes the line that drew it', async () => {
  const text = '[00:01.0] e4\n[00:01.5] hl e4\n[00:02.0] e2->e4\n[00:03.0] e5';
  assert.equal(redraw(text, 2.2, 'hl e4'), '[00:01.0] e4\n[00:02.0] e2->e4\n[00:03.0] e5');
  assert.equal(redraw(text, 2.2, 'e2->e4'), '[00:01.0] e4\n[00:01.5] hl e4\n[00:03.0] e5');
  assert.equal(redraw(text, 2.2, 'e4->e2'), null, 'the opposite arrow is a different arrow');
  assert.equal(redraw(text, 2.2, 'hl d4'), null);
});

test('erasing one square of a shared highlight line keeps the others', async () => {
  assert.equal(redraw('[00:01.0] hl e4, D5 e4 pin', 1.2, 'hl e4'), '[00:01.0] hl D5 pin');
  assert.equal(redraw('[00:01.0] hl d5 e4', 1.2, 'hl e4'), '[00:01.0] hl d5');
  assert.equal(redraw('[00:01.0] e2->e4 pin', 1.2, 'e2->e4'), '');
});

test('a mark that has faded is drawn again, never erased', async () => {
  assert.equal(redraw('[00:01.0] hl e4', 10, 'hl e4'), null, 'the highlight is gone, so a new one is added');
  assert.equal(redraw('[00:01.0] e2->e4', 10, 'e2->e4'), null);
  assert.equal(redraw('[00:01.0] hl e4', 3.4, 'hl e4'), '', 'still fading out, so it is still on the board');
  assert.equal(redraw('[00:01.0] hl e4 pin', 60, 'hl e4'), '', 'a pin stays until it is cleared');
  assert.equal(redraw('[00:01.0] hl e4 pin\n[00:02.0] cl', 3, 'hl e4'), null, 'a cleared pin is gone');
});

test('erasing removes the line whose mark the board shows, not another line for the same square', async () => {
  assert.equal(redraw('[00:01.0] hl e4 pin\n[00:01.0] hl e4', 1.5, 'hl e4'), '[00:01.0] hl e4');
  assert.equal(redraw('[00:01.0] hl e4\n[00:01.0] hl e4 pin', 1.5, 'hl e4'), '[00:01.0] hl e4');
  assert.equal(redraw('[00:01.0] e2->e4 pin\n[00:01.0] e2->e4', 1.5, 'e2->e4'), '[00:01.0] e2->e4');
  assert.equal(redraw('[00:01.0] hl e4 pin\n[00:05.0] hl e4', 10, 'hl e4'), '[00:05.0] hl e4', 'the pin outlasts the later line');
  assert.equal(redraw('[00:01.0] hl e4\n[00:02.0] hl e4', 2.5, 'hl e4'), '[00:01.0] hl e4', 'the later restatement is the one on the board');
});

const history = (undo = [], redo = [], typing = false) => ({ undo, redo, typing });

test('an edit pushes the text it replaced; Undo and Redo trade it between the two stacks', async () => {
  const pushed = nextHistory(history(['a']), 'b', 'c', 'push');
  assert.deepEqual(pushed, history(['a', 'b']));
  const undone = nextHistory(pushed, 'c', 'b', 'undo');
  assert.deepEqual(undone, history(['a'], ['c']));
  assert.deepEqual(nextHistory(undone, 'b', 'c', 'redo'), pushed);
  assert.deepEqual(nextHistory(undone, 'b', 'x', 'push'), history(['a', 'b']), 'a new edit drops the redo branch');
});

test('typing never loses an undo: a burst of keystrokes is one step', async () => {
  const cleared = nextHistory(EMPTY_HISTORY, 'old script', '', 'push');
  const first = nextHistory(cleared, '', 'e', 'type');
  assert.deepEqual(first, history(['old script', ''], [], true));
  assert.equal(nextHistory(first, 'e', 'e4', 'type'), first, 'the burst stays one step');
  const gesture = nextHistory(first, 'e4', 'e4 e5', 'push');
  assert.deepEqual(gesture.undo, ['old script', '', 'e4']);
  assert.deepEqual(
    nextHistory(gesture, 'e4 e5', 'e4 e5!', 'type').undo,
    ['old script', '', 'e4', 'e4 e5'],
    'typing after a structural edit opens a new step',
  );
});

test('an edit that changes nothing leaves the history alone', async () => {
  const before = history(['a'], ['z']);
  assert.equal(nextHistory(before, 'b', 'b', 'push'), before);
  assert.equal(nextHistory(before, 'b', 'b', 'type'), before);
});

test('the undo stack keeps the newest hundred texts', async () => {
  let h = EMPTY_HISTORY;
  for (let i = 0; i <= 105; i++) h = nextHistory(h, `v${i}`, `v${i + 1}`, 'push');
  assert.equal(h.undo.length, 100);
  assert.equal(h.undo.at(-1), 'v105');
  assert.equal(h.undo[0], 'v6');
});

test('only lines put in or taken out in one place count as a splice', () => {
  const lines = ['a', 'b', 'c'];
  assert.deepEqual(lineSplice(lines, ['a', 'x', 'b', 'c']), { at: 1, added: 1, removed: 0 });
  assert.deepEqual(lineSplice(lines, ['a', 'b', 'c', 'x', 'y']), { at: 3, added: 2, removed: 0 });
  assert.deepEqual(lineSplice(lines, ['a', 'c']), { at: 1, added: 0, removed: 1 });
  assert.deepEqual(lineSplice(lines, ['b', 'c']), { at: 0, added: 0, removed: 1 });
  assert.deepEqual(lineSplice(['a', 'a'], ['a', 'a', 'a']), { at: 2, added: 1, removed: 0 });
  assert.equal(lineSplice(lines, ['a', 'x', 'c']), null, 'an edited line is not a splice');
  assert.equal(lineSplice(lines, ['a', 'x', 'y', 'c']), null, 'a replaced line is not a splice');
  assert.equal(lineSplice(lines, lines), null);
});
