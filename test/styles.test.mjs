import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bareStyles, cssRules, cssRule, cssNum, cssLengths, styleRegions, mediaRegions, axis, contrast, palette, rgbOf } from './css.mjs';

test('the recording frame is an authored size, never viewport-derived', async () => {
  assert.match(bareStyles, /--artifact-fit-width:\s*var\(--artifact-width\)/);
  assert.match(bareStyles, /@media \(max-width:\s*1240px\)/);
  const fitValues = [
    ...bareStyles.matchAll(/--artifact-(?:fit-)?width:\s*([^;]+);/g),
  ].map((m) => m[1].trim());
  assert.ok(fitValues.length >= 3, 'the artifact size is declared for the base and the 560px band');
  for (const value of fitValues) {
    assert.match(
      value,
      /^(var\(--artifact-width\)|\d+px)$/,
      'the recording frame is an authored size, never derived from the viewport',
    );
  }
});

test('breakpoint blocks keep the artifact on its authored track', async () => {
  const mediaBlock = (query) => {
    const found = mediaRegions.filter((r) => r.query === `@media ${query}`);
    assert.equal(found.length, 1, `exactly one @media ${query} block`);
    return found[0].css;
  };
  const mediaRuleMatches = (query, selector, declaration, message) => {
    const rules = cssRules(selector, mediaBlock(query));
    assert.ok(rules.some((rule) => declaration.test(rule)), message);
  };

  assert.match(
    mediaBlock('(min-width: 1241px) and (max-width: 1380px)'),
    /grid-template-columns:\s*var\(--artifact-fit-width\) minmax\(0,\s*1fr\)/,
    'the intermediate two-column band flexes the panel, never the artifact',
  );
  assert.match(
    mediaBlock('(min-width: 1081px) and (max-height: 999px)'),
    /--artifact-fit-width:\s*640px/,
  );
  assert.match(
    mediaBlock('(min-width: 1081px) and (max-height: 887px)'),
    /--artifact-fit-width:\s*560px/,
  );
  assert.ok(
    bareStyles.indexOf('--artifact-fit-width: 640px') < bareStyles.indexOf('--artifact-fit-width: 560px'),
    'the 640px tier is declared before the 560px tier',
  );
  assert.match(cssRule('.app--render'), /--artifact-fit-width:\s*var\(--artifact-width\)/);
  mediaRuleMatches(
    '(max-width: 760px)',
    '.app--present .controls',
    /display:\s*grid/,
    'present mode restores the mobile transport grid after its desktop flex override',
  );
  mediaRuleMatches(
    '(max-width: 760px)',
    '.app--present-pgn .main',
    /grid-template-columns:\s*minmax\(0,\s*var\(--artifact-fit-width\)\)/,
    'the phone PGN stacks instead of crushing the recording artifact beside a fixed panel',
  );
});

