import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cssRule } from './css.mjs';
import { load } from './support.mjs';

const { cubicBezier, markPath, motionLevel, GROW } = await load('/src/lib/motion.ts');

test('the growth curve starts fast, lands exactly, and never overshoots', async () => {
  const [x1, y1, x2, y2] = GROW.match(/[\d.]+/g).map(Number);
  const grow = cubicBezier(x1, y1, x2, y2);
  assert.equal(grow(0), 0);
  assert.equal(grow(1), 1);
  let last = 0;
  for (let i = 1; i <= 100; i++) {
    const v = grow(i / 100);
    assert.ok(v >= last && v <= 1, `progress is monotonic and inside 0…1 at ${i}%`);
    last = v;
  }
  assert.ok(grow(0.2) > 0.5, 'half the distance is covered in the first fifth of the time');
  assert.ok(Math.abs(cubicBezier(0.42, 0, 0.58, 1)(0.5) - 0.5) < 1e-6, 'the solver agrees with ease-in-out at its midpoint');
});

test('a selection mark leaves from the old item and lands on the new one', async () => {
  const from = { left: 10, top: 4, width: 40, height: 26 };
  const to = { left: 130, top: 4, width: 30, height: 26 };
  for (const stretch of [false, true]) {
    const path = markPath(from, to, stretch, stretch ? 0.15 : 0);
    assert.deepEqual(path(0), from, 'the first frame is the old resting place');
    assert.deepEqual(path(1), to, 'the last frame is the new resting place');
  }
});

test('a pill leads with its front edge, stretches, and thins by at most 15%', async () => {
  const from = { left: 10, top: 4, width: 40, height: 26 };
  const to = { left: 130, top: 4, width: 40, height: 26 };
  for (const [a, b] of [[from, to], [to, from]]) {
    const path = markPath(a, b, true, 0.15);
    let widest = 0;
    let thinnest = 26;
    for (let i = 0; i <= 50; i++) {
      const box = path(i / 50);
      assert.ok(box.width >= 40 - 1e-9, 'the trailing edge never passes the leading edge');
      assert.ok(box.left >= 10 - 1e-9 && box.left + box.width <= 170 + 1e-9, 'the pill stays between its two homes');
      assert.ok(Math.abs(box.top + box.height / 2 - 17) < 1e-9, 'the squash is about the centre line');
      widest = Math.max(widest, box.width);
      thinnest = Math.min(thinnest, box.height);
    }
    assert.ok(widest > 60, 'it visibly stretches on the way');
    assert.ok(thinnest >= 26 * 0.85 - 1e-9 && thinnest < 26 * 0.86, 'at its longest it is 15% thinner, no more');
  }
});

test('a row highlight glides without stretching', async () => {
  const path = markPath({ left: 0, top: 0, width: 300, height: 22 }, { left: 0, top: 110, width: 300, height: 22 });
  for (let i = 0; i <= 20; i++) {
    const box = path(i / 20);
    assert.ok(Math.abs(box.height - 22) < 1e-9 && box.width === 300, 'the block keeps its size while it moves');
  }
});

test('reduced motion is read from the system, live, on every transition', async () => {
  let reduce = false;
  globalThis.window = { matchMedia: (q) => ({ matches: /prefers-reduced-motion: reduce/.test(q) && reduce }) };
  try {
    assert.equal(motionLevel(), 'full');
    reduce = true;
    assert.equal(motionLevel(), 'reduced');
  } finally {
    delete globalThis.window;
  }
});

test('moving marks are plates under the labels, never the control itself', async () => {
  const marks = [
    [`.speed-btn[aria-pressed='true']::after,\n.view-btn[aria-pressed='true']::after,\n.theme-btn[aria-pressed='true']::after`, '.speed-group,\n.view-toggle,\n.theme-toggle'],
    [`.palette-row[aria-selected='true']::after`, '.palette-list'],
    ['.present-mv.current::after', '.present-moves-scroll'],
    ['.code-line[data-active]::after', '.code-backdrop', 'overflow'],
  ];
  for (const [mark, host, anchor] of marks) {
    assert.match(cssRule(mark), /z-index:\s*-1/, `${mark} slides beneath the text it marks`);
    assert.match(cssRule(host, anchor), /isolation:\s*isolate/, `${host} keeps that plate above its own background`);
  }
  assert.doesNotMatch(cssRule('.controls'), /background/, 'the dock fill lives on its plate so the bar can morph without stretching its buttons');
  assert.match(cssRule('.controls::before'), /background:\s*var\(--panel\)/);
});
