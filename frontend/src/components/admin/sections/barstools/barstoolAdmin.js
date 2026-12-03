export { BARSTOOL_NUDGE_LIMIT as NUDGE_LIMIT } from '../../../barstools/BarstoolStage';
export const SCALE_MIN = 20;
export const SCALE_MAX = 200;

export const INPUT =
  'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all';
export const LABEL = 'block text-sm font-medium text-dark-200 mb-2';

export const CUTOUT_HELP =
  'Transparent PNG cropped close to the part. Shoot the top and base from the same angle, then use size and position below to line them up on the joint.';

export const formatAddOn = (cents) => {
  const value = (cents || 0) / 100;
  if (!value) return 'No add-on';
  const sign = value > 0 ? '+' : '−';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Name of the category or subcategory that turns "Change the base" on for a
 * product with these memberships, or null. Mirrors BarstoolService: a
 * subcategory decides for its own category; null inherits from the parent.
 * `tree` is the admin categories list (top level with children).
 */
export const baseCustomizerSource = (tree, categoryIds, subcategoryIds) => {
  const categories = new Map();
  const subcategories = new Map();
  for (const top of tree || []) {
    categories.set(top.id, { own: top.base_customizer, parent: null, name: top.name });
    for (const child of top.subcategories || []) {
      if (child.type === 'category') categories.set(child.id, { own: child.base_customizer, parent: top.id, name: child.name });
      else subcategories.set(child.id, { own: child.base_customizer, category: top.id, name: child.name });
    }
  }
  const categoryOn = (id) => {
    const seen = new Set();
    while (id != null && !seen.has(id)) {
      seen.add(id);
      const cat = categories.get(id);
      if (!cat) return false;
      if (cat.own != null) return cat.own;
      id = cat.parent;
    }
    return false;
  };
  const subs = [...new Set(subcategoryIds.filter(Boolean))].map((id) => subcategories.get(id)).filter(Boolean);
  const covered = new Set(subs.map((s) => s.category));
  const onSub = subs.find((s) => (s.own != null ? s.own : categoryOn(s.category)));
  if (onSub) return onSub.name;
  const onCat = [...new Set(categoryIds.filter(Boolean))].find((id) => !covered.has(id) && categoryOn(id));
  return onCat ? categories.get(onCat).name : null;
};

const placement = (record) => ({
  nudge: record?.nudge_y || 0,
  nudgeX: record?.nudge_x || 0,
  scale: record?.scale || 100,
});

/**
 * Stage shape for BarstoolStage from a top record (admin or public). The
 * top's own photo wins over `fallbackPhoto`, which defaults to the catalog
 * photo of the whole stool.
 */
export const stageTop = (product, top, fallbackPhoto) => ({
  name: product?.name,
  cutoutUrl: top?.cutout_url || null,
  photoUrl: top?.photo_url || fallbackPhoto || product?.primary_image_url || product?.thumbnail || null,
  ...placement(top),
});

export const stageBase = (base) =>
  base
    ? { name: base.name, cutoutUrl: base.cutout_url || null, photoUrl: base.photo_url || null, ...placement(base) }
    : null;

/** Stage drag result back into record fields */
export const movedPlacement = ({ nudge, nudgeX }) => ({ nudge_y: nudge, nudge_x: nudgeX });
