import { useRef } from 'react';
import { ImageOff, Move } from 'lucide-react';
import ResponsiveImage from '../ui/ResponsiveImage';
import { resolveImageUrl } from '../../utils/apiHelpers';

// Seat-to-base joint line, percent from the stage top
export const BARSTOOL_JOINT_Y = 50;
// Height of each part's slot at 100% size, percent of the stage height
const SLOT_HEIGHT = 50;
export const BARSTOOL_NUDGE_LIMIT = 40;

const STAGE_SIZES = '(min-width: 1024px) 560px, 100vw';
const PHOTO_SIZES = '(min-width: 640px) 320px, 50vw';

const clampNudge = (value) => Math.max(-BARSTOOL_NUDGE_LIMIT, Math.min(BARSTOOL_NUDGE_LIMIT, Math.round(value)));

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
 * One cutout in its slot: the top rests on the joint line, the base hangs
 * from it. Size scales the slot height; nudges shift it in percent of the
 * stage. With `onMove`, the cutout can be dragged.
 */
const Cutout = ({ part, stageRef, priority, onMove }) => {
  const { kind, cutoutUrl, nudge = 0, nudgeX = 0, scale = 100 } = part;
  const height = (SLOT_HEIGHT * scale) / 100;
  const top = kind === 'top' ? BARSTOOL_JOINT_Y - height + nudge : BARSTOOL_JOINT_Y + nudge;
  const drag = useRef(null);

  const handlePointerDown = (e) => {
    if (!onMove || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, nudge, nudgeX };
  };

  const handlePointerMove = (e) => {
    const start = drag.current;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!start || !rect) return;
    onMove({
      nudge: clampNudge(start.nudge + ((e.clientY - start.y) / rect.height) * 100),
      nudgeX: clampNudge(start.nudgeX + ((e.clientX - start.x) / rect.width) * 100),
    });
  };

  const endDrag = () => { drag.current = null; };

  return (
    <div
      className={`absolute inset-x-0 ${
        onMove ? 'cursor-grab touch-none outline-dashed outline-1 outline-primary-500/50 active:cursor-grabbing' : 'pointer-events-none'
      } ${kind === 'top' ? 'z-10' : ''}`}
      style={{ top: `${top}%`, height: `${height}%`, left: `${nudgeX}%`, right: `${-nudgeX}%` }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <ResponsiveImage
        key={cutoutUrl}
        src={resolveImageUrl(cutoutUrl)}
        alt=""
        sizes={STAGE_SIZES}
        priority={priority}
        placeholder={false}
        draggable={false}
        className={`h-full w-full select-none object-contain ${kind === 'top' ? 'object-bottom' : 'object-top'} motion-safe:[animation:fadeIn_220ms_ease-out]`}
      />
    </div>
  );
};

/**
 * Barstool preview: top and base together.
 *
 * With a transparent cutout for both, they are stacked on a 3:4 stage: the
 * top's slot ends on the joint line and the base's slot starts there, each
 * sized and nudged by its own settings. Otherwise the top and base photos are
 * shown side by side and labeled.
 *
 * Cutouts skip mix-blend-mode: the multiply blend used for catalog photos
 * would wipe out their transparency.
 *
 * top / base: { name, cutoutUrl, photoUrl, nudge, nudgeX, scale }
 * onMoveTop / onMoveBase: ({ nudge, nudgeX }) => void, makes that cutout draggable
 */
const BarstoolStage = ({ top, base, showGuide = false, priority = false, onMoveTop, onMoveBase, className = '' }) => {
  const stageRef = useRef(null);
  const stacked = Boolean(top?.cutoutUrl && base?.cutoutUrl);

  if (!stacked) {
    return (
      <div className={`grid grid-cols-2 gap-3 sm:gap-4 ${className}`}>
        <Photo label="Top" name={top?.name} url={top?.photoUrl || top?.cutoutUrl} priority={priority} />
        <Photo label="Base" name={base?.name} url={base?.photoUrl || base?.cutoutUrl} />
      </div>
    );
  }

  const draggable = Boolean(onMoveTop || onMoveBase);

  return (
    <div className={className}>
      <div
        ref={stageRef}
        className="relative mx-auto aspect-[3/4] w-full max-w-xl overflow-hidden rounded-2xl border border-cream-200 bg-gradient-to-b from-white to-cream-50"
        role="img"
        aria-label={`${top.name || 'Barstool'} with ${base.name || 'selected'} base`}
      >
        <Cutout part={{ ...base, kind: 'base' }} stageRef={stageRef} priority={priority} onMove={onMoveBase} />
        <Cutout part={{ ...top, kind: 'top' }} stageRef={stageRef} priority={priority} onMove={onMoveTop} />
        {showGuide && (
          <div
            className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-dashed border-primary-500/80"
            style={{ top: `${BARSTOOL_JOINT_Y}%` }}
            aria-hidden="true"
          >
            <span className="absolute right-2 -translate-y-full rounded bg-primary-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
              Joint
            </span>
          </div>
        )}
      </div>
      {draggable && (
        <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-dark-300">
          <Move className="h-3.5 w-3.5" aria-hidden="true" />
          Drag the outlined {onMoveTop ? 'top' : 'base'} to move it. Use the size slider to make it bigger or smaller.
        </p>
      )}
    </div>
  );
};

export default BarstoolStage;
