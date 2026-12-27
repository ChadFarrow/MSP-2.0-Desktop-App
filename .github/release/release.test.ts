import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// draft.sh and publish.sh against a fake `gh` that keeps the releases in a JSON file.
// What only GitHub can show: its permissions, the concurrency group, a real draft.
interface Asset { id: number; name: string; state: string; size: number; content: string }
interface Release { id: number; tag_name: string; draft: boolean; prerelease: boolean; body: string; assets: Asset[]; latest?: string; sha?: string }

const FAKE_GH = `#!/usr/bin/env node
const fs = require('fs'), { execFileSync } = require('child_process');
const file = process.env.FAKE_GH, all = JSON.parse(fs.readFileSync(file)), a = process.argv.slice(2);
const save = () => fs.writeFileSync(file, JSON.stringify(all));
const opt = n => { const i = a.indexOf(n); return i < 0 ? undefined : a.splice(i, 2)[1]; };
const jq = opt('--jq'), method = opt('-X'); opt('-H'); const f = {};
for (let v; (v = opt('-f')) !== undefined;) f[v.slice(0, v.indexOf('='))] = v.slice(v.indexOf('=') + 1);
for (let v; (v = opt('-F')) !== undefined;) { const k = v.slice(0, v.indexOf('=')), w = v.slice(k.length + 1); f[k] = w[0] === '@' ? fs.readFileSync(w.slice(1), 'utf8') : JSON.parse(w); }
const out = o => process.stdout.write(jq ? execFileSync('jq', ['-r', jq], { input: JSON.stringify(o) }) : JSON.stringify(o));
if (a[0] === 'release') { // upload <tag> <file> --clobber --repo R
  const r = all.find(r => r.tag_name === a[2]), content = fs.readFileSync(a[3], 'utf8');
  r.assets = r.assets.filter(x => x.name !== 'latest.json');
  if (!process.env.FAKE_LOSE_UPLOAD) r.assets.push({ id: 9999, name: 'latest.json', state: 'uploaded', size: content.length, content });
  save(); process.exit();
}
const path = a.find(x => x.startsWith('repos/')).replace('repos/o/r/releases', ''); let m;
if (path === '' ) { const r = { id: 77, prerelease: false, assets: [], ...f, sha: f.target_commitish }; all.unshift(r); save(); out(r); }
else if (path.startsWith('?')) out(all);
else if ((m = path.match(/^\\/assets\\/(\\d+)$/))) process.stdout.write(all.flatMap(r => r.assets).find(x => x.id == m[1]).content);
else { m = path.match(/^\\/(\\d+)(\\/assets)?/); const r = all.find(r => r.id == m[1]); if (method === 'PATCH') { r.draft = f.draft; r.latest = f.make_latest; save(); } out(m[2] ? r.assets : r); }
`;

const V = '0.1.164';
const FILES = [
  'MSP.Studio_aarch64.app.tar.gz', 'MSP.Studio_x64.app.tar.gz', `MSP.Studio_${V}_amd64.AppImage`, `MSP.Studio_${V}_amd64.deb`,
  `MSP.Studio-${V}-1.x86_64.rpm`, `MSP.Studio_${V}_x64_en-US.msi`, `MSP.Studio_${V}_x64-setup.exe`,
];
const DMGS = [`MSP.Studio_${V}_aarch64.dmg`, `MSP.Studio_${V}_x64.dmg`];

let dir: string;
let nextId = 100;
const asset = (name: string, content = 'x'): Asset => ({ id: nextId++, name, state: 'uploaded', size: content.length, content });
const complete = () => [...DMGS.map(n => asset(n)), ...FILES.flatMap(n => [asset(n), asset(`${n}.sig`, `signature of ${n}\n`)])];
const release = (tag: string, more: Partial<Release> = {}): Release =>
  ({ id: nextId++, tag_name: tag, draft: false, prerelease: false, body: 'Notes with "quotes" & `code`', assets: [], ...more });
const releases = (): Release[] => JSON.parse(readFileSync(join(dir, 'gh.json'), 'utf8'));
const byTag = (tag: string) => releases().filter(r => r.tag_name === tag);

