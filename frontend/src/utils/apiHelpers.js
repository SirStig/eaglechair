/**
 * Utility functions for handling backend API data
 * 
 * These utilities help convert between backend format (cents, timestamps, etc.)
 * and frontend display format (dollars, formatted dates, etc.)
 */

// ============================================================================
// Price Utilities
// ============================================================================

/**
 * Convert price from cents (backend) to dollars (frontend display)
 * @param {number} cents - Price in cents
 * @returns {number} Price in dollars
 */
export const centsToPrice = (cents) => {
  if (typeof cents !== 'number') return 0;
  return cents / 100;
};

/**
 * Convert price from dollars to cents (for backend)
 * @param {number} price - Price in dollars
 * @returns {number} Price in cents
 */
export const priceToCents = (price) => {
  if (typeof price !== 'number') return 0;
  return Math.round(price * 100);
};

/**
 * Format price in cents as currency string
 * @param {number} cents - Price in cents
 * @param {string} currency - Currency code (default: USD)
 * @returns {string} Formatted price string (e.g., "$89.99")
 */
export const formatPrice = (cents, currency = 'USD') => {
  const dollars = centsToPrice(cents);
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency,
  }).format(dollars);
};

/**
 * Get price range string
 * @param {number} minCents - Minimum price in cents
 * @param {number} maxCents - Maximum price in cents
 * @returns {string} Formatted price range (e.g., "$89.99 - $129.99")
 */
export const formatPriceRange = (minCents, maxCents) => {
  if (!maxCents || minCents === maxCents) {
    return formatPrice(minCents);
  }
  return `${formatPrice(minCents)} - ${formatPrice(maxCents)}`;
};

export const formatPriceOrNoListPrice = (cents) => {
  const c = ensurePriceCents(cents ?? 0);
  if (!c || c <= 0) return 'No List Price';
  return formatPrice(c);
};

export const ensurePriceCents = (value) => {
  const n = Number(value);
  if (Number.isNaN(n)) return 0;
  if (n > 0 && n < 10000 && n !== Math.floor(n))
    return Math.round(n * 100);
  return Math.round(n);
};

// ============================================================================
// Image Utilities
// ============================================================================

/**
 * Resolve image URL from various formats
 * Handles different formats:
 * - Object: {url: "path/to/image.jpg", type: "primary"}
 * - String: "path/to/image.jpg" or "/uploads/path/to/image.jpg"
 * - URL: "https://example.com/image.jpg"
 * 
 * Special handling for legacy wp-content URLs:
 * - wp-content URLs are redirected to www.eaglechair.com (original site)
 * - Other URLs use joshua.eaglechair.com (current site)
 * 
 * @param {string|object} imageData - Image URL string or object with url property
 * @returns {string} Resolved image URL
 */
export const resolveImageUrl = (imageData) => {
  // Handle null/undefined
  if (!imageData) return '/placeholder.svg';

  // Helper function to process URL string
  const processUrl = (url) => {
    // External URL (starts with http/https)
    if (url.startsWith('http')) {
      // Check if it's a wp-content URL that needs to be fixed
      // e.g., https://joshua.eaglechair.com/uploads//wp-content/...
      if (url.includes('/wp-content/uploads/')) {
        // Extract the wp-content path and redirect to original site
        const wpContentPath = url.substring(url.indexOf('/wp-content/'));
        return `https://www.eaglechair.com${wpContentPath}`;
      }
      return url;
    }

    // Handle temporary catalog images (from virtual catalog uploads)
    // These are stored in frontend/tmp/images/ and served by frontend web server
    if (url.startsWith('/tmp/')) {
      // Images are served directly from frontend tmp directory
      // Dev: Vite dev server serves from frontend/tmp/
      // Prod: Web server (nginx/apache) serves from /home/dh_wmujeb/joshua.eaglechair.com/tmp/
      return url;  // Return as-is, frontend will serve it
    }

    // Handle wp-content paths (from seeded content)
    if (url.includes('/wp-content/uploads/') || url.includes('wp-content/uploads/')) {
      // Extract just the wp-content portion
      const wpContentPath = url.includes('/wp-content/')
        ? url.substring(url.indexOf('/wp-content/'))
        : `/wp-content/${url.substring(url.indexOf('wp-content/'))}`;
      // Point to original site for legacy WordPress content
      return `https://www.eaglechair.com${wpContentPath}`;
    }

    // Already has /uploads prefix - in dev, Vite proxy will forward to backend
    // In production, we add the full domain
    if (url.startsWith('/uploads')) {
      // In development, use as-is (Vite proxy handles it)
      if (import.meta.env.DEV) {
        return url;
      }
      // Production: add domain
      return `https://joshua.eaglechair.com${url}`;
    }

    // Relative path - add /uploads prefix
    const urlPath = url.startsWith('/') ? url : `/uploads/${url}`;

    // In development, return as-is (Vite proxy handles it)
    if (import.meta.env.DEV) {
      return urlPath;
    }

    // Production: add domain
    return `https://joshua.eaglechair.com${urlPath}`;
  };

  // Handle object format {url: "...", type: "...", ...}
  if (typeof imageData === 'object' && imageData.url) {
    return processUrl(imageData.url);
  }

  // Handle string URL
  if (typeof imageData === 'string') {
    return processUrl(imageData);
  }

  return '/placeholder.svg';
};

