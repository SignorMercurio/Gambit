// Module boundaries, read from the TypeScript AST rather than source text:
// which module may import what, and how.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const root = new URL('../src/', import.meta.url);
const files = (await readdir(root, { recursive: true })).filter((f) => /\.tsx?$/.test(f)).sort();

// Each module parsed once; every test below walks these trees.
const parse = (file, text, kind) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
const sources = new Map();
for (const file of files) {
  sources.set(file, parse(file, await readFile(new URL(file, root), 'utf8'), file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
}

// Every import a module makes: its specifier, whether it is a dynamic
// `import()`, and the names it binds.
const imports = new Map();
for (const [file, source] of sources) {
  const found = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings;
      found.push({
        from: node.moduleSpecifier.text,
        dynamic: false,
        names: bindings && ts.isNamedImports(bindings) ? bindings.elements.map((e) => e.name.text) : [],
      });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      found.push({ from: node.arguments[0].text, dynamic: true, names: [] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  imports.set(file, found);
}
const importersOf = (specifier) => files.filter((f) => imports.get(f).some((i) => i.from === specifier));
const usersOf = (name) => files.filter((f) => imports.get(f).some((i) => i.names.includes(name)));

test('chess.ts is the only chess.js adapter', () => {
  assert.deepEqual(importersOf('chess.js'), ['lib/chess.ts']);
});

test('the PNG exporter loads on demand, off the playback bundle', () => {
  assert.deepEqual(importersOf('html-to-image'), ['lib/boardExport.ts']);
  assert.ok(imports.get('lib/boardExport.ts').filter((i) => i.from === 'html-to-image').every((i) => i.dynamic));
});

test('lib never reaches into components', () => {
  for (const file of files.filter((f) => f.startsWith('lib/'))) {
    for (const { from } of imports.get(file)) assert.doesNotMatch(from, /components/, `${file} imports ${from}`);
  }
});

test('only the board column follows the clock every frame', () => {
  // Everything else subscribes to a derived value (`useClockValue`) or reads
  // `clock.get()` at call time, so playback re-renders one subtree per tick.
  assert.deepEqual(usersOf('useClockTime'), ['components/BoardColumn.tsx']);
});

test('tests load modules or walk the AST, never read TypeScript as text', async () => {
  // A test that names a .ts/.tsx file anywhere but `load()` (test/support.mjs)
  // is reading it from disk, so it must hand the text to the TypeScript
  // parser. `src/styles.css` is the one source-text surface (test/css.mjs).
  const dir = new URL('./', import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.mjs'))) {
    const source = parse(file, await readFile(new URL(file, dir), 'utf8'), ts.ScriptKind.JS);
    let parses = false;
    const named = [];
    const visit = (node) => {
      if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === 'typescript') parses = true;
      if (ts.isStringLiteralLike(node) && /\.tsx?$/.test(node.text)) {
        const call = node.parent;
        const loaded = ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'load';
        if (!loaded) named.push(node.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    assert.ok(parses || named.length === 0, `test/${file} reads ${named.join(', ')} as text; load() it or parse it with typescript`);
  }
});

test('FEN is surfaced only in Setup and the errors band', async () => {
  // FEN is internal board metadata: no component puts it on the board, the
  // transport, the header, or Present. A component that writes FEN copy is one
  // of the two side-panel functions that own it. The `fen` command's own hints
  // and errors live in lib and reach the UI through the catalogue.
  const OWNERS = { 'components/SidePanel.tsx': ['SetupPage', 'ErrorsBand'] };
  for (const file of files.filter((f) => f.endsWith('.tsx'))) {
    const source = sources.get(file);
    const visit = (node, owner) => {
      if (ts.isFunctionDeclaration(node) && node.name) owner = node.name.text;
      if ((ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && /\bFEN\b/.test(node.text)) {
        assert.ok(OWNERS[file]?.includes(owner), `${file} says "${node.text.trim()}" in ${owner ?? 'module scope'}; FEN copy lives in SidePanel's SetupPage or ErrorsBand, never the board, transport, header, or Present`);
      }
      ts.forEachChild(node, (child) => visit(child, owner));
    };
    visit(source, undefined);
  }
});
