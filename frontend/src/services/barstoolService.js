import apiClient from '../config/apiClient';

const ADMIN = '/api/v1/admin/barstools';

/** Public reads for the barstool base customizer */
export const barstoolService = {
  listTops: () => apiClient.get('/api/v1/barstools/tops'),
  getTop: (slug) => apiClient.get(`/api/v1/barstools/tops/${encodeURIComponent(slug)}`),
};

/**
 * Admin: shared bases, and per-product barstool settings. Which products are
 * barstools comes from the category "Change the base" switch.
 */
export const barstoolAdminService = {
  listBases: () => apiClient.get(`${ADMIN}/bases`),
  createBase: (data) => apiClient.post(`${ADMIN}/bases`, data),
  updateBase: (id, data) => apiClient.put(`${ADMIN}/bases/${id}`, data),
  deleteBase: (id) => apiClient.delete(`${ADMIN}/bases/${id}`),

  listProducts: (search) => apiClient.get(`${ADMIN}/products`, { params: { search: search || undefined } }),
  getProduct: (productId) => apiClient.get(`${ADMIN}/products/${productId}`),
  saveProduct: (productId, data) => apiClient.put(`${ADMIN}/products/${productId}`, data),
  batchProducts: (data) => apiClient.post(`${ADMIN}/products/batch`, data),
  batchBases: (data) => apiClient.post(`${ADMIN}/bases/batch`, data),
};

/** Customize page URL for a product, carrying the current selections */
export const barstoolCustomizeUrl = (product, { variationId, finishId, colorId, upholsteryId } = {}) => {
  const params = new URLSearchParams();
  if (variationId) params.set('variation', variationId);
  if (finishId) params.set('finish', finishId);
  if (colorId) params.set('color', colorId);
  if (upholsteryId) params.set('upholstery', upholsteryId);
  const query = params.toString();
  return `/customize/barstools/${encodeURIComponent(product.slug || product.id)}${query ? `?${query}` : ''}`;
};

export default barstoolService;
