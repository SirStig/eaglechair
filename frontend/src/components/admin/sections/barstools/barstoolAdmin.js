export const NUDGE_LIMIT = 40;

export const INPUT =
  'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all';
export const LABEL = 'block text-sm font-medium text-dark-200 mb-2';

export const CUTOUT_HELP =
  'Transparent PNG. Shoot the top and base from the same angle and scale, export both on the same canvas size, and line the seat joint up with the guide.';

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

/** Stage shape for BarstoolStage from a top record (admin or public) */
export const stageTop = (product, top) => ({
  name: product?.name,
  cutoutUrl: top?.cutout_url || null,
  photoUrl: product?.primary_image_url || product?.thumbnail || null,
  nudge: top?.nudge_y || 0,
});

export const stageBase = (base) =>
  base
    ? { name: base.name, cutoutUrl: base.cutout_url || null, photoUrl: base.photo_url || null, nudge: base.nudge_y || 0 }
    : null;
