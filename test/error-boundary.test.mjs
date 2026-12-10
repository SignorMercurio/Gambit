import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load } from './support.mjs';

const { ErrorBoundary } = await load('/src/components/ErrorBoundary.tsx');
const { DRAFT_KEYS } = await load('/src/lib/drafts.ts');

test('a healthy tree renders straight through the boundary', async () => {
  const html = renderToStaticMarkup(createElement(ErrorBoundary, null, createElement('span', null, 'board')));
  assert.equal(html, '<span>board</span>');
});

test('a render error leaves a way to reload instead of a blank page', async () => {
  assert.deepEqual(ErrorBoundary.getDerivedStateFromError(new Error('boom')), { failed: true });
  const boundary = new ErrorBoundary({ children: createElement('span', null, 'board') });
  boundary.state = { failed: true };
  const html = renderToStaticMarkup(boundary.render());
  assert.match(html, /role="alert"/);
  assert.match(html, />Reload</);
  assert.doesNotMatch(html, /board/, 'the tree that threw is not drawn again');
  assert.doesNotMatch(html, /Export script/, 'with no stored script there is nothing to export');
});

test('a stored script can be taken out of a browser that keeps failing', async (t) => {
  globalThis.window = { localStorage: { getItem: (key) => (key === DRAFT_KEYS.script ? '[1] e4' : null) } };
  t.after(() => delete globalThis.window);
  const boundary = new ErrorBoundary({ children: null });
  boundary.state = { failed: true };
  assert.match(renderToStaticMarkup(boundary.render()), />Export script</);
});
