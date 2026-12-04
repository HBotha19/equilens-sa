import React from 'react';

export interface SegmentOption<T extends string> {
  value: T;
  label: React.ReactNode;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  tone?: 'light' | 'dark'; // dark sits on the titanium (#1C1C1E) cards
  className?: string;
}

// iOS UISegmentedControl: grey track, white raised thumb on the selected segment
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  tone = 'light',
  className = '',
}: SegmentedControlProps<T>) {
  const track = tone === 'dark' ? 'bg-[#767680]/24' : 'bg-[#767680]/12';
  const active = tone === 'dark'
    ? 'bg-[#636366] text-white font-semibold rounded-[8px] shadow-[0_1px_3px_rgba(0,0,0,0.12)]'
    : 'bg-white text-black font-semibold rounded-[8px] shadow-[0_1px_3px_rgba(0,0,0,0.12)]';
  const inactive = tone === 'dark'
    ? 'text-[#8E8E93] hover:text-white font-medium'
    : 'text-[#8E8E93] hover:text-black font-medium';
  const padding = size === 'sm' ? 'py-1 px-2.5 text-[11px]' : 'py-1.5 px-2 text-[13px]';

  return (
    <div role="radiogroup" aria-label={ariaLabel} className={`${track} p-1 rounded-[10px] flex ${className}`}>
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
            className={`flex-1 min-w-0 leading-tight text-center transition-all duration-200 cursor-pointer ${padding} ${
              selected ? active : inactive
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
