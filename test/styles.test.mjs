import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';
import { bareStyles, cssRules, cssRule, cssNum, layers, cssLengths, styleRegions, mediaRegions, axis, contrast, palette, rgbOf } from './css.mjs';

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

  const root = cssRule(':root');
  assert.match(
    cssRule('.main'),
    /grid-template-columns:\s*minmax\(0,\s*1fr\) var\(--side-panel-width\)/,
    'the stage column flexes around the artifact; the panel is the fixed track',
  );
  const panel = root.match(/--side-panel-width:\s*clamp\((\d+)px,\s*(\d+)vw,\s*(\d+)px\)/);
  assert.ok(panel, 'the panel width is a clamp this guard can evaluate');
  const [panelMin, panelVw, panelMax] = panel.slice(1).map(Number);
  const frame = cssNum(root, '--artifact-width') + 2 * cssNum(root, '--frame-pad');
  for (const w of axis('width').filter((px) => px > 1240)) {
    const side = Math.min(panelMax, Math.max(panelMin, (panelVw / 100) * w));
    assert.ok(w - side >= frame, `at ${w}px the stage column holds the ${frame}px frame beside the panel`);
  }
  assert.match(
    mediaBlock('(min-width: 1081px) and (max-height: 1018px)'),
    /--artifact-fit-width:\s*640px/,
  );
  assert.match(
    mediaBlock('(min-width: 1081px) and (max-height: 926px)'),
    /--artifact-fit-width:\s*560px/,
  );
  assert.ok(
    bareStyles.indexOf('--artifact-fit-width: 640px') < bareStyles.indexOf('--artifact-fit-width: 560px'),
    'the 640px tier is declared before the 560px tier',
  );
  assert.match(cssRule('.app--render'), /--artifact-fit-width:\s*var\(--artifact-width\)/);
  mediaRuleMatches(
    '(max-width: 860px)',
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
    /\.app--present \.controls \{[^}]*position:\s*relative/.test(r.css),
  );
  assert.ok(unfloated.length >= 2, 'the bar goes in flow on narrow and on short viewports');
  for (const region of unfloated) {
    assert.match(
      region.css,
      /\.app--present\s*\{[^}]*--present-bar-reserve:\s*0/,
      `${region.query} un-floats the bar without dropping its reserve`,
    );
    assert.match(
      region.css,
      /\.app--present \.controls \{[^}]*inset:\s*auto/,
      `${region.query} keeps the plate anchored with position: relative, so it must shed the floating bar's left: 50%`,
    );
  }
  assert.doesNotMatch(present, /--artifact-fit-width/);
});

