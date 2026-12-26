import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bareStyles, cssRule, axis, contrast } from './css.mjs';
import { load, worldWithEvents } from './support.mjs';

const {
  beginAnnotationGesture,
  beginMoveGesture,
  finishBoardGesture,
} = await load('/src/lib/boardGesture.ts');
const { boardViewPosition, squareFromBoardView } = await load('/src/lib/boardOrientation.ts');
const {
  BADGE_EDGE_MARGIN,
  BADGE_R,
  BOARD_SIZE,
  BadgeDisc,
  HlRing,
  LastMoveRect,
  badgeCenter,
  lastMoveSquares,
  pieceVisual,
} = await load('/src/components/Board.tsx');
const { worldFrameAtTime } = await load('/src/lib/world.ts');
const {
  annotationColors,
  annotationInk,
  tokens: boardTokens,
} = await load('/src/lib/tokens.ts');
const Chess = await load('/src/lib/chess.ts');

test('a gesture commits only what it previewed', async () => {
  const owner = { pointerId: 1, buttonBit: 1 };
  const moveCalls = [];
  const moveGesture = beginMoveGesture(owner, 'g1', new Set(['f3']), (from, to) =>
    moveCalls.push(`${from}-${to}`),
  );
  finishBoardGesture(moveGesture, 'e5');
  finishBoardGesture(moveGesture, 'g1');
  finishBoardGesture(moveGesture, null);
  finishBoardGesture(moveGesture, 'f3');
  assert.deepEqual(moveCalls, ['g1-f3'], 'a move commits only onto a legal target');

  const annotationCalls = [];
  const annotationGesture = beginAnnotationGesture(
    owner,
    'c4',
    (from, to) => annotationCalls.push(`arrow:${from}-${to}`),
    (square) => annotationCalls.push(`highlight:${square}`),
  );
  finishBoardGesture(annotationGesture, null);
  finishBoardGesture(annotationGesture, 'c4');
  finishBoardGesture(annotationGesture, 'f7');
  assert.deepEqual(annotationCalls, ['highlight:c4', 'arrow:c4-f7']);
});

test('board orientation is a reversible view transform', async () => {
  for (const orientation of ['white', 'black']) {
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const view = boardViewPosition(f, r, orientation);
        assert.equal(squareFromBoardView(view.x, view.y, orientation), Chess.idxToSq(f, r));
      }
    }
  }
  assert.deepEqual(boardViewPosition(0, 7, 'white'), { x: 0, y: 0 });
  assert.deepEqual(boardViewPosition(7, 0, 'black'), { x: 0, y: 0 });
});

test('the hl ring and the last-move flood differ in form', async () => {
  assert.ok(boardTokens.boardLastMoveOnDark, 'the last move keeps its flood tokens');
  assert.match(
    boardTokens.boardHighlightRing,
    /^#[0-9a-f]{6}$/i,
    'the `hl` ring is an opaque stroke, so it does not take on the square under it',
  );
  assert.equal(
    boardTokens.boardHighlight,
    undefined,
    'the old flood token is gone, so nothing can quietly re-flood `hl`',
  );
  const { stroke, strokeWidth, fill, x, y, width, height, opacity } = LastMoveRect({
    view: { x: 3, y: 2 },
    fill: '#abcdef',
    opacity: 0.5,
  }).props;
  assert.deepEqual(
    { stroke, strokeWidth, fill, x, y, width, height, opacity },
    {
      stroke: undefined,
      strokeWidth: undefined,
      fill: '#abcdef',
      x: 300,
      y: 200,
      width: 100,
      height: 100,
      opacity: 0.5,
    },
    'the last move takes no stroke or ring by any name — it stays a flood of the whole square it was handed (a ring on every move is visual noise) and ages out by fading at the opacity it was handed',
  );
  const plain = { fromF: 4, fromR: 1, toF: 4, toR: 4, t: 0 };
  assert.deepEqual(
    lastMoveSquares(plain).map((sq) => sq.fill),
    [boardTokens.boardLastMoveOnLight, boardTokens.boardLastMoveOnDark],
    'an unannotated move is amber on both squares, per-square alpha unchanged',
  );
  const judged = lastMoveSquares({ ...plain, annotation: 'blunder' });
  assert.equal(
    judged[0].fill,
    boardTokens.boardLastMoveOnLight,
    'the origin square keeps the amber, so a move still reads directionally',
  );
  assert.equal(
    judged[1].fill,
    annotationColors.blunder,
    'the landing square carries the judgment',
  );
  assert.ok(
    judged[1].alpha > 0 && judged[1].alpha < 1,
    'the judgment is a tint over the square, not a repaint of it',
  );
  const ring = HlRing({ view: { x: 0, y: 0 } }).props;
  assert.equal(ring.fill, 'none', 'the ring is a stroke, never a flood');
  assert.equal(ring.stroke, boardTokens.boardHighlightRing);
  assert.ok(ring.r > 0 && ring.r < 50, 'the ring stays inside its square');
  assert.deepEqual([ring.cx, ring.cy], [50, 50], 'the ring centers on its square');
  assert.deepEqual(
    HlRing({ view: { x: 3, y: 2 } }).props,
    { ...ring, cx: 350, cy: 250 },
    'only the center moves with the square — one pen, one radius, everywhere',
  );
  const scaled = HlRing({ view: { x: 0, y: 0 }, opacity: 0.5, scale: 2 }).props;
  assert.deepEqual(
    { ...scaled, opacity: ring.opacity, transform: ring.transform },
    ring,
    'opacity and scale are the only things a call site can vary',
  );
  assert.match(
    scaled.transform,
    /^translate\(50 50\) scale\(2\) translate\(-50 -50\)$/,
    'growth pivots on the ring’s own center, not the square’s origin',
  );
});

