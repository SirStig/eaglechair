import { describe, expect, it } from 'vitest';
import {
  barstoolAdminEdit,
  catalogAdminEdit,
  categoryAdminEdit,
  categoryPageAdminEdit,
  familyAdminEdit,
  legalAdminEdit,
  materialAdminEdit,
  productAdminEdit,
} from './adminEditUrl';

describe('product, category, and family admin edits', () => {
  it('points a product at the catalog editor', () => {
    expect(productAdminEdit({ id: 9 })).toEqual({
      href: '/admin/catalog?edit=9',
      label: 'Edit Product',
    });
    expect(productAdminEdit({})).toBeNull();
  });

  it('uses the category and subcategory query params the editor reads', () => {
    expect(categoryAdminEdit({ id: 1 })).toEqual({
      href: '/admin/categories?category=1',
      label: 'Edit Category',
    });
    expect(categoryAdminEdit({ id: 4, type: 'subcategory' })).toEqual({
      href: '/admin/categories?subcategory=4',
      label: 'Edit Subcategory',
    });
    expect(categoryAdminEdit({ id: 4 }, { subcategory: true }).href).toBe('/admin/categories?subcategory=4');
  });

  it('edits the child on a subcategory catalog page and the parent on a category page', () => {
    expect(categoryPageAdminEdit({
      categorySlug: 'seating',
      category: { id: 1 },
    })).toEqual({ href: '/admin/categories?category=1', label: 'Edit Category' });

    expect(categoryPageAdminEdit({
      categorySlug: 'seating',
      subcategorySlug: 'arm-chairs',
      subcategory: { id: 4 },
    }).href).toBe('/admin/categories?subcategory=4');

    expect(categoryPageAdminEdit({
      categorySlug: 'seating',
      subcategorySlug: 'side-chairs',
      nestedCategory: { id: 2, type: 'category' },
      subcategory: { id: 4 },
    }).href).toBe('/admin/categories?category=2');

    expect(categoryPageAdminEdit({ subcategory: { id: 4 } })).toBeNull();
    expect(categoryPageAdminEdit({ categorySlug: 'seating', subcategorySlug: 'arm-chairs' })).toBeNull();
  });

  it('points a family at its editor', () => {
    expect(familyAdminEdit({ id: 3 })).toEqual({
      href: '/admin/families?family=3',
      label: 'Edit Family',
    });
    expect(familyAdminEdit({ slug: 'metro' })).toBeNull();
  });
});

describe('material, catalog, legal, and barstool admin edits', () => {
  it('opens the material editors the swatch pages correspond to', () => {
    expect(materialAdminEdit('finish', 14)).toEqual({
      href: '/admin/finishes?finish=14',
      label: 'Edit Finish',
    });
    expect(materialAdminEdit('upholstery', 2).href).toBe('/admin/upholstery?upholstery=2');
    expect(materialAdminEdit('laminate', 8).label).toBe('Edit Laminate');
    expect(materialAdminEdit('hardware', 5).label).toBe('Edit Hardware');
    expect(materialAdminEdit('color', 1)).toBeNull();
    expect(materialAdminEdit('finish', null)).toBeNull();
  });

  it('keeps each catalog type on the catalogs editor and mirrors the view label', () => {
    expect(catalogAdminEdit({ id: 3, catalog_type: 'full_catalog', is_active: true })).toEqual({
      href: '/admin/resources/catalogs?catalog=3',
      label: 'Edit Catalog',
    });
    expect(catalogAdminEdit({ id: 4, catalog_type: 'technical_drawing', is_active: true }).label).toBe('Edit Drawing');
    expect(catalogAdminEdit({ id: 5, catalog_type: 'care_guide', is_active: true }).label).toBe('Edit Guide');
    expect(catalogAdminEdit({ id: 7, catalog_type: 'finish_guide', is_active: true }).label).toBe('Edit Finish Guide');
    expect(catalogAdminEdit({ id: 6, catalog_type: 'finish_guide', is_active: false })).toBeNull();
    expect(catalogAdminEdit({ id: 8, catalog_type: 'not_a_type', is_active: true })).toBeNull();
  });

  it('maps legal documents onto the legal editor', () => {
    expect(legalAdminEdit({ id: 1, documentType: 'privacy_policy', isActive: true })).toEqual({
      href: '/admin/legal-documents?doc=1',
      label: 'Edit Privacy Policy',
    });
    expect(legalAdminEdit({ id: 2, documentType: 'conditions_of_sale', isActive: true }).label).toBe('Edit Terms');
    expect(legalAdminEdit({ id: 3, documentType: 'warranty', slug: 'warranty-policy', isActive: true })).toEqual({
      href: '/admin/legal-documents?doc=3',
      label: 'Edit Document',
    });
    expect(legalAdminEdit({ id: 3, documentType: 'warranty', slug: 'warranty', isActive: false })).toBeNull();
  });

  it('opens the barstool editor for that product', () => {
    expect(barstoolAdminEdit({ id: 12, slug: 'metro-stool' })).toEqual({
      href: '/admin/barstools?product=12',
      label: 'Edit Customizer',
    });
    expect(barstoolAdminEdit({ slug: 'metro-stool' })).toBeNull();
  });
});
