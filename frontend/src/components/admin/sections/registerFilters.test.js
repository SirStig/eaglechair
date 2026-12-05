import { describe, expect, it } from 'vitest';
import { filterRegisterProducts } from './registerFilters';

const categories = [
  { id: 1, name: 'Seating', parent_id: null },
  { id: 2, name: 'Side Chairs', parent_id: 1 },
  { id: 3, name: 'Tables', parent_id: null },
];

const product = (overrides) => ({
  id: 1,
  model_number: '100',
  model_suffix: '',
  name: 'Chair',
  is_active: true,
  family_name: 'Lobo',
  family_ids: [5],
  category_ids: [2],
  subcategory_ids: [7],
  issues: [],
  variations: [],
  ...overrides,
});

const seating = product({ id: 10, model_number: '100', name: 'Side', category_ids: [2], subcategory_ids: [7] });
const inactive = product({
  id: 11, model_number: '200', name: 'Stool', is_active: false, category_ids: [2], subcategory_ids: [8],
});
const table = product({
  id: 12, model_number: '300', name: 'Top', category_ids: [3], subcategory_ids: [], family_ids: [], family_name: '',
});
const products = [seating, inactive, table];

describe('filterRegisterProducts', () => {
  it('filters by category, including nested categories', () => {
    expect(filterRegisterProducts(products, { categories, category: '1' }).map((p) => p.id)).toEqual([10, 11]);
    expect(filterRegisterProducts(products, { categories, category: '3' }).map((p) => p.id)).toEqual([12]);
  });

  it('filters by subcategory, including products with none', () => {
    expect(filterRegisterProducts(products, { categories, subcategory: '7' }).map((p) => p.id)).toEqual([10]);
    expect(filterRegisterProducts(products, { categories, subcategory: 'none' }).map((p) => p.id)).toEqual([12]);
  });

  it('leaves out excluded products', () => {
    expect(filterRegisterProducts(products, { categories, excludeIds: [10, 12] }).map((p) => p.id)).toEqual([11]);
  });

  it('leaves out inactive products unless they are included', () => {
    expect(filterRegisterProducts(products, { categories, includeInactive: false }).map((p) => p.id)).toEqual([10, 12]);
    expect(filterRegisterProducts(products, { categories, includeInactive: true }).map((p) => p.id)).toEqual([10, 11, 12]);
  });

  it('applies category, subcategory, exclusions and inactive together', () => {
    const narrowed = filterRegisterProducts(products, {
      categories,
      category: '1',
      subcategory: '8',
      includeInactive: false,
      excludeIds: [],
    });
    expect(narrowed).toEqual([]);

    const removed = filterRegisterProducts(products, {
      categories,
      category: '1',
      subcategory: '7',
      includeInactive: true,
      excludeIds: [10],
    });
    expect(removed).toEqual([]);
  });
});
