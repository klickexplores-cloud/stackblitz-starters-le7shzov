import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duplicateProduct, emptyProduct, productFields, validateProduct } from '../src/lib/productContent.ts';
import { identifyInventory, inventoryPools, renameInventoryOption } from '../src/lib/editorInventory.ts';
import { cartStockFor, needsCartColour, remainingFor, stockFor } from '../src/lib/productStock.ts';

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


test('M-to-L-to-S renaming and reordering keep stocks on their original size and colour', () => {
  const original = identifyInventory({
    ...fields, sizes: [{ label: 'M', stock: 2 }, { label: 'L', stock: 7 }],
    variantStock: [{ size: 'M', colour: 'Black', stock: 2 }],
  });
  const [medium, large] = original.sizes;
  assert.throws(() => renameInventoryOption(original, 'size', medium.editorId, 'L'), /unique label/);
  assert.throws(() => renameInventoryOption(original, 'size', medium.editorId, ' l '), /unique label/);
  const renamed = { ...original, ...renameInventoryOption(original, 'size', medium.editorId, 'S') };
  assert.deepEqual(renamed.sizes, [{ ...medium, label: 'S' }, large]);
  assert.deepEqual(renamed.variantStock, [{ size: 'S', colour: 'Black', stock: 2 }]);
  const reordered = { ...renamed, sizes: [...renamed.sizes].reverse(), colours: [...renamed.colours].reverse() };
  assert.deepEqual(inventoryPools(reordered), [{ size: 'L', colour: '', stock: 7 }, { size: 'S', colour: 'Black', stock: 2 }]);

  const black = original.colours[0];
  assert.throws(() => renameInventoryOption(renamed, 'colour', black.editorId, 'white'), /unique label/);
  const navy = { ...renamed, ...renameInventoryOption(renamed, 'colour', black.editorId, ' Navy ') };
  const published = validateProduct(navy, true);
  assert.deepEqual(published.variantStock, [{ size: 'S', colour: 'Navy', stock: 2 }]);
  assert.deepEqual(published.sizes, [{ label: 'S', stock: 2 }, { label: 'L', stock: 7 }]);
});

test('two colourless units cannot use the same two split-stock units as a Black cart line', () => {
  const product = { ...fields, id: 'blazer', sizes: [{ label: 'M', stock: 2 }],
    variantStock: [{ size: 'M', colour: 'Black', stock: 2 }] };
  const legacy = { key: 'old', productId: product.id, size: 'M', qty: 2 };
  const black = { ...legacy, key: 'black', colour: 'Black' };
  assert.equal(needsCartColour(product, legacy.size, legacy.colour), true);
  assert.equal(cartStockFor(product, legacy.size, legacy.colour), 0);
  assert.equal(remainingFor([legacy, black], product, 'M', 'Black', legacy.key), 0);
  const resolved = [{ ...legacy, colour: 'Black' }, black];
  assert.equal(remainingFor(resolved, product, 'M', 'Black', legacy.key), 0);
  assert.equal(remainingFor(resolved.map((line) => ({ ...line, qty: 1 })), product, 'M', 'Black', legacy.key), 1);
  const shared = { ...product, variantStock: [] };
  assert.equal(needsCartColour(shared, legacy.size, legacy.colour), false);
  assert.equal(remainingFor([legacy], shared, 'M', 'Black'), 0);
});

test('existing safe URL segments are immutable and new slugs still use the canonical format', () => {
  const slug = 'Legacy_Suit-01';
  assert.equal(validateProduct({ ...fields, slug }, true, slug).slug, slug);
  assert.throws(() => validateProduct({ ...fields, slug }, true), /lowercase/);
  assert.throws(() => validateProduct(fields, true, slug), /Keep the existing URL/);
  for (const unsafe of ['..', 'two/segments', 'token%2Fpath', 'Bad\n', 'a?b', 'a#b']) {
    assert.throws(() => validateProduct({ ...fields, slug: unsafe }, true, unsafe), /existing URL needs review/);
  }
});
