/**
 * Shared admin form error feedback.
 *
 * apiClient rejects a normalized `{ message, status, data }` object. FastAPI
 * puts the useful text on `data.detail` (a string or a 422 loc/msg array).
 * Some callers still see a raw Axios error, so both shapes are read.
 */

const GENERIC_MESSAGES = new Set([
  'An error occurred',
  'Bad request',
  'Validation error',
  'Server error - Please try again later',
  'Resource not found',
  'Access forbidden',
  'Unauthorized',
  'Unauthorized - Please login',
  'Network error - Please check your connection',
]);

const LOC_SKIP = new Set(['body', 'query', 'path', 'header']);
const SKU_STOP = new Set(['is', 'already', 'required', 'missing', 'blank', 'empty', 'must', 'cannot', 'can', 'the']);

export function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === '';
}

/** `{ name: 'Product name' }` → `{ name: 'Product name is required.' }` for empty values. */
export function requiredErrors(values, labels) {
  const errors = {};
  Object.entries(labels).forEach(([key, label]) => {
    if (isBlank(values?.[key])) errors[key] = `${label} is required.`;
  });
  return errors;
}

export function responseBody(error) {
  if (!error || typeof error !== 'object') return null;
  const data = error.data ?? error.response?.data;
  return data && typeof data === 'object' ? data : null;
}

function cleanMsg(msg) {
  return String(msg || '').replace(/^Value error,\s*/i, '').trim();
}

export function formatDetail(detail) {
  if (detail == null || detail === '') return '';
  if (typeof detail === 'string') return detail.trim();
  if (Array.isArray(detail)) {
    return detail.map((item) => {
      if (typeof item === 'string') return item.trim();
      if (!item || typeof item !== 'object') return '';
      const loc = (item.loc || []).filter((part) => !LOC_SKIP.has(part));
      const msg = cleanMsg(item.msg);
      const field = loc.length ? String(loc[loc.length - 1]).replace(/_/g, ' ') : '';
      if (field && msg) return `${field}: ${msg}`;
      return msg || field;
    }).filter(Boolean).join('; ');
  }
  if (typeof detail === 'object' && typeof detail.message === 'string') return detail.message.trim();
  return '';
}

/** Human-readable server error. Falls back when the client only has a generic status message. */
export function apiErrorText(error, fallback = 'Save failed') {
  const data = responseBody(error);
  const fromDetail = formatDetail(data?.detail);
  if (fromDetail) return fromDetail;
  if (Array.isArray(data?.errors)) {
    const text = data.errors
      .map((item) => (item?.field && item?.message ? `${item.field}: ${item.message}` : item?.message))
      .filter(Boolean)
      .join('; ');
    if (text) return text;
  }
  const dataMessage = typeof data?.message === 'string' ? data.message.trim() : '';
  if (dataMessage && !GENERIC_MESSAGES.has(dataMessage)) return dataMessage;
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (message && !GENERIC_MESSAGES.has(message)) return message;
  return fallback;
}

function escapeReg(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentions(text, field) {
  const label = String(field).replace(/_/g, ' ');
  const re = new RegExp(`(?:^|[^a-z0-9])(?:${escapeReg(field)}|${escapeReg(label)})(?:[^a-z0-9]|$)`, 'i');
  return re.test(text);
}

/**
 * Map a FastAPI error onto known field keys.
 * 422 `loc` wins. A string detail is mapped when it names a field.
 * Variation rows (`variations.N.sku`) are left for `variationIssuesFromApi`.
 */
export function fieldErrorsFromApi(error, knownFields = []) {
  const known = [...knownFields].sort((a, b) => b.length - a.length);
  const errors = {};
  const data = responseBody(error);
  const detail = data?.detail;

  const assign = (field, msg) => {
    if (!field || !msg) return;
    const key = String(field);
    if (known.length && !known.includes(key)) return;
    if (!errors[key]) errors[key] = msg;
  };

  if (Array.isArray(detail)) {
    detail.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const loc = (item.loc || []).filter((part) => !LOC_SKIP.has(part));
      if (loc[0] === 'variations') return;
      const msg = cleanMsg(item.msg) || 'Invalid value.';
      const field = loc.length ? String(loc[loc.length - 1]) : '';
      if (field) assign(field, msg);
      else known.forEach((candidate) => { if (mentions(msg, candidate)) assign(candidate, msg); });
    });
  } else if (typeof detail === 'string' && detail.trim()) {
    known.forEach((field) => {
      if (mentions(detail, field)) errors[field] = detail.trim();
    });
  }

  if (Array.isArray(data?.errors)) {
    data.errors.forEach((item) => {
      if (item?.field && item?.message) assign(item.field, item.message);
    });
  }
  return errors;
}

