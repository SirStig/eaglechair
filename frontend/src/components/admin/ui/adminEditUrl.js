import { catalogPublicView, legalPublicView } from './viewOnSite';

/**
 * Admin editor URLs for a record that is open on the public site.
 * Paths match the query params the admin sections already read
 * (catalog ?edit=, categories ?category= / ?subcategory=, and so on).
 * Returns null when there is no record to edit.
 */

const editLabel = (viewLabel) => (
  viewLabel.startsWith('View ') ? `Edit ${viewLabel.slice(5)}` : null
);

export function productAdminEdit(product) {
  if (product?.id == null) return null;
  return {
    href: `/admin/catalog?edit=${encodeURIComponent(product.id)}`,
    label: 'Edit Product',
  };
}

export function categoryAdminEdit(record, { subcategory = false } = {}) {
  if (record?.id == null) return null;
  const isSubcategory = subcategory || record.type === 'subcategory';
  if (isSubcategory) {
    return {
      href: `/admin/categories?subcategory=${encodeURIComponent(record.id)}`,
      label: 'Edit Subcategory',
    };
  }
  return {
    href: `/admin/categories?category=${encodeURIComponent(record.id)}`,
    label: 'Edit Category',
  };
}

/**
 * The catalog route the "View Category / View Subcategory" links open.
 * A nested category (type category, shown under a parent) edits with ?category=.
 * A product subcategory edits with ?subcategory=.
 */
export function categoryPageAdminEdit({
  categorySlug,
  subcategorySlug,
  category,
  subcategory,
  nestedCategory,
} = {}) {
  if (!categorySlug) return null;
  if (subcategorySlug) {
    if (nestedCategory?.id != null) return categoryAdminEdit(nestedCategory);
    if (subcategory?.id != null) return categoryAdminEdit(subcategory, { subcategory: true });
    return null;
  }
  if (category?.id != null) return categoryAdminEdit(category);
  return null;
}

export function familyAdminEdit(family) {
  if (family?.id == null) return null;
  return {
    href: `/admin/families?family=${encodeURIComponent(family.id)}`,
    label: 'Edit Family',
  };
}

const MATERIAL_ADMIN = {
  finish: { path: '/admin/finishes', param: 'finish', label: 'Edit Finish' },
  upholstery: { path: '/admin/upholstery', param: 'upholstery', label: 'Edit Upholstery' },
  laminate: { path: '/admin/laminates', param: 'laminate', label: 'Edit Laminate' },
  hardware: { path: '/admin/hardware', param: 'hardware', label: 'Edit Hardware' },
};

export function materialAdminEdit(kind, id) {
  const spec = MATERIAL_ADMIN[kind];
  if (!spec || id == null || id === '') return null;
  return {
    href: `${spec.path}?${spec.param}=${encodeURIComponent(id)}`,
    label: spec.label,
  };
}

export function catalogAdminEdit(catalog) {
  if (catalog?.id == null) return null;
  const label = editLabel(catalogPublicView(catalog)?.label || '');
  if (!label) return null;
  return {
    href: `/admin/resources/catalogs?catalog=${encodeURIComponent(catalog.id)}`,
    label,
  };
}

export function legalAdminEdit(doc) {
  if (doc?.id == null) return null;
  const label = editLabel(legalPublicView(doc)?.label || '');
  if (!label) return null;
  return {
    href: `/admin/legal-documents?doc=${encodeURIComponent(doc.id)}`,
    label,
  };
}

export function barstoolAdminEdit(product) {
  if (product?.id == null) return null;
  return {
    href: `/admin/barstools?product=${encodeURIComponent(product.id)}`,
    label: 'Edit Customizer',
  };
}