test('the subtitle track fits its cue in every media tier', async () => {
  const FEATURE = /\((min|max)-(width|height):\s*(\d+)px\)/g;
  const conditions = (query) => {
    const parsed = [...query.matchAll(FEATURE)].map((m) => ({
      bound: m[1],
      axis: m[2],
      px: Number(m[3]),
    }));
    const modelled = query.replace(FEATURE, '').replace(/@media|and|\s/g, '');
    return modelled === '' ? parsed : null;
  };
  const matches = (conds, w, h) =>
    conds.every(({ bound, axis, px }) => {
      const v = axis === 'width' ? w : h;
      return bound === 'min' ? v >= px : v <= px;
    });
  const widths = axis('width');
  const heights = axis('height');
  assert.ok(
    widths.length * heights.length > 100,
    'the breakpoint sample covers both ladders on both sides of every step',
  );

  {
    const READS =
      /(--subtitle-track-height|--subtitle-cue-size)\s*:|\.subtitle-strip[^{}]*\{[^}]*(padding[\w-]*|border-block|line-height)\s*:/;
    const tiers = [];
    for (const region of styleRegions) {
      if (!READS.test(region.css)) continue;
      const conds = region.query === null ? [] : conditions(region.query);
      assert.ok(
        conds,
        `${region.query} moves a number the subtitle fit reads, so this guard has to be able to place it`,
      );
      tiers.push({ conds, css: region.css, decls: new Map() });
    }
    assert.ok(tiers.length >= 5, 'the subtitle ladders are found across the sheet');

    const SELECTORS = [':root', '.subtitle-strip', '.subtitle-strip p'];
    const DECL = /(?:^|[;{])\s*([\w-]+)\s*:\s*([^;}]+)/g;
    for (const tier of tiers) {
      for (const selector of SELECTORS) {
        const entries = [];
        for (const rule of cssRules(selector, tier.css)) {
          for (const [, prop, value] of rule.slice(rule.indexOf('{')).matchAll(DECL)) {
            entries.push([prop, value.trim()]);
          }
        }
        tier.decls.set(selector, entries);
      }
    }

    const px = (v) => Number.parseFloat(v);
    const resolve = (w, h, selector, prop) => {
      let value = null;
      for (const tier of tiers) {
        if (!matches(tier.conds, w, h)) continue;
        for (const [p, v] of tier.decls.get(selector)) if (p === prop) value = v;
      }
      return value;
    };

    const blockPadding = (w, h) => {
      let top = null;
      let bottom = null;
      for (const tier of tiers) {
        if (!matches(tier.conds, w, h)) continue;
        for (const [prop, value] of tier.decls.get('.subtitle-strip')) {
          const parts = value.split(/\s+/).map(px);
          if (prop === 'padding') [top, bottom] = [parts[0], parts[2] ?? parts[0]];
          else if (prop === 'padding-block') [top, bottom] = [parts[0], parts[1] ?? parts[0]];
          else if (prop === 'padding-top') top = parts[0];
          else if (prop === 'padding-bottom') bottom = parts[0];
        }
      }
      assert.ok(
        top !== null && bottom !== null,
        `the subtitle strip declares its block padding (unresolved at ${w}x${h})`,
      );
      return [top, bottom];
    };

    for (const w of widths) {
      for (const h of heights) {
        const track = px(resolve(w, h, ':root', '--subtitle-track-height'));
        const cue = px(resolve(w, h, ':root', '--subtitle-cue-size'));
        const lh = px(resolve(w, h, '.subtitle-strip p', 'line-height'));
        const [padTop, padBottom] = blockPadding(w, h);
        const border = px(resolve(w, h, '.subtitle-strip', 'border-block')) * 2;
        const needed = cue * lh + padTop + padBottom + border;
        assert.ok(
          needed <= track,
          `at ${w}x${h} a one-line ${cue}px cue needs ${needed.toFixed(2)}px and the track declares ${track}px`,
        );
      }
    }

    const roots = cssRules(':root');
    const pairs = roots
      .filter((r) => /--subtitle-(track-height|cue-size)/.test(r))
      .map((r) => ({
        track: cssNum(r, '--subtitle-track-height'),
        cue: cssNum(r, '--subtitle-cue-size'),
      }));
    assert.ok(pairs.length >= 4, 'every subtitle tier declares its pair');

    const base = pairs[0];
    const artifact = cssNum(cssRule(':root'), '--artifact-width');
    const seam = cssNum(cssRule(':root'), '--board-seam');
    const frame = artifact + base.track - seam;
    assert.ok(
      base.cue / frame >= 0.03,
      `the cue holds a caption-scale share of the ${frame}px frame`,
    );

    const shortDesktop = roots.find((r) => /--artifact-fit-width:\s*560px/.test(r));
    assert.ok(shortDesktop, 'the 560px band declares its own artifact size');
    assert.ok(
      cssNum(shortDesktop, '--subtitle-cue-size') < base.cue,
      'the 560px frame scales its cue down with the artifact',
    );
    const bandAt = mediaRegions.findIndex((r) => /--artifact-fit-width:\s*560px/.test(r.css));
    assert.notEqual(bandAt, -1, 'the 560px band is a top-level media block');
    const bandConds = conditions(mediaRegions[bandAt].query);
    assert.ok(bandConds, 'the 560px band states itself in width/height terms');
    const COUPLED = /--(artifact-fit-width|subtitle-cue-size|subtitle-track-height)\s*:/;
    for (const [i, region] of mediaRegions.entries()) {
      if (i <= bandAt || !COUPLED.test(region.css)) continue;
      const conds = conditions(region.query);
      assert.ok(
        conds,
        `${region.query} redeclares the coupled tokens after the 560px band, so this guard has to be able to place it`,
      );
      const overlap = widths.some((w) =>
        heights.some((h) => matches(bandConds, w, h) && matches(conds, w, h)),
      );
      assert.ok(
        !overlap,
        `${region.query} is declared after the 560px band and can co-apply with it, so it would override the band's artifact/cue pair`,
      );
    }
  }
});