test('each artifact tier fits the studio shell above its height floor', async () => {
  const root = cssRule(':root');
  const n = (prop) => cssNum(root, prop);
  const dockRule = cssRule('.controls');
  const [padTop, , padBottom] = cssLengths(dockRule, 'padding');
  const lanes = n('--tl-ruler') + 2 * n('--tl-lane') + n('--tl-cue-lane') + 3 * n('--tl-gap');
  const dock =
    1 + padTop + cssNum(cssRule('.play-btn, .ctrl-btn'), 'height') + cssNum(dockRule, 'row-gap') + lanes + padBottom;
  const chrome = n('--topbar-height') + 2 * n('--frame-pad') + dock;
  const tiers = [{ artifact: n('--artifact-width'), track: n('--subtitle-track-height') }];
  const floors = [];
  for (const region of mediaRegions) {
    const floor = region.query.match(/^@media \(min-width: 1081px\) and \(max-height: (\d+)px\)$/);
    if (!floor || !/--artifact-fit-width/.test(region.css)) continue;
    floors.push(Number(floor[1]));
    tiers.push({
      artifact: cssNum(region.css, '--artifact-fit-width'),
      track: cssNum(region.css, '--subtitle-track-height'),
    });
  }
  assert.equal(floors.length, 2, 'the 640px and 560px tiers are the two height steps');
  for (const [i, floor] of floors.entries()) {
    const { artifact, track } = tiers[i];
    const needed = chrome + artifact + track - n('--board-seam');
    assert.ok(
      needed <= floor + 1,
      `the ${artifact}px frame needs ${needed}px of viewport, and holds down to ${floor + 1}px`,
    );
  }
  assert.match(cssRule('.app'), /min-height:\s*100dvh/, 'a viewport shorter than the last tier scrolls the page');
  assert.doesNotMatch(cssRule('.app'), /[;{\s]height:/, 'the shell never clips the frame to the viewport');
});

test('the timeline rows and their labels read the same tokens', async () => {
  const root = cssRule(':root');
  assert.match(
    cssRule('.timeline-labels'),
    /grid-template-rows:\s*var\(--tl-ruler\) var\(--tl-lane\) var\(--tl-lane\) var\(--tl-cue-lane\)/,
  );
  assert.match(cssRule('.timeline-labels'), /row-gap:\s*var\(--tl-gap\)/);
  assert.match(cssRule('.timeline-track'), /row-gap:\s*var\(--tl-gap\)/);
  assert.match(cssRule('.timeline-ticks'), /[;{\s]height:\s*var\(--tl-ruler\)/);
  assert.match(cssRule('.timeline-pins'), /[;{\s]height:\s*calc\(2 \* var\(--tl-lane\) \+ var\(--tl-gap\)\)/);
  assert.match(cssRule('.timeline-cues'), /[;{\s]height:\s*var\(--tl-cue-lane\)/);

  const head = cssRule('.playhead-thumb');
  assert.match(head, /top:\s*0[;\s}]/, 'the playhead head hangs from the top of the ruler');
  assert.ok(cssNum(head, 'height') <= cssNum(root, '--tl-ruler'), 'the head stays inside the ruler row');
  assert.match(head, /width:\s*var\(--tl-head\)/);
  const strand = cssRule('.playhead');
  assert.match(strand, /top:\s*0[;\s}]/);
  assert.match(strand, /bottom:\s*0[;\s}]/, 'the strand crosses every lane');
});

test('a zoomed ruler keeps its cell and clips nothing it draws', async () => {
  const root = cssRule(':root');
  const view = cssRule('.timeline');
  assert.doesNotMatch(view, /overflow/, 'at fit the viewport neither scrolls nor clips');
  const zoomed = cssRule('.timeline[data-zoomed]');
  assert.match(zoomed, /overflow-x:\s*auto/);
  assert.match(zoomed, /scrollbar-width:\s*none/, 'a scrollbar would add to the ruler\'s height');
  assert.match(view, /padding-inline:\s*var\(--tl-bleed\)/);
  assert.match(view, /margin-inline:\s*calc\(-1 \* var\(--tl-bleed\)\)/, 'the bleed never shifts the track off its cell');
  assert.ok(
    cssNum(root, '--tl-bleed') >= cssNum(root, '--tl-head') / 2,
    'half the playhead head fits the side bleed',
  );
  assert.match(cssRule('.scrub-input'), /inset:\s*0 calc\(-1 \* var\(--tl-bleed\)\)/);
  for (const thumb of ['.scrub-input::-webkit-slider-thumb', '.scrub-input::-moz-range-thumb']) {
    assert.match(
      cssRule(thumb),
      /width:\s*calc\(2 \* var\(--tl-bleed\)\)/,
      'the scrub thumb travels exactly the track, so a press lands on the time under it',
    );
  }
  assert.match(
    cssRule('.timeline-track'),
    /width:\s*calc\(var\(--tl-zoom, 1\) \* 100%\)/,
    'the track is `zoom` viewports wide',
  );
});

test('a pin hit box fills its lane and never leaves it', async () => {
  const root = cssRule(':root');
  const lane = cssNum(root, '--tl-lane');
  const pin = cssNum(root, '--tl-pin');
  assert.ok(lane >= 24, 'a lane is the 24px hit floor');
  assert.ok(cssNum(root, '--tl-gap') > 0, 'the two pin lanes keep a gap between them');
  assert.match(cssRule('.marker'), /height:\s*var\(--tl-pin\)/);
  assert.equal(cssNum(cssRule(".marker[data-lane='upper']"), 'top'), (lane - pin) / 2, 'an upper pin centers in its lane');
  assert.equal(cssNum(cssRule(".marker[data-lane='lower']"), 'bottom'), (lane - pin) / 2, 'a lower pin centers in its lane');

  const pinWidth = cssNum(cssRule('.marker'), 'width');
  const [block, inline] = cssLengths(cssRule('.marker::before'), 'inset');
  assert.equal(pin - 2 * block, lane, 'the hit box is exactly the lane tall, so it meets neither the ruler nor the other lane');
  const width = pinWidth - 2 * inline;
  assert.ok(width >= 24, 'a pin hit box is at least 24px wide');
  assert.ok(width / 2 <= 13, 'a pin snaps a press from at most ~12px away');
  assert.match(
    cssRule('.marker::before'),
    /transform:\s*scaleY\(calc\(1 \/ var\(--marker-grow, 1\)\)\)/,
    'a growing pin keeps its hit box fixed',
  );
  const grow = cssNum(cssRule('.marker[data-aim], .marker:focus-visible'), '--marker-grow');
  assert.ok(pin * grow <= lane, 'an aimed pin grows inside its lane');
});

test('editor controls keep the 24px hit floor', async () => {
  const HIT_EXTENSIONS = ['.upload-btn', '.err-jump', '.t-now', '.zoom-btn'];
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
    const [zoomPadBlock] = cssLengths(cssRule('.zoom-btn::before'), 'inset');
    assert.equal(
      cssNum(cssRule('.zoom-btn', 'height'), 'height') - 2 * zoomPadBlock,
      44,
      'the zoom steppers reach the same 44px hit convention',
    );
    assert.equal(
      cssNum(cssRule('.zoom-slider', 'height'), 'height'),
      cssNum(cssRule('.zoom-btn', 'height'), 'height'),
      'the zoom slider is as tall as the steppers beside it',
    );
    assert.equal(
      cssRules(`.mute-btn[aria-pressed='true']`).length,
      1,
      'the move-sound toggle has exactly one pressed rule',
    );
    assert.match(
      cssRule(`.mute-btn[aria-pressed='true']`),
      /background:\s*var\(--accent-soft\)/,
      'an on toggle is accent-tinted, apart from the segmented selector beside it',
    );
    const dockRule = cssRule('.controls');
    const [dockPadTop] = cssLengths(dockRule, 'padding');
    const overhang = (44 - cssNum(cssRule('.play-btn, .ctrl-btn'), 'height')) / 2;
    assert.ok(
      overhang <= Math.min(dockPadTop, cssNum(dockRule, 'row-gap')),
      'a 44px transport hit box stays inside the dock and off the ruler',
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
      /\.(?:play-btn|ctrl-btn|time-readout|timeline|timeline-labels|transport-prefs|present-controls)\s*\{[^}]*grid-(?:row|column)/,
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
        if (child === 'timeline-labels' && selector.includes('.app--present')) continue;
        assert.ok(
          named.has(area),
          `${selector.trim()} lays out the console, so its map must name the ${child} cell`,
        );
      }
    }
  }
});