/**
 * Renditions the backend writes next to every raster upload under
 * /uploads/images/ (backend/services/media_service.py — keep in sync):
 *   `{stem}.w32.webp`      tiny file kept for other clients; the site does not show it
 *   `{stem}.w{N}.webp`     sharp ladder, low width to high (320 … 2400)
 *   `{stem}.full.webp`     full resolution (a .webp original is its own)
 * The original upload is kept untouched at full resolution.
 */
export const IMAGE_VARIANT_WIDTHS = [320, 640, 1024, 1600, 2400];
export const IMAGE_PLACEHOLDER_WIDTH = 32;

/**
 * `sizes` for CategoryTile images (Products dropdown + home page grid).
 * The tiles are tall (500-700px) object-cover columns, so on sm+ the painted
 * image width is driven by the tile height rather than the column width;
 * hint ~1024px there so landscape banners stay sharp.
 */
export const CATEGORY_TILE_IMAGE_SIZES = '(min-width: 640px) 1024px, 100vw';

// Master formats the backend generates variants for
// (backend/services/media_service.py TRANSFORMABLE_EXTENSIONS).
const VARIANT_SOURCE_EXT_RE = /\.(jpe?g|png|webp|tiff?|bmp)$/i;
const VARIANT_URL_RE = /\.(w\d+|full)\.webp$/i;

/**
 * Resolve an image reference only when it still needs resolving.
 * resolveImageUrl() is idempotent for absolute URLs, but it would mangle
 * data:/blob: URLs and rewrite local static paths (/assets, /placeholder.svg)
 * to the production origin, so those are passed through untouched.
 * @param {string|object} imageData
 * @returns {string|null}
 */
export const ensureResolvedImageUrl = (imageData) => {
  if (!imageData) return null;
  if (typeof imageData === 'string') {
    if (/^(data|blob):/i.test(imageData)) return imageData;
    if (
      imageData.startsWith('/') &&
      !imageData.startsWith('/uploads') &&
      !imageData.includes('/wp-content/')
    ) {
      return imageData;
    }
  }
  return resolveImageUrl(imageData);
};

/**
 * Rendition URLs for an uploaded raster image, derived from its URL.
 *
 * Returns null when renditions don't apply: data:/blob: URLs, external or
 * legacy URLs (e.g. wp-content on www.eaglechair.com), /tmp/, /assets/,
 * placeholders, SVG/GIF, URLs that already point at a rendition, or anything
 * not under /uploads/images/.
 *
 * @param {string|object} url - Image URL (raw or already resolved)
 * @returns {{srcSet: string, placeholder: string, full: string, widths: number[]}|null}
 */
export const getImageRenditions = (url) => {
  const resolved = ensureResolvedImageUrl(url);
  if (!resolved || typeof resolved !== 'string') return null;
  if (/^(data|blob):/i.test(resolved)) return null;

  const isAbsolute = /^(https?:)?\/\//i.test(resolved);
  let origin = '';
  let pathname;
  try {
    // Parsing also drops query string / hash and percent-encodes spaces,
    // which would otherwise break srcset parsing.
    const parsed = new URL(resolved, 'http://relative.invalid');
    pathname = parsed.pathname;
    if (isAbsolute) {
      origin = resolved.startsWith('//') ? `//${parsed.host}` : parsed.origin;
    }
  } catch {
    return null;
  }

  if (!pathname.startsWith('/uploads/images/')) return null;
  if (VARIANT_URL_RE.test(pathname)) return null;
  if (!VARIANT_SOURCE_EXT_RE.test(pathname)) return null;

  const base = `${origin}${pathname.replace(/\.[^./]+$/, '')}`;
  return {
    srcSet: IMAGE_VARIANT_WIDTHS.map((w) => `${base}.w${w}.webp ${w}w`).join(', '),
    placeholder: `${base}.w${IMAGE_PLACEHOLDER_WIDTH}.webp`,
    full: /\.webp$/i.test(pathname) ? `${origin}${pathname}` : `${base}.full.webp`,
    widths: IMAGE_VARIANT_WIDTHS,
  };
};

