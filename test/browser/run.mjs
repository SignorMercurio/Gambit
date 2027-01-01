#!/usr/bin/env node

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { findChrome, launchBrowser, waitFor } from '../../scripts/chrome.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const chromePath = findChrome(process.env.CHROME);
if (!chromePath) {
  console.error('test:browser: no Chromium-family browser found; set $CHROME');
  process.exit(1);
}

const PROBE = `
  const round = (n) => Math.round(n * 10) / 10;
  const numbers = (value) => (value === 'none' ? [] : value.split(' ').map(Number.parseFloat));
  const boxOf = (el, pseudo) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    if (!pseudo) return [left, top, width, height].map(round);
    const style = getComputedStyle(el, pseudo);
    const [tx = 0, ty = 0] = numbers(style.translate);
    const [sx = 1, sy = sx] = numbers(style.scale);
    return [left + tx, top + ty, width * sx, height * sy].map(round);
  };
  const box = (selector, pseudo) => boxOf(document.querySelector(selector), pseudo);
  const running = () => document.getAnimations();
  const hold = (progress) => {
    for (const a of running()) {
      a.pause();
      a.currentTime = a.effect.getComputedTiming().endTime * progress;
    }
  };
  const settle = () => running().forEach((a) => a.finish());
  const moved = () =>
    running().flatMap((a) =>
      a.effect.getKeyframes().flatMap((frame) =>
        ['translate', 'scale', 'transform'].filter((prop) => frame[prop] !== undefined && frame[prop] !== 'none'),
      ),
    );
  const longest = () => Math.max(0, ...running().map((a) => a.effect.getComputedTiming().endTime));
`;

const KEY = {
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  p: { key: 'p', code: 'KeyP', windowsVirtualKeyCode: 80 },
  fold: { key: '\\', code: 'Backslash', windowsVirtualKeyCode: 220, modifiers: 4 },
};

const vite = await createServer({ root: ROOT, logLevel: 'silent', server: { port: 0, host: '127.0.0.1' } });
const work = await mkdtemp(join(tmpdir(), 'gambit-browser-'));
const [browser] = await Promise.all([launchBrowser(chromePath, join(work, 'profile')), vite.listen()]);
const url = vite.resolvedUrls.local[0];
const { DRAFT_KEYS } = await vite.ssrLoadModule('/src/lib/drafts.ts');

const near = (a, b, what) =>
  assert.ok(
    a.every((v, i) => Math.abs(v - b[i]) <= 1),
    `${what}: drawn at ${a.join(', ')}, expected ${b.join(', ')}`,
  );

