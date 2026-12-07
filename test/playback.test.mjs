// The clock store and clock policies: the ruler, the paused landing, the
// transport's fine and event steps, and duration ceilings.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';

const {
  landBetween,
  MAX_SAFE_PLAYBACK_SECONDS,
  MAX_SCRIPT_TIMESTAMP_SECONDS,
  nearestPin,
  playheadScroll,
  TIMELINE_ZOOMS,
  playbackDuration,
  stepEventIndex,
  stepTenth,
  timelineTicks,
  transportAction,
} = await load('/src/lib/playback.ts');
const { createClock } = await load('/src/lib/clock.ts');

test('a ruler press seeks the nearest pin in its lane, not the DOM-last one', async () => {
  // Overlapping hit boxes: the press lands on the last pin's box, but means
  // whichever center it is closest to.
  const centers = [100, 104, 106, 140];
  assert.equal(nearestPin(centers, 101), 0);
  assert.equal(nearestPin(centers, 105.5), 2);
  assert.equal(nearestPin(centers, 130), 3);
  assert.equal(nearestPin(centers, 102), 0, 'a tie goes to the earlier pin');
  assert.equal(nearestPin([], 50), -1, 'an empty lane resolves to no pin');
});

test('timeline ticks stay readable and bounded', async () => {
  assert.deepEqual(timelineTicks(30), [0, 5, 10, 15, 20, 25, 30]);
  for (const max of [999_999_999, Number.MAX_VALUE]) {
    const ticks = timelineTicks(max);
    assert.ok(ticks.length <= 24, 'authored timestamps cannot create millions of DOM ticks');
    assert.ok(ticks.every(Number.isFinite));
    assert.equal(new Set(ticks).size, ticks.length);
  }
});

test('a zoomed ruler carries proportionally more ticks, still bounded', async () => {
  // 165s: 30s steps at fit, and the step a timeline `zoom` times shorter gets.
  const steps = TIMELINE_ZOOMS.map((zoom) => timelineTicks(165, zoom)[1]);
  assert.deepEqual(steps, [30, 15, 10, 5]);
  assert.deepEqual(timelineTicks(165, 1), timelineTicks(165), 'fit is the default');
  for (const zoom of TIMELINE_ZOOMS) {
    const ticks = timelineTicks(Number.MAX_VALUE, zoom);
    assert.ok(ticks.length <= 24 * zoom, `at most 24 ticks per ruler width at ${zoom}x`);
    assert.equal(new Set(ticks).size, ticks.length);
  }
});

test('a zoomed ruler scrolls only to bring the playhead back into view', async () => {
  // A 400px viewport scrolled to 1000: 1000…1400 is in view.
  assert.equal(playheadScroll(1000, 1000, 400, true), null, 'the edges count as in view');
  assert.equal(playheadScroll(1400, 1000, 400, false), null);
  assert.equal(
    playheadScroll(1401, 1000, 400, true),
    1361,
    'playback pages forward: the playhead re-enters a tenth of the way in',
  );
  assert.equal(
    playheadScroll(1500, 1000, 400, false),
    1148,
    'a paused seek ahead takes the shortest scroll, plus a margin',
  );
  assert.equal(playheadScroll(900, 1000, 400, false), 852, 'and the same behind');
  assert.equal(playheadScroll(10, 1000, 400, false), 0, 'never before the start');
  assert.equal(playheadScroll(10, 1000, 400, true), 0);
  // Playback running on says where the playhead was a frame ago.
  assert.equal(playheadScroll(1401, 1000, 400, true, 1399), 1361, 'it left by its own motion');
  assert.equal(
    playheadScroll(1401, 1000, 400, true, 600),
    null,
    'the reader scrolled away from it: playback does not drag the view back',
  );
  assert.equal(playheadScroll(1500, 1000, 400, false, 600), 1148, 'a paused seek always reveals');
  assert.equal(
    playheadScroll(500, 0, 100, false),
    425,
    'a narrow viewport keeps the margin to a quarter of itself',
  );
});

test('a paused landing stays between events and inside the clock ceiling', async () => {
  const pinchedLanding = landBetween(2, 2.1);
  assert.ok(pinchedLanding > 2 && pinchedLanding < 2.1);
  assert.equal(
    landBetween(MAX_SAFE_PLAYBACK_SECONDS),
    MAX_SAFE_PLAYBACK_SECONDS,
    'tail landing cannot advance beyond the formatter/clock arithmetic boundary',
  );
  assert.ok(
    landBetween(MAX_SCRIPT_TIMESTAMP_SECONDS) > MAX_SCRIPT_TIMESTAMP_SECONDS,
    'the latest authored event retains a visible post-event landing',
  );
  assert.equal(
    playbackDuration(MAX_SCRIPT_TIMESTAMP_SECONDS),
    MAX_SAFE_PLAYBACK_SECONDS,
    'the authored ceiling reserves the full three-second script tail',
  );
});