test('present mode centers the artifact above its floating bar', async () => {
  const present = cssRule('.app--present');
  assert.match(present, /min-height:\s*100dvh/, 'present fills the viewport it centers in');
  assert.match(
    present,
    /justify-content:\s*safe center/,
    'centering degrades to top-aligned rather than pushing the board out of reach',
  );
  assert.match(
    present,
    /padding-bottom:\s*var\(--present-bar-reserve\)/,
    'the floating transport keeps a reserved footprint',
  );
  const unfloated = mediaRegions.filter((r) =>
    /\.app--present \.controls \{[^}]*position:\s*static/.test(r.css),
  );
  assert.ok(unfloated.length >= 2, 'the bar goes in flow on narrow and on short viewports');
  for (const region of unfloated) {
    assert.match(
      region.css,
      /\.app--present\s*\{[^}]*--present-bar-reserve:\s*0/,
      `${region.query} un-floats the bar without dropping its reserve`,
    );
  }
  assert.doesNotMatch(present, /--artifact-fit-width/);
});

test('the scrub thumb sits on the rail', async () => {
  {
    const root = cssRule(':root');
    const pinRow = cssNum(root, '--tl-pin-row');
    const rail = cssNum(root, '--tl-rail');
    const gap = cssNum(root, '--tl-row-gap');
    const padTop = cssNum(root, '--tl-pad-top');
    const thumb = cssRule('.playhead-thumb');
    const thumbSize = cssNum(thumb, 'height');
    const railCenter = padTop + pinRow + gap + rail / 2;

    const top = thumb.match(/top:\s*calc\(([\s\S]*?)\);/);
    assert.ok(top, 'the scrub thumb derives its offset instead of hardcoding it');
    for (const name of ['tl-crown', 'tl-pad-top', 'tl-pin-row', 'tl-row-gap', 'tl-rail']) {
      assert.ok(
        top[1].includes(`var(--${name})`),
        `the thumb offset accounts for --${name}`,
      );
    }
    assert.match(
      cssRule('.timeline-track'),
      /grid-template-rows:\s*var\(--tl-pin-row\) var\(--tl-rail\)/,
      'the ruler rows and the thumb offset read the same tokens',
    );

    assert.match(cssRule(".marker[data-lane='lower']"), /bottom:\s*0[;\s}]/);
    const markerBottom = padTop + pinRow;
    const [, , insetBottom] = cssLengths(cssRule(".marker[data-lane='lower']::before"), 'inset');
    assert.ok(
      markerBottom - insetBottom <= railCenter - thumbSize / 2,
      'a pin hit target never covers the scrub thumb it sits above',
    );
    assert.match(
      cssRule('.playhead'),
      /top:\s*calc\(-1 \* var\(--tl-crown\)\)/,
      'the playhead strand and the thumb share one crown',
    );
  }
});

test('a zoomed ruler keeps its cell and clips nothing it draws', async () => {
  const root = cssRule(':root');
  assert.doesNotMatch(cssRule('.timeline'), /overflow/, 'at fit the viewport neither scrolls nor clips');
  const zoomed = cssRule('.timeline[data-zoomed]');
  assert.match(zoomed, /overflow-x:\s*auto/);
  assert.match(zoomed, /scrollbar-width:\s*none/, 'a scrollbar would add to the ruler\'s height');
  assert.match(zoomed, /padding:\s*var\(--tl-bleed-top\) 8px 2px;/);
  assert.match(zoomed, /margin:\s*calc\(-1 \* var\(--tl-bleed-top\)\) -8px -2px;/);
  const bleedTop = cssNum(zoomed, '--tl-bleed-top');
  const [hitRise] = cssLengths(cssRule(".marker[data-lane='upper']::before"), 'inset');
  assert.ok(bleedTop >= cssNum(root, '--tl-crown'), 'the crown stays inside the scrollport');
  assert.ok(
    bleedTop >= -hitRise - cssNum(root, '--tl-pad-top'),
    'the upper lane keeps its whole hit box',
  );
  assert.ok(8 >= cssNum(cssRule('.playhead-thumb'), 'width') / 2, 'half the thumb fits the side bleed');
  assert.match(
    cssRule('.timeline-track'),
    /width:\s*calc\(var\(--tl-zoom, 1\) \* 100%\)/,
    'the track is `zoom` viewports wide',
  );
});

