import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.window = {
  location: { search: '?render' },
  matchMedia: () => ({ matches: false }),
};
const { load } = await import('./support.mjs');
const { motionLevel } = await load('/src/lib/motion.ts');

test('a render plays no wall-clock motion at all', async () => {
  assert.equal(motionLevel(), 'none', 'frames are a function of script, FEN and time; an easing in flight would be a fourth input');
});