function run(script: string, state: Release[], env: Record<string, string> = {}) {
  writeFileSync(join(dir, 'gh.json'), JSON.stringify(state));
  const r = spawnSync('bash', [join('.github/release', script)], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_GH: join(dir, 'gh.json'), REPO: 'o/r', TAG: `v${V}`, VERSION: V, SHA: 'abc123', RELEASE_ID: '7', ...env },
  });
  return { code: r.status, out: r.stdout.trim(), all: r.stdout + r.stderr };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'release-'));
  writeFileSync(join(dir, 'gh'), FAKE_GH);
  chmodSync(join(dir, 'gh'), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('draft.sh', () => {
  it('makes one draft with the notes, and prints only its id', () => {
    const r = run('draft.sh', [release('v0.1.163')]);
    expect(r.out).toBe('77');
    const [made] = byTag(`v${V}`);
    expect(made).toMatchObject({ draft: true, sha: 'abc123', name: `MSP Studio v${V}` });
    expect(made.body).toBe(readFileSync('.github/release/notes.md', 'utf8'));
  });

  it('takes the draft that a first run made', () => {
    const r = run('draft.sh', [release(`v${V}`, { id: 7, draft: true }), release('v0.1.163')]);
    expect(r.out).toBe('7');
    expect(releases()).toHaveLength(2);
  });

  it('refuses a version that is published', () => {
    const r = run('draft.sh', [release(`v${V}`)]);
    expect(r.code).not.toBe(0);
    expect(r.out).toBe('');
    expect(releases()).toHaveLength(1);
  });
});

describe('publish.sh', () => {
  const draft = (assets = complete()) => release(`v${V}`, { id: 7, draft: true, assets });

  it('adds latest.json with each signature, then publishes as Latest', () => {
    const r = run('publish.sh', [draft(), release('v0.1.163'), release('v0.1.99')]);
    expect(r.all).toContain('Latest: true');
    expect(r.code).toBe(0);
    const [done] = byTag(`v${V}`);
    expect(done).toMatchObject({ draft: false, latest: 'true' });
    const json = JSON.parse(done.assets.find(a => a.name === 'latest.json')!.content);
    expect(json).toMatchObject({ version: V, notes: done.body });
    const base = `https://github.com/o/r/releases/download/v${V}/`;
    expect(new Set(Object.values(json.platforms).map(p => (p as { url: string }).url))).toEqual(new Set(FILES.map(n => base + n)));
    for (const { url, signature } of Object.values(json.platforms) as { url: string; signature: string }[]) {
      expect(signature).toBe(`signature of ${url.slice(base.length)}`);
    }
    expect(Object.keys(json.platforms).sort()).toEqual([
      'darwin-aarch64', 'darwin-aarch64-app', 'darwin-x86_64', 'darwin-x86_64-app', 'linux-x86_64', 'linux-x86_64-appimage',
      'linux-x86_64-deb', 'linux-x86_64-rpm', 'windows-x86_64', 'windows-x86_64-msi', 'windows-x86_64-nsis',
    ]);
  });

  it('leaves the draft alone when the Mac files are missing, and a second run finishes it', () => {
    const files = complete();
    const isMac = (a: Asset) => /dmg|app\.tar/.test(a.name);
    const first = run('publish.sh', [draft(files.filter(a => !isMac(a))), release('v0.1.163', { latest: 'true' })]);
    expect(first.code).toBe(1);
    expect(first.all).toContain(`has no ${DMGS[0]}`);
    const [half, old] = releases();
    expect(half.draft).toBe(true);
    expect(half.assets.some(a => a.name === 'latest.json')).toBe(false);
    expect(old.latest).toBe('true');

    const second = run('publish.sh', [{ ...half, assets: [...half.assets, ...files.filter(isMac)] }, old]);
    expect(second.code).toBe(0);
    expect(byTag(`v${V}`)[0]).toMatchObject({ draft: false, latest: 'true' });
  });

  it.each([
    ['an empty signature', (a: Asset) => (a.name.endsWith('.deb.sig') ? { ...a, content: '\n', size: 1 } : a)],
    ['a file that did not finish its upload', (a: Asset) => (a.name.endsWith('.msi') ? { ...a, state: 'starter' } : a)],
  ])('does not publish with %s', (_, change) => {
    const r = run('publish.sh', [draft(complete().map(change))]);
    expect(r.code).not.toBe(0);
    expect(byTag(`v${V}`)[0].draft).toBe(true);
  });

  it('does not publish when latest.json did not arrive', () => {
    const r = run('publish.sh', [draft()], { FAKE_LOSE_UPLOAD: '1' });
    expect(r.code).not.toBe(0);
    expect(byTag(`v${V}`)[0].draft).toBe(true);
  });

  it('does not take Latest from a newer release', () => {
    const r = run('publish.sh', [release('v0.1.1000'), draft(), release('v0.2.0', { draft: true })]);
    expect(r.code).toBe(0);
    expect(byTag(`v${V}`)[0]).toMatchObject({ draft: false, latest: 'false' });
  });

  it('publishes the first release of all', () => {
    expect(run('publish.sh', [draft()]).all).toContain('Latest: true (the newest release before: none)');
  });
});

describe('release.yml', () => {
  const yml = readFileSync('.github/workflows/release.yml', 'utf8');
  const job = (name: string) => yml.split(/^ {2}(?=[\w-]+:$)/m).find(part => part.startsWith(`${name}:`)) ?? '';

  it('lets the builds upload only into the draft of prepare', () => {
    expect(job('build-tauri')).toContain('releaseId: ${{ needs.prepare.outputs.release_id }}');
    expect(job('build-tauri')).toContain('includeUpdaterJson: false');
    expect(yml).not.toMatch(/tagName:|releaseDraft: false/);
  });

  it('publishes only after all builds, and never cancels a build', () => {
    expect(job('publish')).toContain('needs: [prepare, build-tauri]');
    expect(job('publish')).not.toMatch(/^ {4}if:/m);
    expect(yml).toMatch(/^concurrency:\n {2}group: release\n {2}cancel-in-progress: false$/m);
  });
});
