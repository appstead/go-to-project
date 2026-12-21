import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuActions } from '../src/core/menu';
import type { RowFacts } from '../src/core/menu';

/** Another local folder open in another window, not pinned. */
const row = (facts: Partial<RowFacts> = {}): RowFacts => ({
  list: 'open',
  current: false,
  local: true,
  workspaceFile: false,
  inWorkspace: false,
  sameHost: true,
  pin: null,
  ...facts,
});

test('a row of Go To Project can close its window, be pinned, added, revealed and copied', () => {
  assert.deepEqual(menuActions(row()), ['closeWindow', 'pin', 'addToWorkspace', 'reveal', 'copyPath']);
});

test('a pinned row moves within the pinned rows and can be unpinned', () => {
  assert.deepEqual(menuActions(row({ pin: { index: 0, count: 3 } })).slice(0, 3), ['closeWindow', 'moveDown', 'unpin']);
  assert.deepEqual(menuActions(row({ pin: { index: 1, count: 3 } })).slice(0, 4), ['closeWindow', 'moveUp', 'moveDown', 'unpin']);
  assert.deepEqual(menuActions(row({ pin: { index: 2, count: 3 } })).slice(0, 3), ['closeWindow', 'moveUp', 'unpin']);
  assert.deepEqual(menuActions(row({ pin: { index: 0, count: 1 } })).slice(0, 2), ['closeWindow', 'unpin']);
});

test("this window's row closes it, and is not added to itself", () => {
  assert.deepEqual(menuActions(row({ current: true, inWorkspace: true })), ['closeWindow', 'pin', 'reveal', 'copyPath']);
});

test('a recent project opens in this window and can be removed from the recent list', () => {
  assert.deepEqual(menuActions(row({ list: 'recent' })), ['openHere', 'addToWorkspace', 'reveal', 'copyPath', 'removeFromRecent']);
});

test('a project in a directory opens in this window; the one open here does not', () => {
  assert.deepEqual(menuActions(row({ list: 'directory' })), ['openHere', 'addToWorkspace', 'reveal', 'copyPath']);
  assert.deepEqual(menuActions(row({ list: 'directory', current: true, inWorkspace: true })), ['reveal', 'copyPath']);
});

test('only a folder on the same machine that is not in this window yet can be added to it', () => {
  const adds = (facts: Partial<RowFacts>): boolean => menuActions(row(facts)).includes('addToWorkspace');
  assert.equal(adds({ workspaceFile: true }), false);
  assert.equal(adds({ inWorkspace: true }), false);
  assert.equal(adds({ sameHost: false }), false);
  assert.equal(adds({}), true);
});

test('a remote project cannot be revealed in the file manager', () => {
  assert.deepEqual(menuActions(row({ list: 'recent', local: false })), ['openHere', 'addToWorkspace', 'copyPath', 'removeFromRecent']);
});
