import { describe, expect, it } from 'vitest';
import {
  barstoolPublicView,
  catalogPublicView,
  categoryPublicView,
  familyPublicView,
  legalPublicView,
  materialPublicView,
  productPublicView,
} from './viewOnSite';

const categories = [
  { id: 1, slug: 'seating', parent_id: null },
  { id: 2, slug: 'side-chairs', parent_id: 1 },
];

describe('productPublicView', () => {
  it('uses the canonical category path the storefront links use', () => {
    expect(productPublicView({ id: 9, slug: '6246WB.P', category_id: 2, is_active: true }, categories)).toEqual({
      href: '/products/seating/side-chairs/6246WB.P',
      label: 'View Product',
    });
  });

  it('falls back to /products/:slug when the category is unknown', () => {
    expect(productPublicView({ id: 9, slug: 'bistro', is_active: true }, [])).toEqual({
      href: '/products/bistro',
      label: 'View Product',
    });
  });

  it('uses /products/:slug when a nested category has no parent slug', () => {
    expect(productPublicView(
      { id: 9, slug: 'bistro', category_id: 2, is_active: true },
      [{ id: 2, slug: 'side-chairs', parent_id: 1 }],
    ).href).toBe('/products/bistro');
  });

  it('hides new and inactive products', () => {
    expect(productPublicView({ _isNew: true })).toBeNull();
    expect(productPublicView({ id: 9, slug: 'bistro', is_active: false })).toBeNull();
  });
});

describe('category and family views', () => {
  it('links a category and a subcategory on the catalog paths', () => {
    expect(categoryPublicView({ category: { id: 1, slug: 'seating', is_active: true } })).toEqual({
      href: '/products/category/seating',
      label: 'View Category',
    });
    expect(categoryPublicView({
      category: { id: 4, slug: 'arm-chairs', is_active: true },
      parent: { id: 1, slug: 'seating', is_active: true },
      isSubcategory: true,
    })).toEqual({
      href: '/products/category/seating/arm-chairs',
      label: 'View Subcategory',
    });
  });

  it('hides unpublished categories and families, and families without a slug', () => {
    expect(categoryPublicView({ category: { id: 1, slug: 'seating', is_active: false } })).toBeNull();
    expect(categoryPublicView({ category: { slug: 'new' } })).toBeNull();
    expect(familyPublicView({ id: 3, slug: 'metro', is_active: true })).toEqual({
      href: '/families/metro',
      label: 'View Family',
    });
    expect(familyPublicView({ id: 3, slug: 'metro', is_active: false })).toBeNull();
    expect(familyPublicView({ id: 3, slug: '', is_active: true })).toBeNull();
  });
});

describe('material, catalog, legal, and barstool views', () => {
  it('opens the swatch overlay query the materials pages read', () => {
    expect(materialPublicView('finish', { id: 14, is_active: true })).toEqual({
      href: '/resources/finishes?finish=14',
      label: 'View Finish',
    });
    expect(materialPublicView('upholstery', { id: 2, is_active: false })).toBeNull();
    expect(materialPublicView('laminate', { id: 8, is_active: true }).href).toBe('/resources/laminates?laminate=8');
    expect(materialPublicView('hardware', { id: 5, is_active: true }).label).toBe('View Hardware');
    expect(materialPublicView('color', { id: 1, is_active: true })).toBeNull();
  });

  it('sends each catalog type to the page that lists it', () => {
    expect(catalogPublicView({ id: 3, catalog_type: 'full_catalog', is_active: true })).toEqual({
      href: '/virtual-catalogs?doc=3',
      label: 'View Catalog',
    });
    expect(catalogPublicView({ id: 4, catalog_type: 'technical_drawing', is_active: true }).label).toBe('View Drawing');
    expect(catalogPublicView({ id: 5, catalog_type: 'care_guide', is_active: true }).href).toBe('/resources/guides?doc=5');
    expect(catalogPublicView({ id: 6, catalog_type: 'finish_guide', is_active: false })).toBeNull();
  });

  it('maps legal documents onto their public pages', () => {
    expect(legalPublicView({ id: 1, documentType: 'privacy_policy', isActive: true })).toEqual({
      href: '/privacy',
      label: 'View Privacy Policy',
    });
    expect(legalPublicView({ id: 2, documentType: 'conditions_of_sale', isActive: true }).href).toBe('/terms');
    expect(legalPublicView({ id: 3, documentType: 'warranty', slug: 'warranty-policy', isActive: true })).toEqual({
      href: '/general-information#warranty-policy',
      label: 'View Document',
    });
    expect(legalPublicView({ id: 3, documentType: 'warranty', slug: 'warranty-policy', isActive: false })).toBeNull();
  });

  it('links a live barstool customizer and hides one that is not public', () => {
    const row = { is_customizable: true, product: { slug: 'metro-stool', id: 12 } };
    expect(barstoolPublicView(row, true)).toEqual({
      href: '/customize/barstools/metro-stool',
      label: 'View Customizer',
    });
    expect(barstoolPublicView(row, false)).toBeNull();
    expect(barstoolPublicView({ ...row, is_customizable: false }, true)).toBeNull();
  });
});
