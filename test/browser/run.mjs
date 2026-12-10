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
    near(entering.start, before, 'the first frame of the board in present mode');
    await press('Escape');
    const back = await probe(`
      hold(0);
      const start = box('.board-wrap');
      hold(1);
      return { start, end: box('.board-wrap'), present: !!document.querySelector('.app--present') };
    `);
    assert.equal(back.present, false);
    near(back.start, entering.mid, 'the first frame of the way back');
    near(back.end, before, 'the board back where it started');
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
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
  await vite.close();
  await rm(work, { recursive: true, force: true, maxRetries: 3 });
}
process.exit(failed ? 1 : 0);
