import React, { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { clampTypedNumber, parseTypedNumber } from '../utils/portfolioMath';

/* Labelled form rows and range sliders shared by the Simulator tools */

interface FieldProps {
  label: string;
  value?: React.ReactNode;
  action?: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
}

export const Field: React.FC<FieldProps> = ({ label, value, action, hint, children }) => (
  <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
      <span className="font-semibold text-black">{label}</span>
      <div className="flex items-center gap-2">
        {action}
        {value !== undefined &&
          (typeof value === 'string' ? (
            <strong className="text-sm font-bold text-black font-sans tabular-nums">{value}</strong>
          ) : (
            value
          ))}
      </div>
    </div>
    {children}
    {hint && <p className="text-[11px] text-[#8E8E93]">{hint}</p>}
  </div>
);

interface SliderProps {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

// The track snaps to `step`, but its far end always maps to the exact `max` (e.g. R3,833.33)
export const Slider: React.FC<SliderProps> = ({ label, min, max, step, value, onChange }) => {
  const trackMax = min + Math.ceil((max - min) / step) * step;
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={trackMax}
      step={step}
      value={Math.min(value, max)}
      disabled={max <= min}
      onChange={(e) => onChange(Math.min(max, Number(e.target.value)))}
      className="w-full accent-[#007AFF] bg-[#E5E5EA] rounded-lg h-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
    />
  );
};

interface EditableValueProps {
  label: string; // what the number is, for screen readers
  display: string; // the formatted value shown on the pill, e.g. "R4 000,00/mo"
  value: number;
  min: number;
  max: number;
  decimals: number;
  prefix?: string; // shown beside the input while typing, e.g. "R"
  suffix?: string; // e.g. "/mo", "yrs", "% p.a."
  disabled?: boolean; // e.g. Privacy Mode, so typing never reveals a masked amount
  onChange: (value: number) => void;
}

const toDraft = (value: number, decimals: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(decimals);

/**
 * The value beside a slider, as a tappable pill: tap it to type an exact number (3833.33, 42, 21.5),
 * then Enter or tap away to apply it. It is rounded to the field's precision and kept inside the
 * slider's range, so the slider moves with it. Escape cancels.
 */
export const EditableValue: React.FC<EditableValueProps> = ({
  label,
  display,
  value,
  min,
  max,
  decimals,
  prefix,
  suffix,
  disabled,
  onChange,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);

  if (disabled) {
    return <strong className="text-sm font-bold text-black font-sans tabular-nums px-2 py-0.5">{display}</strong>;
  }

  const startEditing = () => {
    cancelled.current = false;
    // Render the input and focus it inside the tap itself, so iOS Safari opens the keyboard
    flushSync(() => {
      setDraft(toDraft(value, decimals));
      setEditing(true);
    });
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  const finish = () => {
    if (!cancelled.current) {
      const typed = parseTypedNumber(draft);
      if (typed !== null) onChange(clampTypedNumber(typed, min, max, decimals));
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <span className="inline-flex items-center gap-0.5 bg-[#767680]/18 rounded-lg px-2 py-0.5 text-sm font-bold text-black font-sans tabular-nums ring-2 ring-[#007AFF]/40">
        {prefix && <span className="text-[#8E8E93]">{prefix}</span>}
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          aria-label={`${label}, type an exact value`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              cancelled.current = true;
              e.currentTarget.blur();
            }
          }}
          style={{ width: `${Math.max(2, draft.length) + 0.5}ch` }}
          className="bg-transparent outline-none text-right p-0 m-0 font-bold"
        />
        {suffix && <span className="text-[#8E8E93] font-semibold">{suffix}</span>}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      aria-label={`${label}: ${display}, tap to type an exact value`}
      className="bg-[#767680]/10 hover:bg-[#767680]/18 rounded-lg px-2 py-0.5 cursor-text transition-colors text-sm font-bold text-black font-sans tabular-nums"
    >
      {display}
    </button>
  );
};
