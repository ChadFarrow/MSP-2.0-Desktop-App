#!/usr/bin/env node
// The screenshots a review-gate UI job hands to reviewer-ui and reviewer-ux
// (vibe-kit skills/review-gate/SKILL.md, step 3). The reviewers open no
// browser, so these files ARE what they see. docs/claude/browser-testing.md
// ("Review gate screenshots") gives the whole recipe: the dev server, this
// script, cleanup.
//
//   node tools/review-screens.mjs --url http://127.0.0.1:5123 \
//     --out <job>/round-<N>/screens \
//     'editor|/|Album editor: the new field under Album Info' \
//     ['charts|/charts|...' ...] [--setup <file.js>] [--target '<css>'] \
//     [--light] [--full] [--welcome]
//
// Each page is `name|path|what changed` (the third part is required: the
// reviewers read it in notes.md). For each page it saves
//   <name>-phone.png    390 x 844, deviceScaleFactor 3, CDP
//                       Emulation.setDeviceMetricsOverride with mobile: true
//                       (never --window-size: global.md says why)
//   <name>-desktop.png  1280 x 800, mobile: false
// and with --light also <name>-phone-light.png and <name>-desktop-light.png
// (the app is dark unless localStorage `msp-theme` is 'light').
//
// --setup <file.js> is a script body that runs in the page after each load,
// before the shot, with `await` allowed: import a feed, open a modal, expand a
// section (the handles are in docs/claude/browser-testing.md). Throw in it when
// a handle is missing, and the run fails. For two states, run the script twice
// with other page names into the same --out: notes.md is appended. `--target`
// scrolls the first match into view before each shot and measures every match.
// --full shoots the whole page height instead of the viewport.
//
// The first-visit welcome modal (src/components/modals/WelcomeModal.tsx) would
// cover every shot of a fresh profile, so each load marks it seen
// (localStorage `msp2-welcome-seen`). --welcome clears the flag instead, for a
// shot of the first visit itself.
//
// notes.md gets, per page and width: the URL, what changed, scrollWidth
// against clientWidth, the --target sizes, every visible control smaller than
// 24 x 24 CSS px (WCAG 2.5.8; a link inside a sentence is exempt, so the list
// is for the reviewer to judge, not a verdict), and the page's console errors.
//
// Safety: `npm run dev` proxies /api to production. This script fails every
// request to /api that is not GET, HEAD or OPTIONS (CDP Fetch), so a setup
// script cannot save, host, submit to Podcast Index or podping. It names each
// one it stopped in notes.md. Nostr publishing goes over WebSockets, which this
// does not see: never sign in to a signer in a setup script.
//
// Chrome: headless, --mute-audio, --disable-features=MacAppCodeSignClone, its
// own profile at $TMPDIR/chrome-$CLAUDE_CODE_SESSION_ID-review, quit with
// Browser.close, and the profile deleted on exit (global.md "Stop what you
// start"). CHROME=<path> picks another binary.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const flag = (name) => {
  const i = argv.indexOf(name);
  if (i >= 0) argv.splice(i, 1);
  return i >= 0;
};
const base = (opt('--url') ?? '').replace(/\/$/, '');
const out = opt('--out');
const setupFile = opt('--setup');
const target = opt('--target');
const light = flag('--light');
const full = flag('--full');
const welcome = flag('--welcome');
const pages = argv.map((a) => {
  const [name, path, ...why] = a.split('|');
  return { name, path, why: why.join('|').trim() };
});

const usage = 'usage: node tools/review-screens.mjs --url <http://127.0.0.1:51xx> --out <job>/round-<N>/screens '
  + "'name|/path|what changed' [...] [--setup <file.js>] [--target '<css>'] [--light] [--full] [--welcome]";
if (!base || !out || !pages.length) { console.error(usage); process.exit(2); }
for (const p of pages) {
  if (!/^[a-z0-9-]+$/.test(p.name ?? '') || !p.path?.startsWith('/') || !p.why) {
    console.error(`Bad page "${p.name}|${p.path}|${p.why}": the name is a-z, 0-9 and -, the path starts with /, and "what changed" is required.`);
    process.exit(2);
  }
}
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base)) {
  console.error(`--url must be the local dev server (http://127.0.0.1:<port>), not ${base}.`);
  process.exit(2);
}
const setup = setupFile ? readFileSync(setupFile, 'utf8') : null;

