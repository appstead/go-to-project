import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { identify, renamedTo } from '../src/core/rename';
import type { Identity } from '../src/core/rename';

const tmp = (): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gtp-')));

/** A folder `name` in a new temp folder, and its identity before anything happens to it. */
async function folder(name = 'app'): Promise<{ dir: string; p: string; was: Identity }> {
  const dir = tmp();
  const p = path.join(dir, name);
  fs.mkdirSync(p);
  fs.mkdirSync(path.join(dir, 'neighbour'));
  fs.writeFileSync(path.join(dir, 'notes.md'), '');
  const was = await identify(p);
  assert.ok(was);
  return { dir, p, was };
}

test('renamedTo finds a folder renamed next to where it was', async () => {
  const { dir, p, was } = await folder();
  fs.renameSync(p, path.join(dir, 'app-renamed'));
  assert.equal(await renamedTo(p, was), path.join(dir, 'app-renamed'));
});

test('renamedTo finds a renamed .code-workspace file', async () => {
  const dir = tmp();
  const p = path.join(dir, 'team.code-workspace');
  fs.writeFileSync(p, '{}');
  const was = await identify(p);
  assert.ok(was);
  fs.renameSync(p, path.join(dir, 'squad.code-workspace'));
  assert.equal(await renamedTo(p, was), path.join(dir, 'squad.code-workspace'));
});

test('renamedTo is null while the folder is there, even with something new next to it', async () => {
  const { dir, p, was } = await folder();
  fs.mkdirSync(path.join(dir, 'app-copy'));
  assert.equal(await renamedTo(p, was), null);
});

test('renamedTo is null for a deleted folder, and for a new one made under the old name', async () => {
  const { p, was } = await folder();
  fs.rmSync(p, { recursive: true });
  assert.equal(await renamedTo(p, was), null);
  fs.mkdirSync(p);
  assert.equal(await renamedTo(p, was), null);
});

test('renamedTo does not follow a folder moved to another folder', async () => {
  const { p, was } = await folder();
  fs.renameSync(p, path.join(tmp(), 'app'));
  assert.equal(await renamedTo(p, was), null);
});

test('renamedTo is null when the folder around it is gone too', async () => {
  const { dir, p, was } = await folder();
  fs.rmSync(dir, { recursive: true });
  assert.equal(await renamedTo(p, was), null);
});

test('renamedTo takes the renamed folder, not a link to it', async () => {
  const { dir, p, was } = await folder();
  const renamed = path.join(dir, 'zz-renamed');
  fs.symlinkSync(renamed, path.join(dir, 'aa-link'));
  fs.renameSync(p, renamed);
  assert.equal(await renamedTo(p, was), renamed);
});

test('renamedTo does not take a folder with the same inode but another birth time: a reused inode is another folder', async () => {
  const { dir, p, was } = await folder();
  fs.renameSync(p, path.join(dir, 'app-renamed'));
  assert.equal(await renamedTo(p, { ...was, birthtimeMs: was.birthtimeMs + 1 }), null);
  assert.equal(await renamedTo(p, { ...was, ino: was.ino + 1 }), null);
});

test('identify is null for a path that is not there, and tells a link from its folder', async () => {
  const { dir, p } = await folder();
  assert.equal(await identify(path.join(dir, 'missing')), null);
  const link = path.join(dir, 'link');
  fs.symlinkSync(p, link);
  assert.notDeepEqual(await identify(link), await identify(p));
});
