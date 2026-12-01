/**
 * The barstool base picked for a cart / quote line, from either a guest cart
 * item (customizations.barstool_base) or a backend cart / quote item
 * (selected_barstool_base_id + barstool_base_name snapshot).
 *
 * Returns { id, name, priceCents } or null.
 */
export const lineBarstoolBase = (item) => {
  if (!item) return null;
  const guest = item.customizations?.barstool_base;
  if (guest?.id) {
    return { id: guest.id, name: guest.name, priceCents: guest.price_adjustment || 0 };
  }
  if (item.selected_barstool_base_id || item.barstool_base_name) {
    return {
      id: item.selected_barstool_base_id ?? null,
      name: item.barstool_base_name || 'Custom base',
      priceCents: item.customization_cost || 0,
    };
  }
  return null;
};

export const lineBarstoolBaseId = (item) =>
  item?.customizations?.barstool_base?.id ?? item?.customizations?.selected_barstool_base_id ?? item?.selected_barstool_base_id ?? null;
