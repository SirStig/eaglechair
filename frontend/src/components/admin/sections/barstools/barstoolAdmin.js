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
