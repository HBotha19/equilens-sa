import React, { useState } from 'react';
import { SegmentedControl } from './SegmentedControl';
import { Sheet } from './Sheet';
import { GoalPicker } from './GoalPicker';
import { bucketStatus } from './Header';
import { BucketSyncInfo, BucketType, CgtBracketId, HoldingItem } from '../types/portfolio';
import { AdvisorSettings, CGT_BRACKETS, advisorByline, isValidFspNumber } from '../utils/portfolioMath';
import { CGT_ANNUAL_EXCLUSION, CURRENT_TAX_YEAR, randFigure } from '../utils/sarsTaxConfig';

export type HoldingsDisplay = 'zar' | 'usd' | 'percent';

interface SettingsModalProps {
  privacyOnLaunch: boolean;
  onPrivacyOnLaunch: (on: boolean) => void;
  goal: number;
  goalNote: string | null; // saving / error note for the goal
  onGoalChange: (goal: number) => void;
  holdingsDisplay: HoldingsDisplay;
  onHoldingsDisplay: (mode: HoldingsDisplay) => void;
  cgtBracket: CgtBracketId;
  onCgtBracket: (bracket: CgtBracketId) => void;
  advisor: AdvisorSettings;
  onAdvisorChange: (advisor: AdvisorSettings) => void;
  holdings: HoldingItem[];
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>;
  onResync: (bucket: BucketType) => void;
  onClear: (bucket: BucketType) => void;
  onClose: () => void;
}

const BUCKETS: BucketType[] = ['TFSA', 'ZAR', 'USD'];
const BRACKET_OPTIONS = (Object.keys(CGT_BRACKETS) as CgtBracketId[]).map((id) => ({ value: id, label: CGT_BRACKETS[id].label }));

const SectionHeader: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">{children}</h3>
);

