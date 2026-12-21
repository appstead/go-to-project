import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { isThere, present } from '../src/core/present';
import type { ProjectUri } from '../src/core/types';

const tmp = (): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gtp-')));
const uri = (s: string): ProjectUri => s as ProjectUri;
const fileUri = (p: string): ProjectUri => uri(pathToFileURL(p).href);

/** A folder named `name` in `dir`, as the URI a window shows it by. */
function project(dir: string, name: string): ProjectUri {
  const p = path.join(dir, name);
  fs.mkdirSync(p, { recursive: true });
  return fileUri(p);
}

test('isThere is true for a local folder and a .code-workspace file', async () => {
  const dir = tmp();
  const workspace = path.join(dir, 'team.code-workspace');
  fs.writeFileSync(workspace, '{}');
  assert.equal(await isThere(project(dir, 'app')), true);
  assert.equal(await isThere(fileUri(workspace)), true);
});

test('isThere reads an encoded path: a space is %20 in the URI', async () => {
  const dir = tmp();
  const spaced = project(dir, 'my project');
  assert.match(spaced, /my%20project$/);
  assert.equal(await isThere(spaced), true);
});

test('isThere is false once the folder is renamed or deleted', async () => {
  const dir = tmp();
  const renamed = project(dir, 'old-name');
  fs.renameSync(path.join(dir, 'old-name'), path.join(dir, 'new-name'));
  assert.equal(await isThere(renamed), false);
  const deleted = project(dir, 'deleted');
  fs.rmSync(path.join(dir, 'deleted'), { recursive: true });
  assert.equal(await isThere(deleted), false);
});

test('isThere counts a remote project as there without looking for it on this disk', async () => {
  assert.equal(await isThere(uri('vscode-remote://ssh-remote+box/home/me/no-such-project')), true);
  assert.equal(await isThere(uri('vscode-remote://wsl+Ubuntu/home/me/no-such-project')), true);
});

test('isThere counts a URI it cannot read as there, so a row is never hidden by mistake', async () => {
  assert.equal(await isThere(uri('not a uri')), true);
});

test('present keeps the projects that are there, in the order given', async () => {
  const dir = tmp();
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => project(dir, name)) as [ProjectUri, ProjectUri, ProjectUri, ProjectUri];
  fs.rmSync(path.join(dir, 'b'), { recursive: true });
  fs.renameSync(path.join(dir, 'd'), path.join(dir, 'd2'));
  assert.deepEqual(await present([c, a, b, d]), [c, a]);
  assert.deepEqual(await present([]), []);
});

test('present leaves out projects in a hidden folder even when they are there, and keeps remote ones', async () => {
  const dir = tmp();
  const trash = path.join(dir, '.Trash');
  const thrown = project(trash, 'thrown-away');
  const kept = project(dir, 'kept');
  const remote = uri(`vscode-remote://ssh-remote+box${trash}/thrown-away`);
  assert.deepEqual(await present([thrown, kept, remote], { hidden: [trash] }), [kept, remote]);
  assert.deepEqual(await present([thrown, kept]), [thrown, kept]);
});
