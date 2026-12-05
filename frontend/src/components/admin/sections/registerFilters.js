import { categoryTreeIds } from '../../../hooks/useProductTaxonomy';

export const modelLabel = (p) => [p.model_number, p.model_suffix].filter(Boolean).join(' ');

const listed = (ids, filter) => (filter === 'none' ? !ids.length : ids.includes(Number(filter)));

/**
 * Products matching the register filters.
 *
 * category / subcategory / family: '' = all, 'none' = has none (subcategory
 * and family; category has no "none"), otherwise an id. A category includes
 * its nested categories. status is 'all' | 'active' | 'inactive'. issue is
 * '' | 'any' | an issue key. includeInactive leaves inactive products out
 * when false. excludeIds drops those products from this result.
 */
export function filterRegisterProducts(products, {
  search = '',
  status = 'all',
  family = '',
  category = '',
  subcategory = '',
  issue = '',
  categories = [],
  includeInactive = true,
  excludeIds = [],
} = {}) {
  const term = search.trim().toLowerCase();
  const categoryIds = Number(category) ? categoryTreeIds(categories, Number(category)) : null;
  const excluded = new Set(excludeIds);
  return products.filter((p) => {
    if (excluded.has(p.id)) return false;
    if (!includeInactive && !p.is_active) return false;
    if (status === 'active' && !p.is_active) return false;
    if (status === 'inactive' && p.is_active) return false;
    if (family && !listed(p.family_ids || [], family)) return false;
    if (categoryIds && !(p.category_ids || []).some((id) => categoryIds.has(id))) return false;
    if (subcategory && !listed(p.subcategory_ids || [], subcategory)) return false;
    const issues = p.issues || [];
    if (issue === 'any' ? !issues.length : issue && !issues.includes(issue)) return false;
    if (!term) return true;
    const variations = p.variations || [];
    return (
      modelLabel(p).toLowerCase().includes(term)
      || (p.name || '').toLowerCase().includes(term)
      || (p.family_name || '').toLowerCase().includes(term)
      || variations.some((v) => (v.sku || '').toLowerCase().includes(term) || (v.name || '').toLowerCase().includes(term))
    );
  });
}
