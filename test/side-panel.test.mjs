import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load } from './support.mjs';

const { SidePanel } = await load('/src/components/SidePanel.tsx');

const noop = () => {};
const render = (overrides) =>
  renderToStaticMarkup(
    createElement(SidePanel, {
      tab: 'script',
      onTab: noop,
      scriptText: '[0] e4',
      onScriptText: noop,
      scriptFileName: null,
      canUndo: false,
      onUndo: noop,
      onImportScript: noop,
      onNewScript: noop,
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
      lineKinds: new Map(),
      activeLine: 0,
      activeSubtitleLine: 0,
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

test('New sits with the script tools, never in Setup, until the script is already empty', async () => {
  const button = newButton(render({}));
  assert.ok(button, 'the script tools offer New');
  assert.doesNotMatch(button, /disabled/);
  assert.match(newButton(render({ scriptText: '' })), /disabled/);
  assert.equal(newButton(render({ tab: 'setup' })), undefined, 'Setup holds the stage settings only');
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

const codeLines = (html) => [...html.matchAll(/<div class="code-line"([^>]*)>([\s\S]*?)<\/div>/g)];

test('the script backdrop numbers every line and marks the one the clock has reached', async () => {
  const html = render({
    scriptText: '# intro\n[0] e4\n  # aside\n[1] hl e4',
    lineKinds: new Map([[2, 'move'], [4, 'highlight']]),
    activeLine: 2,
  });
  const lines = codeLines(html);
  assert.deepEqual(lines.map(([, attrs]) => attrs.match(/data-no="(\d+)"/)?.[1]), ['1', '2', '3', '4']);
  assert.deepEqual(lines.map(([, attrs]) => attrs.match(/data-kind="(\w+)"/)?.[1]), ['comment', 'move', 'comment', 'highlight']);
  assert.deepEqual(lines.map(([, attrs]) => /data-active/.test(attrs)), [false, true, false, false]);
  assert.equal(
    lines.map(([, , body]) => body.replace(/<[^>]*>/g, '')).join('\n'),
    '# intro\n[0] e4\n  # aside\n[1] hl e4',
    'the backdrop spells the script exactly, so it can sit under the textarea',
  );
});

test('the subtitle editor is the same numbered editor, marking the cue on screen', async () => {
  const subtitleText = '1\n00:00:01,000 --> 00:00:02,000\nfirst\nsecond\n\n2\nnot a time\nthird';
  const html = render({
    tab: 'setup',
    subtitleText,
    subtitleErrors: [{ line: 6, error: 'Invalid SRT timestamp' }],
    activeSubtitleLine: 1,
  });
  const lines = codeLines(html);
  assert.deepEqual(lines.map(([, attrs]) => attrs.match(/data-no="(\d+)"/)?.[1]), ['1', '2', '3', '4', '5', '6', '7', '8']);
  assert.deepEqual(
    lines.map(([, attrs]) => attrs.match(/data-kind="(\w+)"/)?.[1]),
    ['index', 'time', undefined, undefined, undefined, 'err', undefined, undefined],
  );
  assert.deepEqual(
    lines.map(([, attrs]) => /data-active/.test(attrs)),
    [true, true, true, true, false, false, false, false],
    'the whole cue block reads as active, up to its blank line',
  );
  assert.equal(
    lines.map(([, , body]) => body.replace(/<[^>]*>/g, '').replaceAll('&gt;', '>')).join('\n'),
    subtitleText,
  );
  assert.equal(
    (html.match(/<textarea/g) ?? []).length,
    (html.match(/class="code-textarea"/g) ?? []).length,
    'every textarea in the panel is the shared editor',
  );
  assert.equal(
    (render({}).match(/<textarea/g) ?? []).length,
    (render({}).match(/class="code-textarea"/g) ?? []).length,
  );
});

test('an error line marks the part that is wrong: the timestamp, the event, or the whole line', async () => {
  const scriptText = '[0:01] Qh9\n[0:2x] e4\n[0:03]\ne4\n// aside';
  const lines = codeLines(
    render({ scriptText, lineKinds: new Map([1, 2, 3, 4, 5].map((no) => [no, 'err'])) }),
  );
  const bad = lines.map(([, , body]) =>
    [...body.matchAll(/<span class="([^"]*)code-bad">([^<]*)<\/span>/g)].map(([, cls, text]) => [cls.trim(), text]),
  );
  assert.deepEqual(bad, [
    [['code-body', ' Qh9']],
    [['code-time', '[0:2x]']],
    [['code-time', '[0:03]']],
    [['code-body', 'e4']],
    [['code-body', '// aside']],
  ]);
});
