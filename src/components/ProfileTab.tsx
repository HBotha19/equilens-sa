import React, { useState } from 'react';
import { FileText } from 'lucide-react';
import { SegmentedControl } from './SegmentedControl';
import { GeographicSplit, HoldingItem, MergedUnderlyingCompany } from '../types/portfolio';
import { formatZar, portfolioWeightedTerPercent, PortfolioSnapshot, TFSA_ANNUAL_LIMIT_ZAR } from '../utils/portfolioMath';
import { CURRENT_TAX_YEAR } from '../utils/sarsTaxConfig';
import { ShareAllocationCard } from './ShareAllocationCard';
import { WealthTrendCard } from './WealthTrendCard';
import { Avatar } from './Avatar';
import { goalLabel } from './GoalPicker';

interface ProfileTabProps {
  holdings: HoldingItem[];
  lookThrough: {
    totalPortfolioValue: number;
    mergedCompanies: MergedUnderlyingCompany[];
    geographicSplit: GeographicSplit;
  };
  privacyMode: boolean;
  displayName?: string; // the signed-in account's name; the demo keeps its sample investor
  handle?: string; // the account's one handle (profiles.handle), the same everywhere
  avatarUrl?: string | null;
  goal: number; // the milestone goal the roadmap is scaled to
  onEditGoal: () => void;
  snapshots: PortfolioSnapshot[]; // one per synced statement month, for the Roadmap trend
  onExportReport: () => void;
  tfsaThisTaxYear: number; // this tax year's TFSA contributions, for the header badge
}

