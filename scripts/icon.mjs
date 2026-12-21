#!/usr/bin/env node
// Renders the marketplace icon, media/icon.png (256 x 256, transparent corners), from its sources:
//
// - media/icon.blender.py: the 3D stack, rendered by Blender to a transparent PNG;
// - media/icon.svg: the tile it sits on; its <image href="icon-render.png"> is filled with that render;
// - headless Chrome draws the SVG at exactly the icon's size, in sRGB, with a transparent background.
//
// Usage (from the repo root): npm run icon
// Blender and Chrome are looked for where macOS installs them; set BLENDER or CHROME to use others.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIZE = 256;
const BLENDER = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SCENE = path.join(ROOT, 'media', 'icon.blender.py');
const TILE = path.join(ROOT, 'media', 'icon.svg');
const OUT = path.join(ROOT, 'media', 'icon.png');
const RENDER_HREF = 'icon-render.png';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'go-to-project-icon-'));

function renderScene() {
  const render = path.join(work, RENDER_HREF);
  const r = spawnSync(BLENDER, ['-b', '--factory-startup', '-P', SCENE, '--', render], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(render)) throw new Error(`Blender did not render ${SCENE}:\n${r.stderr || r.stdout}`);
  return render;
}

/** The tile with the render inside it: an SVG drawn as an image may not load other files. */
function tileWith(render) {
  const svg = fs.readFileSync(TILE, 'utf8');
  if (!svg.includes(`"${RENDER_HREF}"`)) throw new Error(`${TILE} has no image with href="${RENDER_HREF}"`);
  const data = `data:image/png;base64,${fs.readFileSync(render).toString('base64')}`;
  const file = path.join(work, 'icon.svg');
  fs.writeFileSync(file, svg.replace(`"${RENDER_HREF}"`, `"${data}"`));
  return file;
}

/** Draws `svg` at SIZE x SIZE through the DevTools protocol: a screenshot of exactly that box, nothing around it. */
async function screenshot(svg) {
  const page = path.join(work, 'page.html');
  fs.writeFileSync(page, `<!doctype html><style>html,body{margin:0;background:transparent}img{display:block;width:${SIZE}px;height:${SIZE}px}</style><img src="${pathToFileURL(svg).href}">`);
  const port = 9300 + Math.floor(Math.random() * 500);
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--force-color-profile=srgb', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(work, 'chrome')}`, 'about:blank'], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 100 && !targets; i++) {
      try {
        targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      } catch {
        await sleep(100);
      }
    }
    const target = targets?.find((t) => t.type === 'page');
    if (!target) throw new Error('Chrome did not open a page');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    let id = 0;
    const waiting = new Map();
    let loaded = false;
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && waiting.has(m.id)) {
        waiting.get(m.id)(m);
        waiting.delete(m.id);
      } else if (m.method === 'Page.loadEventFired') {
        loaded = true;
      }
    });
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        const n = ++id;
        waiting.set(n, resolve);
        ws.send(JSON.stringify({ id: n, method, params }));
      });
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: SIZE, height: SIZE, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await send('Page.navigate', { url: pathToFileURL(page).href });
    for (let i = 0; i < 100 && !loaded; i++) await sleep(50);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: SIZE, height: SIZE, scale: 1 } });
    ws.close();
    if (!shot.result?.data) throw new Error(`Chrome took no screenshot: ${JSON.stringify(shot.error)}`);
    return Buffer.from(shot.result.data, 'base64');
  } finally {
    // Chrome writes to its profile until it is gone; the profile folder is removed after that.
    const exited = chrome.exitCode !== null || chrome.signalCode !== null ? Promise.resolve() : once(chrome, 'exit');
    chrome.kill();
    await exited;
  }
}

try {
  fs.writeFileSync(OUT, await screenshot(tileWith(renderScene())));
  console.log(`${path.relative(ROOT, OUT)}: ${SIZE} x ${SIZE}`);
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