/**
 * Build a srcset string for an uploaded raster image using the backend's
 * pre-generated WebP width variants (see getImageRenditions).
 *
 * @param {string|object} url - Image URL (raw or already resolved)
 * @returns {string|null} srcset value, e.g. ".../foo.w320.webp 320w, ..."
 */
export const getImageSrcSet = (url) => getImageRenditions(url)?.srcSet ?? null;

/**
 * URL of one width rung inside a getImageRenditions() result.
 * @param {{srcSet?: string}|null} renditions
 * @param {number} width
 * @returns {string|null}
 */
export const variantUrl = (renditions, width) => {
  if (!renditions?.srcSet) return null;
  const suffix = ` ${width}w`;
  const entry = renditions.srcSet.split(', ').find((part) => part.endsWith(suffix));
  return entry ? entry.slice(0, -suffix.length) : null;
};

/**
 * CSS pixel width implied by an `<img sizes>` list, for the current viewport.
 * Returns 0 during SSR so the first HTML src is the smallest sharp rung.
 * @param {string} [sizes]
 * @returns {number}
 */
export const slotCssPx = (sizes) => {
  if (typeof window === 'undefined') return 0;
  const viewport = window.innerWidth || 0;
  if (!sizes) return viewport;
  for (const part of sizes.split(',')) {
    const match = part.trim().match(/^(?:\(([^)]*)\))?\s*([\d.]+)(px|vw)$/i);
    if (!match) continue;
    const [, query, raw, unit] = match;
    if (query && (typeof window.matchMedia !== 'function' || !window.matchMedia(`(${query})`).matches)) {
      continue;
    }
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) continue;
    return unit.toLowerCase() === 'vw' ? (viewport * n) / 100 : n;
  }
  return viewport;
};

/**
 * Device pixels the slot needs: the larger of the sizes hint and the laid-out
 * box, times the screen density.
 * @param {string} [sizes]
 * @param {Element|null} [element]
 * @returns {number}
 */
export const targetDevicePx = (sizes, element) => {
  const dpr = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1);
  const measured = element?.clientWidth > 0 ? element.clientWidth : 0;
  return Math.max(measured, slotCssPx(sizes)) * dpr;
};

/**
 * Sharp rungs to request for a slot, lowest width first, stopping at the
 * smallest variant that covers `targetPx`. The 32px file is never included.
 * `full` is only the last step when the slot is larger than the 2400px rung
 * (or when fullResolution is forced on).
 *
 * @param {{srcSet: string, full: string, widths: number[]}} renditions
 * @param {number} targetPx
 * @param {'auto'|boolean} [fullResolution]
 * @returns {{width: number, url: string}[]}
 */
export const selectImageLadder = (renditions, targetPx, fullResolution = 'auto') => {
  if (!renditions?.widths?.length) return [];
  const widths = renditions.widths;
  const target = Number.isFinite(targetPx) ? Math.max(0, targetPx) : 0;
  const largest = widths[widths.length - 1];
  const wantFull = fullResolution === true || (fullResolution !== false && target > largest * 1.1);
  const top = wantFull ? largest : (widths.find((w) => w >= target) ?? largest);
  const steps = [];
  for (const w of widths) {
    if (w > top) break;
    const url = variantUrl(renditions, w);
    if (url) steps.push({ width: w, url });
  }
  if (wantFull && renditions.full) {
    steps.push({ width: Number.POSITIVE_INFINITY, url: renditions.full });
  }
  return steps;
};

/** Smallest sharp rung (320px), or null when the URL has no ladder. */
export const firstSharpVariantUrl = (url) => {
  const renditions = getImageRenditions(url);
  return renditions ? variantUrl(renditions, renditions.widths[0]) : null;
};

/**
 * Ladder for a URL and a sizes hint. Null when renditions don't apply.
 * @returns {{width: number, url: string}[]|null}
 */
export const imageLadderFor = (url, sizes, fullResolution = 'auto', element = null) => {
  const renditions = getImageRenditions(url);
  if (!renditions) return null;
  return selectImageLadder(renditions, targetDevicePx(sizes, element), fullResolution);
};

