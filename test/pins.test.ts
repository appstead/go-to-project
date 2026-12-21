import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, move, pin, unpin } from '../src/core/pins';
import type { ProjectUri } from '../src/core/types';

const uri = (s: string): ProjectUri => `file:///${s}` as ProjectUri;
const uris = (...names: string[]): ProjectUri[] => names.map(uri);

test('arrange puts the open pinned projects first in pin order, then the previous one, then the rest', () => {
  const { order } = arrange(uris('a', 'b', 'c', 'd', 'e'), { previous: uri('d'), pinned: uris('e', 'gone', 'b') });
  assert.deepEqual(order, uris('e', 'b', 'd', 'a', 'c'));
});

test('arrange starts on the previous project even below pinned rows, so Enter still jumps back', () => {
  assert.equal(arrange(uris('a', 'b', 'c'), { previous: uri('c'), pinned: uris('a') }).active, uri('c'));
  assert.equal(arrange(uris('a', 'b', 'c'), { previous: uri('a'), pinned: uris('b', 'a') }).active, uri('a'));
});

test('arrange starts on the first row when the previous project is not open, and on nothing when nothing is', () => {
  assert.equal(arrange(uris('a', 'b'), { previous: uri('gone'), pinned: uris('b') }).active, uri('b'));
  assert.equal(arrange(uris('a', 'b'), { previous: null, pinned: [] }).active, uri('a'));
  assert.deepEqual(arrange([], { previous: uri('a'), pinned: uris('a') }), { order: [], active: null });
});

test('arrange without pins is the order Go To Project had: the previous project first', () => {
  assert.deepEqual(arrange(uris('a', 'b', 'c'), { previous: uri('c'), pinned: [] }).order, uris('c', 'a', 'b'));
});

test('arrange lists a project pinned twice once', () => {
  assert.deepEqual(arrange(uris('a', 'b'), { previous: null, pinned: uris('b', 'b') }).order, uris('b', 'a'));
});

test('pin adds at the end once; unpin removes', () => {
  const pinned = uris('a', 'b');
  assert.deepEqual(pin(pinned, uri('c')), uris('a', 'b', 'c'));
  assert.deepEqual(pin(pinned, uri('a')), uris('a', 'b'));
  assert.deepEqual(unpin(pinned, uri('a')), uris('b'));
  assert.deepEqual(unpin(pinned, uri('z')), uris('a', 'b'));
  assert.deepEqual(pinned, uris('a', 'b'), 'the list given is not changed');
});

test('move swaps with the neighbour above or below', () => {
  const pinned = uris('a', 'b', 'c');
  const shown = new Set(pinned);
  assert.deepEqual(move(pinned, { uri: uri('b'), by: -1, shown }), uris('b', 'a', 'c'));
  assert.deepEqual(move(pinned, { uri: uri('b'), by: 1, shown }), uris('a', 'c', 'b'));
  assert.deepEqual(pinned, uris('a', 'b', 'c'), 'the list given is not changed');
});

test('move leaves the list as it is at either end and for a project that is not pinned', () => {
  const pinned = uris('a', 'b');
  const shown = new Set(pinned);
  assert.deepEqual(move(pinned, { uri: uri('a'), by: -1, shown }), uris('a', 'b'));
  assert.deepEqual(move(pinned, { uri: uri('b'), by: 1, shown }), uris('a', 'b'));
  assert.deepEqual(move(pinned, { uri: uri('z'), by: 1, shown }), uris('a', 'b'));
});

test('move steps over pinned projects that are not on screen, so every move shows', () => {
  const pinned = uris('a', 'closed', 'b', 'also-closed');
  const shown = new Set(uris('a', 'b'));
  assert.deepEqual(move(pinned, { uri: uri('b'), by: -1, shown }), uris('b', 'closed', 'a', 'also-closed'));
  assert.deepEqual(move(pinned, { uri: uri('b'), by: 1, shown }), pinned, 'nothing shown below b');
});
