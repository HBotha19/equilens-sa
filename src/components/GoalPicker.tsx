import React, { useEffect, useState } from 'react';

export const GOAL_PRESETS = [500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000, 25_000_000, 100_000_000];
export const MIN_GOAL_ZAR = 10_000;
export const MAX_GOAL_ZAR = 1_000_000_000_000;

const trim = (n: number) => Number(n.toFixed(2)).toString();

/** "R500k", "R1M", "R2.5M", "R1.2B": a goal at a glance (masked in Privacy Mode) */
export function goalLabel(goal: number, hide = false): string {
  if (hide) return 'R••••';
  if (goal >= 1e9) return `R${trim(goal / 1e9)}B`;
  if (goal >= 1e6) return `R${trim(goal / 1e6)}M`;
  if (goal >= 1e3) return `R${trim(goal / 1e3)}k`;
  return `R${Math.round(goal)}`;
}

interface GoalPickerProps {
  value: number;
  onChange: (goal: number) => void;
  disabled?: boolean;
}

/** One-tap goal presets plus a custom Rand amount */
export const GoalPicker: React.FC<GoalPickerProps> = ({ value, onChange, disabled }) => {
  const isPreset = GOAL_PRESETS.includes(value);
  const [custom, setCustom] = useState(isPreset ? '' : String(Math.round(value)));
  const [customError, setCustomError] = useState<string | null>(null);

  useEffect(() => {
    if (GOAL_PRESETS.includes(value)) setCustom('');
  }, [value]);

  const applyCustom = (text: string) => {
    setCustom(text);
    const digits = text.replace(/[^\d]/g, '');
    if (!digits) {
      setCustomError(null);
      return;
    }
    const goal = Number(digits);
    if (goal < MIN_GOAL_ZAR || goal > MAX_GOAL_ZAR) {
      setCustomError('Choose between R10 000 and R1 trillion.');
      return;
    }
    setCustomError(null);
    onChange(goal);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Milestone goal">
        {GOAL_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            role="radio"
            aria-checked={value === preset}
            disabled={disabled}
            onClick={() => {
              setCustomError(null);
              onChange(preset);
            }}
            className={`px-3 py-1.5 rounded-full text-[13px] font-semibold tabular-nums cursor-pointer transition-colors disabled:opacity-50 ${
              value === preset ? 'bg-[#007AFF] text-white' : 'bg-[#767680]/12 text-black'
            }`}
          >
            {goalLabel(preset)}
          </button>
        ))}
      </div>
      <div className={`flex items-center bg-[#767680]/10 rounded-xl px-3.5 ${!isPreset && custom ? 'ring-2 ring-[#007AFF]/40' : ''}`}>
        <span className="text-[15px] font-semibold text-[#8E8E93] mr-1">R</span>
        <input
          type="text"
          inputMode="numeric"
          aria-label="Custom goal in Rand"
          placeholder="Or type your own goal"
          value={custom}
          disabled={disabled}
          onChange={(e) => applyCustom(e.target.value)}
          className="w-full bg-transparent py-2.5 text-[15px] font-semibold tabular-nums text-black placeholder-[#8E8E93] placeholder:font-normal outline-none"
        />
      </div>
      {customError && <p className="text-[11px] text-[#D70015]">{customError}</p>}
    </div>
  );
};

interface GoalSheetProps {
  goal: number;
  note: string | null;
  onChange: (goal: number) => void;
  onClose: () => void;
}

/** The roadmap's Edit Goal sheet */
export const GoalSheet: React.FC<GoalSheetProps> = ({ goal, note, onChange, onClose }) => (
  <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 backdrop-blur-sm animate-fadeIn" role="dialog" aria-modal="true" aria-label="Milestone goal">
    <div className="bg-white w-full sm:max-w-md rounded-t-[20px] sm:rounded-[20px] p-5 space-y-4 text-black">
      <div>
        <h2 className="text-[17px] font-semibold">Your milestone goal</h2>
        <p className="text-[12px] text-[#8E8E93]">The roadmap's four milestones are 25%, 50%, 75% and 100% of it.</p>
      </div>
      <GoalPicker value={goal} onChange={onChange} />
      {note && <p className={`text-[11px] ${note.startsWith('Saved') ? 'text-[#248A3D]' : note.startsWith('Saving') ? 'text-[#8E8E93]' : 'text-[#D70015]'}`}>{note}</p>}
      <button type="button" onClick={onClose} className="w-full py-2.5 rounded-full bg-[#007AFF] text-white text-[15px] font-semibold cursor-pointer">
        Done
      </button>
    </div>
  </div>
);
