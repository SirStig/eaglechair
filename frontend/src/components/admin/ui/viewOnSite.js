import { buildProductUrl } from '../../../utils/apiHelpers';
import { buildCatalogPath } from '../../../utils/catalogUrl';
import {
  CATALOG_PAGE_TYPES,
  FINISH_GUIDE_TYPES,
  GUIDE_PAGE_TYPES,
  SPEC_LIBRARY_TYPES,
  UPHOLSTERY_GUIDE_TYPES,
  getCatalogType,
} from '../../../utils/catalogTypes';
import { barstoolCustomizeUrl } from '../../../services/barstoolService';

/**
 * Public URL for the record open in an admin editor.
 * Returns null when the item is new, unpublished, or has no live page,
 * so the header can hide the link instead of opening a dead one.
 * Paths match the storefront router (App.jsx) and the helpers it already uses.
 */

const sameId = (a, b) => String(a) === String(b);

const published = (record) =>
  Boolean(record) && record.is_active !== false && record.isActive !== false;

export function productPublicView(product, categories = []) {
  if (!published(product) || product._isNew || product.id == null) return null;

  let category = typeof product.category === 'object' && product.category?.slug
    ? product.category
    : null;

  if (!category && product.category_id != null) {
    const cat = (categories || []).find((c) => sameId(c.id, product.category_id));
    if (cat?.slug) {
      const parent = cat.parent_id
        ? (categories || []).find((c) => sameId(c.id, cat.parent_id))
        : null;
      const parentSlug = cat.parent_slug || parent?.slug || null;
      // A nested category without its parent slug would build the wrong path.
      if (!cat.parent_id || parentSlug) {
        category = {
          slug: cat.slug,
          parent_id: cat.parent_id || null,
          parent_slug: parentSlug,
        };
      }
    }
  }

  const href = buildProductUrl(category ? { ...product, category } : product);
  if (!href || href === '/products') return null;
  return { href, label: 'View Product' };
}

export function categoryPublicView({ category, parent, isSubcategory = false } = {}) {
  if (!published(category) || category.id == null || !category.slug) return null;
  if (parent && (!published(parent) || !parent.slug)) return null;
  return {
    href: parent ? buildCatalogPath(parent.slug, category.slug) : buildCatalogPath(category.slug),
    label: isSubcategory ? 'View Subcategory' : 'View Category',
  };
}

export function familyPublicView(family) {
  if (!published(family) || family.id == null || !family.slug) return null;
  return { href: `/families/${encodeURIComponent(family.slug)}`, label: 'View Family' };
}

const MATERIALS = {
  finish: { path: '/resources/finishes', param: 'finish', label: 'View Finish' },
  upholstery: { path: '/resources/upholstery', param: 'upholstery', label: 'View Upholstery' },
  laminate: { path: '/resources/laminates', param: 'laminate', label: 'View Laminate' },
  hardware: { path: '/resources/hardware', param: 'hardware', label: 'View Hardware' },
};

export function materialPublicView(kind, item) {
  const spec = MATERIALS[kind];
  if (!spec || !published(item) || item.id == null) return null;
  return {
    href: `${spec.path}?${spec.param}=${encodeURIComponent(item.id)}`,
    label: spec.label,
  };
}

const catalogDestination = (type) => {
  if (CATALOG_PAGE_TYPES.includes(type)) return { path: '/virtual-catalogs', label: 'View Catalog' };
  if (type === 'product_line') return { path: '/resources/spec-sheets', label: 'View Line Sheet' };
  if (type === 'specification_sheet') return { path: '/resources/spec-sheets', label: 'View Spec Sheet' };
  if (type === 'technical_drawing') return { path: '/resources/spec-sheets', label: 'View Drawing' };
  if (SPEC_LIBRARY_TYPES.includes(type)) return { path: '/resources/spec-sheets', label: 'View Spec Sheet' };
  if (GUIDE_PAGE_TYPES.includes(type)) return { path: '/resources/guides', label: 'View Guide' };
  if (FINISH_GUIDE_TYPES.includes(type)) return { path: '/resources/finishes', label: 'View Finish Guide' };
  if (UPHOLSTERY_GUIDE_TYPES.includes(type)) return { path: '/resources/upholstery', label: 'View Upholstery Guide' };
  return null;
};

export function catalogPublicView(catalog) {
  if (!published(catalog) || catalog.id == null) return null;
  const dest = catalogDestination(getCatalogType(catalog));
  if (!dest) return null;
  return { href: `${dest.path}?doc=${encodeURIComponent(catalog.id)}`, label: dest.label };
}

const LEGAL_PAGES = {
  privacy_policy: { href: '/privacy', label: 'View Privacy Policy' },
  conditions_of_sale: { href: '/terms', label: 'View Terms' },
};

export function legalPublicView(doc) {
  if (!published(doc) || doc.id == null) return null;
  const type = doc.documentType || doc.document_type;
  if (LEGAL_PAGES[type]) return LEGAL_PAGES[type];
  if (!doc.slug) return null;
  return {
    href: `/general-information#${encodeURIComponent(doc.slug)}`,
    label: 'View Document',
  };
}

export function barstoolPublicView(row, publicEnabled) {
  const product = row?.product;
  if (!publicEnabled || !row?.is_customizable || !product?.slug) return null;
  return { href: barstoolCustomizeUrl(product), label: 'View Customizer' };
}
