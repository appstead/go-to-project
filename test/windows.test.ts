import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { WindowRegistry } from '../src/windows';
import { STALE_MS } from '../src/core/state';
import type { ProjectUri, WindowId } from '../src/core/types';

interface Setup {
  dir: string;
  clock: { now: number };
  window: (id: string) => WindowRegistry;
  /** A project folder that is there on disk, as the URI a window shows it by. */
  project: (name: string) => ProjectUri;
  /** Deletes the folder of a `project`. */
  remove: (name: string) => void;
}

function setup(): Setup {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtp-'));
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'gtp-projects-'));
  const clock = { now: 100_000 };
  return {
    dir,
    clock,
    window: (id) => new WindowRegistry({ dir, windowId: id as WindowId, now: () => clock.now }),
    project: (name) => {
      const p = path.join(projects, name);
      fs.mkdirSync(p, { recursive: true });
      return pathToFileURL(p).href as ProjectUri;
    },
    remove: (name) => fs.rmSync(path.join(projects, name), { recursive: true }),
  };
}

test('windows see each other through the shared files, and a window that stops beating drops out', async () => {
  const { clock, window, project } = setup();
  const [pa, pb] = [project('a'), project('b')];
  const a = window('a');
  const b = window('b');
  await a.heartbeat(pa);
  await b.heartbeat(pb);
  assert.deepEqual(await a.open(pa), [pa, pb]);

  clock.now += STALE_MS + 1;
  await a.heartbeat(pa);
  assert.deepEqual(await a.open(pa), [pa]);
});

test('leave removes only this window', async () => {
  const { window, project } = setup();
  const [pa, pb] = [project('a'), project('b')];
  const a = window('a');
  const b = window('b');
  await a.heartbeat(pa);
  await b.heartbeat(pb);
  await a.leave();
  assert.deepEqual(await b.open(pb), [pb]);
});

test('open leaves out a live window whose folder was deleted or renamed, this window included', async () => {
  const { window, project, remove } = setup();
  const [pa, pb, pc] = [project('a'), project('b'), project('c')];
  const a = window('a');
  await a.heartbeat(pa);
  await window('b').heartbeat(pb);
  await window('c').heartbeat(pc);
  remove('b');
  assert.deepEqual(await a.open(pa), [pa, pc]);
  remove('a');
  assert.deepEqual(await a.open(pa), [pc]);
});

test('open keeps a remote window: its folder cannot be checked from here', async () => {
  const { window, project } = setup();
  const pa = project('a');
  const remote = 'vscode-remote://ssh-remote+box/home/me/no-such-project' as ProjectUri;
  await window('a').heartbeat(pa);
  await window('r').heartbeat(remote);
  assert.deepEqual(await window('a').open(pa), [pa, remote]);
});

test('focus remembers the previous project, which is the last one for every other window', async () => {
  const { window, project } = setup();
  const [pa, pb] = [project('a'), project('b')];
  const a = window('a');
  const b = window('b');
  assert.equal(await a.last(pa), null);
  await a.focus(pa);
  await b.focus(pb);
  assert.equal(await b.last(pb), pa);
  assert.equal(await a.last(pa), null);
});

test('lastThere is the previous project while its folder is there, and null once it is deleted', async () => {
  const { window, project, remove } = setup();
  const [pa, pb] = [project('a'), project('b')];
  const a = window('a');
  const b = window('b');
  assert.equal(await b.lastThere(pb), null);
  await a.focus(pa);
  await b.focus(pb);
  assert.equal(await b.lastThere(pb), pa);
  assert.equal(await a.lastThere(pa), null);
  remove('a');
  assert.equal(await b.lastThere(pb), null);
  // The heartbeat's `last` does not look at the disk.
  assert.equal(await b.last(pb), pa);
});

test('unreadable files read as empty', async () => {
  const { dir, window } = setup();
  fs.writeFileSync(path.join(dir, 'windows.json'), '{not json');
  fs.writeFileSync(path.join(dir, 'focus.json'), '[]');
  const a = window('a');
  assert.deepEqual(await a.open(null), []);
  assert.deepEqual(await a.focusState(), { current: null, previous: null });
  assert.equal(await a.lastThere(null), null);
});