test('the script tools are anchored right as one group', async () => {
  assert.match(
    cssRule('.panel-tools'),
    /margin-left:\s*auto/,
    'the file actions are anchored right, so a file name appearing beside them cannot shove them',
  );
  assert.doesNotMatch(
    bareStyles,
    /\.(?:import-btn|export-btn|undo-btn)\s*\{[^}]*margin-(?:left|inline)/,
    'only the group carries the auto margin',
  );
});

test("the mind's-eye void is not a CSS fill swap", async () => {
  assert.doesNotMatch(
    bareStyles,
    /\.board--mind/,
    'mind mode must not re-grow a CSS fill swap — the void is derived from the clock',
  );
});

const declarations = (bareStyles.match(/[^{}]+\{[^{}]*\}/g) ?? []).flatMap((rule) => {
  const open = rule.indexOf('{');
  const selector = rule.slice(0, open).trim();
  return [...rule.slice(open).matchAll(/([\w-]+)\s*:\s*([^;{}]+)/g)].map(([, prop, value]) => ({
    selector,
    prop,
    value,
  }));
});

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

test('labels are typed in the case they are read in', async () => {
  assert.doesNotMatch(bareStyles, /text-transform/, 'an acronym is typed in capitals; a word is not shouted by CSS');
});

test('nothing loops: an animation answers one real event and ends', async () => {
  assert.doesNotMatch(bareStyles, /\binfinite\b/, 'a looping animation is a pulse with no state behind it');
  assert.doesNotMatch(bareStyles, /view-transition/, 'a view transition cannot be reversed mid-flight');
});