test('pin lanes split the pin row and their hit boxes never meet', async () => {
  const root = cssRule(':root');
  const pinRow = cssNum(root, '--tl-pin-row');
  const lane = cssNum(root, '--tl-lane');
  assert.ok(pinRow - 2 * lane > 0, 'the two pin lanes keep a gap between them');
  assert.match(cssRule('.marker'), /height:\s*var\(--tl-lane\)/, 'a pin fills its lane');
  assert.match(cssRule(".marker[data-lane='upper']"), /top:\s*0[;\s}]/);

  const pinWidth = cssNum(cssRule('.marker'), 'width');
  const [upTop, upSide, upBottom] = cssLengths(cssRule(".marker[data-lane='upper']::before"), 'inset');
  const [lowTop, lowSide] = cssLengths(cssRule(".marker[data-lane='lower']::before"), 'inset');
  assert.ok(
    lane - upBottom <= pinRow - lane + lowTop,
    'an upper-lane hit box never reaches into the lower lane',
  );
  for (const side of [upSide, lowSide]) {
    const width = pinWidth - 2 * side;
    assert.ok(width >= 24, 'a pin hit box is at least 24px wide');
    assert.ok(width / 2 <= 13, 'a pin snaps a press from at most ~12px away');
  }
  assert.ok(lane - upTop - upBottom >= 24, 'the upper-lane hit box clears the 24px floor');
  assert.match(
    cssRule('.marker::before'),
    /transform:\s*scaleY\(calc\(1 \/ var\(--marker-grow, 1\)\)\)/,
    'a growing pin keeps its hit box fixed',
  );
});