/** Pull a SKU out of messages like `SKU "6246-WB" already exists`. */
export function extractSku(text) {
  if (!text || typeof text !== 'string') return null;
  const quoted = text.match(/sku\s+['"]([^'"]+)['"]/i);
  if (quoted?.[1]) return quoted[1].trim();
  const loose = text.match(/sku\s+([A-Za-z0-9][\w./-]*)\b/i);
  const value = loose?.[1]?.trim();
  if (value && !SKU_STOP.has(value.toLowerCase())) return value;
  if (/sku/i.test(text)) {
    const anyQuoted = text.match(/['"]([^'"]+)['"]/);
    if (anyQuoted?.[1] && !SKU_STOP.has(anyQuoted[1].toLowerCase())) return anyQuoted[1].trim();
  }
  return null;
}

/**
 * Variation-card errors keyed by `keyOf(variation, index)`.
 * Matches `loc` entries like `['body', 'variations', 0, 'sku']` and a SKU named in the message.
 */
export function variationIssuesFromApi(error, variations, keyOf) {
  const issues = {};
  const text = apiErrorText(error, '');
  const detail = responseBody(error)?.detail;

  const markIndex = (index, msg) => {
    const variation = variations?.[index];
    if (!Number.isInteger(index) || !variation) return;
    const key = keyOf(variation, index);
    if (!issues[key]) issues[key] = msg || text || 'Invalid SKU.';
  };

  if (Array.isArray(detail)) {
    detail.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const loc = (item.loc || []).filter((part) => !LOC_SKIP.has(part));
      const at = loc.indexOf('variations');
      if (at === -1 || loc.length < at + 3) return;
      const field = String(loc[at + 2]);
      if (field !== 'sku') return;
      markIndex(Number(loc[at + 1]), cleanMsg(item.msg) || text);
    });
  }

  const dataErrors = responseBody(error)?.errors;
  if (Array.isArray(dataErrors)) {
    dataErrors.forEach((item) => {
      const field = String(item?.field || '');
      const match = field.match(/variations\[(\d+)\]\.sku|variations\.(\d+)\.sku/);
      if (match) markIndex(Number(match[1] ?? match[2]), item.message);
    });
  }

  const sku = extractSku(text);
  if (sku) {
    (variations || []).forEach((variation, index) => {
      if (String(variation?.sku || '').trim().toLowerCase() === sku.toLowerCase()) {
        const key = keyOf(variation, index);
        if (!issues[key]) issues[key] = text || `SKU “${sku}” is already in use.`;
      }
    });
  } else if (/sku/i.test(text) && /required|blank|empty|missing/i.test(text)) {
    (variations || []).forEach((variation, index) => {
      if (isBlank(variation?.sku)) issues[keyOf(variation, index)] = 'SKU is required.';
    });
  }

  return issues;
}

/** Client checks for the product editor: required product fields, blank and repeated variation SKUs. */
export function productSaveErrors(formData, variations, keyOf) {
  const fields = requiredErrors(formData, {
    name: 'Product name',
    model_number: 'Model number',
    slug: 'Slug',
    category_id: 'Category',
  });
  const variationErrors = {};
  const seen = new Map();
  (variations || []).forEach((variation, index) => {
    const key = keyOf(variation, index);
    const sku = String(variation?.sku || '').trim();
    if (!sku) {
      variationErrors[key] = 'SKU is required.';
      return;
    }
    const norm = sku.toLowerCase();
    if (seen.has(norm)) {
      const message = `SKU “${sku}” is used more than once.`;
      variationErrors[key] = message;
      variationErrors[seen.get(norm)] = message;
    } else {
      seen.set(norm, key);
    }
  });
  return { fields, variationErrors };
}

export function invalidInputClass(hasError) {
  return hasError ? '!border-red-500 focus:!border-red-500 focus:!ring-red-500' : '';
}

export function focusFirstInvalid(root) {
  const scope = root && typeof root.querySelector === 'function'
    ? root
    : (typeof document !== 'undefined' ? document : null);
  if (!scope) return;
  const el = scope.querySelector('[aria-invalid="true"]');
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (typeof el.focus === 'function') {
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }
}