/** Per-account settings, saved with the account (privately, on every device) */
export const SettingsModal: React.FC<SettingsModalProps> = ({
  privacyOnLaunch,
  onPrivacyOnLaunch,
  goal,
  goalNote,
  onGoalChange,
  holdingsDisplay,
  onHoldingsDisplay,
  cgtBracket,
  onCgtBracket,
  advisor,
  onAdvisorChange,
  holdings,
  syncInfo,
  onResync,
  onClear,
  onClose,
}) => {
  const [confirming, setConfirming] = useState<BucketType | null>(null);
  const [advisorOpen, setAdvisorOpen] = useState(advisor.enabled);
  const fspInvalid = advisor.fspNumber.trim() !== '' && !isValidFspNumber(advisor.fspNumber);
  const byline = advisorByline(advisor);

  return (
    <Sheet title="Settings" ariaLabel="Settings" onClose={onClose} tall>
        <div className="p-4 space-y-5">
          <section className="space-y-2">
            <SectionHeader>Privacy</SectionHeader>
            <div className="ios-card px-4 py-3 flex items-center justify-between gap-3">
              <span>
                <span className="block text-[15px]">Hide Rands on launch</span>
                <span className="block text-[11px] text-[#8E8E93]">EquiLens opens in Privacy Mode, showing percentages only</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={privacyOnLaunch}
                aria-label="Hide Rands on launch"
                onClick={() => onPrivacyOnLaunch(!privacyOnLaunch)}
                className={`relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full transition-colors cursor-pointer ${privacyOnLaunch ? 'bg-[#34C759]' : 'bg-[#E9E9EB]'}`}
              >
                <span className={`inline-block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform ${privacyOnLaunch ? 'translate-x-[22px]' : 'translate-x-[2px]'}`} />
              </button>
            </div>
          </section>

          <section className="space-y-2">
            <SectionHeader>Portfolio milestone goal</SectionHeader>
            <div className="ios-card p-4 space-y-2">
              <GoalPicker value={goal} onChange={onGoalChange} />
              <p className={`text-[11px] ${!goalNote || goalNote.startsWith('Sav') ? 'text-[#8E8E93]' : 'text-[#D70015]'}`}>
                {goalNote ?? 'Your Profile roadmap measures your portfolio against it.'}
              </p>
            </div>
          </section>

          <section className="space-y-2">
            <SectionHeader>Default holdings display</SectionHeader>
            <div className="ios-card p-4">
              <SegmentedControl
                ariaLabel="Default holdings display"
                options={[
                  { value: 'zar', label: 'ZAR (R)' },
                  { value: 'usd', label: 'USD ($)' },
                  { value: 'percent', label: '% Only' },
                ]}
                value={holdingsDisplay}
                onChange={onHoldingsDisplay}
              />
            </div>
          </section>

          <section className="space-y-2">
            <SectionHeader>SARS marginal tax bracket</SectionHeader>
            <div className="ios-card p-4 space-y-2">
              <SegmentedControl size="sm" ariaLabel="SARS marginal tax bracket" options={BRACKET_OPTIONS} value={cgtBracket} onChange={onCgtBracket} />
              <p className="text-[11px] text-[#8E8E93]">
                {CURRENT_TAX_YEAR} taxable income {CGT_BRACKETS[cgtBracket].incomeRange}: about{' '}
                {Number((CGT_BRACKETS[cgtBracket].effectiveRate * 100).toFixed(1))}% effective CGT on gains above the{' '}
                {randFigure(CGT_ANNUAL_EXCLUSION)} exclusion. The Leakage tab, Tax Vault and Simulator use it.
              </p>
            </div>
          </section>

          <section className="space-y-2">
            <SectionHeader>Advisor Mode (Beta)</SectionHeader>
            <div className="ios-card">
              <button
                type="button"
                onClick={() => setAdvisorOpen(!advisorOpen)}
                aria-expanded={advisorOpen}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <span>
                  <span className="block text-[15px]">For financial advisors</span>
                  <span className="block text-[11px] text-[#8E8E93]">Your firm and FSP number on exported audit reports</span>
                </span>
                <span className="text-[#C7C7CC] text-[13px]">{advisorOpen ? 'Hide' : advisor.enabled ? 'On' : 'Off'}</span>
              </button>
              {advisorOpen && (
                <div className="px-4 pb-4 space-y-3 border-t border-[#C6C6C8]/40 pt-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[15px]">Advisor Mode</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={advisor.enabled}
                      aria-label="Advisor Mode"
                      onClick={() => onAdvisorChange({ ...advisor, enabled: !advisor.enabled })}
                      className={`relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full transition-colors cursor-pointer ${advisor.enabled ? 'bg-[#34C759]' : 'bg-[#E9E9EB]'}`}
                    >
                      <span className={`inline-block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform ${advisor.enabled ? 'translate-x-[22px]' : 'translate-x-[2px]'}`} />
                    </button>
                  </div>
                  {(['firmName', 'advisorName', 'fspNumber'] as const).map((field) => (
                    <label key={field} className="block space-y-1">
                      <span className="text-[12px] font-semibold">
                        {field === 'firmName' ? 'Firm Name' : field === 'advisorName' ? 'Advisor Name' : 'FSP Number'}
                      </span>
                      <input
                        value={advisor[field]}
                        maxLength={field === 'fspNumber' ? 12 : 80}
                        inputMode={field === 'fspNumber' ? 'numeric' : 'text'}
                        disabled={!advisor.enabled}
                        onChange={(e) => onAdvisorChange({ ...advisor, [field]: e.target.value })}
                        placeholder={field === 'firmName' ? 'e.g. Karoo Wealth Partners' : field === 'advisorName' ? 'e.g. Thandi' : 'e.g. 12345'}
                        className="w-full bg-[#767680]/10 rounded-xl px-3.5 py-2.5 text-[15px] text-black placeholder-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF]/40 disabled:opacity-50"
                      />
                    </label>
                  ))}
                  {fspInvalid && <p className="text-[11px] text-[#D70015]">The FSP number is digits only.</p>}
                  <p className={`text-[11px] ${advisor.enabled && !byline ? 'text-[#C93400]' : 'text-[#8E8E93]'}`}>
                    {byline
                      ? `Reports will say: "${byline}", with an "Analytics report — not financial advice" footer.`
                      : advisor.enabled
                        ? 'Advisor Mode is on, but reports stay unbranded until you add a firm name.'
                        : 'Turn it on and add your firm to brand the Export Audit Report on the Leakage and Profile tabs.'}
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="space-y-2">
            <SectionHeader>Synced accounts</SectionHeader>
            <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
              {BUCKETS.map((bucket) => {
                const status = bucketStatus(bucket, holdings, syncInfo);
                return (
                  <li key={bucket} className="py-3 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <span>
                        <span className="block text-[15px] font-semibold">{bucket}</span>
                        <span className="block text-[11px] text-[#8E8E93]">{status.synced ? status.label : 'Not synced yet'}</span>
                      </span>
                      <span className="flex gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onResync(bucket)}
                          className="px-3 py-1 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[12px] font-semibold cursor-pointer"
                        >
                          {status.synced ? 'Re-sync' : 'Upload'}
                        </button>
                        {status.synced && (
                          <button
                            type="button"
                            onClick={() => setConfirming(bucket)}
                            className="px-3 py-1 rounded-full bg-[#767680]/12 text-[#D70015] text-[12px] font-semibold cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </span>
                    </div>
                    {confirming === bucket && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FF3B30]/10 rounded-xl px-3 py-2">
                        <span className="text-[12px]">Clear {bucket}? Its {status.count} holdings and cash are removed from your account.</span>
                        <span className="flex gap-1.5">
                          <button type="button" onClick={() => setConfirming(null)} className="px-3 py-1 rounded-full bg-white text-[12px] font-semibold cursor-pointer">
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onClear(bucket);
                              setConfirming(null);
                            }}
                            className="px-3 py-1 rounded-full bg-[#FF3B30] text-white text-[12px] font-semibold cursor-pointer"
                          >
                            Clear
                          </button>
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
          <p className="px-4 text-[11px] text-[#8E8E93]">Settings are saved privately with your account and follow you to every device.</p>
        </div>
    </Sheet>
  );
};
