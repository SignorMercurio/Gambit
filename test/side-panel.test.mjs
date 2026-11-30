// The side panel's markup: the script header's file actions, Setup's New
// script, and the errors band's line jumps.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load } from './support.mjs';

const { SidePanel } = await load('/src/components/SidePanel.tsx');

const noop = () => {};
// The Text view and the Setup page mount neither the insert menu nor the move
// list, so no clock or world is needed.
const render = (overrides) =>
  renderToStaticMarkup(
    createElement(SidePanel, {
      tab: 'script',
      onTab: noop,
      onInsert: noop,
      clock: null,
      scriptView: 'text',
      onScriptView: noop,
      scriptText: '[0] e4',
      onScriptText: noop,
      scriptFileName: null,
      canUndo: false,
      onUndo: noop,
      onImportScript: noop,
      onNewScript: noop,
      events: [],
      snapshots: [],
      reachedEventIndex: -1,
      errorLines: new Set(),
      playing: false,
      onSeek: noop,
      onRetime: () => null,
      onDelete: noop,
      fenText: '',
      onFenText: noop,
      orientation: 'white',
      onOrientation: noop,
      subtitleText: '',
      onSubtitleText: noop,
      subtitleFileName: null,
      onImportSubtitles: noop,
      narration: null,
      onImportNarration: noop,
      onClearNarration: noop,
      fenError: null,
      narrationError: null,
      boardExportError: null,
      scriptEditError: null,
      scriptImportError: null,
      subtitleImportError: null,
      scriptErrors: [],
      subtitleErrors: [],
      errorsExpanded: true,
      onErrorsExpanded: noop,
      ...overrides,
    }),
  );

const exportButton = (html) => html.match(/<button[^>]*aria-label="Export script file"[^>]*>/)?.[0];

test('Export is offered only when there is a script to export', async () => {
  assert.ok(exportButton(render({})), 'the script header offers Export');
  assert.doesNotMatch(exportButton(render({})), /disabled/);
  for (const scriptText of ['', '  \n\t']) {
    assert.match(exportButton(render({ scriptText })), /disabled/, JSON.stringify(scriptText));
  }
});

const newButton = (html) => html.match(/<button[^>]*aria-label="New empty script"[^>]*>/)?.[0];

test('Setup offers New until the script is already empty', async () => {
  const html = render({ tab: 'setup' });
  const button = newButton(html);
  assert.ok(button, 'the Setup page offers New');
  assert.doesNotMatch(button, /disabled/);
  // The hint names the way back.
  const hintId = button.match(/aria-describedby="([^"]+)"/)?.[1];
  assert.match(html, new RegExp(`id="${hintId}"[^>]*>[^<]*Undo`));
  assert.match(newButton(render({ tab: 'setup', scriptText: '' })), /disabled/);
});

test('line-addressed error rows jump to their line; the rest stay text', async () => {
  const html = render({
    fenError: 'Bad FEN',
    scriptErrors: [{ line: 36, error: 'Invalid move: Qh9' }],
    subtitleErrors: [{ line: 12, error: 'Missing blank line before subtitle cue' }],
  });
  assert.match(html, /<button[^>]*aria-label="Go to script line 36"[^>]*>L36<\/button>/);
  assert.match(html, /<button[^>]*aria-label="Go to subtitle line 12"[^>]*>S12<\/button>/);
  assert.match(html, /<span class="err-line">FEN<\/span><span id="fen-error">Bad FEN<\/span>/);
  assert.match(html, /role="status"/);
});
