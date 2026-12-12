import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duplicateProduct, emptyProduct, productFields, validateProduct } from '../src/lib/productContent.ts';
import { remainingFor, stockFor } from '../src/lib/productStock.ts';

const fields = {
  ...emptyProduct,
  name: 'Executive blazer', slug: 'executive-blazer', description: 'Tailored blazer',
  price: 220.50, salePrice: 200, categoryId: 'suits', imageIds: ['front', 'back'],
  colours: [{ name: 'Black', hex: '#000000' }, { name: 'White', hex: '#ffffff' }],
  sizes: [{ label: 'M', stock: 5 }],
};

test('legacy stock is shared across colours and a cart cannot exceed the shared pool', () => {
  const product = { ...fields, id: 'blazer' };
  const lines = [{ key: 'a', productId: 'blazer', size: 'M', colour: 'Black', qty: 4 }];
  assert.equal(stockFor(product, 'M', 'White'), 5);
  assert.equal(remainingFor(lines, product, 'M', 'White'), 1);
  assert.equal(remainingFor(lines, product, 'M', 'Black', 'a'), 5);
  assert.equal(stockFor(product, 'M', 'Removed'), 0);
  const split = { ...product, variantStock: [{ size: 'M', colour: 'Black', stock: 4 }, { size: 'M', colour: 'White', stock: 1 }] };
  assert.equal(remainingFor(lines, split, 'M', 'Black'), 0);
  assert.equal(remainingFor(lines, split, 'M', 'White'), 1);
  assert.equal(stockFor({ ...split, variantStock: split.variantStock.slice(0, 1) }, 'M', 'White'), 0);
});

test('publishing validates cedi prices, inventory, variants and required storefront references', () => {
  assert.deepEqual(validateProduct(fields, true).imageIds, fields.imageIds);
  for (const stock of [-1, 0.1, Infinity, NaN]) {
    assert.throws(() => validateProduct({ ...fields, sizes: [{ label: 'M', stock }] }, true), /whole stock/);
  }
  assert.throws(() => validateProduct({ ...fields, price: 1.001 }, true), /regular price/);
  assert.throws(() => validateProduct({ ...fields, salePrice: fields.price }, true), /promotional price/);
  assert.throws(() => validateProduct({ ...fields, imageIds: [] }, true), /at least one size/);
  assert.throws(() => validateProduct({ ...fields, variantStock: [{ size: 'M', colour: 'Black', stock: 4 }] }, true), /add up/);
  assert.throws(() => validateProduct({ ...fields, variantStock: [{ size: 'L', colour: 'Black', stock: 5 }] }, true), /size and colour combination/);
});

test('publication snapshots omit internal fields and duplication preserves references without copying stock', () => {
  const source = { ...fields, internalCost: 10, sizes: [{ label: 'M', stock: 5, warehouse: 'Private' }],
    variantStock: [{ size: 'M', colour: 'Black', stock: 5 }] };
  const allowed = productFields(source);
  assert.equal(allowed.internalCost, undefined);
  assert.equal(allowed.sizes[0].warehouse, undefined);
  const copy = duplicateProduct(allowed);
  assert.equal(copy.name, 'Executive blazer (copy)');
  assert.equal(copy.slug, '');
  assert.deepEqual(copy.imageIds, fields.imageIds);
  assert.equal(copy.sizes[0].stock, 0);
  assert.equal(copy.variantStock[0].stock, 0);
  assert.equal(source.sizes[0].stock, 5);
});
