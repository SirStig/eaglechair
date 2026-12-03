/**
 * Second check on links Eagle Chair chat receives (the server checks first).
 * Only same-origin site routes, our own files, tel: and mailto: survive.
 * Anything else is dropped, never rendered as a fallback href.
 */

const ROUTE_PREFIXES = [
  '/products',
  '/families/',
  '/find-a-rep',
  '/contact',
  '/quote-request',
  '/resources/',
  '/virtual-catalogs',
  '/customize/barstools',
  '/search',
];
const FILE_PREFIXES = ['/uploads/', '/static/', '/assets/'];
const SAFE_PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/\-?]*$/;
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/;

const isSamePath = (href) =>
  typeof href === 'string' &&
  href.length <= 600 &&
  !href.startsWith('//') &&
  !href.includes('\\') &&
  SAFE_PATH.test(href);

/** The href to render for a guide link, or null to drop it. */
export const safeHref = (kind, href) => {
  if (typeof href !== 'string') return null;
  const value = href.trim();
  switch (kind) {
    case 'route':
      return isSamePath(value) && ROUTE_PREFIXES.some((p) => value.startsWith(p)) ? value : null;
    case 'file':
      return isSamePath(value) && !value.includes('..') && FILE_PREFIXES.some((p) => value.startsWith(p))
        ? value
        : null;
    case 'tel':
      return /^tel:\+?[\d,]{7,}$/.test(value) ? value : null;
    case 'mailto':
      return value.startsWith('mailto:') && EMAIL.test(value.slice(7)) ? value : null;
    default:
      return null;
  }
};

/** Image sources: our own paths or https only. */
export const safeImage = (src) => {
  if (typeof src !== 'string') return null;
  if (src.startsWith('https://')) return src;
  return isSamePath(src) ? src : null;
};