export const ProfileTab: React.FC<ProfileTabProps> = ({
  holdings,
  lookThrough,
  privacyMode,
  displayName: accountName,
  handle: accountHandle,
  avatarUrl = null,
  goal,
  onEditGoal,
  snapshots,
  onExportReport,
  tfsaThisTaxYear,
}) => {
  const [profileSubTab, setProfileSubTab] = useState<'card' | 'roadmap'>('card');
  // A percentage, so the badge says something without showing an amount
  const tfsaUsedPercent = Math.min(100, Math.round((Math.max(0, tfsaThisTaxYear) / TFSA_ANNUAL_LIMIT_ZAR) * 100));
  const isDemo = accountName === undefined;
  // The demo's persona is made up: never a real person's name
  const displayName = accountName ?? 'Thando';
  // One name and handle everywhere: the account's profile, never one worked out here
  const handle = isDemo ? '@thando_invests' : accountHandle ?? '@investor';

  return (
    <div className="space-y-6 pb-28 animate-fadeIn">
      {/* Social profile header card (deep black anchor, compact) */}
      <div className="bg-[#1C1C1E] text-white rounded-[22px] p-4 sm:p-5 relative overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Avatar & User Details */}
          <div className="flex items-center gap-3">
            <div className="relative shrink-0">
              <Avatar name={displayName} url={avatarUrl} size={48} />
              <span className="absolute -bottom-1 -right-1 text-xs" title="South Africa">
                🇿🇦
              </span>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-base font-bold text-white leading-tight">{displayName}</h2>
                {isDemo && (
                  <span className="text-[10px] font-semibold text-[#FF9500] bg-[#FF9500]/15 px-1.5 py-0.5 rounded-full">Sample demo</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] sm:text-xs">
                <span className="tabular-nums text-[#8E8E93]">{handle}</span>
                <span className="text-[#8E8E93]">·</span>
                <span className="tabular-nums text-[#C7C7CC]">{holdings.length} Holdings</span>
              </div>
              {/* Badges worked out from the portfolio itself */}
              <div className="flex flex-wrap gap-1.5 mt-1.5" aria-label="Portfolio badges">
                <span className="text-[10px] font-semibold tabular-nums text-[#0A84FF] bg-[#0A84FF]/15 px-1.5 py-0.5 rounded-full whitespace-nowrap">
                  {lookThrough.geographicSplit.offshorePercent}% Offshore
                </span>
                <span className="text-[10px] font-semibold tabular-nums text-[#C7C7CC] bg-white/10 px-1.5 py-0.5 rounded-full whitespace-nowrap">
                  {/* Value-weighted across the whole portfolio, direct shares at 0% */}
                  {portfolioWeightedTerPercent(holdings).toFixed(2)}% Avg TER
                </span>
                <span className="text-[10px] font-semibold tabular-nums text-[#30D158] bg-[#30D158]/15 px-1.5 py-0.5 rounded-full whitespace-nowrap">
                  TFSA {CURRENT_TAX_YEAR}: {tfsaUsedPercent}% used
                </span>
              </div>
            </div>
          </div>
          {/* Privacy Mode has one switch: the eye in the header */}
        </div>
      </div>

      {/* Profile sections */}
      <SegmentedControl
        ariaLabel="Profile section"
        options={[
          { value: 'card', label: '% Card' },
          { value: 'roadmap', label: 'Roadmap' },
        ]}
        value={profileSubTab}
        onChange={setProfileSubTab}
      />

      {/* SUB-TAB 1: SHAREABLE % CARD. The full holdings wheel and list live on X-Ray, not here */}
      {profileSubTab === 'card' && (
        <ShareAllocationCard holdings={holdings} lookThrough={lookThrough} name={displayName} handle={handle} avatarUrl={avatarUrl} />
      )}

      {/* SUB-TAB 2: ROADMAP. Four milestones scaled to this account's own goal, against its synced balance */}
      {profileSubTab === 'roadmap' && (
        <div className="space-y-4">
        {/* Monthly wealth trend from synced statements (accounts only: the demo has no statements) */}
        {!isDemo && <WealthTrendCard snapshots={snapshots} privacyMode={privacyMode} />}
        <div className="ios-card p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="text-xs font-bold text-[#007AFF] uppercase tracking-wider block">Milestones</span>
              <h3 className="text-lg font-bold text-black mt-0.5">The Path to {goalLabel(goal, privacyMode)}</h3>
            </div>
            <button
              type="button"
              onClick={onEditGoal}
              className="shrink-0 px-3 py-1.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[12px] font-semibold cursor-pointer"
            >
              Edit Goal
            </button>
          </div>
          <p className="text-xs text-[#8E8E93]">
            Measured from your synced balance of {formatZar(lookThrough.totalPortfolioValue, privacyMode)}. Model the timeline in
            the Simulator tab.
          </p>
          {/* Each milestone shows one percentage: how far along it you are */}
          {(
            [
              [0.25, '¼ of goal'],
              [0.5, '½ of goal'],
              [0.75, '¾ of goal'],
              [1, 'Goal'],
            ] as const
          ).map(([share, part]) => {
            const target = goal * share;
            const done = Math.min(100, (lookThrough.totalPortfolioValue / target) * 100);
            const reached = done >= 100;
            return (
              <div key={share} className="p-3.5 rounded-xl bg-[#F2F2F7] space-y-2">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-bold text-black">
                    {goalLabel(target, privacyMode)}{' '}
                    <span className="text-[11px] font-semibold text-[#8E8E93]">{part}</span>
                  </span>
                  <span className={`tabular-nums font-semibold ${reached ? 'text-[#248A3D]' : 'text-[#0040DD]'}`}>
                    {reached ? 'Reached ✓' : `${Math.floor(done)}% there`}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#E5E5EA] overflow-hidden">
                  <div className={`h-full ${reached ? 'bg-[#34C759]' : 'bg-[#007AFF]'}`} style={{ width: `${done}%` }} />
                </div>
                {!reached && (
                  <span className="text-[11px] text-[#8E8E93] block">
                    {formatZar(target - lookThrough.totalPortfolioValue, privacyMode)} to go
                  </span>
                )}
              </div>
            );
          })}
        </div>
        </div>
      )}

      {/* Printable audit: valuation, look-through, overlap, fees and SARS readiness */}
      <button
        type="button"
        onClick={onExportReport}
        className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
      >
        <FileText className="w-4 h-4" /> Export Audit Report (PDF)
      </button>
    </div>
  );
};