const VARIATION_INSET = '#31384c';
const ink = (rule) => {
  const token = rule.match(/[;{\s]color:\s*var\((--[\w-]+)\)/)?.[1];
  const hex = bareStyles.match(new RegExp(`${token}:\\s*(#[a-fA-F0-9]{6})`))?.[1];
  assert.ok(hex, 'a label ink resolves to a palette color');
  return hex;
};

test('time chips keep their contrast on the variation inset', async () => {
  assert.doesNotMatch(
    bareStyles,
    /\.pgn-time-edit\s*\{[^}]*opacity:/,
    'the time chip earns its quiet from its token and size, never a contrast-eating fade',
  );
  const ratio = contrast(ink(cssRule('.pgn-var .pgn-time-edit')), VARIATION_INSET);
  assert.ok(ratio >= 4.5, `a chip inside a variation holds 4.5:1 (${ratio.toFixed(2)}:1)`);
});

test('a resting time chip keeps its box, and only its fill changes', async () => {
  assert.match(cssRule('.pgn-time-edit'), /background:\s*transparent/, 'the chip rests as text');
  const stateRules = bareStyles.match(
    /[^{}]*(?:\.pgn-time-edit:(?:hover|focus-visible)|\)\s*>\s*\.pgn-time-edit)[^{]*\{[^}]*\}/g,
  );
  assert.ok(stateRules?.length >= 2, 'the chip has hover and focus-visible pill rules');
  for (const rule of stateRules) {
    const props = [...rule.slice(rule.indexOf('{')).matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
    assert.ok(
      props.every((p) => p === 'background' || p === 'color'),
      `a chip state repaints, never resizes (found ${props.join(', ')})`,
    );
  }
});

test('an event token never breaks apart, and its row wraps instead', async () => {
  const tok = cssRule('.pgn-tok');
  assert.match(tok, /display:\s*inline-flex/, 'a token is one inline-flex group');
  assert.doesNotMatch(tok, /flex-wrap:\s*wrap/, 'nothing wraps inside a token');
  assert.match(cssRule('.pgn-label'), /white-space:\s*nowrap/, 'a label truncates, never wraps');
  for (const row of ['.pgn-cell', '.pgn-marks']) {
    assert.match(cssRule(row), /flex-wrap:\s*wrap/, `${row} wraps between tokens`);
  }
});

test('mark labels hold body contrast below the move ink', async () => {
  for (const sel of ['.pgn-seek', '.pgn-seek.past']) {
    const ratio = contrast(ink(cssRule(sel)), VARIATION_INSET);
    assert.ok(ratio >= 4.5, `${sel} label holds 4.5:1 on the variation inset (${ratio.toFixed(2)}:1)`);
  }
  assert.ok(cssNum(cssRule('.pgn-seek'), 'font-size') < cssNum(cssRule('.pgn-mv'), 'font-size'));
});

test('editor controls keep the 24px hit floor', async () => {
  const HIT_EXTENSIONS = ['.pgn-mv', '.pgn-ret', '.pgn-seek', '.pgn-time-edit', '.pgn-x', '.upload-btn', '.err-jump', '.t-now'];
  for (const sel of HIT_EXTENSIONS) {
    const rule = bareStyles.match(
      new RegExp(`\\${sel}::before[^{]*\\{[^}]*\\}`),
    );
    assert.ok(rule, `${sel} keeps a hit-area extension to the 24px floor`);
    const inset = cssLengths(rule[0], 'inset');
    assert.ok(
      inset.every((v) => v <= 0) && inset.some((v) => v < 0),
      `${sel}'s hit extension grows its target outward (found inset: ${inset.join(' ')})`,
    );
  }
  {
    const x = cssRule('.pgn-x', 'width');
    const [pad] = cssLengths(cssRule('.pgn-x::before'), 'inset');
    for (const axis of ['width', 'height']) {
      assert.ok(
        cssNum(x, axis) - 2 * pad >= 24,
        `the row × clears the 24px floor on ${axis}`,
      );
    }
  }
  {
    const [padBlock] = cssLengths(cssRule('.pgn-seek::before'), 'inset');
    assert.ok(
      cssNum(cssRule('.pgn-seek'), 'height') - 2 * padBlock >= 24,
      'a mark seek target clears the 24px floor',
    );
  }
  {
    const [padBlock] = cssLengths(cssRule('.upload-btn::before'), 'inset');
    assert.ok(
      cssNum(cssRule('.upload-btn', 'height'), 'height') - 2 * padBlock >= 24,
      'the header file actions clear the 24px floor',
    );
  }
  {
    const row = cssRule('.err-row');
    const line = cssNum(row, 'font-size') * cssNum(row, 'line-height');
    const [rowPadBlock] = cssLengths(row, 'padding');
    const [padBlock] = cssLengths(cssRule('.err-jump::before'), 'inset');
    const target = line - 2 * padBlock;
    assert.ok(target >= 24, `the error-row jump tag clears the 24px floor (${target}px)`);
    assert.ok(
      target <= line + 2 * rowPadBlock,
      'the error-row jump tag stops at the row pitch, so neighbouring tags never overlap',
    );
  }
  {
    const mute = cssRule('.mute-btn', 'height');
    const [padBlock, padInline] = cssLengths(cssRule('.mute-btn::before'), 'inset');
    assert.ok(
      padBlock < 0 && padInline <= 0,
      `the move-sound toggle's hit extension grows its target outward (found inset: ${padBlock} ${padInline})`,
    );
    assert.equal(
      cssNum(mute, 'height') - 2 * padBlock,
      44,
      'the move-sound toggle reaches the transport\'s 44px hit convention',
    );
    assert.equal(
      cssRules(`.mute-btn[aria-pressed='true']`).length,
      1,
      'the move-sound toggle has exactly one pressed rule',
    );
    assert.match(
      bareStyles,
      /\.speed-btn\[aria-pressed='true'\],[^{]*\.mute-btn\[aria-pressed='true'\]\s*\{[^}]*background:\s*var\(--tonal-white-12\)/,
      'it shares the segmented pressed treatment rather than declaring its own fill',
    );
    assert.doesNotMatch(
      bareStyles,
      /\.speed-group\s*\{[^}]*grid-(?:row|column|area)/,
      'no tier places the rate selector itself; the transport-prefs wrapper carries both',
    );
    const consoleCells = new Map(
      [...bareStyles.matchAll(/\.controls > \.([\w-]+)\s*\{\s*grid-area:\s*([\w-]+);\s*\}/g)]
        .map(([, child, area]) => [child, area]),
    );
    assert.equal(consoleCells.get('transport-prefs'), 'prefs', 'the prefs wrapper names its console cell');
    assert.doesNotMatch(
      bareStyles,
      /\.(?:play-btn|ctrl-btn|time-readout|timeline|transport-prefs|present-controls)\s*\{[^}]*grid-(?:row|column)/,
      'console children are placed only by their named cell',
    );
    const consoleMaps = [...bareStyles.matchAll(/([^{}]*\.controls)\s*\{([^}]*)\}/g)]
      .filter(([, , body]) => /grid-template-(?:columns|areas)/.test(body));
    assert.ok(consoleMaps.length >= 4, 'every tier that lays out the console is found');
    for (const [, selector, body] of consoleMaps) {
      const map = body.match(/grid-template-areas:\s*([^;]+);/);
      assert.ok(map, `${selector.trim()} lays out the console, so it must redraw the area map`);
      const named = new Set(map[1].match(/[\w-]+/g));
      for (const [child, area] of consoleCells) {
        if (child === 'present-controls' && !selector.includes('.app--present')) continue;
        assert.ok(
          named.has(area),
          `${selector.trim()} lays out the console, so its map must name the ${child} cell`,
        );
      }
    }
  }
});

test('Undo grows into reserved space', async () => {
  assert.match(
    bareStyles,
    /\.panel-title-row \.import-btn\s*\{[^}]*margin-left:\s*auto/,
    'Import stays pinned right so a transient Undo cannot shove the row',
  );
  assert.doesNotMatch(
    bareStyles,
    /\.panel-title-row \.(?:export-btn|undo-btn|subtitle-file)\s*\{[^}]*margin-(?:left|inline)/,
    'only Import carries the auto margin that pins the file actions right',
  );
  for (const region of mediaRegions) {
    if (!/\.panel-title-row > \.subtitle-actions\s*\{[^}]*display:\s*grid/.test(region.css)) continue;
    for (const control of ['view-toggle', 'undo-btn', 'import-btn', 'export-btn']) {
      assert.match(
        region.css,
        new RegExp(`\\.panel-title-row \\.${control}\\s*\\{[^}]*grid-area:`),
        `${region.query} places .${control} in a fixed header cell`,
      );
    }
  }
});

test("the mind's-eye void is not a CSS fill swap", async () => {
  assert.doesNotMatch(
    bareStyles,
    /\.board--mind/,
    'mind mode must not re-grow a CSS fill swap — the void is derived from the clock',
  );
});

const declarations = [...bareStyles.matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)].map(([, prop, value]) => ({
  prop,
  value,
}));

