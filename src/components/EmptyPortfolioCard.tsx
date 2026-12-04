import React from 'react';
import { FileText, ShieldCheck } from 'lucide-react';
import { BucketType } from '../types/portfolio';

interface EmptyPortfolioCardProps {
  onUpload: (bucket: BucketType | null) => void;
  title?: string;
}

const BUCKETS: { id: BucketType; label: string }[] = [
  { id: 'TFSA', label: 'TFSA' },
  { id: 'ZAR', label: 'ZAR' },
  { id: 'USD', label: 'USD' },
];

// A new account has no holdings until its first statement: this replaces the analysis it can't run yet
export const EmptyPortfolioCard: React.FC<EmptyPortfolioCardProps> = ({ onUpload, title = 'Your portfolio is empty' }) => (
  <section className="ios-card p-5 text-center space-y-3 animate-fadeIn">
    <span className="w-12 h-12 rounded-full bg-[#007AFF]/10 text-[#007AFF] mx-auto flex items-center justify-center">
      <FileText className="w-6 h-6" />
    </span>
    <div className="space-y-1">
      <h2 className="text-[17px] font-semibold text-black">{title}</h2>
      <p className="text-[13px] text-[#8E8E93] leading-snug max-w-sm mx-auto">
        Upload your EasyEquities statement for each account you hold. Each one fills that account only.
      </p>
    </div>
    <button
      type="button"
      onClick={() => onUpload(null)}
      className="w-full max-w-xs mx-auto py-2.5 rounded-full bg-[#007AFF] text-white text-[15px] font-semibold cursor-pointer active:scale-[0.98] transition-transform"
    >
      Upload a Statement
    </button>
    <div className="grid grid-cols-3 gap-2 max-w-xs mx-auto">
      {BUCKETS.map((bucket) => (
        <button
          key={bucket.id}
          type="button"
          onClick={() => onUpload(bucket.id)}
          className="py-2 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[12px] font-semibold cursor-pointer active:scale-95 transition-transform"
        >
          + {bucket.label}
        </button>
      ))}
    </div>
    <p className="flex items-center justify-center gap-1.5 text-[11px] text-[#8E8E93]">
      <ShieldCheck className="w-3.5 h-3.5 text-[#34C759]" />
      Unlocked and read on this device. The PDF and its password are never uploaded; only the figures you choose to save go to your account.
    </p>
  </section>
);
