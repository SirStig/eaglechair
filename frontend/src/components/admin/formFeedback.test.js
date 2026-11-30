import { describe, expect, it } from 'vitest';
import {
  apiErrorText,
  extractSku,
  fieldErrorsFromApi,
  productSaveErrors,
  variationIssuesFromApi,
} from './formFeedback';

const keyOf = (variation, index) => variation.id ?? variation._key ?? index;

describe('apiErrorText', () => {
  it('reads a FastAPI string detail from the normalized client error', () => {
    const error = { message: 'Bad request', status: 400, data: { detail: 'SKU "6246-WB" already exists' } };
    expect(apiErrorText(error, 'Failed to save product')).toBe('SKU "6246-WB" already exists');
  });

  it('flattens a 422 validation array', () => {
    const error = {
      message: 'Validation error',
      data: { detail: [{ loc: ['body', 'name'], msg: 'Field required', type: 'missing' }] },
    };
    expect(apiErrorText(error, 'Save failed')).toBe('name: Field required');
  });

  it('reads a raw axios response when present', () => {
    const error = { response: { data: { detail: 'Slug already in use' } } };
    expect(apiErrorText(error, 'Save failed')).toBe('Slug already in use');
  });
});

describe('fieldErrorsFromApi', () => {
  it('maps loc onto a known field and ignores variation rows', () => {
    const error = {
      data: {
        detail: [
          { loc: ['body', 'slug'], msg: 'already exists' },
          { loc: ['body', 'variations', 0, 'sku'], msg: 'duplicate' },
        ],
      },
    };
    expect(fieldErrorsFromApi(error, ['name', 'slug', 'sku'])).toEqual({ slug: 'already exists' });
  });

  it('maps a string detail that names a field', () => {
    const error = { data: { detail: 'A product with this model number already exists' } };
    expect(fieldErrorsFromApi(error, ['name', 'model_number', 'slug'])).toEqual({
      model_number: 'A product with this model number already exists',
    });
  });
});

describe('variation SKUs', () => {
  const variations = [
    { id: 1, sku: '6246-WB' },
    { _key: 'new-1', sku: '' },
  ];

  it('extracts a quoted SKU', () => {
    expect(extractSku('SKU "6246-WB" already exists')).toBe('6246-WB');
  });

  it('highlights the matching variation from the message', () => {
    const error = { data: { detail: 'SKU "6246-WB" already exists' } };
    expect(variationIssuesFromApi(error, variations, keyOf)).toEqual({
      1: 'SKU "6246-WB" already exists',
    });
  });

  it('highlights the variation index from loc', () => {
    const error = {
      data: { detail: [{ loc: ['body', 'variations', 1, 'sku'], msg: 'Field required' }] },
    };
    expect(variationIssuesFromApi(error, variations, keyOf)).toEqual({
      'new-1': 'Field required',
    });
  });
});

describe('productSaveErrors', () => {
  it('blocks an empty product and a blank variation SKU', () => {
    const result = productSaveErrors(
      { name: '  ', model_number: '', slug: '', category_id: null },
      [{ _key: 'new-1', sku: '  ' }],
      keyOf,
    );
    expect(result.fields.name).toMatch(/required/i);
    expect(result.fields.model_number).toMatch(/required/i);
    expect(result.fields.slug).toMatch(/required/i);
    expect(result.fields.category_id).toMatch(/required/i);
    expect(result.variationErrors['new-1']).toMatch(/SKU is required/);
  });

  it('flags the same SKU on two variations', () => {
    const result = productSaveErrors(
      { name: 'Alpine', model_number: '6246', slug: 'alpine', category_id: 3 },
      [{ _key: 'a', sku: '6246-WB' }, { _key: 'b', sku: '6246-wb' }],
      keyOf,
    );
    expect(result.fields).toEqual({});
    expect(result.variationErrors.a).toMatch(/more than once/);
    expect(result.variationErrors.b).toMatch(/more than once/);
  });
});
