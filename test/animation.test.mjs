import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';

const { arriving, leaving, moveDuration, overshoot, springSettle } = await load('/src/lib/animation.ts');

test('a piece leaves from rest, never reverses, and lands exactly on its square', async () => {
  assert.equal(springSettle(0), 0);
  assert.equal(springSettle(1), 1, 'the last frame of a move is the square itself, with no snap after it');
  assert.equal(springSettle(-1), 0);
  assert.equal(springSettle(2), 1);
  assert.ok(springSettle(0.02) < 0.02, 'the piece is picked up, not launched: it starts with no velocity');
  let previous = 0;
  for (let i = 1; i <= 200; i++) {
    const now = springSettle(i / 200);
    assert.ok(now >= previous, 'a glide never backs up');
    assert.ok(now <= 1, 'a glide never overshoots its square');
    previous = now;
  }
  assert.ok(springSettle(0.5) > 0.88, 'most of the travel is over by half time; the rest is the settle');
});

test('a longer move takes longer, within a narrow band', async () => {
  assert.ok(moveDuration(0, 1) < moveDuration(0, 4));
  assert.ok(moveDuration(0, 4) < moveDuration(7, 7));
  for (const [df, dr] of [[0, 0], [1, 0], [1, 2], [7, 7]]) {
    const d = moveDuration(df, dr);
    assert.ok(d >= 0.36 && d <= 0.56, `${d}s stays inside the default 0.5s replay step`);
  }
  assert.equal(moveDuration(-3, 0), moveDuration(3, 0), 'direction does not change the pace');
});

test('a pop overshoots once and comes to rest at full size', async () => {
  assert.equal(overshoot(0), 0);
  assert.equal(overshoot(1), 1);
  assert.equal(overshoot(3), 1);
  const peak = Math.max(...Array.from({ length: 101 }, (_, i) => overshoot(i / 100)));
  assert.ok(peak > 1.05 && peak < 1.15, `the pop runs about 10% past its size, not ${peak}`);
});

test('what arrives starts at full speed, and what leaves starts from rest', async () => {
  for (const curve of [arriving, leaving]) {
    assert.equal(curve(-1, 1), 0);
    assert.equal(curve(0, 1), 0);
    assert.equal(curve(1, 1), 1);
    assert.equal(curve(2, 1), 1);
  }
  assert.ok(arriving(0.25, 1) > 0.25 && arriving(0.5, 1) > 0.5, 'an entrance is ahead of the clock');
  assert.ok(leaving(0.25, 1) < 0.25 && leaving(0.5, 1) < 0.5, 'an exit is behind the clock, then goes');
  assert.ok(Math.abs(arriving(0.3, 1) + leaving(0.7, 1) - 1) < 1e-6, 'an exit is its entrance played backwards');
});
