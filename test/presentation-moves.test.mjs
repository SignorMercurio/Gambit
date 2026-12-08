import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, rowText, worldWithEvents } from './support.mjs';

const { syncRovingTabStops } = await load('/src/components/useRovingTabIndex.ts');
const { buildMainline } = await load('/src/components/PresentationMoves.tsx');

const mainlineFrom = (text) => {
  const { events, world } = worldWithEvents(text);
  return buildMainline(events, world.snapshots, world.rejectedEventIndexes);
};

test('presentation rows close at a reset', async () => {
  const { rows: presRows } = buildMainline(
    [
      { kind: 'move', san: 'e4', t: 1, line: 1 },
      { kind: 'reset', t: 2, line: 2 },
      { kind: 'move', san: 'Nc6', t: 3, line: 3 },
    ],
    [
      { chessState: { turn: 'w', fullmove: 1 }, branchDepth: 0 },
      { chessState: { turn: 'w', fullmove: 1 }, branchDepth: 0 },
      { chessState: { turn: 'b', fullmove: 1 }, branchDepth: 0 },
    ],
    new Set(),
  );
  assert.deepEqual(
    presRows.map(rowText),
    [
      [1, 'e4', null],
      [1, null, 'Nc6'],
    ],
    'a reset must start a new row instead of pairing across it',
  );
});

test('the presentation cursor clears at a setup, not at a rejected FEN', async () => {
  const { cursorByEvent: presentationResetCursors } = mainlineFrom('[1] e4\n[2] rs\n[3] e4');
  assert.equal(
    presentationResetCursors[1],
    -1,
    'a setup event clears the current presentation move until the new line advances',
  );
  assert.equal(presentationResetCursors[2], 2);
  assert.equal(
    mainlineFrom('[1] e4\n[2] fen bad').cursorByEvent[1],
    0,
    'a rejected FEN does not clear the presentation cursor',
  );
});

test('a roving toolbar keeps exactly one tab stop', async () => {
  const rovingControls = [{ tabIndex: 0 }, { tabIndex: 0 }, { tabIndex: 0 }];
  assert.equal(syncRovingTabStops(rovingControls, 1), 1);
  assert.deepEqual(
    rovingControls.map((control) => control.tabIndex),
    [-1, 0, -1],
    'a roving toolbar must retain exactly one tab stop',
  );
});
