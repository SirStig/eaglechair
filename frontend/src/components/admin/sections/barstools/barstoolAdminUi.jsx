import { RotateCcw } from 'lucide-react';
import { NUDGE_LIMIT } from './barstoolAdmin';

/** Vertical offset slider for a cutout, in percent of the stage height */
export const NudgeField = ({ id, value, onChange, disabled }) => (
  <div>
    <div className="mb-2 flex items-center justify-between">
      <label className="text-sm font-medium text-dark-200" htmlFor={id}>Vertical nudge</label>
      <div className="flex items-center gap-2">
        <span className="min-w-[3.5rem] text-right text-sm tabular-nums text-dark-100">
          {value > 0 ? `+${value}` : value}%
        </span>
        {value !== 0 && (
          <button
            type="button"
            onClick={() => onChange(0)}
            disabled={disabled}
            className="rounded p-1 text-dark-300 hover:bg-dark-700 hover:text-dark-50"
            title="Reset to 0"
            aria-label="Reset nudge"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
    <input
      id={id}
      type="range"
      min={-NUDGE_LIMIT}
      max={NUDGE_LIMIT}
      step={1}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-primary-500"
    />
    <p className="mt-1 text-xs text-dark-400">Moves the cutout up (negative) or down (positive) on the preview stage.</p>
  </div>
);

export const StatusPill = ({ active, activeLabel = 'Active', inactiveLabel = 'Hidden' }) => (
  <span className={`rounded px-2 py-0.5 text-xs ${active ? 'bg-green-900/30 text-green-400' : 'bg-dark-700 text-dark-300'}`}>
    {active ? activeLabel : inactiveLabel}
  </span>
);
