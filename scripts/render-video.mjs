#!/usr/bin/env node

import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/ego lite.app/Contents/MacOS/ego lite',
];
const CLICK_VOLUME = 0.5;
const AUDIO_RATE = 48000;
const CHUNK_FRAMES = 250;
const WORKERS = Math.max(2, availableParallelism() >> 1);

const { values: opt } = parseArgs({
  options: {
    script: { type: 'string' },
    fen: { type: 'string' },
    srt: { type: 'string' },
    audio: { type: 'string' },
    out: { type: 'string' },
    url: { type: 'string', default: 'http://localhost:5173/' },
    fps: { type: 'string', default: '30' },
    width: { type: 'string', default: '1440' },
    height: { type: 'string', default: '900' },
    scale: { type: 'string', default: '2' },
    chrome: { type: 'string', default: process.env.CHROME },
    'no-sfx': { type: 'boolean', default: false },
    until: { type: 'string' },
  },
});
for (const key of ['script', 'out']) {
  if (!opt[key]) fail(`--${key} is required`);
}
if (existsSync(opt.out)) fail(`${opt.out} already exists`);
const fps = Number(opt.fps);
const chromePath = opt.chrome ?? CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chromePath) fail('no Chromium-family browser found; pass --chrome');

function fail(message) {
  console.error(`render-video: ${message}`);
  process.exit(1);
}