/**
 * Get product image with fallback
 * @param {object} product - Product object from API
 * @param {number} index - Image index (default: 0 for primary)
 * @returns {string} Image URL
 */
export const getProductImage = (product, index = 0) => {
  if (product.primary_image_url)
    return resolveImageUrl(product.primary_image_url);
  if (product.image_url)
    return resolveImageUrl(product.image_url);
  if (product.thumbnail)
    return resolveImageUrl(product.thumbnail);
  if (product.primary_image)
    return resolveImageUrl(product.primary_image);
  if (product.images && Array.isArray(product.images) && product.images.length > 0) {
    const image = product.images[index] || product.images[0];
    return resolveImageUrl(image);
  }
  if (product.image)
    return resolveImageUrl(product.image);
  return '/placeholder.svg';
};

/**
 * Product view images: primary then hover angles (no gallery, no thumbnail)
 * @param {object} product - Product object from API
 * @returns {string[]} Array of image URLs
 */
export const getProductImages = (product) => {
  const primary = product.primary_image_url || product.primary_image || product.image_url || product.image;
  const primaryUrl = primary ? resolveImageUrl(primary) : null;
  const hoverList = Array.isArray(product.hover_images) ? product.hover_images.map(img => resolveImageUrl(img)) : [];
  // Product views: primary + hover angles only. Gallery images (installs, extra
  // photos) belong to the Gallery section, never the hero or the hover rotation.
  const combined = [primaryUrl, ...hoverList].filter(Boolean);
  const seen = new Set();
  const deduped = combined.filter(url => {
    if (seen.has(url)) return false;
    seen.add(url);
    return true;
  });
  if (deduped.length > 0) return deduped;
  if (product.thumbnail) return [resolveImageUrl(product.thumbnail)];
  return ['/placeholder.svg'];
};

/**
 * Get product hover images for carousel (primary + hover_images array from API)
 * @param {object} product - Product object from API
 * @returns {string[]} Array of hover image URLs (primary first, then hover_images)
 */
export const getProductHoverImages = (product) => {
  const primaryImage = getProductImage(product, 0);
  if (product.hover_images && Array.isArray(product.hover_images) && product.hover_images.length > 0) {
    const hoverUrls = product.hover_images.map(img => resolveImageUrl(img));
    const unique = new Set([primaryImage, ...hoverUrls]);
    return Array.from(unique);
  }
  if (product.images && Array.isArray(product.images)) {
    const typeHover = product.images
      .filter(img => img && (img.type === 'hover' || (typeof img === 'object' && img.type === 'hover')))
      .map(img => resolveImageUrl(img));
    if (typeHover.length > 0) {
      return [primaryImage, ...typeHover];
    }
  }
  return [primaryImage];
};

/**
 * Get only gallery images (product.images), excluding primary, hover, and thumbnail.
 * @param {object} product - Product object from API
 * @returns {string[]} Array of gallery image URLs
 */
export const getProductGalleryImages = (product) => {
  if (!product?.images || !Array.isArray(product.images)) return [];
  const primary = product.primary_image_url || product.primary_image || product.image_url || product.image;
  const primaryUrl = primary ? resolveImageUrl(primary) : null;
  const hoverUrls = new Set(
    Array.isArray(product.hover_images)
      ? product.hover_images.map(img => resolveImageUrl(img))
      : []
  );
  if (primaryUrl) hoverUrls.add(primaryUrl);
  if (product.thumbnail) hoverUrls.add(resolveImageUrl(product.thumbnail));
  const galleryUrls = product.images.map(img => resolveImageUrl(img));
  return galleryUrls.filter(url => url && !hoverUrls.has(url));
};

export const variationHasOwnImage = (v) => {
  if (!v) return false;
  if (v.primary_image_url) return true;
  let arr = v.images;
  if (typeof arr === 'string') {
    try {
      arr = JSON.parse(arr);
    } catch {
      arr = [];
    }
  }
  return Array.isArray(arr) && arr.length > 0;
};

// ============================================================================
// File Utilities
// ============================================================================

/**
 * Format file size from bytes to human-readable format
 * @param {number} bytes - File size in bytes
 * @param {number} decimals - Number of decimal places (default: 2)
 * @returns {string} Formatted file size (e.g., "1.5 MB", "500 KB", "2.3 GB")
 */
export const formatFileSize = (bytes, decimals = 2) => {
  if (!bytes || bytes === 0) return '0 Bytes';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
};