const WIDTHS = [
  { label: 'phone', width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
  { label: 'desktop', width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
];
const THEMES = light ? ['dark', 'light'] : ['dark'];

const CHROME = process.env.CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync));
if (!CHROME || !existsSync(CHROME)) { console.error('No Chrome found: set CHROME=<path>.'); process.exit(2); }
const session = process.env.CLAUDE_CODE_SESSION_ID || `pid${process.pid}`;
const profile = join(process.env.TMPDIR || tmpdir(), `chrome-${session}-review`);
if (existsSync(profile)) { console.error(`${profile} exists: another run is open, or a run left it. Delete it first.`); process.exit(2); }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', '--mute-audio', '--disable-features=MacAppCodeSignClone',
  `--user-data-dir=${profile}`, '--remote-debugging-port=0',
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank',
], { stdio: 'ignore' });
const exited = new Promise((r) => chrome.once('exit', r));

let ws;
let nextId = 1;
const pending = new Map();
const listeners = [];
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject, method });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const on = (method, fn) => listeners.push({ method, fn });

async function connect() {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await wait(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`)); else p.resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) if (l.method === msg.method) l.fn(msg.params, msg.sessionId);
    }
  };
}

async function cleanup() {
  try { if (ws?.readyState === WebSocket.OPEN) await Promise.race([send('Browser.close'), wait(3000)]); } catch { /* closing */ }
  await Promise.race([exited, wait(5000)]);
  if (chrome.exitCode === null && chrome.signalCode === null) { chrome.kill('SIGTERM'); await Promise.race([exited, wait(3000)]); }
  rmSync(profile, { recursive: true, force: true });
}

// Every visible control under 24 x 24, the overflow, and the --target sizes.
const MEASURE = `(() => {
  const de = document.documentElement;
  const vis = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect();
    return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0 && r.height > 0; };
  const text = (el) => (el.getAttribute('aria-label') || el.title || el.textContent || el.value || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40);
  const small = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], summary')]
    .filter(vis).map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width < 24 || r.height < 24)
    .map(({ el, r }) => \`\${el.tagName.toLowerCase()} "\${text(el)}" \${Math.round(r.width)}x\${Math.round(r.height)}\`);
  const sel = ${JSON.stringify(target ?? null)};
  const targets = sel ? [...document.querySelectorAll(sel)].map((el) => { const r = el.getBoundingClientRect();
    return \`\${Math.round(r.width)}x\${Math.round(r.height)} at \${Math.round(r.left)},\${Math.round(r.top + scrollY)}\`; }) : [];
  return { scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, height: de.scrollHeight, small, targets };
})()`;

async function shoot(page, width, theme, sessionId, notes) {
  const errors = [];
  const blocked = [];
  const off1 = (p, s) => { if (s === sessionId && p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200)); };
  const off2 = (p, s) => { if (s === sessionId) errors.push(`exception: ${(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).split('\n')[0].slice(0, 200)}`); };
  listeners.push({ method: 'Runtime.consoleAPICalled', fn: off1 }, { method: 'Runtime.exceptionThrown', fn: off2 });
  page.blocked = blocked;
  const url = `${base}${page.path}`;
  await send('Emulation.setDeviceMetricsOverride', { width: width.width, height: width.height, deviceScaleFactor: width.deviceScaleFactor, mobile: width.mobile }, sessionId);
  await send('Emulation.setTouchEmulationEnabled', { enabled: width.mobile }, sessionId);
  // The theme and the welcome flag live in localStorage; set them on the origin,
  // then load the page. This first load of `/` has already marked the welcome
  // modal seen, so --welcome removes the flag again.
  await send('Page.navigate', { url: `${base}/` }, sessionId);
  await wait(800);
  const welcomeFlag = welcome ? "localStorage.removeItem('msp2-welcome-seen')" : "localStorage.setItem('msp2-welcome-seen', 'true')";
  await send('Runtime.evaluate', { expression: `localStorage.setItem('msp-theme', ${JSON.stringify(theme)}); ${welcomeFlag}` }, sessionId);
  const onLoad = { method: 'Page.loadEventFired', fn: null };
  const loaded = new Promise((r) => { onLoad.fn = (_, s) => s === sessionId && r(); listeners.push(onLoad); });
  await send('Page.navigate', { url }, sessionId);
  await Promise.race([loaded, wait(15000)]);
  listeners.splice(listeners.indexOf(onLoad), 1);
  await wait(1200);
  if (setup) {
    const res = await send('Runtime.evaluate', { expression: `(async () => {\n${setup}\n})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (res.exceptionDetails) throw new Error(`--setup failed on ${page.name} (${width.label}): ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    await wait(800);
  }
  if (target) await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(target)})?.scrollIntoView({ block: 'center' })` }, sessionId);
  await wait(300);
  const m = (await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true }, sessionId)).result.value;
  const shot = { format: 'png' };
  if (full) Object.assign(shot, { captureBeyondViewport: true, clip: { x: 0, y: 0, width: width.width, height: m.height, scale: 1 } });
  const png = await send('Page.captureScreenshot', shot, sessionId);
  const file = `${page.name}-${width.label}${theme === 'light' ? '-light' : ''}.png`;
  writeFileSync(join(out, file), Buffer.from(png.data, 'base64'));
  listeners.splice(listeners.findIndex((l) => l.fn === off1), 1);
  listeners.splice(listeners.findIndex((l) => l.fn === off2), 1);
  notes.push(
    `### ${file}`, '',
    `- URL: ${url} (${width.width} x ${width.height}, ${width.mobile ? 'mobile: true' : 'mobile: false'}, theme ${theme}${full ? ', full page' : ''})`,
    `- scrollWidth ${m.scrollWidth} against clientWidth ${m.clientWidth}: ${m.scrollWidth > m.clientWidth ? 'OVERFLOW' : 'no sideways scroll'}`,
    ...(target ? [`- \`${target}\`: ${m.targets.length ? m.targets.join('; ') : 'no match'}`] : []),
    `- Controls under 24 x 24 px (${m.small.length}): ${m.small.length ? m.small.slice(0, 15).join('; ') + (m.small.length > 15 ? '; ...' : '') : 'none'}`,
    `- Console errors (${errors.length}): ${errors.length ? errors.slice(0, 5).join(' | ') : 'none'}`,
    ...(blocked.length ? [`- Stopped writes to /api: ${blocked.join(', ')}`] : []),
    '',
  );
  console.log(`saved ${file}`);
}

