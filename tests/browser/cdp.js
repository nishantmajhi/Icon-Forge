/*
 * The plumbing both browser suites share: find a Chrome, serve a directory over
 * loopback, and drive a page over the DevTools protocol.
 *
 * Why the DevTools protocol rather than `--dump-dom`: `pica` resamples in a Web
 * Worker, and `--dump-dom` needs `--virtual-time-budget` to let asynchronous
 * work finish -- but Chrome's virtual clock advances only the renderer's own
 * task queues. A `postMessage` to the worker goes out and the reply never comes
 * back, because the worker runs on a real clock the renderer has stopped
 * waiting for. The first `pica.resize` never settled and the page still said
 * "running" with no error anywhere. So: real time, a live connection, and
 * polling. Node has had a global `WebSocket` since v22, so this costs no
 * dependency, and it brings console output and uncaught exceptions with it.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME_CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

/**
 * Serve `dir` on a free loopback port. A request for `prefix` + path is served
 * from `dir` + path, so a build made with a non-root Vite `base` is served
 * where it expects to be.
 */
export function serve(dir, prefix = '/') {
  const server = createServer((req, res) => {
    let urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (!urlPath.startsWith(prefix)) {
      res.writeHead(404).end('not found');
      return;
    }
    const rel = urlPath.slice(prefix.length) || 'index.html';
    const file = path.join(dir, rel);
    if (!path.resolve(file).startsWith(path.resolve(dir))) {
      res.writeHead(403).end('no');
      return;
    }
    try {
      if (!statSync(file).isFile()) throw new Error('not a file');
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/*
 * Chrome writes the port it chose into `DevToolsActivePort` in the profile
 * directory. It appears a beat after launch, so this waits for it.
 */
async function waitForDevToolsPort(profile, child, timeoutMs = 30000) {
  const file = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Chrome exited with ${child.exitCode} before listening`);
    try {
      const port = Number(readFileSync(file, 'utf8').split('\n')[0]);
      if (Number.isInteger(port) && port > 0) return port;
    } catch {
      /* not written yet */
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Chrome never wrote ${file}`);
}

async function waitForPageTarget(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('no debuggable page target appeared');
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const consoleLines = [];
    const pending = new Map();
    let nextId = 1;

    const send = (method, params = {}) =>
      new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { res, rej, method });
        ws.send(JSON.stringify({ id, method, params }));
      });

    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const { res, rej, method } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(`${method}: ${msg.error.message}`));
        else res(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled') {
        const args = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        consoleLines.push(`[${msg.params.type}] ${args}`);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        consoleLines.push(`[exception] ${d.text} ${d.exception?.description ?? ''}`);
      }
    });

    ws.addEventListener('open', async () => {
      try {
        await send('Runtime.enable');
        resolve({ ws, send, consoleLines });
      } catch (e) {
        reject(e);
      }
    });
    ws.addEventListener('error', () => reject(new Error('the DevTools websocket errored')));
    ws.addEventListener('close', () => {
      for (const { rej, method } of pending.values()) rej(new Error(`${method}: socket closed`));
      pending.clear();
    });
  });
}

/**
 * Launch headless Chrome at `url` and return a live session on the page.
 *
 * `evaluate` runs an expression in the page and returns its value, awaiting a
 * promise if the expression gives one. `close` kills Chrome and removes its
 * throwaway profile.
 */
export async function openPage(chrome, url) {
  const profile = mkdtempSync(path.join(tmpdir(), 'iconforge-chrome-'));
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-component-update',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      url,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stderr.on('data', () => {});

  const close = () => {
    try {
      session?.ws.close();
    } catch {
      /* already closed */
    }
    try {
      child.kill();
    } catch {
      /* already gone */
    }
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* a locked profile directory is not a failure */
    }
  };

  let session;
  try {
    const port = await waitForDevToolsPort(profile, child);
    session = await connect(await waitForPageTarget(port));
  } catch (e) {
    close();
    throw e;
  }

  const evaluate = async (expression) => {
    const result = await session.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      const d = result.exceptionDetails;
      throw new Error(d.exception?.description ?? d.text);
    }
    return result.result?.value;
  };

  return { send: session.send, evaluate, consoleLines: session.consoleLines, close };
}
