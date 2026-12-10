import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';

const { createDrafts } = await load('/src/lib/drafts.ts');

const memory = () => {
  const kept = new Map();
  let full = false;
  let blocked = false;
  return {
    fill: (next) => (full = next),
    block: (next) => (blocked = next),
    store: () => {
      if (blocked) throw new Error('SecurityError');
      return {
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => {
          if (full) throw new Error('QuotaExceededError');
          kept.set(key, value);
        },
      };
    },
  };
};

test('a draft is read back as saved, and a missing one is the fallback', async () => {
  const drafts = createDrafts(memory().store);
  assert.equal(drafts.read('script', 'fallback'), 'fallback');
  drafts.save('script', '[1] e4');
  assert.equal(drafts.read('script', 'fallback'), '[1] e4');
  assert.equal(drafts.refused(), false);
});

test('a refused save is reported once, and cleared by the next one that lands', async () => {
  const disk = memory();
  const drafts = createDrafts(disk.store);
  let told = 0;
  const stop = drafts.subscribe(() => told++);
  disk.fill(true);
  drafts.save('script', 'a');
  drafts.save('script', 'ab');
  assert.equal(drafts.refused(), true);
  assert.equal(told, 1, 'every keystroke fails the same way; the listener hears of it once');
  disk.fill(false);
  drafts.save('script', 'abc');
  assert.equal(drafts.refused(), false);
  assert.equal(told, 2);
  stop();
  disk.fill(true);
  drafts.save('script', 'abcd');
  assert.equal(told, 2, 'a listener that left hears nothing more');
});

test('storage the browser blocks outright reads as empty and refuses every save', async () => {
  const disk = memory();
  disk.block(true);
  const drafts = createDrafts(disk.store);
  assert.equal(drafts.read('script', 'fallback'), 'fallback');
  drafts.save('script', 'a');
  assert.equal(drafts.refused(), true);
});