test('move-quality marks: chrome contrast, a rimless disc, and the corner clamp', async () => {
  assert.equal(contrast('#ffffff', '#000000').toFixed(2), '21.00');
  assert.equal(contrast('#ffffff', '#777777').toFixed(2), '4.48');

  const cssColors = (rule, property) => {
    const token = rule.match(new RegExp(`${property}:\\s*var\\((--[\\w-]+)\\)`))?.[1];
    const pair = bareStyles.match(
      new RegExp(`${token}:\\s*light-dark\\((#[a-fA-F0-9]{6}),\\s*(#[a-fA-F0-9]{6})\\)`),
    );
    assert.ok(pair, `${property} resolves to a light and a dark palette color`);
    return pair.slice(1);
  };
  for (const selector of ['.present-mv.current']) {
    const rule = cssRule(selector);
    const fills = cssColors(cssRule(`${selector}::after`), 'background');
    const inks = cssColors(rule, 'color');
    for (const [i, scheme] of ['light', 'dark'].entries()) {
      assert.ok(contrast(fills[i], inks[i]) >= 4.5,
        `${selector} holds body-text contrast while active in the ${scheme} scheme`);
    }
  }

  {
    const { stroke, strokeWidth, fill, cx, cy, r } = BadgeDisc({
      annotation: 'great',
      cx: 100,
      cy: 200,
    }).props;
    assert.deepEqual(
      { stroke, strokeWidth, fill, cx, cy, r },
      {
        stroke: undefined,
        strokeWidth: undefined,
        fill: annotationColors.great,
        cx: 100,
        cy: 200,
        r: BADGE_R,
      },
      'the disc has no rim by any name and is filled with its quality’s color',
    );
  }
  assert.equal(annotationInk, '#ffffff', 'the badge glyph is white, as in the reference');

  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 8; y++) {
      const [cx, cy] = badgeCenter({ x, y });
      for (const [axis, v] of [['x', cx], ['y', cy]]) {
        assert.ok(
          v - BADGE_R >= 0 && v + BADGE_R <= BOARD_SIZE,
          `the badge on view cell ${x},${y} stays on the board (${axis}=${v})`,
        );
      }
    }
  }
  assert.deepEqual(
    badgeCenter({ x: 3, y: 3 }),
    [400, 300],
    'an interior badge centers on its square’s corner rather than inside it',
  );
  assert.deepEqual(
    badgeCenter({ x: 7, y: 0 }),
    [BOARD_SIZE - BADGE_R - BADGE_EDGE_MARGIN, BADGE_R + BADGE_EDGE_MARGIN],
    'a corner badge sits as close to its corner as the viewBox allows',
  );
});

test('a captured piece fades on its own clock, whatever moves next', async () => {
  const fadeAt = ({ events, world }, t) => {
    const taken = Object.values(worldFrameAtTime(world, events, t).snapshot.positions)
      .filter((piece) => piece.captured)
      .sort((a, b) => a.capturedAt - b.capturedAt)[0];
    return pieceVisual(taken, t).opacity;
  };
  const alone = worldWithEvents('[1] e4\n[2] d5\n[3] exd5');
  const hurried = worldWithEvents('[1] e4\n[2] d5\n[3] exd5\n[3.2] Qxd5');
  assert.equal(fadeAt(alone, 3.05), 1, 'the piece stands until the capturer reaches it');
  for (const t of [3.05, 3.19, 3.21, 3.3, 3.45]) {
    assert.equal(fadeAt(hurried, t), fadeAt(alone, t), `a recapture at 3.2 does not move the fade at ${t}`);
  }
  assert.ok(
    Math.abs(fadeAt(hurried, 3.199) - fadeAt(hurried, 3.201)) < 0.03,
    'the fade does not jump as the next move starts',
  );

  const replayed = worldWithEvents('[1] e4\n[2] d5\n[3] exd5\n[10] rp');
  assert.ok(Math.abs(fadeAt(replayed, 11.3) - fadeAt(alone, 3.3)) < 1e-9, 'a replayed capture fades the same way');
});
