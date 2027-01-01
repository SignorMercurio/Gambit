import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bareStyles, cssRule, mediaRegions } from './css.mjs';
import { load } from './support.mjs';

const { thumbLength, thumbOffset } = await load('/src/lib/scrollBars.ts');

test('a thumb is the share in view, never under 32px, never over 40% of its track', async () => {
  assert.equal(thumbLength(500, 2000, 494), 494 / 4);
  assert.equal(thumbLength(500, 100000, 494), 32, 'a very long view keeps a thumb that can be grabbed');
  assert.equal(thumbLength(500, 540, 494), 494 * 0.4, 'a view barely shorter than its content is not a heavy block');
  assert.equal(thumbLength(60, 70, 54), 32, 'on a short track the floor outranks the cap');
  assert.equal(thumbLength(20, 30, 14), 14, 'and the thumb never leaves its track');
});

test('a thumb travels from 3px inside one end of the rail to 3px inside the other', async () => {
  const [view, content, rail] = [500, 2000, 500];
  const track = rail - 6;
  const length = thumbLength(view, content, track);
  assert.equal(thumbOffset(0, view, content, track, length), 3);
  assert.equal(thumbOffset(content - view, view, content, track, length) + length, rail - 3);
});

test('the native bar is hidden, never restyled, and comes back for forced colors and touch', async () => {
  assert.match(cssRule('.scroll-view'), /scrollbar-width:\s*none/);
  for (const [rule] of bareStyles.matchAll(/[^{}]*::-webkit-scrollbar[^{]*\{[^}]*\}/g)) {
    assert.match(rule, /\{\s*display:\s*none;\s*\}/, 'a styled WebKit bar takes width whatever the system setting');
  }
  assert.doesNotMatch(bareStyles, /scrollbar-color/);
  const native = mediaRegions.find((r) => /forced-colors: active/.test(r.query));
  assert.match(native.query, /\(hover: none\) and \(pointer: coarse\)/);
  assert.match(native.css, /\.scroll-view \{ scrollbar-width: auto; \}/);
  assert.match(native.css, /\.scrollbar \{ display: none; \}/);
});

test('the bar lies over the edge of its area and takes no layout width', async () => {
  assert.match(cssRule('.scroll-area'), /position:\s*relative/);
  const bar = cssRule('.scrollbar');
  assert.match(bar, /position:\s*absolute/);
  assert.match(bar, /width:\s*16px/);
  assert.match(cssRule('.code-backdrop,\n.code-textarea'), /padding:\s*12px 16px/, 'text stays clear of the 16px hit zone');
});

test('every element that scrolls on its own carries the shared bar, or hides its bar on purpose', async () => {
  const scrollers = [...bareStyles.matchAll(/([^{}]+)\{[^{}]*overflow(?:-[xy])?:\s*(?:auto|scroll)[^{}]*\}/g)].map((m) =>
    m[1].trim(),
  );
  assert.deepEqual(scrollers.sort(), [
    '.code-textarea',
    '.errors--expanded .errors-view',
    '.palette-list',
    '.present-moves-scroll',
    '.timeline[data-zoomed]',
  ]);
});
