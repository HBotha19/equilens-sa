import React, { useMemo } from 'react';
import { Info, ShieldCheck } from 'lucide-react';
import { BucketType, CgtBracketId, CgtPosition, HoldingItem } from '../types/portfolio';
import { MoneyInput } from './MoneyInput';
import { ProBadge } from './ProBadge';
import { SegmentedControl } from './SegmentedControl';
import {
  calculateCgtShield,
  daysToTaxYearEnd,
  taxYearEnd,
  formatZar,
  formatWholeZar,
  formatUsd,
  CGT_BRACKETS,
  EASYEQUITIES_ROUND_TRIP_COST,
  MIN_HARVEST_LOSS_ZAR,
  agreeWith,
  joinNames,
} from '../utils/portfolioMath';
import { CGT_ANNUAL_EXCLUSION, CURRENT_TAX_YEAR, randFigure } from '../utils/sarsTaxConfig';

export interface StatementRealised {
  totalZar: number;
  sources: { bucket: BucketType; amount: number; currency: 'USD' | 'ZAR'; amountZar: number }[];
}

interface CgtShieldCardProps {
  holdings: HoldingItem[];
  privacyMode: boolean;
  realisedGainsZar: number; // typed in: gains realised outside the synced statements
  onRealisedGainsChange: (value: number) => void;
  statementRealised: StatementRealised;
  carriedForwardLossZar?: number; // last year's assessed capital loss (IT3(c) in the Tax Vault), as a positive amount
  cgtBracket: CgtBracketId;
  onCgtBracketChange: (bracket: CgtBracketId) => void;
  onOpenPlans?: () => void;
}

const BRACKET_OPTIONS = (Object.keys(CGT_BRACKETS) as CgtBracketId[]).map((id) => ({
  value: id,
  label: <span className="whitespace-nowrap">{CGT_BRACKETS[id].label}</span>,
}));

const ratePercent = (rate: number) => `${Number((rate * 100).toFixed(1))}%`;


const signedUsd = (amount: number, hide: boolean) => `${amount < 0 ? '−' : '+'}${formatUsd(Math.abs(amount), hide)}`;
const signedZar = (amount: number, hide: boolean) => `${amount < 0 ? '−' : '+'}${formatZar(Math.abs(amount), hide)}`;

const PositionList: React.FC<{ title: string; positions: CgtPosition[]; privacyMode: boolean }> = ({
  title,
  positions,
  privacyMode,
}) => (
  <div>
    <div className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">
      {title} · {positions.length}
    </div>
    <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
      {positions.map((p) => (
        <li key={p.ticker} className="flex items-center justify-between gap-3 py-2.5 pr-5">
          <div className="min-w-0">
            <div className="text-[15px] font-semibold text-black">{p.ticker}</div>
            <div className="text-[11px] text-[#8E8E93] truncate">{p.name}</div>
          </div>
          <div className="text-right shrink-0">
            <span
              className={`inline-block min-w-[68px] text-center text-[13px] font-semibold tabular-nums text-white px-1.5 py-0.5 rounded-[5px] ${
                p.pnlUsd < 0 ? 'bg-[#FF3B30]' : 'bg-[#34C759]'
              }`}
            >
              {signedUsd(p.pnlUsd, privacyMode)}
            </span>
            <div className="text-[11px] text-[#8E8E93] tabular-nums mt-0.5">{signedZar(p.pnlZar, privacyMode)}</div>
          </div>
        </li>
      ))}
    </ul>
  </div>
);

