import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';

const { KEYS, classifyImport, formatKeys, matchCommands, parseIntent, shortcutOf } = await load('/src/lib/palette.ts');
const { transportAction } = await load('/src/lib/playback.ts');

const press = (key, mods = {}) => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

test('every shortcut is bound once', async () => {
  const bound = Object.values(KEYS);
  assert.equal(new Set(bound).size, bound.length);
});

test('a key press spells the shortcut a command declares', async () => {
  assert.equal(shortcutOf(press('k', { metaKey: true })), KEYS.palette);
  assert.equal(shortcutOf(press('k', { ctrlKey: true })), KEYS.palette);
  assert.equal(shortcutOf(press('z', { metaKey: true })), KEYS.undo);
  assert.equal(shortcutOf(press('Z', { metaKey: true, shiftKey: true })), KEYS.redo);
  assert.equal(shortcutOf(press('p')), KEYS.present);
  assert.equal(shortcutOf(press('P', { shiftKey: true })), KEYS.present, 'Caps or Shift still reaches a letter key');
  assert.equal(shortcutOf(press(']')), KEYS.faster);
  assert.equal(shortcutOf(press('F8')), KEYS.nextError);
  assert.equal(shortcutOf(press('Enter', { ctrlKey: true })), KEYS.seekLine);
  assert.equal(shortcutOf(press('\\', { metaKey: true })), KEYS.panel, 'the fold key is not bold in a text field');
});

test('transport keys and bare modifiers never reach the command table', async () => {
  for (const key of ['Shift', 'Meta', 'Control', 'Alt', ' ']) assert.equal(shortcutOf(press(key)), null);
  assert.equal(shortcutOf(press('ArrowLeft', { altKey: true })), null);
  const code = (c) => ({ code: c, repeat: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false });
  for (const key of Object.values(KEYS)) {
    if (key.includes('+') || key.length > 1) continue;
    const c = /\d/.test(key) ? `Digit${key}` : /[A-Z]/.test(key) ? `Key${key}` : key;
    assert.equal(transportAction(code(c)), null, `${key} is free of the transport`);
  }
});

test('the shortcuts the palette prints for the transport are the ones the transport answers', async () => {
  const transport = (keys) => {
    const parts = keys.split('+');
    return transportAction({
      code: parts.at(-1),
      repeat: false,
      metaKey: false,
      ctrlKey: false,
      shiftKey: parts.includes('Shift'),
      altKey: parts.includes('Alt'),
    });
  };
  assert.deepEqual(transport(KEYS.play), { type: 'toggle' });
  assert.deepEqual(transport(KEYS.prevEvent), { type: 'step', unit: 'event', dir: -1 });
  assert.deepEqual(transport(KEYS.nextEvent), { type: 'step', unit: 'event', dir: 1 });
});

test('shortcuts print in the platform\'s own spelling', async () => {
  assert.equal(formatKeys(KEYS.redo, true), '⇧⌘Z');
  assert.equal(formatKeys(KEYS.redo, false), 'Shift+Ctrl+Z');
  assert.equal(formatKeys(KEYS.nextEvent, true), '⌥→');
  assert.equal(formatKeys(KEYS.seekLine, false), 'Ctrl+↵');
  assert.equal(formatKeys(KEYS.play, true), 'Space');
});

test('the palette matches every typed word and ranks word starts first', async () => {
  const commands = ['Export script', 'New script', 'Show Script', 'Present', 'Export board PNG'].map((title) => ({ title }));
  const titles = (query) => matchCommands(commands, query).map((c) => c.title);
  assert.deepEqual(titles(''), commands.map((c) => c.title), 'an empty query lists everything in order');
  assert.deepEqual(titles('exp scr'), ['Export script']);
  assert.deepEqual(titles('pre'), ['Present']);
  assert.deepEqual(titles('port'), ['Export script', 'Export board PNG']);
  assert.deepEqual(titles('s')[0], 'Show Script', 'a word start outranks a mid-word hit');
  assert.deepEqual(titles('zzz'), []);
});

test('a typed time or line is an intent, not a search', async () => {
  assert.deepEqual(parseIntent('1:23'), { kind: 'time', t: 83 });
  assert.deepEqual(parseIntent(' 12.5 '), { kind: 'time', t: 12.5 });
  assert.deepEqual(parseIntent('L36'), { kind: 'line', line: 36 });
  assert.deepEqual(parseIntent('line 7'), { kind: 'line', line: 7 });
  assert.deepEqual(parseIntent(':120'), { kind: 'line', line: 120 });
  for (const text of ['', 'L0', 'play', '1:99', 'e4']) assert.equal(parseIntent(text), null, text);
});

test('an imported file is routed by what it is, not by where it was dropped', async () => {
  assert.equal(classifyImport('ep14.gambit', ''), 'script');
  assert.equal(classifyImport('notes.TXT', 'text/plain'), 'script');
  assert.equal(classifyImport('ep14.srt', ''), 'subtitles');
  assert.equal(classifyImport('voice.mp3', ''), 'narration');
  assert.equal(classifyImport('voice', 'audio/mp4'), 'narration');
  assert.equal(classifyImport('board.png', 'image/png'), null);
  assert.equal(classifyImport('archive', ''), null);
  const srt = '﻿1\r\n00:00:01,000 --> 00:00:04,000\r\nHello';
  assert.equal(classifyImport('subs.txt', 'text/plain', srt), 'subtitles', 'SRT content in a .txt is still subtitles');
  assert.equal(classifyImport('subs.txt', 'text/plain', '[00:01] e4'), 'script');
  assert.equal(classifyImport('ep14.gambit', '', srt), 'script', 'a .gambit file is never second-guessed');
});