function mediaDuration(file) {
  return Number(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
      .toString()
      .trim(),
  );
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, ko) => {
    ws.onopen = ok;
    ws.onerror = () => ko(new Error(`cannot open ${wsUrl}`));
  });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    if (msg.error) waiter.ko(new Error(`${waiter.method}: ${msg.error.message}`));
    else waiter.ok(msg.result);
  };
  const send = (method, params = {}) =>
    new Promise((ok, ko) => {
      const id = nextId++;
      pending.set(id, { ok, ko, method });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return { send, evaluate };
}

async function waitFor(page, expression, what, ms = 20_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await page.evaluate(expression).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function launchBrowser(profile) {
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--mute-audio',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  const until = Date.now() + 15_000;
  let endpoint;
  while (!(endpoint = await readFile(portFile, 'utf8').catch(() => '')).includes('/devtools/browser/')) {
    if (Date.now() > until) throw new Error('browser did not start');
    await new Promise((r) => setTimeout(r, 50));
  }
  const [port, path] = endpoint.split('\n');
  const origin = `ws://127.0.0.1:${port.trim()}`;
  const control = await connect(origin + path.trim());
  const openPage = async () => {
    const { targetId } = await control.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    return connect(`${origin}/devtools/page/${targetId}`);
  };
  return { proc, openPage };
}

function run(cmd, args) {
  return new Promise((ok, ko) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('exit', (code) => (code === 0 ? ok() : ko(new Error(`${cmd} exited ${code}`))));
  });
}

async function writeClickTrack(clickTimes, seconds, file) {
  const sample = execFileSync('ffmpeg', [
    '-v', 'error', '-i', join(ROOT, 'public/sounds/move.mp3'),
    '-f', 'f32le', '-ac', '1', '-ar', String(AUDIO_RATE), '-',
  ]);
  const click = new Float32Array(sample.buffer, sample.byteOffset, sample.length / 4);
  const track = new Float32Array(Math.ceil(seconds * AUDIO_RATE));
  for (const t of clickTimes) {
    const at = Math.round(t * AUDIO_RATE);
    for (let i = 0; i < click.length && at + i < track.length; i++) track[at + i] += click[i] * CLICK_VOLUME;
  }
  await writeFile(file, Buffer.from(track.buffer));
}

const work = await mkdtemp(join(tmpdir(), 'gambit-render-'));
const { proc: browser, openPage } = await launchBrowser(join(work, 'profile'));
try {
  const width = Number(opt.width);
  const height = Number(opt.height);
  const scale = Number(opt.scale);

  const drafts = {
    'gambit:draft:script': await readFile(opt.script, 'utf8'),
    'gambit:draft:subtitles': opt.srt ? await readFile(opt.srt, 'utf8') : '',
    'gambit:draft:start-fen': opt.fen ?? '',
    'gambit:draft:board-orientation': 'white',
    'gambit:draft:present-pgn': '0',
    'gambit:draft:move-sound': '0',
  };
  if (!opt.fen) delete drafts['gambit:draft:start-fen'];
  const renderUrl = new URL(opt.url);
  renderUrl.searchParams.set('render', '');
  const openRenderView = async (seedDrafts) => {
    const page = await openPage();
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    await page.send('Page.enable');
    if (seedDrafts) {
      await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(drafts)})) localStorage.setItem(k, v);`,
      });
    }
    await page.send('Page.navigate', { url: renderUrl.href });
    await waitFor(
      page,
      `!!window.gambitRender && document.readyState === 'complete' &&
       document.fonts.status === 'loaded' && [...document.images].every((i) => i.complete)`,
      'the render view',
    );
    return page;
  };

  const first = await openRenderView(true);
  const started = Date.now();
  const pages = [first, ...Array.from({ length: WORKERS - 1 }, () => openRenderView(false))];
  const appDuration = await first.evaluate('window.gambitRender.duration()');
  const full = Math.max(appDuration, opt.audio ? mediaDuration(opt.audio) : 0);
  const seconds = opt.until ? Math.min(full, Number(opt.until)) : full;
  const frames = Math.ceil(seconds * fps);
  const clip = await first.evaluate(`(() => {
    const board = document.querySelector('.board').getBoundingClientRect();
    const strip = document.querySelector('.subtitle-strip').getBoundingClientRect();
    const even = (v) => Math.round(v * ${scale} / 2) * 2 / ${scale};
    const x = even(board.left - 6), y = even(board.top);
    return { x, y, width: even(board.right + 6) - x, height: even(strip.bottom + 10) - y, scale: 1 };
  })()`);
  const scan = await first.evaluate(`(() => {
    const stage = document.querySelector('.stage');
    const changes = [], landings = [];
    let shown;
    for (let i = 0; i < ${frames}; i++) {
      if (window.gambitRender.seek(i / ${fps})) landings.push(i);
      const markup = stage.outerHTML;
      if (markup !== shown) changes.push(i);
      shown = markup;
    }
    return { changes, landings };
  })()`);
  const clickTimes = opt['no-sfx'] ? [] : scan.landings.map((i) => i / fps);
  console.error(
    `render-video: ${frames} frames (${seconds.toFixed(2)}s at ${fps}fps), ${scan.changes.length} distinct, ${clip.width * scale}x${clip.height * scale}`,
  );

  const chunks = Array.from({ length: Math.ceil(frames / CHUNK_FRAMES) }, (_, n) => {
    const from = n * CHUNK_FRAMES;
    const to = Math.min(frames, from + CHUNK_FRAMES);
    const shots = [from, ...scan.changes.filter((i) => i > from && i < to)];
    return { lane: n % WORKERS, from, to, shots, pending: shots.length };
  });
  const queue = chunks.flatMap((chunk) => chunk.shots.map((i) => ({ i, chunk })));
  const encoders = Array.from({ length: WORKERS }, () => Promise.resolve());
  let done = 0;
  const capture = async (page, i) => {
    await page.evaluate(`(async () => {
      window.gambitRender.seek(${i / fps});
      document.body.offsetHeight;
      await Promise.all([document.fonts.ready, ...[...document.images].filter((img) => !img.complete).map((img) => img.decode())]);
    })()`);
    const { data } = await page.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip });
    await writeFile(join(work, `${i}.png`), data, 'base64');
  };
  const span = (from, to) => ((to / fps).toFixed(6) - (from / fps).toFixed(6)).toFixed(6);
  const still = (i) => [`file ${i}.png`, `option framerate ${fps}`];
  const writeList = (file, lines) => writeFile(file, ['ffconcat version 1.0', ...lines].join('\n'));
  const encode = async ({ from, to, shots }) => {
    const list = join(work, `${from}.txt`);
    await writeList(list, [
      ...shots.flatMap((i, n) => [...still(i), `duration ${span(i, shots[n + 1] ?? to)}`]),
      ...still(shots.at(-1)),
    ]);
    await run('ffmpeg', [
      '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,fps=${fps}`, '-frames:v', String(to - from),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '14',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      join(work, `${from}.mov`),
    ]);
    await Promise.all(shots.map((i) => rm(join(work, `${i}.png`))));
    done += to - from;
    const rate = done / ((Date.now() - started) / 1000);
    console.error(`render-video: ${done}/${frames} frames, ${rate.toFixed(1)} fps`);
  };
  await Promise.all(
    pages.map(async (opening) => {
      const page = await opening;
      for (let shot; (shot = queue.shift()); ) {
        await capture(page, shot.i);
        if (--shot.chunk.pending > 0) continue;
        const { lane } = shot.chunk;
        encoders[lane] = encoders[lane].then(() => encode(shot.chunk));
        encoders[lane].catch(() => {});
      }
    }),
  );
  await Promise.all(encoders);
  const chunkList = join(work, 'chunks.txt');
  await writeList(chunkList, chunks.flatMap(({ from, to }) => [`file ${from}.mov`, `duration ${span(from, to)}`]));

  const inputs = ['-f', 'concat', '-i', chunkList];
  const mix = [];
  if (opt.audio) {
    inputs.push('-i', opt.audio);
    mix.push(`[${mix.length + 1}:a]aresample=${AUDIO_RATE}[a${mix.length}]`);
  }
  if (clickTimes.length) {
    const clicks = join(work, 'clicks.f32');
    await writeClickTrack(clickTimes, seconds, clicks);
    inputs.push('-f', 'f32le', '-ar', String(AUDIO_RATE), '-ac', '1', '-i', clicks);
    mix.push(`[${mix.length + 1}:a]anull[a${mix.length}]`);
  }
  const audioArgs = mix.length
    ? [
        '-filter_complex',
        `${mix.join(';')};${mix.map((_, i) => `[a${i}]`).join('')}amix=inputs=${mix.length}:normalize=0:duration=longest,aformat=channel_layouts=stereo[aout]`,
        '-map', '0:v', '-map', '[aout]', '-c:a', 'aac', '-b:a', '256k',
      ]
    : ['-map', '0:v'];
  await run('ffmpeg', ['-v', 'error', ...inputs, ...audioArgs, '-c:v', 'copy', '-t', String(frames / fps), opt.out]);
  const took = (Date.now() - started) / 1000;
  console.log(JSON.stringify({ out: resolve(opt.out), frames, seconds: frames / fps, clicks: clickTimes.length, renderSeconds: Math.round(took) }));
} finally {
  const exited = new Promise((r) => browser.once('exit', r));
  browser.kill();
  await exited;
  await rm(work, { recursive: true, force: true, maxRetries: 3 });
}