test('error prose reads in the interface face; only its line tag is code', async () => {
  assert.doesNotMatch(cssRule('.err-row'), /font-family/);
  assert.match(cssRule('.err-line'), /font-family:\s*var\(--font-mono\)/);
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
  const ramp = new Set([15, 13, 12.5, 11.5, 11, 10.5]);
  for (const rule of bareStyles.match(/[^{}]+\{[^{}]*font-size:[^{}]*\}/g) ?? []) {
    const selector = rule.slice(0, rule.indexOf('{')).trim();
    for (const [, n] of rule.matchAll(/font-size:\s*([\d.]+)px/g)) {
      const size = Number(n);
      assert.ok(ramp.has(size), `${size}px text in ${selector} is off the ramp`);
    }
  }
});

test('spacing sits on the 4px grid, and the recorded strip keeps its own measure', async () => {
  const SPACING =
    /^(?:margin|padding)(?:-[\w-]+)?$|^(?:row-|column-)?gap$|^--[\w-]+-(?:pad|inset|gap|gutter|bleed|reserve)$/;
  const recorded = (selector) => selector.split(',').every((s) => /\.subtitle-strip(?![\w-])/.test(s));
  let seen = 0;
  for (const { selector, prop, value } of declarations) {
    if (!SPACING.test(prop) || recorded(selector)) continue;
    for (const [, n] of value.matchAll(/(-?[\d.]+)px/g)) {
      seen++;
      const size = Math.abs(Number(n));
      assert.ok(
        size <= 2 || size % 4 === 0,
        `${prop}: ${value.trim()} in ${selector} is off the 4px grid; below 4px only a hairline or the 2px half step`,
      );
    }
  }
  assert.ok(seen >= 100, 'the walk finds the sheet\'s spacing declarations');
});

