import { useState, useCallback, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
// eslint-disable-next-line no-unused-vars
import { m } from 'framer-motion';
import Button from './Button';
import EditableWrapper from '../admin/EditableWrapper';
import ResponsiveImage from './ResponsiveImage';
import { ensureResolvedImageUrl } from '../../utils/apiHelpers';
import { safeHref } from '../../utils/safeUrl';
import SmartLink from './SmartLink';
import { useEditMode } from '../../contexts/useEditMode';

// Admin-only; fetched when the slide manager is opened
const HeroSlidesManager = lazy(() => import('../admin/HeroSlidesManager'));

const SLIDE_DURATION_MS = 9000;
const FADE_DURATION_MS = 1800;
const CTA_VARIANTS = new Set(['primary', 'secondary', 'outline']);

const HeroCarousel = ({ slides, onUpdateSlide, loading, renderSkeleton }) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [managerOpen, setManagerOpen] = useState(false);
  const { isEditMode } = useEditMode();

  const goNext = useCallback(() => {
    setCurrentIndex((prev) => (Math.min(prev, slides.length - 1) + 1) % slides.length);
  }, [slides.length]);

  // Slides advance when the active dot finishes filling (see onAnimationEnd
  // below), so the dot and the slide change stay in sync. CSS animations
  // also pause in background tabs, unlike timers.

  if (loading && renderSkeleton) return renderSkeleton();

  const manageButton = isEditMode && (
    <>
      <button
        type="button"
        onClick={() => setManagerOpen(true)}
        className="absolute right-4 top-[calc(var(--header-height)+1rem)] z-20 inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-editor-400/70 bg-dark-900/90 px-4 text-sm font-medium text-editor-100 shadow-lg backdrop-blur transition-colors hover:border-editor-300 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-editor-400"
      >
        Manage Slides ({slides?.length || 0})
      </button>
      {managerOpen && (
        <Suspense fallback={null}>
          <HeroSlidesManager isOpen={managerOpen} onClose={() => setManagerOpen(false)} slides={slides || []} />
        </Suspense>
      )}
    </>
  );

  if (!slides?.length) {
    // Editors still need a way to add the first slide
    return isEditMode ? (
      <div className="relative flex w-full h-screen h-[100dvh] items-center justify-center bg-dark-800 text-dark-200">
        <p>No hero slides. Use Manage Slides to add one.</p>
        {manageButton}
      </div>
    ) : null;
  }

  // Stays in range when slides are deleted while one of the last is showing
  const activeIndex = Math.min(currentIndex, slides.length - 1);
  const nextIndex = (activeIndex + 1) % slides.length;
  const prevIndex = (activeIndex - 1 + slides.length) % slides.length;

  return (
    <div className="relative w-full h-screen h-[100dvh] overflow-hidden">
      {manageButton}
      {slides.map((slide, index) => {
        // Only mount the image for the first, current, upcoming and outgoing
        // (still fading) slides, so hidden slides don't all download upfront.
        const mountImage = index === 0 || index === activeIndex || index === nextIndex || index === prevIndex;
        const imageSrc = slide.background_image_url || slide.image;
        // CMS links only render when they pass the URL policy
        const ctaText = slide.cta_text || slide.ctaText || slide.cta;
        const ctaLink = safeHref(slide.cta_link || slide.ctaLink);
        const ctaStyle = slide.cta_style || slide.ctaStyle;
        const ctaVariant = CTA_VARIANTS.has(ctaStyle) ? ctaStyle : 'primary';
        const secondaryText = slide.secondary_cta_text || slide.secondaryCtaText;
        const secondaryLink = safeHref(slide.secondary_cta_link || slide.secondaryCtaLink);
        return (
        <div
          key={slide.id ?? index}
          className="absolute inset-0"
          style={{
            opacity: index === activeIndex ? 1 : 0,
            pointerEvents: index === activeIndex ? 'auto' : 'none',
            zIndex: index === activeIndex ? 2 : 1,
            transition: `opacity ${FADE_DURATION_MS}ms cubic-bezier(0.4, 0, 0.2, 1)`,
          }}
        >
          <EditableWrapper
            id={`hero-slide-${slide.id ?? index}`}
            type="hero-slide"
            data={slide}
            onSave={(newData) => onUpdateSlide(slide.id, newData)}
            label={`Slide ${index + 1}`}
            className="w-full h-full"
          >
            <div className="relative w-full h-full min-h-full pt-[var(--header-height)]">
              {mountImage && imageSrc && (
                <ResponsiveImage
                  src={ensureResolvedImageUrl(imageSrc)}
                  sizes="100vw"
                  alt={slide.title}
                  className="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-center img-sharp"
                  priority={index === 0}
                  fetchpriority={index === 0 ? 'high' : 'low'}
                />
              )}
              <div className="absolute inset-0 bg-black/50" />

              <div className="absolute inset-0 flex items-end justify-start pb-[22vh] pl-[5vw] sm:pl-[8vw] md:pl-[10vw] lg:pl-[12vw]">
                <div className="container">
                  <div className="max-w-2xl">
                    <m.div
                      key={slide.id ?? index}
                      initial={{ opacity: 0, y: 24 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.15, duration: 0.7 }}
                      className="relative text-white text-left py-6 pr-8 sm:py-8 sm:pr-12"
                    >
                      <h1 className="text-2xl sm:text-3xl md:text-4xl font-semibold mb-3 sm:mb-4 leading-snug tracking-tight [text-shadow:0_0_24px_rgba(0,0,0,0.9),0_0_8px_rgba(0,0,0,0.8),0_2px_4px_rgba(0,0,0,0.9)]">
                        {slide.title}
                      </h1>
                      <p className="text-sm sm:text-base md:text-lg lg:text-xl text-white/95 leading-relaxed tracking-wide max-w-xl [text-shadow:0_0_12px_rgba(0,0,0,0.9),0_0_4px_rgba(0,0,0,0.8),0_1px_3px_rgba(0,0,0,0.9)]">
                        {slide.subtitle}
                      </p>
                      <div className="flex flex-wrap justify-start gap-3 mt-5 sm:mt-6">
                        {ctaText && (
                          <SmartLink to={ctaLink || '#'}>
                            <Button size="lg" variant={ctaVariant} className="px-8 sm:px-10 py-3.5 text-base">
                              {ctaText}
                            </Button>
                          </SmartLink>
                        )}
                        {secondaryText && secondaryLink && (
                          <SmartLink to={secondaryLink}>
                            <Button size="lg" variant="outline" className="px-8 sm:px-10 py-3.5 text-base">
                              {secondaryText}
                            </Button>
                          </SmartLink>
                        )}
                      </div>
                    </m.div>
                  </div>
                </div>
              </div>
            </div>
          </EditableWrapper>
        </div>
        );
      })}

      {slides.length > 1 && (
        <div className="absolute bottom-[8vh] left-1/2 -translate-x-1/2 z-10 flex items-center gap-1">
          {slides.map((slide, index) => {
            const isActive = index === activeIndex;
            return (
              <button
                key={slide.id ?? index}
                type="button"
                onClick={() => setCurrentIndex(index)}
                aria-label={`Go to slide ${index + 1}`}
                aria-current={isActive ? 'true' : undefined}
                className="group p-2.5 -m-0.5 cursor-pointer focus:outline-none"
              >
                <span
                  className={`relative block h-2.5 rounded-full overflow-hidden ring-1 ring-white/80 bg-white/15 shadow-[0_0_6px_rgba(0,0,0,0.6)] transition-[width] duration-300 group-hover:bg-white/40 group-focus-visible:ring-2 group-focus-visible:ring-white ${
                    isActive ? 'w-10' : 'w-2.5'
                  }`}
                >
                  {isActive && (
                    <span
                      // Re-keyed per index so the fill restarts on every slide change
                      key={activeIndex}
                      className="hero-dot-fill absolute inset-0 bg-white origin-left"
                      style={{ animation: `heroDotFill ${SLIDE_DURATION_MS}ms linear forwards` }}
                      onAnimationEnd={goNext}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default HeroCarousel;