/**
 * Resolve API URL for use in img src, fetch, etc.
 * Uses VITE_API_BASE_URL when frontend and API are on different origins.
 * @param {string} path - API path (e.g. /api/v1/content/catalogs/1/pdf-thumbnail)
 * @returns {string} Full URL when API base is set, else relative path
 */
export const resolveApiUrl = (path) => {
  const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${cleanPath}` : cleanPath;
};

/**
 * Resolve file URL from various formats (similar to resolveImageUrl)
 * Handles PDF and document files
 * @param {string} fileUrl - File URL string
 * @returns {string} Resolved file URL
 */
export const resolveFileUrl = (fileUrl) => {
  if (!fileUrl) return '';

  // Helper function to process URL string
  const processUrl = (url) => {
    // External URL (starts with http/https)
    if (url.startsWith('http')) {
      return url;
    }

    // Already has /uploads prefix - in dev, Vite proxy will forward to backend
    // In production, we add the full domain
    if (url.startsWith('/uploads')) {
      // In development, use as-is (Vite proxy handles it)
      if (import.meta.env.DEV) {
        return url;
      }
      // Production: add domain
      return `https://joshua.eaglechair.com${url}`;
    }

    // Relative path - add /uploads prefix
    const urlPath = url.startsWith('/') ? url : `/uploads/${url}`;

    // In development, return as-is (Vite proxy handles it)
    if (import.meta.env.DEV) {
      return urlPath;
    }

    // Production: add domain
    return `https://joshua.eaglechair.com${urlPath}`;
  };

  return processUrl(fileUrl);
};

// ============================================================================
// Date/Time Utilities
// ============================================================================

/**
 * Format ISO datetime string to local date
 * @param {string} isoString - ISO datetime string from backend
 * @param {object} options - Intl.DateTimeFormat options
 * @returns {string} Formatted date string
 */
export const formatDate = (isoString, options = {}) => {
  if (!isoString) return '';

  const defaultOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  };

  const date = new Date(isoString);
  return new Intl.DateTimeFormat('en-US', { ...defaultOptions, ...options }).format(date);
};

/**
 * Format ISO datetime string to relative time (e.g., "2 days ago")
 * @param {string} isoString - ISO datetime string from backend
 * @returns {string} Relative time string
 */
export const formatRelativeTime = (isoString) => {
  if (!isoString) return '';

  const date = new Date(isoString);
  const now = new Date();
  const diffMs = now - date;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'just now';
  if (diffMin < 60) return `${diffMin} minute${diffMin !== 1 ? 's' : ''} ago`;
  if (diffHour < 24) return `${diffHour} hour${diffHour !== 1 ? 's' : ''} ago`;
  if (diffDay < 30) return `${diffDay} day${diffDay !== 1 ? 's' : ''} ago`;

  return formatDate(isoString);
};

// ============================================================================
// Data Transformation Utilities
// ============================================================================

/**
 * Transform backend product to frontend format with legacy support
 * @param {object} product - Product from backend API
 * @returns {object} Product with both new and legacy fields
 */
export const transformProduct = (product) => {
  // Handle category field - can be object or string
  const categoryName = typeof product.category === 'object' ? product.category?.name : product.category;
  const categoryId = typeof product.category === 'object' ? product.category?.id : product.category_id;
  const categorySlug = typeof product.category === 'object' ? product.category?.slug : null;
  const parentCategorySlug = typeof product.category === 'object' ? product.category?.parent_slug : null;

  return {
    ...product,
    // Add legacy fields for backward compatibility
    price: centsToPrice(product.base_price),
    priceRange: product.msrp ? {
      min: centsToPrice(product.base_price),
      max: centsToPrice(product.msrp),
    } : undefined,
    image: getProductImage(product),
    featured: product.is_featured,
    // Ensure category_id is accessible even if category is an object
    category_id: categoryId,
    // Add categoryName for easy access
    categoryName: categoryName,
    categorySlug: categorySlug,
    parentCategorySlug: parentCategorySlug,
  };
};

/**
 * Transform array of backend products
 * @param {object[]} products - Array of products from backend
 * @returns {object[]} Transformed products
 */
export const transformProducts = (products) => {
  if (!Array.isArray(products)) return [];
  return products.map(transformProduct);
};

/**
 * Transform backend category to frontend format
 * @param {object} category - Category from backend API
 * @returns {object} Category with legacy fields
 */
export const transformCategory = (category) => {
  return {
    ...category,
    // Add legacy field
    image: category.icon_url || category.banner_image_url,
  };
};

