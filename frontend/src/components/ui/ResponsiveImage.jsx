import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ensureResolvedImageUrl,
  getImageRenditions,
  selectImageLadder,
  targetDevicePx,
  variantUrl,
} from '../../utils/apiHelpers';

/**
 * Progressive <img> for uploads under /uploads/images/ (see getImageRenditions).
 *
 * Shows the smallest sharp rung (320px) as soon as it is ready, then swaps up
 * through 640 → 1024 → 1600 → 2400 as each better file decodes, and stops at
 * the rung that covers the slot. The 32px file is never painted and nothing
 * is blurred. `full` is only requested when the slot is larger than 2400px
 * (or `fullResolution` is forced), and only after the width ladder.
 *
 * Non-upload URLs (wp-content, /assets, svg, data:, ...) render as a plain img.
 * A missing rung falls through to the next one, then the original. The caller's
 * onError runs only if the original fails too.
 *
 * `sizes` picks the top of the ladder (same syntax as <img sizes>). `priority`
 * starts immediately at high fetch priority (LCP). `placeholder={false}` also
 * starts immediately (logos, cutouts, anything that must not wait for scroll).
 * `fullResolution` = 'auto' | true | false.
 *
 * A rung already decoded this session is shown sharp on the next mount.
 */

const LAZY_ROOT_MARGIN = '300px';

// Best rung decoded this session, keyed by the original URL.
const decodedRungs = new Map();

const pathOf = (url) => {
  if (!url) return '';
  try {
    return new URL(url, 'http://local').pathname;
  } catch {
    return String(url);
  }
};

const samePath = (a, b) => pathOf(a) === pathOf(b);

// Load an image off-DOM and resolve once decoded (or reject on error).
const preload = ({ src, fetchPriority }) => {
  const img = new Image();
  img.decoding = 'async';
  // Off-DOM images always fetch at low priority unless told otherwise.
  if (fetchPriority) img.fetchPriority = fetchPriority;
  img.src = src;
  const done = img.decode ? img.decode() : new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });
  return done.then(() => img);
};

const ResponsiveImage = ({
  src,
  sizes,
  alt = '',
  width,
  height,
  priority = false,
  fullResolution = 'auto',
  placeholder = true,
  loading,
  decoding = 'async',
  fetchpriority,
  onError,
  style,
  ...rest
}) => {
  const resolvedSrc = useMemo(() => ensureResolvedImageUrl(src) || undefined, [src]);
  const renditions = useMemo(() => getImageRenditions(resolvedSrc), [resolvedSrc]);
  const firstUrl = renditions ? variantUrl(renditions, renditions.widths[0]) : null;
  const immediate = priority || placeholder === false || loading === 'eager';

  const fresh = (forSrc) => {
    const hit = decodedRungs.get(forSrc);
    return {
      forSrc,
      shown: hit?.url || null,
      started: immediate || Boolean(hit),
      actual: hit?.actual || 0,
    };
  };

  const [view, setView] = useState(() => fresh(resolvedSrc));
  if (view.forSrc !== resolvedSrc) {
    setView(fresh(resolvedSrc));
  }
  const current = view.forSrc === resolvedSrc ? view : fresh(resolvedSrc);
  const { shown, started } = current;

  const bestActualRef = useRef(current.actual);
  const seenSrcRef = useRef(resolvedSrc);
  if (seenSrcRef.current !== resolvedSrc) {
    seenSrcRef.current = resolvedSrc;
    bestActualRef.current = current.actual;
  }

  const imgRef = useRef(null);
  const ladderRef = useRef([]);

  const setStarted = useCallback(() => setView((prev) => (
    prev.forSrc === resolvedSrc ? { ...prev, started: true } : prev
  )), [resolvedSrc]);
  const setShown = useCallback((url, actual) => setView((prev) => (
    prev.forSrc === resolvedSrc ? { ...prev, shown: url, actual, started: true } : prev
  )), [resolvedSrc]);

  // Below-the-fold images wait until they are near the viewport.
  useEffect(() => {
    if (!renditions || started) return undefined;
    const el = imgRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setStarted();
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        setStarted();
      }
    }, { rootMargin: LAZY_ROOT_MARGIN });
    observer.observe(el);
    return () => observer.disconnect();
  }, [renditions, started, resolvedSrc, setStarted]);

  // Fetch every rung up to the slot, in parallel. The smallest file finishes
  // first and is what the <img> is already showing; each larger decode swaps in.
  useEffect(() => {
    if (!renditions || !started) return undefined;
    let cancelled = false;
    let planned = 0;

    const consider = (step, actual) => {
      if (cancelled || !(actual > bestActualRef.current)) return;
      bestActualRef.current = actual;
      decodedRungs.set(resolvedSrc, { width: step.width, url: step.url, actual });
      setShown(step.url, actual);
    };

    const fetchLadder = () => {
      const target = targetDevicePx(sizes, imgRef.current);
      if (planned > 0 && target <= planned) return;
      planned = Math.max(planned, target);
      const ladder = selectImageLadder(renditions, target, fullResolution);
      ladderRef.current = ladder;
      const have = decodedRungs.get(resolvedSrc);
      ladder.forEach((step, index) => {
        if (have?.url === step.url) return;
        if (Number.isFinite(step.width) && have && step.width <= have.actual) return;
        preload({
          src: step.url,
          // The LCP image's first rung outranks everything else. Hidden
          // slides (caller fetchpriority="low") stay out of its way.
          fetchPriority: index === 0 && priority ? 'high' : (fetchpriority === 'low' ? 'low' : undefined),
        })
          .then((img) => {
            const actual = img.naturalWidth || (Number.isFinite(step.width) ? step.width : 0);
            consider(step, actual || 1);
          })
          .catch(() => { /* this rung 404s; the <img> onError walks to the next */ });
      });
    };

    fetchLadder();
    const el = imgRef.current;
    let observer;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => { if (!cancelled) fetchLadder(); });
      observer.observe(el);
    }
    return () => {
      cancelled = true;
      if (observer) observer.disconnect();
    };
  }, [renditions, started, resolvedSrc, sizes, fullResolution, priority, fetchpriority, setShown]);

  const handleLoad = (e) => {
    const actual = e.currentTarget.naturalWidth || 0;
    if (actual > bestActualRef.current) bestActualRef.current = actual;
    if (rest.onLoad) rest.onLoad(e);
  };

  const handleError = (e) => {
    const currentSrc = e.currentTarget.currentSrc || e.currentTarget.src;
    const ladder = ladderRef.current;
    const idx = ladder.findIndex((step) => samePath(step.url, currentSrc));
    const next = idx >= 0 ? ladder[idx + 1] : null;
    if (next) {
      setShown(next.url, bestActualRef.current);
      return;
    }
    if (resolvedSrc && !samePath(currentSrc, resolvedSrc)) {
      setShown(resolvedSrc, bestActualRef.current);
      return;
    }
    if (onError) onError(e);
  };

  const imgSrc = !renditions ? resolvedSrc : (started ? (shown || firstUrl) : undefined);
  // The file is chosen by us, so eager once we have decided to load it.
  // Non-upload images keep native lazy loading unless they are the LCP image.
  const eager = Boolean(priority || (renditions && started));

  return (
    <img
      {...rest}
      ref={imgRef}
      src={imgSrc}
      alt={alt}
      width={width}
      height={height}
      loading={loading ?? (eager ? 'eager' : 'lazy')}
      decoding={decoding}
      fetchpriority={fetchpriority ?? (priority ? 'high' : undefined)}
      style={style}
      onLoad={handleLoad}
      onError={handleError}
    />
  );
};

export default ResponsiveImage;