test('a render hides the transport and turns wall-clock transitions off', async () => {
  assert.match(cssRule('.app--render .controls'), /visibility:\s*hidden/);
  assert.match(bareStyles, /\.app--render \*[^{]*\{\s*transition:\s*none !important/);
});

test('curves are spelled once, as tokens, and every transition names one', async () => {
  const tokens = declarations.filter((d) => d.prop.startsWith('--ease-'));
  assert.deepEqual(
    tokens.map((d) => d.prop),
    ['--ease-out', '--ease-out-strong', '--ease-in', '--ease-in-out', '--ease-overshoot', '--ease-spring'],
  );
  for (const d of tokens) assert.equal(d.selector, ':root');
  for (const { selector, prop, value } of declarations) {
    if (prop.startsWith('--ease-')) continue;
    assert.doesNotMatch(value, /cubic-bezier\(|linear\(|steps\(/, `${selector} spells its own curve in ${prop}`);
    if (prop !== 'transition' && prop !== 'animation') continue;
    for (const part of value.split(',')) {
      if (part.trim() === 'none' || part.includes('none !important')) continue;
      assert.match(part, /var\(--ease-[\w-]+\)/, `${selector} leaves "${part.trim()}" on the default ease`);
      assert.match(part, /var\(--duration-[\w-]+\)/, `${selector} times "${part.trim()}" off the tokens`);
      assert.doesNotMatch(part.replace(/var\([^)]*\)/g, ''), /\b(?:ease|linear)\b/, `${selector} uses a keyword curve`);
    }
  }
});

test('overshoot and spring stay off the chrome: nothing here is a playful confirmation or a released drag', async () => {
  for (const { selector, prop, value } of declarations) {
    if (prop.startsWith('--ease-')) continue;
    assert.doesNotMatch(value, /var\(--ease-(?:overshoot|spring)\)/, `${selector} bounces`);
  }
});

test('an exit is quicker than its entrance and leaves on the ease-in', async () => {
  assert.match(cssRule('.app--present .controls', 'transition'), /opacity var\(--duration-sm\) var\(--ease-out\)/);
  assert.match(cssRule('.app--idle .controls'), /opacity var\(--duration-chrome\) var\(--ease-in\)/);
});

test('reduced motion keeps the fade and drops the travel', async () => {
  const reduced = mediaRegions.find((r) => /prefers-reduced-motion/.test(r.query)).css;
  assert.match(reduced, /\.notice \{ animation-name: notice-fade; \}/);
  assert.doesNotMatch(cssRules('@keyframes notice-fade')[0], /transform|translate|scale/);
  assert.doesNotMatch(reduced, /transition:\s*none/, 'an opacity change still fades');
});

test('the wordmark is the largest chrome text', async () => {
  const wordmark = cssNum(cssRule('.app-title'), 'font-size');
  for (const [, n] of bareStyles.matchAll(/font-size:\s*([\d.]+)px/g)) {
    assert.ok(Number(n) <= wordmark, `${n}px text outranks the ${wordmark}px wordmark`);
  }
});

test("the app's layers are ordered once, bottom to top, in the token sheet", async () => {
  const table = layers();
  assert.ok(table.length >= 5, 'the layer table is found in :root');
  for (let i = 1; i < table.length; i++) {
    assert.ok(table[i][1] > table[i - 1][1], `${table[i][0]} is declared above ${table[i - 1][0]}, so it stacks above it`);
  }
  const floor = table[0][1];
  const stacked = [...bareStyles.matchAll(/z-index:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.ok(stacked.length >= 10, 'the walk finds the sheet\'s z-index declarations');
  for (const value of stacked) {
    if (value.startsWith('var(')) {
      assert.ok(table.some(([name]) => value === `var(${name})`), `${value} is a layer the table declares`);
    } else {
      assert.ok(Number(value) < floor, `z-index ${value} reaches the app's layers; give it a name in :root`);
    }
  }
});

test('overflow is stopped with overflow-wrap, never by switching line-breaking rules off', async () => {
  assert.doesNotMatch(bareStyles, /line-break:\s*anywhere/);
  assert.doesNotMatch(bareStyles, /word-break:\s*break-all/);
});

test('keep-all is only set where break points are marked', async () => {
  const keepAll = declarations.filter((d) => d.prop === 'word-break' && d.value.trim() === 'keep-all');
  assert.deepEqual(keepAll.map((d) => d.selector), ['[data-wbr]:lang(zh)']);
});

test('the Chinese rules are scoped to :lang(zh)', async () => {
  const chinese = declarations.filter(
    (d) =>
      d.prop === 'text-spacing-trim' ||
      (d.prop === 'text-autospace' && d.value.trim() === 'normal') ||
      (d.prop === 'text-align' && d.value.trim() === 'justify'),
  );
  assert.deepEqual(new Set(chinese.map((d) => d.prop)).size, 3, 'autospace, trim and justify are all declared');
  for (const d of chinese) assert.match(d.selector, /:lang\(zh\)/, `${d.prop} only applies to Chinese`);
});

test('the editor panel folds to nothing and covers a narrow stage instead of stacking under it', async () => {
  const { PANEL_NARROW_QUERY } = await load('/src/lib/drafts.ts');
  const narrow = mediaRegions.filter((r) => r.query === `@media ${PANEL_NARROW_QUERY}`);
  assert.equal(narrow.length, 1, 'the script asks the same question the sheet does');
  const folded = cssRule('.app--folded .main');
  assert.match(folded, /grid-template-columns:\s*minmax\(0,\s*1fr\);/, 'a folded panel leaves the stage the whole row');
  assert.doesNotMatch(folded, /insp/);
  assert.doesNotMatch(cssRule('.app--present .main'), /grid-template-areas/, 'present mode is the folded layout, not a second one');
  assert.doesNotMatch(cssRules('.main', narrow[0].css).join(''), /insp/, 'a narrow window has no row for the panel');
  const drawer = cssRules('.side-col', narrow[0].css).join('');
  assert.match(drawer, /position:\s*fixed/);
  assert.match(drawer, /z-index:\s*var\(--z-panel\)/);
  assert.match(drawer, /width:\s*min\(var\(--side-panel-width\),\s*100vw - \d+px\)/, 'a strip of the stage stays in view');
});
