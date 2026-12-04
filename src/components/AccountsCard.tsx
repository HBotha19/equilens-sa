import React, { useState } from 'react';
import { bucketStatus } from './Header';
import { BucketSyncInfo, BucketType, HoldingItem } from '../types/portfolio';
import { formatStatementDate, formatUsd, formatZar, holdingValueIn, statementFreshness, USD_EXCHANGE_RATE } from '../utils/portfolioMath';

const ACCOUNT_ROWS: { id: BucketType; flag: string; name: string }[] = [
  { id: 'TFSA', flag: '🇿🇦', name: 'Tax-Free Savings Account' },
  { id: 'ZAR', flag: '🇿🇦', name: 'ZAR Standard' },
  { id: 'USD', flag: '🇺🇸', name: 'USD Offshore' },
];

/** Each EasyEquities account of a signed-in user: synced or not, with Upload, Update and Clear (in the Sync sheet) */
export const AccountsCard: React.FC<{
  holdings: HoldingItem[];
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>;
  cashZar: Record<BucketType, number>;
  privacyMode: boolean;
  onUploadBucket: (bucket: BucketType) => void;
  onClearBucket: (bucket: BucketType) => void;
}> = ({ holdings, syncInfo, cashZar, privacyMode, onUploadBucket, onClearBucket }) => {
  const [confirming, setConfirming] = useState<BucketType | null>(null);
  const freshness = statementFreshness(syncInfo);
  return (
    <section className="space-y-2" aria-label="Your EasyEquities accounts">
      <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Your EasyEquities accounts</h3>
      <ul className="bg-[#F2F2F7] rounded-2xl divide-y divide-[#C6C6C8]/40 px-4">
        {ACCOUNT_ROWS.map((row) => {
          const status = bucketStatus(row.id, holdings, syncInfo);
          const stale = freshness.find((f) => f.bucket === row.id && f.stale);
          const info = syncInfo[row.id];
          const inBucket = holdings.filter((h) => h.bucket === row.id);
          const valueZar = inBucket.reduce((sum, h) => sum + h.valueZar, 0);
          const isUsd = row.id === 'USD';
          const valueText = isUsd
            ? formatUsd(inBucket.reduce((sum, h) => sum + holdingValueIn(h, 'USD'), 0), privacyMode)
            : formatZar(valueZar, privacyMode);
          // Rounding dust ("−$0.01") is no cash at all
          const rawCash = info?.cash ?? (isUsd ? cashZar[row.id] / USD_EXCHANGE_RATE : cashZar[row.id]);
          const cash = Math.abs(rawCash) < 0.05 ? 0 : rawCash;
          const cashText = (info?.currency ?? (isUsd ? 'USD' : 'ZAR')) === 'USD' ? formatUsd(cash, privacyMode) : formatZar(cash, privacyMode);
          const details = [
            `${status.count} holding${status.count === 1 ? '' : 's'}`,
            cash !== 0 ? `cash ${cashText}` : null,
            info?.statementDate ? `statement ${formatStatementDate(info.statementDate)}` : null,
          ].filter(Boolean).join(' · ');
          return (
            <li key={row.id} className="py-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[15px] font-semibold text-black">
                      {row.flag} {row.id}
                    </span>
                    {status.synced && (
                      <span className="text-[10px] font-semibold text-[#248A3D] bg-[#34C759]/12 px-1.5 py-px rounded-full">Synced</span>
                    )}
                  </div>
                  {/* Wraps instead of cutting off "statement 30 Sep 2026" */}
                  <div className="text-[12px] text-[#8E8E93] leading-snug">
                    {status.synced ? details : `${row.name} · not synced yet`}
                    {stale && <span className="text-[#C93400]"> · newer month may be ready</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {status.synced && (
                    <span className="text-[15px] font-semibold tabular-nums text-black mr-1">{valueText}</span>
                  )}
                </div>
              </div>
              {confirming === row.id ? (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FF3B30]/10 rounded-xl px-3 py-2">
                  <span className="text-[12px] text-black">
                    Clear {row.id}? Removes its {status.count} holding{status.count === 1 ? '' : 's'} and cash from this account.
                  </span>
                  <span className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirming(null)}
                      className="px-3 py-1 rounded-full bg-white text-black text-[12px] font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClearBucket(row.id);
                        setConfirming(null);
                      }}
                      className="px-3 py-1 rounded-full bg-[#FF3B30] text-white text-[12px] font-semibold cursor-pointer"
                    >
                      Clear
                    </button>
                  </span>
                </div>
              ) : (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUploadBucket(row.id)}
                    className={`px-3 py-1 rounded-full text-[12px] font-semibold cursor-pointer active:scale-95 transition-transform ${
                      status.synced ? 'bg-[#007AFF]/10 text-[#007AFF]' : 'bg-[#007AFF] text-white'
                    }`}
                  >
                    {status.synced ? 'Update Statement' : '+ Upload Statement'}
                  </button>
                  {status.synced && (
                    <button
                      type="button"
                      onClick={() => setConfirming(row.id)}
                      className="px-3 py-1 rounded-full bg-[#767680]/12 text-[#D70015] text-[12px] font-semibold cursor-pointer active:scale-95 transition-transform"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