export const CgtShieldCard: React.FC<CgtShieldCardProps> = ({
  holdings,
  privacyMode,
  realisedGainsZar,
  onRealisedGainsChange,
  statementRealised,
  carriedForwardLossZar = 0,
  cgtBracket,
  onCgtBracketChange,
  onOpenPlans,
}) => {
  const bracket = CGT_BRACKETS[cgtBracket];
  // Signed: a realised loss on a statement lets that much more gain through tax-free
  // An assessed loss brought forward reduces this year's gains like a realised loss does
  const totalRealisedZar = realisedGainsZar + statementRealised.totalZar - carriedForwardLossZar;
  const shield = useMemo(
    () => calculateCgtShield(holdings, totalRealisedZar, bracket.effectiveRate),
    [holdings, totalRealisedZar, bracket.effectiveRate]
  );
  const rate = ratePercent(shield.effectiveCgtRate);
  const costPercent = ratePercent(EASYEQUITIES_ROUND_TRIP_COST);

  const today = new Date();
  const yearEnd = taxYearEnd(today);
  const daysLeft = daysToTaxYearEnd(today);
  const yearEndDay = `${yearEnd.getDate()} Feb`;
  const yearEndLabel = yearEnd.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
  const zar = (amount: number) => formatZar(amount, privacyMode);

  const usedPercent = (shield.exclusionUsedZar / shield.exclusionZar) * 100;
  const harvestPercent = shield.gainHarvestZar > 0
    ? Math.min(100 - usedPercent, Math.max(1.5, (shield.gainHarvestZar / shield.exclusionZar) * 100))
    : 0;

  const gainTickers = joinNames(shield.gains.map((p) => p.ticker));
  const lossTickers = joinNames(shield.losses.map((p) => p.ticker));

  let gainSummary: string;
  if (shield.gains.length === 0) {
    gainSummary = 'No unrealised gains in your taxable accounts right now.';
  } else if (shield.gainHarvestZar > 0 && shield.gainHarvestNetZar <= 0) {
    gainSummary = `Your ${zar(shield.gainHarvestZar)} of gains on ${gainTickers} fits inside the exclusion. Selling and buying back ${formatWholeZar(shield.gainHarvestTradeValueZar, privacyMode)} would cost about ${zar(shield.gainHarvestBrokerageZar)} in brokerage and spread, more than the ${zar(shield.gainHarvestCgtShieldedZar)} of future CGT it would shield at your ~${rate} rate.`;
  } else if (shield.gainHarvestZar >= shield.unrealisedGainsZar) {
    gainSummary = `Your ${zar(shield.unrealisedGainsZar)} of unrealised gains on ${gainTickers} fits inside the ${zar(shield.exclusionRoomZar)} of exclusion you have left. Gains realised before ${yearEndDay} use this year's exclusion and raise the base cost: about ${zar(shield.gainHarvestCgtShieldedZar)} of future CGT at your ~${rate} rate, or ${zar(shield.gainHarvestNetZar)} after about ${zar(shield.gainHarvestBrokerageZar)} of brokerage and spread to sell and buy back.`;
  } else if (shield.gainHarvestZar > 0) {
    gainSummary = `${zar(shield.gainHarvestZar)} of your ${zar(shield.unrealisedGainsZar)} in gains on ${gainTickers} fits in the exclusion you have left; gains realised above that this tax year are taxed at your ~${rate} rate. Up to that amount, the net after brokerage is about ${zar(shield.gainHarvestNetZar)}.`;
  } else {
    gainSummary = `Your ${randFigure(CGT_ANNUAL_EXCLUSION)} exclusion is used up, so realising more gains on ${gainTickers} this tax year would be taxed at your ~${rate} effective rate.`;
  }

  let lossSummary: string;
  if (shield.losses.length === 0) {
    lossSummary = 'No unrealised losses large enough to cover the cost of trading.';
  } else if (shield.lossOffsetZar > 0 && shield.lossHarvestNetZar <= 0) {
    lossSummary = `You're ${zar(shield.realisedAboveExclusionZar)} over the exclusion. Realising the losses on ${lossTickers} would save about ${zar(shield.lossHarvestCgtSavedZar)} at your ~${rate} rate and cost about ${zar(shield.lossHarvestBrokerageZar)} to trade.`;
  } else if (shield.lossOffsetZar > 0) {
    lossSummary = `You're ${zar(shield.realisedAboveExclusionZar)} over the exclusion. Losses realised on ${lossTickers} before ${yearEndDay} would offset ${zar(shield.lossOffsetZar)} of that: about ${zar(shield.lossHarvestCgtSavedZar)} at your ~${rate} rate, ${zar(shield.lossHarvestNetZar)} after brokerage.`;
  } else {
    lossSummary = `Your ${zar(shield.harvestableLossesZar)} of losses on ${lossTickers} only reduce tax in a year your realised gains pass ${randFigure(CGT_ANNUAL_EXCLUSION)}: below that, SARS first shrinks a net loss by the same ${randFigure(CGT_ANNUAL_EXCLUSION)}.`;
  }

  return (
    <section className="ios-card overflow-hidden" aria-labelledby="cgt-shield-title">
      <div className="p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-[9px] bg-[#34C759] text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 id="cgt-shield-title" className="text-[15px] font-semibold text-black">
                Capital gains this tax year
              </h3>
              <ProBadge onClick={onOpenPlans} />
            </div>
            <p className="text-xs text-[#8E8E93] mt-0.5">
              {daysLeft} {daysLeft === 1 ? 'day' : 'days'} left in the tax year (ends {yearEndLabel})
            </p>
          </div>
        </div>

        {/* Annual exclusion tracker (R50,000 in 2026/27) */}
        <div className="bg-[#F2F2F7] rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-semibold text-black">{randFigure(CGT_ANNUAL_EXCLUSION)} SARS Capital Gains Exclusion ({CURRENT_TAX_YEAR})</div>
          <div className="text-[22px] font-bold tracking-tight tabular-nums text-black">
            {zar(shield.exclusionUsedZar)} <span className="text-[#8E8E93] font-semibold">/ {randFigure(CGT_ANNUAL_EXCLUSION)}</span>
          </div>
          <div className="text-[11px] text-[#8E8E93]">used before the {yearEndDay} tax year-end</div>
          <div
            className="flex h-2 rounded-full overflow-hidden bg-[#E5E5EA]"
            role="meter"
            aria-label={`${randFigure(CGT_ANNUAL_EXCLUSION)} exclusion used`}
            aria-valuemin={0}
            aria-valuemax={shield.exclusionZar}
            aria-valuenow={shield.exclusionUsedZar}
          >
            <div className="bg-[#007AFF]" style={{ width: `${usedPercent}%` }} />
            <div className="bg-[#34C759]" style={{ width: `${harvestPercent}%` }} />
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#8E8E93] tabular-nums">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#007AFF]" /> Used {zar(shield.exclusionUsedZar)}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#34C759]" /> Unrealised gains that fit {zar(shield.gainHarvestZar)}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#E5E5EA]" /> Room left {zar(shield.exclusionRoomZar)}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          {carriedForwardLossZar > 0 && (
            <p className="text-[11px] text-black bg-[#007AFF]/10 rounded-lg px-2.5 py-1.5">
              Includes a {zar(carriedForwardLossZar)} assessed capital loss carried forward from last year's IT3(c) (SARS Tax Vault).
              Verify carried-forward assessed capital loss on your SARS ITA34.
            </p>
          )}
          {statementRealised.sources.length > 0 && (
            <div className="bg-[#F2F2F7] rounded-xl px-3.5 py-2.5 space-y-1">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">From your synced statements</span>
              {statementRealised.sources.map((source) => (
                <div key={source.bucket} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="text-black">{source.bucket} realised since 1 March</span>
                  <span className={`font-semibold tabular-nums ${source.amountZar < 0 ? 'text-[#D70015]' : 'text-[#248A3D]'}`}>
                    {signedZar(source.amountZar, privacyMode)}
                    {source.currency === 'USD' && (
                      <span className="text-[11px] text-[#8E8E93] font-medium"> ({signedUsd(source.amount, privacyMode)})</span>
                    )}
                  </span>
                </div>
              ))}
              {shield.realisedLossOffsetZar > 0 && (
                <p className="text-[11px] text-[#8E8E93] leading-snug">
                  That loss offsets gains first, so {zar(shield.realisedLossOffsetZar)} more of gains fits tax-free this year.
                </p>
              )}
            </div>
          )}
          <span className="block text-xs font-semibold text-black">
            {statementRealised.sources.length > 0 ? 'Other gains realised since 1 March' : 'Gains already realised since 1 March'}
          </span>
          <MoneyInput
            label={statementRealised.sources.length > 0 ? 'Other gains realised since 1 March' : 'Gains already realised since 1 March'}
            value={realisedGainsZar}
            onChange={onRealisedGainsChange}
            privacyMode={privacyMode}
          />
        </div>

        <div className="space-y-2">
          <span className="text-xs font-semibold text-black">Marginal income tax bracket</span>
          <SegmentedControl
            size="sm"
            ariaLabel="Marginal income tax bracket"
            options={BRACKET_OPTIONS}
            value={cgtBracket}
            onChange={onCgtBracketChange}
          />
          <p className="text-[11px] text-[#8E8E93]">
            With a marginal rate of {bracket.label}, CGT is {rate} of a gain: SARS includes 40% of it in your taxable income.
            The Simulator uses the same bracket.
          </p>
        </div>
      </div>

      <div className="space-y-4">
        {shield.gains.length > 0 && (
          <PositionList title="Unrealised gains" positions={shield.gains} privacyMode={privacyMode} />
        )}
        {shield.losses.length > 0 && (
          <PositionList title="Unrealised losses" positions={shield.losses} privacyMode={privacyMode} />
        )}
      </div>
      {shield.tooSmallLosses.length > 0 && (
        <p className="px-5 pt-2 text-[11px] text-[#8E8E93]">
          {joinNames(shield.tooSmallLosses.map((p) => p.ticker))} {agreeWith(shield.tooSmallLosses.map((p) => p.ticker), 'is', 'are')} down
          less than R{MIN_HARVEST_LOSS_ZAR}, too little to cover the cost of selling and buying back.
        </p>
      )}

      <div className="p-5 space-y-3">
        <div className={`${shield.totalCgtShieldZar > 0 ? 'bg-[#34C759]/10' : 'bg-[#F2F2F7]'} rounded-2xl p-4 space-y-2`}>
          {/* A R0 result is one plain line, not a big green R0,00 */}
          {shield.totalCgtShieldZar > 0 ? (
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs font-semibold text-black">Possible CGT difference after brokerage</span>
              <span className="text-lg font-bold tabular-nums text-[#248A3D]">up to {zar(shield.totalCgtShieldZar)}</span>
            </div>
          ) : (
            <p className="text-xs font-semibold text-black">Nothing to save on CGT this tax year once trading costs are counted.</p>
          )}
          {shield.gainHarvestZar > 0 && (
            <p className="text-[11px] text-black/60 tabular-nums">
              {zar(shield.gainHarvestCgtShieldedZar)} shielded at ~{rate} − {zar(shield.gainHarvestBrokerageZar)} brokerage and
              spread ({costPercent} of {formatWholeZar(shield.gainHarvestTradeValueZar, privacyMode)} sold and bought back)
            </p>
          )}
          <p className="text-xs text-black/80 leading-relaxed">{gainSummary}</p>
          <p className="text-xs text-black/80 leading-relaxed">{lossSummary}</p>
        </div>

        <div className="flex items-start gap-2 text-[11px] text-[#8E8E93] leading-snug">
          <Info className="w-3.5 h-3.5 text-[#007AFF] shrink-0 mt-px" />
          <span>
            Buying the same share back within 45 days of selling it at a loss makes SARS disregard that loss (Eighth
            Schedule, para 42). Gains have no such rule. Effective CGT runs from 7.2% (40% inclusion × the 18% bracket)
            to 18% (× the 45% top rate). Brokerage, fees and spread of ~{costPercent} per sell and buy-back are an estimate.
          </span>
        </div>
      </div>
    </section>
  );
};