let failed = false;
try {
  const page = await browser.openPage();
  const thrown = [];
  page.on('Runtime.exceptionThrown', ({ exceptionDetails }) =>
    thrown.push(exceptionDetails.exception?.description ?? exceptionDetails.text),
  );
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  const probe = (body) => page.evaluate(`(async () => { ${PROBE} ${body} })()`);
  const frame = () => page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const press = async (name) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...KEY[name] });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...KEY[name] });
    await frame();
  };
  const click = async (selector) => {
    const [left, top, width, height] = await probe(`return box(${JSON.stringify(selector)});`);
    const at = { x: left + width / 2, y: top + height / 2, button: 'left', clickCount: 1 };
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
    await frame();
  };
  const reduceMotion = (on) =>
    page.send('Emulation.setEmulatedMedia', {
      features: on ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [],
    });
  const check = async (name, body) => {
    await page.send('Page.navigate', { url });
    await waitFor(
      page,
      `document.readyState === 'complete' && document.fonts.status === 'loaded' && !!document.querySelector('.board')`,
      'the app',
    );
    await body();
    assert.deepEqual(thrown, [], 'the page threw');
    console.log(`PASS ${name}`);
  };

  await check('the palette grows out of the control that opened it, and back', async () => {
    const trigger = await probe(`return box('.cmd-btn');`);
    await click('.cmd-btn');
    const opened = await probe(`
      hold(0);
      const start = box('dialog.palette');
      hold(1);
      return { start, rest: box('dialog.palette'), focused: document.activeElement?.className };
    `);
    near(opened.start, trigger, 'the first frame of the palette');
    assert.ok(opened.rest[2] > trigger[2] * 2, 'the palette comes to rest at its own size');
    assert.equal(opened.focused, 'palette-input');

    await probe(`settle();`);
    await press('Escape');
    const closed = await probe(`
      const shell = document.querySelector('dialog.palette[aria-hidden="true"]');
      hold(1);
      return { open: !!document.querySelector('dialog.palette[open]:not([aria-hidden])'), end: boxOf(shell) };
    `);
    assert.equal(closed.open, false);
    near(closed.end, trigger, 'the last frame of the palette');
    await probe(`settle();`);
    await waitFor(page, `!document.querySelector('dialog.palette, .palette-veil')`, 'the palette to leave the page', 3000);
    assert.equal(await probe(`return document.activeElement?.className;`), 'cmd-btn', 'the focus goes back to the trigger');
  });

  await check('a palette closed half-way out carries on from the frame on screen', async () => {
    await click('.cmd-btn');
    const mid = await probe(`hold(0.5); return box('dialog.palette');`);
    await press('Escape');
    const taken = await probe(`
      const shell = document.querySelector('dialog.palette[aria-hidden="true"]');
      hold(0);
      return boxOf(shell);
    `);
    near(taken, mid, 'the first frame of the way back');
    await probe(`settle();`);
  });

  await check('reduced motion fades the palette and moves nothing', async () => {
    await reduceMotion(true);
    await click('.cmd-btn');
    const opening = await probe(`running().forEach((a) => a.pause()); return { moved: moved(), longest: longest(), count: running().length };`);
    assert.ok(opening.count > 0, 'the palette still fades in');
    assert.deepEqual(opening.moved, []);
    assert.ok(opening.longest <= 150, `a fade lasts ${opening.longest}ms`);
    await probe(`settle();`);
    await press('Escape');
    const closing = await probe(`running().forEach((a) => a.pause()); return { moved: moved(), longest: longest() };`);
    assert.deepEqual(closing.moved, []);
    assert.ok(closing.longest <= 150, `a fade lasts ${closing.longest}ms`);
    await reduceMotion(false);
  });

  await check('the speed pill leaves from the last speed and lands on the next', async () => {
    const from = await probe(`return box('.speed-btn[aria-pressed="true"]');`);
    await probe(`[...document.querySelectorAll('.speed-btn')].find((b) => b.getAttribute('aria-pressed') !== 'true').dataset.next = '';`);
    await click('.speed-btn[data-next]');
    const slide = await probe(`
      const pressed = '.speed-btn[aria-pressed="true"]';
      hold(0);
      const start = box(pressed, '::after');
      hold(1);
      return { start, end: box(pressed, '::after'), rest: box(pressed), next: document.querySelector(pressed).hasAttribute('data-next') };
    `);
    assert.ok(slide.next, 'the click chose the other speed');
    near(slide.start.slice(0, 2), from.slice(0, 2), 'the first frame of the pill');
    near(slide.end, slide.rest, 'the last frame of the pill');
  });

  await check('present mode carries the board, and turning back mid-way takes over', async () => {
    const before = await probe(`return box('.board-wrap');`);
    await press('p');
    const entering = await probe(`
      hold(0);
      const start = box('.board-wrap');
      hold(0.5);
      return { start, mid: box('.board-wrap'), present: !!document.querySelector('.app--present') };
    `);
    assert.ok(entering.present);
    assert.ok(await probe(`return !!document.querySelector('.app--present.app--folded');`), 'present mode is the folded layout');
    near(entering.start, before, 'the first frame of the board in present mode');
    await press('Escape');
    const back = await probe(`
      hold(0);
      const start = box('.board-wrap');
      hold(1);
      return { start, end: box('.board-wrap'), present: !!document.querySelector('.app--present') };
    `);
    assert.equal(back.present, false);
    assert.ok(await probe(`return !!document.querySelector('.app:not(.app--folded) .side-col');`), 'leaving it brings the panel back as it was');
    near(back.start, entering.mid, 'the first frame of the way back');
    near(back.end, before, 'the board back where it started');
    await probe(`settle();`);
  });

  await check('folding the editor panel carries the board, holds its button still, and survives a reload', async () => {
    const before = await probe(`return { board: box('.board-wrap'), button: box('.panel-toggle') };`);
    await press('fold');
    const folding = await probe(`
      hold(0);
      const start = box('.board-wrap');
      hold(0.5);
      const toggle = document.querySelector('.panel-toggle');
      return { start, mid: box('.board-wrap'), button: boxOf(toggle), expanded: toggle.getAttribute('aria-expanded') };
    `);
    assert.equal(folding.expanded, 'false');
    near(folding.start, before.board, 'the first frame of the board beside a folded panel');
    assert.deepEqual(folding.button, before.button, 'the fold button stays where it is');
    await press('fold');
    const back = await probe(`
      hold(0);
      const start = box('.board-wrap');
      hold(1);
      return { start, end: box('.board-wrap'), panel: !!document.querySelector('.main > .side-col') };
    `);
    assert.ok(back.panel);
    near(back.start, folding.mid, 'the first frame of the way back');
    near(back.end, before.board, 'the board back where it started');
    await probe(`settle();`);

    await press('fold');
    await probe(`settle(); window.stale = true;`);
    await page.send('Page.reload');
    await waitFor(page, `!window.stale && document.readyState === 'complete' && !!document.querySelector('.board')`, 'the app again');
    const reloaded = await probe(`
      return { panel: !!document.querySelector('.side-col'), moving: running().length, button: box('.panel-toggle') };
    `);
    assert.deepEqual(reloaded, { panel: false, moving: 0, button: before.button }, 'a folded panel is drawn folded, at once');
    await press('fold');
    await probe(`settle(); window.stale = true;`);
    await page.send('Page.reload');
    await waitFor(page, `!window.stale && document.readyState === 'complete' && !!document.querySelector('.main > .side-col')`, 'the panel again');
  });

  const write = async (text) => {
    await probe(`
      const script = document.querySelector('#script-text');
      script.focus();
      script.select();
    `);
    await page.send('Input.insertText', { text });
    await probe(`document.activeElement.blur();`);
    await frame();
  };
  const BAD = Array.from({ length: 6 }, (_, i) => `[00:0${i + 1}] zz${i}`).join('\n');

  await check('the errors band grows from where it stood, and turning back mid-way takes over', async () => {
    await write(BAD);
    const before = await probe(`return { band: box('.errors'), row: box('.err-row'), button: box('.errors-toggle') };`);
    await click('.errors-toggle');
    const opening = await probe(`
      hold(0);
      const start = { band: box('.errors'), row: box('.err-row'), button: box('.errors-toggle') };
      hold(0.5);
      const mid = box('.err-row');
      return { start, mid, rows: document.querySelectorAll('.err-row').length, focused: document.activeElement?.className };
    `);
    assert.equal(opening.rows, 6);
    assert.equal(opening.focused, 'errors-toggle');
    near(opening.start.band.slice(0, 2), before.band.slice(0, 2), 'the first frame of the band');
    near(opening.start.row, before.row, 'the first frame of the first error');
    near(opening.start.button.slice(0, 2), before.button.slice(0, 2), 'the first frame of the toggle');
    await click('.errors-toggle');
    const back = await probe(`
      hold(0);
      const start = box('.err-row');
      hold(1);
      return { start, end: { band: box('.errors'), row: box('.err-row'), button: box('.errors-toggle') } };
    `);
    near(back.start, opening.mid, 'the first frame of the way back');
    near(back.end.band, before.band, 'the band back where it started');
    near(back.end.row, before.row, 'the first error back where it started');
    near(back.end.button, before.button, 'the toggle back where it started');
    await probe(`settle();`);

    await reduceMotion(true);
    await click('.errors-toggle');
    const reduced = await probe(`running().forEach((a) => a.pause()); return { moved: moved(), longest: longest() };`);
    assert.deepEqual(reduced.moved, []);
    assert.ok(reduced.longest <= 150, `a fade lasts ${reduced.longest}ms`);
    await reduceMotion(false);
  });

  await check('the editor bar takes no width, follows the system setting, and marks the error line', async () => {
    const lines = Array.from({ length: 80 }, (_, i) => `# line ${i + 1}`);
    lines[39] = '[00:01] zz1';
    await write(lines.join('\n'));
    await waitFor(page, `!!document.querySelector('.code-editor .scrollbar-mark')`, 'the error mark');
    const read = `
      const text = document.querySelector('#script-text');
      const bar = document.querySelector('.code-editor .scrollbar');
      const thumb = bar.querySelector('.scrollbar-thumb');
      const mark = bar.querySelector('.scrollbar-mark').getBoundingClientRect();
      const rail = bar.getBoundingClientRect();
      return {
        system: document.documentElement.dataset.scrollbars,
        lost: text.offsetWidth - text.clientWidth,
        backdrop: text.previousElementSibling.clientWidth - text.clientWidth,
        shown: getComputedStyle(thumb).opacity,
        share: thumb.offsetHeight / (rail.height - 6),
        mark: (mark.top + mark.height / 2 - rail.top) / rail.height,
      };
    `;
    const hidden = () =>
      waitFor(
        page,
        `getComputedStyle(document.querySelector('.code-editor .scrollbar-thumb')).opacity === '0'`,
        'the bar to fade out',
        3000,
      );
    await hidden();
    const rest = await probe(read);
    assert.equal(rest.system, 'overlay', 'the test browser draws overlay bars');
    assert.equal(rest.lost, 0, 'the editor gives no width to a bar');
    assert.equal(rest.backdrop, 0, 'the drawn lines wrap where the text does');
    assert.ok(Math.abs(rest.mark - 39.5 / 80) < 0.02, `the mark sits at its line (${rest.mark})`);
    await probe(`document.querySelector('#script-text').scrollTop = 300;`);
    await frame();
    const moving = await probe(read);
    assert.equal(moving.shown, '1', 'the bar shows while the position changes');
    assert.ok(moving.share <= 0.4 && moving.share > 0, `the thumb is at most 40% of its track (${moving.share})`);
    await hidden();
    await probe(`document.documentElement.dataset.scrollbars = 'classic'; document.querySelector('#script-text').scrollTop = 0;`);
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal((await probe(read)).shown, '1', 'a classic bar stays shown');
  });

  await check('an error tag scrolls the editor to its line instead of cutting to it', async () => {
    const lines = Array.from({ length: 80 }, (_, i) => `# line ${i + 1}`);
    lines[39] = '[00:01] zz1';
    await write(lines.join('\n'));
    await probe(`document.querySelector('#script-text').scrollTop = 0;`);
    await click('.err-jump');
    const first = await probe(`return document.querySelector('#script-text').scrollTop;`);
    await waitFor(page, `document.querySelector('#script-text').scrollTop > 200`, 'the editor to arrive', 3000);
    await new Promise((r) => setTimeout(r, 300));
    const rest = await probe(`
      const text = document.querySelector('#script-text');
      const row = document.querySelectorAll('.code-backdrop .code-line')[39].getBoundingClientRect();
      const view = text.getBoundingClientRect();
      return {
        top: text.scrollTop,
        backdrop: text.previousElementSibling.scrollTop,
        centred: Math.abs(row.top + row.height / 2 - view.top - view.height / 2),
        focused: document.activeElement === text,
        selected: text.value.slice(text.selectionStart, text.selectionEnd),
      };
    `);
    assert.ok(first < rest.top / 2, `the first frame is near the start (${first} of ${rest.top})`);
    assert.equal(rest.backdrop, rest.top, 'the drawn lines scroll with the text');
    assert.ok(rest.centred <= 2, `the line comes to rest ${rest.centred}px from the middle`);
    assert.ok(rest.focused);
    assert.equal(rest.selected, '[00:01] zz1');
  });

  await check('a line taken out or put back moves the lines under it, and only those', async () => {
    const boxes = `[...document.querySelector('#script-text').previousElementSibling.children].map((row) => boxOf(row))`;
    const flight = () => probe(`hold(0); const start = ${boxes}; hold(1); return { start, end: ${boxes} };`);
    await write('[00:01] e4\n[00:01.5] hl e4\n[00:02] e5\n[00:03] Nf3\n[00:04] Nc6');
    await click('.panel-tools .upload-btn:not(.undo-btn)');
    await click('.undo-btn');
    await probe(`
      settle();
      const script = document.querySelector('#script-text');
      script.focus();
      script.setSelectionRange(11, 27);
      document.execCommand('delete');
      script.blur();
    `);
    await frame();
    const four = await probe(`settle(); return ${boxes};`);
    assert.equal(four.length, 4);
    await click('.undo-btn');
    const put = await flight();
    assert.equal(put.end.length, 5);
    near(put.start[0], four[0], 'the line above stays');
    near(put.start[2], four[1], 'the first frame of the line making room');
    near(put.start[4], four[3], 'the first frame of the last line');
    near(put.end[2], four[2], 'the line under the new one at rest');
    await probe(`settle();`);
    await click('.undo-btn + .undo-btn');
    const taken = await flight();
    assert.equal(taken.end.length, 4);
    near(taken.start[1], put.end[2], 'the first frame of the line under the gap');
    near(taken.end[1], four[1], 'the line under the gap closes it');
    await probe(`settle();`);
  });

  await check('a notice fades out where it stood', async () => {
    await write('[00:01] e4');
    await click('.panel-tools .upload-btn:not(.undo-btn)');
    await waitFor(page, `!!document.querySelector('.notice-undo')`, 'the notice', 3000);
    await probe(`settle();`);
    const shown = await probe(`return box('.notice');`);
    await click('.notice-undo');
    const leaving = await probe(`
      const ghost = document.querySelector('.notice[aria-hidden="true"]');
      return { live: document.querySelectorAll('.notice:not([aria-hidden])').length, ghost: ghost && boxOf(ghost), moved: moved() };
    `);
    assert.equal(leaving.live, 0);
    near(leaving.ghost, shown, 'the notice on its way out');
    assert.deepEqual(leaving.moved, []);
    await waitFor(page, `!document.querySelector('.notice')`, 'the notice to leave the page', 3000);
    assert.equal(await probe(`return document.querySelector('#script-text').value;`), '[00:01] e4');
  });

  await check('the timeline zooms from the frame on screen', async () => {
    const before = await probe(`return box('.timeline-track');`);
    await click('.zoom-btn:last-child');
    const zoomed = await probe(`hold(0); const start = box('.timeline-track'); hold(1); return { start, end: box('.timeline-track') };`);
    near(zoomed.start, before, 'the first frame of the zoomed track');
    assert.ok(zoomed.end[2] > before[2] * 1.5, 'the track comes to rest wider');
    await probe(`settle();`);
    await click('.zoom-btn');
    const back = await probe(`hold(0); const start = box('.timeline-track'); hold(1); return { start, end: box('.timeline-track') };`);
    near(back.start, zoomed.end, 'the first frame of the way back');
    near(back.end, before, 'the track back where it started');
    await probe(`settle();`);
  });

  await check('a refused save raises a notice that stays until saving works again', async () => {
    const type = async (text) => {
      await probe(`
        const script = document.querySelector('textarea');
        script.focus();
        script.setSelectionRange(script.value.length, script.value.length);
      `);
      await page.send('Input.insertText', { text });
    };
    await probe(`
      window.keptSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError'); };
    `);
    await type('\n# refused');
    await waitFor(page, `document.querySelector('.notice')?.textContent.includes('not being saved')`, 'the storage notice', 3000);
    assert.ok(await probe(`return !localStorage.getItem('${DRAFT_KEYS.script}')?.includes('# refused');`), 'the refused text is not on disk');
    await new Promise((r) => setTimeout(r, 8500));
    assert.ok(await probe(`return !!document.querySelector('.notice')?.textContent.includes('not being saved');`), 'the notice outlasts an ordinary one');
    await probe(`Storage.prototype.setItem = window.keptSetItem;`);
    await type('\n# kept');
    await waitFor(page, `!document.querySelector('.notice')`, 'the storage notice to clear', 3000);
    assert.ok(await probe(`return localStorage.getItem('${DRAFT_KEYS.script}').endsWith('# kept');`), 'the next save landed');
  });
  await check('one tooltip names what the pointer or the keyboard is on, inside the viewport', async () => {
    const moveTo = async (selector) => {
      const [left, top, width, height] = await probe(`return box(${JSON.stringify(selector)});`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: left + width / 2, y: top + height / 2 });
      await frame();
    };
    const shown = () =>
      probe(`
        const tip = document.querySelector('.tooltip:popover-open');
        const owner = document.querySelector('[aria-describedby="tooltip"]');
        return tip && { text: tip.textContent, box: boxOf(tip), owner: owner && boxOf(owner), count: document.querySelectorAll('.tooltip').length };
      `);
    await moveTo('.present-btn:not(.present-btn--quiet)');
    assert.equal(await shown(), null, 'the first tooltip waits');
    await waitFor(page, `!!document.querySelector('.tooltip:popover-open')`, 'the tooltip', 2000);
    const first = await shown();
    assert.match(first.text, /^Present \(/);
    assert.equal(first.count, 1);
    assert.ok(first.box[1] >= first.owner[1] + first.owner[3], 'it sits under its trigger, not over it');
    assert.ok(first.box[0] >= 0 && first.box[0] + first.box[2] <= 1440, 'it stays inside the viewport at the right edge');

    await moveTo('.play-btn');
    const next = await shown();
    assert.match(next?.text ?? '', /^(Play|Pause) \(/, 'a neighbour shows at once');
    assert.ok(next.box[0] >= 0, 'it stays inside the viewport at the left edge');

    await probe(`document.querySelector('.play-btn').style.cssText = 'position: fixed; bottom: 8px; left: 16px; width: 64px; z-index: 99';`);
    await moveTo('.present-btn:not(.present-btn--quiet)');
    await moveTo('.play-btn');
    const low = await shown();
    assert.ok(low.box[1] + low.box[3] <= low.owner[1], 'with no room below, it flips above');
    await probe(`document.querySelector('.play-btn').style.cssText = '';`);

    await press('Escape');
    assert.equal(await shown(), null, 'Escape puts it away');
    assert.equal(await probe(`return document.querySelectorAll('[aria-describedby="tooltip"], [data-tip-open]').length;`), 0);

    await probe(`document.querySelector('.syntax-token').focus({ focusVisible: true });`);
    await waitFor(page, `!!document.querySelector('.tooltip:popover-open')`, 'the tooltip of a focused chip', 2000);
    assert.ok(
      await probe(`return document.activeElement.getAttribute('aria-describedby') === 'tooltip' && document.querySelector('.tooltip').textContent === document.activeElement.dataset.tip;`),
      'keyboard focus shows the same tooltip, and it describes the chip',
    );
    await probe(`document.activeElement.blur();`);
    assert.equal(await shown(), null, 'it goes when the focus does');

    await probe(`
      const pins = [...document.querySelectorAll('.marker')];
      window.pin = pins[Math.floor(pins.length / 2)];
    `);
    const [left, top, width, height] = await probe(`return boxOf(window.pin);`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: left + width / 2, y: top + height / 2 });
    await waitFor(page, `!!document.querySelector('.tooltip:popover-open')`, 'the marker tooltip', 2000);
    assert.ok(
      await probe(`return document.querySelector('.marker[data-aim]') === document.querySelector('.marker[data-tip-open]');`),
      'the marker the click would seek to is the one the tooltip names',
    );

    await click('.cmd-btn');
    await probe(`settle();`);
    assert.equal(await shown(), null, 'a press puts it away');
  });

  await (async () => {
    const script = ['[00:01] e4', '[00:02] e5', '[00:03] Nf3!!', '[00:03.5] Nc6', '[00:06] Bb5'].join('\n');
    await page.send('Page.enable');
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.clear(); localStorage.setItem('${DRAFT_KEYS.script}', ${JSON.stringify(script)});`,
    });
    await page.send('Page.navigate', { url: `${url}?render` });
    await waitFor(page, `!!window.gambitRender && document.fonts.status === 'loaded'`, 'the render view');
    const halo = (time) =>
      page.evaluate(`(() => {
        window.gambitRender.seek(${time});
        const board = document.querySelector('.board');
        const rings = board.querySelector('#halo-rings');
        return {
          stops: rings ? rings.children.length : 0,
          lens: getComputedStyle(board.firstElementChild).filter,
          markup: board.outerHTML,
        };
      })()`);
    const rest = await halo(2.9);
    for (const time of [2.9, 3.15, 4.25, 6.5]) {
      const frame = await halo(time);
      assert.equal(frame.stops, 0, `no halo at ${time}s`);
      assert.equal(frame.lens, 'none', `nothing bends the board at ${time}s`);
    }
    assert.equal((await halo(2.9)).markup, rest.markup, 'a frame seen again is the same frame');
    for (const time of [3.25, 3.4, 3.7, 4.1]) {
      const frame = await halo(time);
      assert.ok(frame.stops > 0, `the halo is drawn at ${time}s`);
      assert.match(frame.lens, /halo-lens/, `the lens bends the board at ${time}s`);
      assert.equal((await halo(time)).markup, frame.markup, `${time}s is one frame however it is reached`);
    }
    assert.deepEqual(thrown, [], 'the page threw');
    console.log('PASS a brilliant move sends one halo across the board, from the clock alone');
  })();
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
  await vite.close();
  await rm(work, { recursive: true, force: true, maxRetries: 3 });
}
process.exit(failed ? 1 : 0);
