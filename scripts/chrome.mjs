import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/ego lite.app/Contents/MacOS/ego lite',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

export const findChrome = (explicit) => explicit ?? CHROME_CANDIDATES.find((p) => existsSync(p));

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, ko) => {
    ws.onopen = ok;
    ws.onerror = () => ko(new Error(`cannot open ${wsUrl}`));
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id === undefined) return listeners.get(msg.method)?.(msg.params);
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
  const on = (method, handler) => listeners.set(method, handler);
  return { send, evaluate, on };
}

export async function waitFor(page, expression, what, ms = 20_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await page.evaluate(expression).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

export async function launchBrowser(chromePath, profile) {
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
  const close = async () => {
    const exited = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await exited;
  };
  return { openPage, close };
}
