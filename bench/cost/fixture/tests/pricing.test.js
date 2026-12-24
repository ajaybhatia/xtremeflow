import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cartTotal, invoice } from '../src/pricing.js';

test('adds up a cart', () => {
  assert.equal(cartTotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 25);
});

test('takes the discount off', () => {
  assert.equal(cartTotal([{ price: 10, qty: 2 }], 10), 18);
});

test('an invoice shows its rows', () => {
  assert.deepEqual(invoice([{ price: 10, qty: 2 }]).rows, [{ price: 10, qty: 2, gross: 20 }]);
});
