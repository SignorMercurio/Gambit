import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { bareStyles, cssRule, contrast } from './css.mjs';
import { load } from './support.mjs';

const { THEME_KEY, THEMES, parseTheme, themeAttribute } = await load('/src/lib/theme.ts');

test('an unknown stored theme follows the system', async () => {
  assert.deepEqual([...THEMES], ['system', 'light', 'dark']);
  for (const theme of THEMES) assert.equal(parseTheme(theme), theme);
  for (const raw of [null, undefined, '', 'sepia']) assert.equal(parseTheme(raw), 'system');
});

test('a render is pinned to the dark scheme, whatever the machine prefers', async () => {
  assert.equal(themeAttribute('system', false), null);
  assert.equal(themeAttribute('light', false), 'light');
  assert.equal(themeAttribute('dark', false), 'dark');
  for (const theme of THEMES) assert.equal(themeAttribute(theme, true), 'dark');
});

test('the first paint already wears the stored theme', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const inline = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(inline, 'index.html sets the theme before the app module loads');
  assert.ok(html.indexOf('<script>') < html.indexOf('type="module"'));
  assert.ok(inline.includes(`'${THEME_KEY}'`), 'the pre-paint script reads the key the app writes');
  assert.match(inline, /has\('render'\)\s*\?\s*'dark'/, 'the pre-paint script pins a render the way the app does');
  assert.match(inline, /dataset\.theme/);
  assert.match(html, /<meta name="color-scheme" content="light dark"/);
});

test('one token sheet serves both schemes', async () => {
  const root = cssRule(':root');
  assert.match(root, /color-scheme:\s*light dark/, 'with no stored choice the sheet follows the system');
  assert.match(cssRule(":root[data-theme='light']"), /color-scheme:\s*light;/);
  assert.match(cssRule(":root[data-theme='dark']"), /color-scheme:\s*dark;/);
  assert.doesNotMatch(bareStyles, /prefers-color-scheme/, 'schemes switch through color-scheme, never a second token block');
  const themed = [...root.matchAll(/(--[\w-]+):\s*light-dark\(/g)].map((m) => m[1]);
  assert.ok(themed.length >= 15, 'the surface, ink, and accent tokens all carry a light and a dark value');
});

test('text holds its contrast on the panel in both schemes', async () => {
  const root = cssRule(':root');
  const pair = (token) => {
    const m = root.match(new RegExp(`${token}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`, 'i'));
    assert.ok(m, `${token} is a light-dark pair of palette hexes`);
    return m.slice(1);
  };
  const panel = pair('--panel');
  const well = pair('--well');
  for (const [i, scheme] of ['light', 'dark'].entries()) {
    for (const ink of ['--text', '--text-muted', '--text-faint', '--accent', '--error-line', '--syn-mark', '--syn-arrow', '--syn-flow']) {
      const ratio = contrast(pair(ink)[i], panel[i]);
      assert.ok(ratio >= 4.5, `${ink} on the ${scheme} panel is ${ratio.toFixed(2)}:1`);
    }
    assert.ok(contrast(pair('--text')[i], well[i]) >= 7, `a subtitle cue reads on the ${scheme} stage`);
    assert.ok(
      contrast(pair('--accent-ink')[i], pair('--accent')[i]) >= 4.5,
      `the primary button label reads in the ${scheme} scheme`,
    );
    assert.ok(
      contrast(pair('--clip-text')[i], pair('--clip')[i]) >= 4.5,
      `a subtitle clip label reads in the ${scheme} scheme`,
    );
  }
});