test('an event step goes to the next later event, or back past the one the playhead is parked on', async () => {
  assert.equal(stepEventIndex([], 5, 1), -1, 'an empty script has no next event');
  assert.equal(stepEventIndex([], 5, -1), -1, 'an empty script has no previous event');

  const events = [{ t: 1 }, { t: 3 }, { t: 3 }, { t: 6 }];
  // Before the first event.
  assert.equal(stepEventIndex(events, 0, 1), 0);
  assert.equal(stepEventIndex(events, 0, -1), -1, 'nothing precedes the first event');

  // Parked just past an event (a paused seek's landing) or exactly on it.
  const parked = landBetween(3, 6);
  assert.equal(stepEventIndex(events, parked, -1), 0, 'parked on an event steps to the one before');
  assert.equal(stepEventIndex(events, 3, -1), 0, 'on the timestamp itself counts as parked');
  assert.equal(stepEventIndex(events, parked, 1), 3, 'next is the first event later than the playhead');
  assert.equal(stepEventIndex(events, landBetween(1, 3), -1), -1, 'parked on the first event has no previous');

  // Far past an event: previous returns to that event first.
  assert.equal(stepEventIndex(events, 5, -1), 1, 'far past an event, previous is that event');

  // Events sharing a timestamp are one stop, named by its first index.
  assert.equal(stepEventIndex(events, 2, 1), 1);
  assert.equal(stepEventIndex(events, 1.5, 1), 1);

  // The last event.
  assert.equal(stepEventIndex(events, landBetween(6), 1), -1, 'nothing follows the last event');
  assert.equal(stepEventIndex(events, landBetween(6), -1), 1);
  assert.equal(stepEventIndex(events, 8, -1), 3, 'far past the last event, previous is the last event');
});

test('a fine step moves the shown time by exactly one tenth, inside 0…duration', async () => {
  // Float ±0.1 would floor 0.3 - 0.1 to 0.1 on the readout.
  let t = 0.3;
  t = stepTenth(t, -1, 30);
  assert.equal(Math.floor(t * 10), 2);
  assert.equal(stepTenth(0.1 + 0.2, 1, 30), 0.4, 'float noise does not skip a tenth');
  assert.equal(stepTenth(1.234, 1, 30), 1.3, 'off-grid time steps to the next tenth');
  assert.equal(stepTenth(1.234, -1, 30), 1.2, 'off-grid time steps to the previous tenth');
  assert.equal(stepTenth(0, -1, 30), 0);
  assert.equal(stepTenth(29.95, 1, 30), 30);
});

test('the clock notifies subscribers only when the time changes', async () => {
  const clock = createClock();
  const seen = [];
  const unsubscribe = clock.subscribe(() => seen.push(clock.get()));
  clock.set(1.5);
  clock.set(1.5);
  clock.set((t) => t + 1);
  clock.set((t) => Math.min(t, 10));
  assert.deepEqual(seen, [1.5, 2.5], 'a repeated or clamped-to-itself time is not a tick');
  unsubscribe();
  clock.set(0);
  assert.deepEqual(seen, [1.5, 2.5], 'an unsubscribed listener hears nothing');
  assert.equal(clock.get(), 0);
});

test('a paused event landing is 0.5s past the event when there is room', async () => {
  assert.equal(landBetween(3, 6), 3.5);
  assert.equal(landBetween(3), 3.5);
  assert.ok(landBetween(3, 3.2) > 3 && landBetween(3, 3.2) < 3.2, 'a tight gap lands strictly inside it');
});

const key = (code, mods = {}) => ({
  code,
  repeat: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ctrlKey: false,
  ...mods,
});

test('Space toggles play once, and arrows step a second, a tenth, or an event', async () => {
  assert.deepEqual(transportAction(key('Space')), { type: 'toggle' });
  // A held Space is still the transport's key, but never a second toggle.
  assert.deepEqual(transportAction(key('Space', { repeat: true })), { type: 'hold' });
  assert.deepEqual(transportAction(key('ArrowLeft')), { type: 'step', unit: 'second', dir: -1 });
  assert.deepEqual(transportAction(key('ArrowRight', { shiftKey: true })), { type: 'step', unit: 'tenth', dir: 1 });
  assert.deepEqual(transportAction(key('ArrowLeft', { altKey: true })), { type: 'step', unit: 'event', dir: -1 });
});

test('⌘/Ctrl+arrows, Shift+Alt+arrows, and every other key stay with the browser', async () => {
  for (const code of ['ArrowLeft', 'ArrowRight']) {
    assert.equal(transportAction(key(code, { metaKey: true })), null);
    assert.equal(transportAction(key(code, { ctrlKey: true })), null);
    assert.equal(transportAction(key(code, { ctrlKey: true, shiftKey: true })), null);
    assert.equal(transportAction(key(code, { shiftKey: true, altKey: true })), null);
  }
  for (const code of ['ArrowUp', 'ArrowDown', 'Enter', 'KeyK', 'Home', 'End', 'Escape']) {
    assert.equal(transportAction(key(code)), null);
  }
});
