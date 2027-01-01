import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';
import { layers } from './css.mjs';

const root = new URL('../src/', import.meta.url);
const files = (await readdir(root, { recursive: true })).filter((f) => /\.tsx?$/.test(f)).sort();

const parse = (file, text, kind) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
const sources = new Map();
for (const file of files) {
  sources.set(file, parse(file, await readFile(new URL(file, root), 'utf8'), file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
}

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
  assert.deepEqual(usersOf('useClockTime'), ['components/BoardColumn.tsx']);
});

test('tests load modules or walk the AST, never read TypeScript as text', async () => {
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
  const OWNERS = { 'components/SidePanel.tsx': ['SetupPage', 'collectErrorRows'] };
  for (const file of files.filter((f) => f.endsWith('.tsx'))) {
    const source = sources.get(file);
    const visit = (node, owner) => {
      if (ts.isFunctionDeclaration(node) && node.name) owner = node.name.text;
      if ((ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && /\bFEN\b/.test(node.text)) {
        assert.ok(OWNERS[file]?.includes(owner), `${file} says "${node.text.trim()}" in ${owner ?? 'module scope'}; FEN copy lives in SidePanel's SetupPage or its error rows, never the board, transport, header, or Present`);
      }
      ts.forEachChild(node, (child) => visit(child, owner));
    };
    visit(source, undefined);
  }
});

test('every scripted animation is gated by the motion level', async () => {
  let animating = 0;
  for (const [path, source] of sources) {
    const calls = new Set();
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (ts.isPropertyAccessExpression(callee)) calls.add(`.${callee.name.text}`);
        if (ts.isIdentifier(callee)) calls.add(callee.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    assert.ok(!calls.has('.startViewTransition'), `${path}: a view transition cannot be reversed mid-flight`);
    if (!calls.has('.animate')) continue;
    animating++;
    assert.ok(calls.has('motionLevel'), `${path} animates, so it must ask whether motion is allowed`);
  }
  assert.ok(animating >= 3, 'the walk finds the files that animate');
});

test('a script stacks an element on a named layer, or below them all', () => {
  const table = new Map(layers().map(([name, level]) => [`var(${name})`, level]));
  const floor = Math.min(...table.values());
  const named = new Set();
  for (const [path, source] of sources) {
    const visit = (node) => {
      if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'zIndex') {
        const value = node.initializer;
        if (ts.isStringLiteralLike(value)) {
          assert.ok(table.has(value.text), `${path} stacks at ${value.text}; name a layer from the :root table`);
          named.add(value.text);
        } else if (ts.isNumericLiteral(value)) {
          assert.ok(Number(value.text) < floor, `${path} stacks at ${value.text}, among the app's layers`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.ok(named.size >= 2, 'the walk finds the scripted layers');
});

test('the whole app renders inside the error boundary', () => {
  let guarded = false;
  const visit = (node, inside) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'ErrorBoundary') inside = true;
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === 'App') guarded = inside;
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(sources.get('main.tsx'), false);
  assert.ok(guarded, 'main.tsx mounts <App /> under <ErrorBoundary>, so a render error is not a blank page');
});

test('a hint is a data-tip the one tooltip shows, never a native title', () => {
  let tips = 0;
  for (const [path, source] of sources) {
    const visit = (node) => {
      if (ts.isJsxAttribute(node)) {
        const name = node.name.getText(source);
        assert.notEqual(name, 'title', `${path} sets a native title, which keyboard focus and touch never show`);
        if (name === 'data-tip') tips++;
      }
      if (ts.isObjectLiteralExpression(node)) {
        const keys = node.properties.map((prop) => prop.name?.getText(source).replace(/['"]/g, ''));
        if (keys.includes('aria-label')) {
          assert.ok(!keys.includes('title'), `${path} spreads a native title onto an element`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.ok(tips >= 10, 'the walk finds the hints');
  assert.deepEqual(usersOf('installTooltips'), ['main.tsx'], 'the tooltip is installed once, for the whole page');
});
