// The repository's prose stays true: every link resolves, the README follows
// the command catalogue and package.json, and third-party assets travel with
// their licenses and credits.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { load } from './support.mjs';

const repo = new URL('..', import.meta.url).pathname;
const read = (path) => readFile(join(repo, path), 'utf8');
// Tracked or not yet tracked, as long as the file is on disk: a deletion that
// is not staged yet leaves the path in the index.
const markdown = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.md'], { cwd: repo, encoding: 'utf8' })
  .split('\n')
  .filter((path) => path && existsSync(join(repo, path)));

test('every relative markdown link resolves', async () => {
  for (const doc of markdown) {
    for (const [, target] of (await read(doc)).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|mailto:|#)/.test(target)) continue;
      const path = join(repo, dirname(doc), decodeURIComponent(target.split('#')[0]));
      assert.ok(existsSync(path), `${doc} links to missing ${target}`);
    }
  }
});

test('third-party assets travel with their licenses and credits', async () => {
  assert.ok(existsSync(join(repo, 'public/licenses/LICENSE-pieces.txt')));
  assert.ok(existsSync(join(repo, 'public/licenses/LICENSE-fonts.txt')));
  assert.ok(existsSync(join(repo, 'public/licenses/LICENSE-chess.js.txt')));
  assert.match(await read('README.md'), /Staunty[^]{0,40}sadsnake1/, 'README credits the Staunty pieces');
  // The footer credit, read as JSX text from the AST, never TypeScript as text.
  const app = ts.createSourceFile('App.tsx', await read('src/App.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const jsxText = [];
  const visit = (node) => {
    if (ts.isJsxText(node)) jsxText.push(node.text.trim());
    ts.forEachChild(node, visit);
  };
  visit(app);
  assert.ok(jsxText.includes('Staunty by sadsnake1'), 'the footer credits the Staunty pieces');
  assert.doesNotMatch(await read('index.html'), /fonts\.(?:googleapis|gstatic)|use\.typekit/, 'fonts are self-hosted');
});

test('the README syntax block shows every command word', async () => {
  const { COMMANDS } = await load('/src/lib/commands.ts');
  const block = (await read('README.md')).match(/## Script syntax\n+```\n([^]*?)```/)?.[1];
  assert.ok(block, 'README keeps a fenced block under "Script syntax"');
  for (const word of COMMANDS.flatMap((c) => c.words ?? [])) {
    assert.match(block, new RegExp(`(?<![\\w-])${word}(?![\\w-])`), `README's syntax block never shows "${word}"`);
  }
});

test('README and CI name the Node version package.json requires', async () => {
  const [, major, minor] = JSON.parse(await read('package.json')).engines.node.match(/^>=(\d+)\.(\d+)/);
  assert.match(await read('README.md'), new RegExp(`Node\\.js ${major}\\.${minor}\\+`));
  const matrix = (await read('.github/workflows/ci.yml')).match(/node:\s*\[([^\]]+)\]/)?.[1];
  assert.ok(matrix, 'CI declares its Node versions as an inline `node: [...]` matrix');
  const oldest = Math.min(...matrix.split(',').map((v) => Number.parseInt(v.replace(/['"\s]/g, ''), 10)));
  assert.equal(oldest, Number(major), 'CI tests the oldest supported Node major');
});
