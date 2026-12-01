import { ImageOff } from 'lucide-react';
import ResponsiveImage from '../ui/ResponsiveImage';
import { resolveImageUrl } from '../../utils/apiHelpers';

// Seat-to-base joint line in the admin preview, percent from the stage top
export const BARSTOOL_JOINT_Y = 50;

const STAGE_SIZES = '(min-width: 1024px) 560px, 100vw';
const PHOTO_SIZES = '(min-width: 640px) 320px, 50vw';

const nudgeStyle = (nudge) => (nudge ? { transform: `translateY(${nudge}%)` } : undefined);

const Photo = ({ label, name, url, priority }) => (
  <figure className="flex min-w-0 flex-col">
    <div className="relative aspect-[4/5] overflow-hidden rounded-xl border border-cream-200 bg-white">
      {url ? (
        <ResponsiveImage
          key={url}
          src={resolveImageUrl(url)}
          alt={name ? `${label}: ${name}` : label}
          sizes={PHOTO_SIZES}
          priority={priority}
          className="h-full w-full object-contain p-3 mix-blend-multiply motion-safe:[animation:fadeIn_200ms_ease-out]"
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-400">
          <ImageOff className="h-7 w-7" aria-hidden="true" />
          <span className="text-xs">No photo yet</span>
        </div>
      )}
    </div>
    <figcaption className="mt-2 min-w-0 text-center">
      <span className="block text-[11px] font-semibold uppercase tracking-[0.16em] text-primary-700">{label}</span>
      {name && <span className="block truncate text-sm text-slate-700">{name}</span>}
    </figcaption>
  </figure>
);

/**
 * Barstool preview: top and base together.
 *
 * With a transparent cutout for both, the two PNGs fill the same 3:4 stage,
 * base underneath, each shifted by its vertical nudge (percent of stage
 * height). Otherwise the real top and base photos are shown side by side
 * (stacked on narrow screens) and labeled.
 *
 * Cutouts skip mix-blend-mode: the multiply blend used for catalog photos
 * would wipe out their transparency.
 *
 * top / base: { name, cutoutUrl, photoUrl, nudge }
 */
const BarstoolStage = ({ top, base, showGuide = false, priority = false, className = '' }) => {
  const stacked = Boolean(top?.cutoutUrl && base?.cutoutUrl);

  if (!stacked) {
    return (
      <div className={`grid grid-cols-2 gap-3 sm:gap-4 ${className}`}>
        <Photo label="Top" name={top?.name} url={top?.photoUrl || top?.cutoutUrl} priority={priority} />
        <Photo label="Base" name={base?.name} url={base?.photoUrl || base?.cutoutUrl} />
      </div>
    );
  }

  return (
    <div
      className={`relative mx-auto aspect-[3/4] w-full max-w-xl overflow-hidden rounded-2xl border border-cream-200 bg-gradient-to-b from-white to-cream-50 ${className}`}
      role="img"
      aria-label={`${top.name || 'Barstool'} with ${base.name || 'selected'} base`}
    >
      <ResponsiveImage
        key={base.cutoutUrl}
        src={resolveImageUrl(base.cutoutUrl)}
        alt=""
        sizes={STAGE_SIZES}
        priority={priority}
        placeholder={false}
        className="absolute inset-0 h-full w-full object-contain motion-safe:[animation:fadeIn_220ms_ease-out]"
        style={nudgeStyle(base.nudge)}
      />
      <ResponsiveImage
        src={resolveImageUrl(top.cutoutUrl)}
        alt=""
        sizes={STAGE_SIZES}
        priority={priority}
        placeholder={false}
        className="absolute inset-0 h-full w-full object-contain"
        style={nudgeStyle(top.nudge)}
      />
      {showGuide && (
        <div
          className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-primary-500/80"
          style={{ top: `${BARSTOOL_JOINT_Y}%` }}
          aria-hidden="true"
        >
          <span className="absolute right-2 -translate-y-full rounded bg-primary-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
            Joint
          </span>
        </div>
      )}
    </div>
  );
};

export default BarstoolStage;