test('every stylesheet hex is a palette color', async () => {
  const known = new Set(palette.values());
  for (const [hex] of bareStyles.matchAll(/#[0-9a-f]{3,8}\b/gi)) {
    assert.ok(known.has(hex.toLowerCase()), `${hex} is not in DESIGN.md's palette; new hues go through the palette`);
  }
});

test('every rgba literal decomposes to a palette color or a sanctioned ink', async () => {
  const paletteRgb = new Set([...palette.values()].map(rgbOf));
  const shadowProps = /^(?:box-shadow|filter|--shadow-[\w-]+)$/;
  for (const { prop, value } of declarations) {
    for (const [, r, g, b] of value.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/g)) {
      const rgb = `${r},${g},${b}`;
      if (paletteRgb.has(rgb)) continue;
      if (rgb === '255,255,255') {
        assert.match(prop, /^--tonal-white-\d+$/, `raw white in ${prop}: use a --tonal-white-* stop`);
      } else if (rgb === '0,0,0' || rgb === '20,30,60') {
        assert.match(prop, shadowProps, `shadow ink rgb(${rgb}) outside a shadow, in ${prop}`);
      } else {
        assert.fail(`rgb(${rgb}) in ${prop} is not a palette color`);
      }
    }
  }
});

test('the tonal ladder is the only white, and no chrome is pure black', async () => {
  assert.doesNotMatch(bareStyles, /#(?:fff|ffffff|000|000000)\b/i, 'Stagewell Black is the floor, Sodium Chalk the ceiling');
});

test('radii cap at 16px', async () => {
  for (const { prop, value } of declarations) {
    if (!/radius/.test(prop) || prop === '--radius-pill') continue;
    for (const [, n] of value.matchAll(/(-?[\d.]+)px/g)) {
      assert.ok(Number(n) <= 16, `${prop}: ${value.trim()} exceeds rounded.xl`);
    }
  }
});

test('backdrop blur stays at the 8px ceiling', async () => {
  for (const { prop, value } of declarations) {
    if (prop !== 'backdrop-filter') continue;
    for (const [, n] of value.matchAll(/blur\(([\d.]+)px\)/g)) {
      assert.ok(Number(n) <= 8, `backdrop-filter: ${value.trim()} is decorative glass`);
    }
  }
});

test('no gradient text', async () => {
  assert.doesNotMatch(bareStyles, /background-clip:\s*text/);
});

test('fonts block rather than swap, and load from this origin', async () => {
  const faces = cssRules('@font-face');
  assert.ok(faces.length > 0);
  for (const face of faces) {
    assert.match(face, /font-display:\s*block/, 'a swap would reflow mid-recording');
    for (const [, src] of face.matchAll(/url\(([^)]+)\)/g)) {
      assert.match(src, /^['"]?\//, `${src} must be served from this origin`);
    }
  }
});

test('transitions animate paint, never layout', async () => {
  const paint = new Set(['transform', 'opacity', 'box-shadow', 'color', 'background', 'border-color', 'none']);
  for (const { prop, value } of declarations) {
    if (prop !== 'transition' && prop !== 'transition-property') continue;
    for (const part of value.split(',')) {
      const animated = part.trim().split(/\s+/)[0];
      assert.ok(paint.has(animated), `transition on ${animated}: animate transform/opacity, not layout`);
    }
  }
});

test('text sizes stay on the type ramp', async () => {
  const ramp = new Set([23, 13, 12.5, 11, 11.5, 10.5, 15]);
  const glyphRules = { 12: '.pgn-x', 14: '.insert-plus' };
  for (const rule of bareStyles.match(/[^{}]+\{[^{}]*font-size:[^{}]*\}/g) ?? []) {
    const selector = rule.slice(0, rule.indexOf('{')).trim();
    for (const [, n] of rule.matchAll(/font-size:\s*([\d.]+)px/g)) {
      const size = Number(n);
      if (ramp.has(size)) continue;
      assert.equal(selector, glyphRules[size], `${size}px text in ${selector} is off the ramp`);
    }
  }
});

test('a render hides the transport and turns wall-clock transitions off', async () => {
  assert.match(cssRule('.app--render .controls'), /visibility:\s*hidden/);
  assert.match(bareStyles, /\.app--render \*[^{]*\{\s*transition:\s*none !important/);
});

test('easing never overshoots: no bounce, no spring', async () => {
  const curve = /cubic-bezier\(\s*[-\d.]+\s*,\s*([-\d.]+)\s*,\s*[-\d.]+\s*,\s*([-\d.]+)\s*\)/g;
  for (const [fn, y1, y2] of bareStyles.matchAll(curve)) {
    for (const y of [y1, y2]) assert.ok(Number(y) >= 0 && Number(y) <= 1, `${fn} overshoots its target`);
  }
  assert.doesNotMatch(bareStyles, /[\s:,]linear\(/, 'a linear() easing is how CSS spells a spring');
});

test('the display size is set once, on the wordmark', async () => {
  const display = bareStyles.match(/[^{}]+\{[^{}]*font-size:\s*23px[^{}]*\}/g) ?? [];
  assert.equal(display.length, 1, 'a larger label uses a larger Headline, not a second Display');
  assert.equal(display[0].slice(0, display[0].indexOf('{')).trim(), '.app-title');
});
