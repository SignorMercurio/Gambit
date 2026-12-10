import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

export const bareStyles = styles.replace(/\/\*[\s\S]*?\*\//g, '');

export const cssRules = (selector, source = bareStyles) =>
  source.match(
    new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*\\}`, 'g'),
  ) ?? [];

export const cssRule = (selector, anchor = '') => {
  const rule = cssRules(`\n${selector}`).find((r) => r.includes(anchor));
  assert.ok(rule, `${selector} exists`);
  return rule;
};

export const layers = () =>
  [...cssRule(':root').matchAll(/(--z-[\w-]+):\s*(\d+);/g)].map((m) => [m[1], Number(m[2])]);

export const cssNum = (source, prop) => {
  const m = source.match(new RegExp(`(?:^|[;{\\s])${prop}:\\s*(-?[\\d.]+)`));
  assert.ok(m, `${prop} is declared as a number so the geometry stays derivable`);
  return Number(m[1]);
};
export const cssLengths = (source, prop) => {
  const m = source.match(new RegExp(`(?:^|[;{\\s])${prop}:\\s*([^;]+)[;}]`));
  assert.ok(m, `${prop} is declared as a length shorthand`);
  return m[1].trim().split(/\s+/).map((v) => Number.parseFloat(v));
};
export const styleRegions = (() => {
  const src = bareStyles;
  const regions = [];
  let cursor = 0;
  for (let at = src.indexOf('\n@media'); at !== -1; at = src.indexOf('\n@media', at + 1)) {
    let depth = 0;
    for (let i = at; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) {
        if (at > cursor) regions.push({ query: null, css: src.slice(cursor, at) });
        regions.push({
          query: src.slice(at, src.indexOf('{', at)).trim(),
          css: src.slice(at, i + 1),
        });
        cursor = i + 1;
        at = i;
        break;
      }
    }
  }
  if (cursor < src.length) regions.push({ query: null, css: src.slice(cursor) });
  return regions;
})();
export const mediaRegions = styleRegions.filter((r) => r.query !== null);

export const axis = (which) => {
  const seen = new Set([320, 4000]);
  for (const m of bareStyles.matchAll(new RegExp(`(?:min|max)-${which}:\\s*(\\d+)px`, 'g'))) {
    const n = Number(m[1]);
    seen.add(n - 1);
    seen.add(n);
    seen.add(n + 1);
  }
  return [...seen].filter((n) => n >= 320);
};

const channel = (c) => {
  const n = c / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const design = await readFile(new URL('../DESIGN.md', import.meta.url), 'utf8');
const colorBlock = design.match(/^colors:\n((?: {2}.+\n)+)/m);
assert.ok(colorBlock, 'DESIGN.md frontmatter declares colors:');
export const palette = new Map(
  [...colorBlock[1].matchAll(/^ {2}([\w-]+):\s*"(#[0-9a-f]{6})"/gim)].map(([, name, hex]) => [
    name,
    hex.toLowerCase(),
  ]),
);
export const rgbOf = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(',');
