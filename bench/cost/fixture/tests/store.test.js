import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, remove } from '../src/store.js';

test('adds an item', () => {
  assert.deepEqual(add([], { sku: 'A1', name: 'Bolt', qty: 5, price: 0.2 }), [{ sku: 'A1', name: 'Bolt', qty: 5, price: 0.2 }]);
});

test('refuses a sku twice', () => {
  assert.throws(() => add([{ sku: 'A1' }], { sku: 'A1', name: 'Bolt', qty: 1, price: 1 }), /already in stock/);
});

test('removes an item', () => {
  assert.deepEqual(remove([{ sku: 'A1' }], 'A1'), []);
});