let code = 0;
try {
  mkdirSync(out, { recursive: true });
  await connect();
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  // confirm() and alert() would stop the page: accept them.
  on('Page.javascriptDialogOpening', (_, s) => { if (s === sessionId) send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {}); });
  // /api proxies to production: let reads through, fail every write.
  let current = null;
  await send('Fetch.enable', { patterns: [{ urlPattern: `${base}/api/*`, requestStage: 'Request' }] }, sessionId);
  on('Fetch.requestPaused', (p, s) => {
    if (s !== sessionId) return;
    if (['GET', 'HEAD', 'OPTIONS'].includes(p.request.method)) send('Fetch.continueRequest', { requestId: p.requestId }, sessionId).catch(() => {});
    else {
      current?.blocked?.push(`${p.request.method} ${new URL(p.request.url).pathname}`);
      send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, sessionId).catch(() => {});
    }
  });
  // A second run into the same folder (another --setup) appends to notes.md.
  const notesPath = join(out, 'notes.md');
  const notes = existsSync(notesPath) ? [readFileSync(notesPath, 'utf8').trimEnd(), '']
    : ['# Review gate screenshots', '', `Dev server ${base}. Signed out, fresh profile. Writes to /api are blocked.`, ''];
  notes.push(welcome ? 'The welcome flag is cleared before each load (--welcome): these shots are a first visit.' : 'The welcome modal is marked seen before each load.', '');
  for (const page of pages) {
    notes.push(`## ${page.name}: ${page.path}`, '', `What changed: ${page.why}`, ...(setupFile ? [`Setup: ${setupFile}`] : []), '');
    current = page;
    for (const theme of THEMES) for (const width of WIDTHS) await shoot(page, width, theme, sessionId, notes);
  }
  writeFileSync(notesPath, notes.join('\n'));
  console.log(`wrote ${notesPath}`);
} catch (e) {
  console.error(e.message);
  code = 1;
} finally {
  await cleanup();
}
process.exit(code);
