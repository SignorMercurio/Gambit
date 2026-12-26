import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, worldWithEvents } from './support.mjs';

const { worldFrameAtTime } = await load('/src/lib/world.ts');
const { landingTime, moveSoundEnabled, moveSoundKeyAt, shouldPlayMoveSound } = await load('/src/lib/moveSound.ts');

const soundScript = '[1] e4\n[2] e5\n[3] hl e4\n[4] rs\n[5] Nf3';
const sound = worldWithEvents(soundScript);
const soundKeyAt = ({ events, world }, t) => moveSoundKeyAt(world, events, t);
const lastMoveAt = ({ events, world }, t) => worldFrameAtTime(world, events, t).snapshot.lastMove;

test('the key names the move on the board, not the event behind it', async () => {
  assert.equal(soundKeyAt(sound, 0), null, 'a board before its first move names no move');
  assert.equal(
    shouldPlayMoveSound(null, soundKeyAt(sound, 0), true),
    false,
    'loading the app is not a move landing',
  );
  assert.equal(
    soundKeyAt(sound, 1.2),
    soundKeyAt(sound, 1.9),
    'two frames inside one move are the same move',
  );
  assert.equal(
    soundKeyAt(sound, 2.5),
    soundKeyAt(sound, 3.5),
    'an annotation event does not re-land the move under it',
  );
  assert.equal(
    shouldPlayMoveSound(soundKeyAt(sound, 1.5), soundKeyAt(sound, 2.5), true),
    true,
    'crossing into the next move clicks',
  );
  assert.equal(
    soundKeyAt(sound, 4.5),
    null,
    'a reset leaves no move to name, so the rewound board stays silent',
  );
});

test('the click waits for the piece to land', async () => {
  const lands = landingTime(lastMoveAt(sound, 2.5));
  assert.ok(lands > 2 && lands < 2.5, 'a piece lands part-way through its glide, well inside a replay step');
  assert.equal(
    soundKeyAt(sound, 2.05),
    soundKeyAt(sound, 1.5),
    'a piece still in the air has not clicked: the last landing is still the one named',
  );
  assert.equal(
    shouldPlayMoveSound(soundKeyAt(sound, lands - 0.01), soundKeyAt(sound, lands), true),
    true,
    'the frame it settles on is the frame that clicks',
  );
  assert.equal(soundKeyAt(sound, 5.05), null, 'the first move after a reset is silent until it lands');

  const hurried = worldWithEvents('[1] e4\n[1.1] e5\n[1.2] Nf3');
  const heard = new Set();
  for (let t = 0.9; t < 2; t += 1 / 60) heard.add(soundKeyAt(hurried, t));
  heard.delete(null);
  assert.equal(heard.size, 3, 'a move overtaken in the air clicks as the next one leaves; none is swallowed');
});

test('a scrub across many moves clicks once', async () => {
  const scrubbed = soundKeyAt(sound, 5.5);
  assert.equal(shouldPlayMoveSound(soundKeyAt(sound, 0), scrubbed, true), true);
  assert.equal(
    shouldPlayMoveSound(scrubbed, soundKeyAt(sound, 5.9), true),
    false,
    'the frames after a scrub landing must not re-fire it',
  );
});

test('rebuilding the same script re-derives the same key', async () => {
  assert.equal(
    soundKeyAt(worldWithEvents(soundScript), 2.5),
    soundKeyAt(sound, 2.5),
    'rebuilding the same script re-derives the same move key',
  );
});

test('a replayed move is a new landing', async () => {
  const replaySound = worldWithEvents('[1] e4\n[2] e5\n[3] rp');
  assert.equal(
    shouldPlayMoveSound(soundKeyAt(replaySound, 1.5), soundKeyAt(replaySound, 3), true),
    true,
    'a replayed move is a new landing, not the same one held',
  );
  assert.equal(
    shouldPlayMoveSound(soundKeyAt(replaySound, 3), soundKeyAt(replaySound, 3.5 + 0.1), true),
    true,
    'each replay step lands its own move — the exact boundary still holds the outgoing one',
  );
});

test('muting gates the click, not the latch', async () => {
  const mutedLanding = [soundKeyAt(sound, 1.5), soundKeyAt(sound, 2.5)];
  assert.equal(
    shouldPlayMoveSound(...mutedLanding, true),
    true,
    'the same landing that clicks unmuted...',
  );
  assert.equal(
    shouldPlayMoveSound(...mutedLanding, false),
    false,
    '...is silent while muted',
  );
  assert.equal(
    shouldPlayMoveSound(mutedLanding[1], mutedLanding[1], true),
    false,
    'and unmuting on a move already latched does not replay it',
  );
});

test('the mute draft defaults to on', async () => {
  assert.equal(moveSoundEnabled('1'), true, "'1' is the stored on value");
  assert.equal(moveSoundEnabled('0'), false, "'0' is the only muting value");
  for (const junk of ['', 'true', 'false', '00', ' 0']) {
    assert.equal(
      moveSoundEnabled(junk),
      true,
      `a draft of ${JSON.stringify(junk)} falls back to the sound being on`,
    );
  }
});
