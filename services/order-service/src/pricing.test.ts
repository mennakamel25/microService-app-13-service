import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals } from './pricing';

test('computes subtotal, tax and total', () => {
  const t = computeTotals(
    [
      { productId: 1, sku: 'A', name: 'a', unitPrice: 100, quantity: 2 },
      { productId: 2, sku: 'B', name: 'b', unitPrice: 50.5, quantity: 1 },
    ],
    60,
    0.14,
  );
  assert.deepEqual(t, { subtotal: 250.5, shipping: 60, tax: 35.07, total: 345.57 });
});

test('empty order costs only shipping', () => {
  assert.equal(computeTotals([], 0, 0.14).total, 0);
});
