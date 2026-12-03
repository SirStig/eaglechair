import { RotateCcw } from 'lucide-react';
import { NUDGE_LIMIT, SCALE_MAX, SCALE_MIN } from './barstoolAdmin';

const SliderField = ({ id, label, value, display, min, max, defaultValue, onChange, disabled, help }) => (
  <div>
    <div className="mb-2 flex items-center justify-between">
      <label className="text-sm font-medium text-dark-200" htmlFor={id}>{label}</label>
      <div className="flex items-center gap-2">
        <span className="min-w-[3.5rem] text-right text-sm tabular-nums text-dark-100">{display}</span>
        {value !== defaultValue && (
          <button
            type="button"
            onClick={() => onChange(defaultValue)}
            disabled={disabled}
            className="rounded p-1 text-dark-300 hover:bg-dark-700 hover:text-dark-50"
            title={`Reset to ${defaultValue}`}
            aria-label={`Reset ${label.toLowerCase()}`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={1}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary-500"
    />
    {help && <p className="mt-1 text-xs text-dark-400">{help}</p>}
  </div>
);

const signed = (value) => `${value > 0 ? '+' : ''}${value}%`;

/**
 * Size and position of a cutout on the preview stage. `value` holds
 * scale, nudge_y and nudge_x; `onChange` receives the changed fields.
 */
export const PlacementFields = ({ id, value, onChange, disabled }) => (
  <div className="space-y-4">
    <SliderField
      id={`${id}-scale`}
      label="Size"
      value={value.scale}
      display={`${value.scale}%`}
      min={SCALE_MIN}
      max={SCALE_MAX}
      defaultValue={100}
      onChange={(scale) => onChange({ scale })}
      disabled={disabled}
    />
    <SliderField
      id={`${id}-nudge-y`}
      label="Up / down"
      value={value.nudge_y}
      display={signed(value.nudge_y)}
      min={-NUDGE_LIMIT}
      max={NUDGE_LIMIT}
      defaultValue={0}
      onChange={(nudge_y) => onChange({ nudge_y })}
      disabled={disabled}
      help="Negative moves it up."
    />
    <SliderField
      id={`${id}-nudge-x`}
      label="Left / right"
      value={value.nudge_x}
      display={signed(value.nudge_x)}
      min={-NUDGE_LIMIT}
      max={NUDGE_LIMIT}
      defaultValue={0}
      onChange={(nudge_x) => onChange({ nudge_x })}
      disabled={disabled}
      help="You can also drag the cutout in the preview."
    />
  </div>
);

export const StatusPill = ({ active, activeLabel = 'Active', inactiveLabel = 'Hidden' }) => (
  <span className={`rounded px-2 py-0.5 text-xs ${active ? 'bg-green-900/30 text-green-400' : 'bg-dark-700 text-dark-300'}`}>
    {active ? activeLabel : inactiveLabel}
  </span>
);
