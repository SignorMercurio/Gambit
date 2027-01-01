import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';

const {
  HALO_LENS_STEPS,
  HALO_RING,
  HALO_SECONDS,
  arriving,
  haloAt,
  haloLens,
  haloRadius,
  haloStrength,
  leaving,
  moveDuration,
  overshoot,
  springSettle,
} = await load('/src/lib/animation.ts');
const { brilliantHaloRings } = await load('/src/lib/tokens.ts');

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

test('a brilliant halo draws nothing before the landing or after its second', async () => {
  for (const age of [-1, 0, HALO_SECONDS, HALO_SECONDS + 1, Number.NaN]) {
    assert.equal(haloStrength(age), 0, `age ${age}`);
    assert.equal(haloAt(age, 700, 1131, brilliantHaloRings), null, `age ${age}`);
  }
  assert.ok(haloStrength(0.03) > 0.99, 'it is at full strength within a frame');
  let previous = haloStrength(0.03);
  for (let age = 0.04; age < HALO_SECONDS; age += 0.02) {
    const now = haloStrength(age);
    assert.ok(now <= previous, 'after the first frame it only fades');
    previous = now;
  }
});

test('a brilliant halo starts at its square and ends past the farthest corner', async () => {
  const reach = 700;
  assert.ok(haloRadius(0, reach) <= 40);
  assert.ok(haloRadius(HALO_SECONDS, reach) > reach);
  assert.equal(haloRadius(HALO_SECONDS + 5, reach), haloRadius(HALO_SECONDS, reach));
  let previous = haloRadius(0, reach);
  for (let i = 1; i <= 100; i++) {
    const now = haloRadius(i / 100, reach);
    assert.ok(now > previous, 'the front never backs up');
    previous = now;
  }
  assert.ok(haloRadius(0.2, reach) > reach * 0.6, 'fast at first, slow near the far edge');
});

test('the halo is one frame per age: rings ordered, faint, and a lens no wider than the rings', async () => {
  const halo = haloAt(0.3, 700, 1131, brilliantHaloRings);
  assert.deepEqual(halo, haloAt(0.3, 700, 1131, brilliantHaloRings));
  for (let i = 1; i < halo.stops.length; i++) assert.ok(halo.stops[i].offset > halo.stops[i - 1].offset);
  assert.ok(halo.stops.every((stop) => stop.offset >= 0 && stop.offset <= 1 && stop.opacity >= 0 && stop.opacity < 0.5));
  assert.equal(halo.stops.at(-1).opacity, 0, 'the outer edge ends clear');
  assert.equal(halo.lens.length, HALO_LENS_STEPS + 1);

  const span = 1131;
  const lens = haloLens(400, span);
  lens.forEach((value, i) => {
    const distance = (i / HALO_LENS_STEPS) * span;
    assert.ok(value >= 0 && value <= 1);
    if (Math.abs(distance - 400) > 4 * HALO_RING) assert.ok(Math.abs(value - 0.5) < 0.002, `still at ${distance}`);
  });
  const at = (distance) => lens[Math.round((distance / span) * HALO_LENS_STEPS)];
  assert.ok(at(400 + HALO_RING) > 0.5 && at(400 - HALO_RING) < 0.5, 'stretched outside the front, squeezed inside');
});
