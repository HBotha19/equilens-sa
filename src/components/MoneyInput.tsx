import React, { useState, useEffect } from 'react';
import { parseTypedNumber } from '../utils/portfolioMath';

interface MoneyInputProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  privacyMode: boolean;
}

const toDraft = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));
// At rest the amount is grouped like every other Rand figure; while typing it is the plain number
const grouped = (value: number) =>
  value.toLocaleString('en-ZA', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });

// Borderless iOS grey capsule field for Rand amounts
export const MoneyInput: React.FC<MoneyInputProps> = ({ label, value, onChange, privacyMode }) => {
  const [draft, setDraft] = useState(toDraft(value));
  const [focused, setFocused] = useState(false);

  // Pick up outside changes (Reset, quick pills, new holdings) without clobbering what is being typed
  useEffect(() => {
    if (Number(draft) !== value) setDraft(toDraft(value));
  }, [value]);

  if (privacyMode) {
    return (
      <div className="bg-[#767680]/10 rounded-xl px-3.5 py-2.5 text-[15px] font-semibold text-[#8E8E93]">
        ••••••
      </div>
    );
  }

  return (
    <div className="flex items-center bg-[#767680]/10 rounded-xl px-3.5 transition-colors focus-within:bg-[#767680]/15">
      <span className="text-[15px] font-semibold text-[#8E8E93] mr-1">R</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={focused ? draft : grouped(value)}
        onFocus={() => {
          setDraft(toDraft(value));
          setFocused(true);
        }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          setDraft(e.target.value);
          const next = e.target.value.trim() === '' ? 0 : parseTypedNumber(e.target.value);
          if (next !== null && Number.isFinite(next) && next >= 0) onChange(next);
        }}
        className="w-full bg-transparent py-2.5 text-[15px] font-semibold font-sans tabular-nums text-black outline-none"
      />
    </div>
  );
};
