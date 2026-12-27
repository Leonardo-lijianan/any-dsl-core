import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from '../dist/deep-equal.js';

test('compares nested YAML-style values without depending on Node utilities', () => {
  assert.equal(
    isDeepStrictEqual(
      { settings: { enabled: true, values: [1, 'two'] } },
      { settings: { values: [1, 'two'], enabled: true } },
    ),
    true,
  );
  assert.equal(isDeepStrictEqual([1, 2], [2, 1]), false);
  assert.equal(isDeepStrictEqual(1, '1'), false);
});

test('handles cycles, maps, and sets', () => {
  const left = {};
  const right = {};
  left.self = left;
  right.self = right;

  assert.equal(isDeepStrictEqual(left, right), true);
  assert.equal(isDeepStrictEqual(new Set([{ id: 1 }]), new Set([{ id: 1 }])), true);
  assert.equal(
    isDeepStrictEqual(new Map([['key', { id: 1 }]]), new Map([['key', { id: 1 }]])),
    true,
  );
});