/**
 * Transform paginated response
 * @param {object} response - Paginated response from backend
 * @param {function} itemTransformer - Optional transformer for items
 * @returns {object} Transformed paginated response
 */
export const transformPaginatedResponse = (response, itemTransformer = null) => {
  if (!response) return { items: [], total: 0, page: 1, page_size: 20, total_pages: 0 };

  return {
    ...response,
    items: itemTransformer ? response.items.map(itemTransformer) : response.items,
  };
};

// ============================================================================
// Validation Utilities
// ============================================================================

/**
 * Build product URL with category path
 * @param {object} product - Product object with category info
 * @param {number} [variationId] - Optional variation ID to pre-select on product page
 * @returns {string} Product URL path
 */
export const buildProductUrl = (product, variationId) => {
  if (!product) return '/products';

  let path;
  const categoryObj = typeof product.category === 'object' ? product.category : null;
  // Slugs are model numbers too ("6246WB.P"), so keep the segment URL-safe
  const productSegment = encodeURIComponent(product.slug || product.id);

  if (categoryObj) {
    if (categoryObj.parent_id && categoryObj.parent_slug) {
      path = `/products/${categoryObj.parent_slug}/${categoryObj.slug}/${productSegment}`;
    } else if (categoryObj.slug) {
      path = `/products/${categoryObj.slug}/uncategorized/${productSegment}`;
    } else {
      path = `/products/${productSegment}`;
    }
  } else if (product.parentCategorySlug && product.categorySlug) {
    path = `/products/${product.parentCategorySlug}/${product.categorySlug}/${productSegment}`;
  } else {
    path = `/products/${productSegment}`;
  }

  if (variationId) {
    const sep = path.includes('?') ? '&' : '?';
    path += `${sep}variation=${variationId}`;
  }
  return path;
};

/**
 * Check if product has valid price
 * @param {object} product - Product object
 * @returns {boolean} True if product has valid price
 */
export const hasValidPrice = (product) => {
  return product && typeof product.base_price === 'number' && product.base_price > 0;
};

/**
 * Check if product is in stock
 * @param {object} product - Product object
 * @returns {boolean} True if product is in stock
 */
export const isInStock = (product) => {
  if (!product) return false;
  const status = formatStockStatus(product.stock_status).toLowerCase();
  return status === 'in stock' || status === 'available';
};

const STOCK_STATUS_LABELS = {
  instock: 'In Stock',
  available: 'Available',
  lowstock: 'Low Stock',
  outofstock: 'Out of Stock',
  backorder: 'Backorder',
  preorder: 'Pre-Order',
  madetoorder: 'Made to Order',
  customonly: 'Custom Only',
  discontinued: 'Discontinued',
};

/**
 * Turn a stored stock status (e.g. "instock", "in_stock", "OUT OF STOCK")
 * into display prose (e.g. "In Stock", "Out of Stock").
 * @param {string} status - Raw stock status
 * @returns {string} Display label, or '' when empty
 */
export const formatStockStatus = (status) => {
  if (!status) return '';
  const key = String(status).toLowerCase().replace(/[^a-z]/g, '');
  if (STOCK_STATUS_LABELS[key]) return STOCK_STATUS_LABELS[key];
  return String(status)
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
};

/**
 * Check if product is custom/made-to-order
 * @param {object} product - Product object
 * @returns {boolean} True if product is custom
 */
export const isCustomProduct = (product) => {
  return product?.is_custom_only === true ||
    product?.stock_status?.toLowerCase().includes('made to order');
};

// ============================================================================
// Export all utilities
// ============================================================================

export default {
  // Price
  centsToPrice,
  priceToCents,
  formatPrice,
  formatPriceRange,
  formatPriceOrNoListPrice,
  ensurePriceCents,

  // Images
  resolveImageUrl,
  ensureResolvedImageUrl,
  getImageRenditions,
  getImageSrcSet,
  variantUrl,
  slotCssPx,
  targetDevicePx,
  selectImageLadder,
  firstSharpVariantUrl,
  imageLadderFor,
  getProductImage,
  getProductImages,
  getProductHoverImages,
  getProductGalleryImages,

  // Dates
  formatDate,
  formatRelativeTime,

  // Transformation
  transformProduct,
  transformProducts,
  transformCategory,
  transformPaginatedResponse,

  // URL building
  buildProductUrl,

  // Validation
  hasValidPrice,
  isInStock,
  formatStockStatus,
  isCustomProduct,
};
