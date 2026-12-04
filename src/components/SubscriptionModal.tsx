import React, { useState, useMemo } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { BillingPeriod, CgtBracketId, HoldingItem, SubscriptionTierId } from '../types/portfolio';
import { SegmentedControl } from './SegmentedControl';
import { BETA_ACCESS } from './ProBadge';
import { Sheet } from './Sheet';
import {
  calculateAnnualLeakage,
  calculateCgtShield,
  estimateDividendCalendar,
  recommendSubscriptionTier,
  stressTestPortfolio,
  formatWholeZar,
  formatZar,
  CGT_BRACKETS,
  ANNUAL_BILLING_DISCOUNT,
  USD_EXCHANGE_RATE,
} from '../utils/portfolioMath';

interface SubscriptionModalProps {
  isOpen: boolean;
  onClose: () => void;
  holdings: HoldingItem[];
  realisedGainsZar: number;
  cgtBracket: CgtBracketId;
  privacyMode: boolean;
}

interface TierCopy {
  id: SubscriptionTierId;
  name: string;
  tagline: string;
  includes?: string;
  features: { label: string }[];
}

const TIERS: TierCopy[] = [
  {
    id: 'free',
    name: 'EquiLens Free',
    tagline: 'See what you really own.',
    features: [
      { label: '3-Bucket & Basic Look-Through Wheel' },
      { label: '60-Yr TFSA Cap Calculator' },
      { label: 'Shareable % Card' },
    ],
  },
  {
    id: 'plus',
    name: 'EquiLens Plus',
    tagline: 'Find every fee and tax leak.',
    includes: 'Everything in Free, plus:',
    features: [
      { label: 'Unlimited PDF Statement & Screenshot Sync' },
      { label: 'Full Overlap & TER Fee Audit' },
      { label: 'Dividend Calendar' },
    ],
  },
  {
    id: 'pro',
    name: 'EquiLens Pro',
    tagline: 'Plug the leaks every payday.',
    includes: 'Everything in Plus, plus:',
    features: [
      { label: 'Deposit Impact Check (TFSA cap & overlap)' },
      { label: 'SARS 28 Feb Tax-Shield & CGT Harvester' },
      { label: 'Portfolio Crash & Rand-Shock Stress Tester' },
    ],
  },
];

const TIER_SHORT_NAME: Record<SubscriptionTierId, string> = { free: 'Free', plus: 'Plus', pro: 'Pro' };

const DISCOUNT_LABEL = `Save ${Math.round(ANNUAL_BILLING_DISCOUNT * 100)}%`;

const BILLING_OPTIONS: { value: BillingPeriod; label: React.ReactNode }[] = [
  { value: 'monthly', label: 'Monthly' },
  {
    value: 'annual',
    label: (
      <span className="whitespace-nowrap">
        Annual · <span className="text-[#248A3D]">{DISCOUNT_LABEL}</span>
      </span>
    ),
  },
];

export const SubscriptionModal: React.FC<SubscriptionModalProps> = ({
  isOpen,
  onClose,
  holdings,
  realisedGainsZar,
  cgtBracket,
  privacyMode,
}) => {
  const [chosenTier, setChosenTier] = useState<SubscriptionTierId>('free');
  const [billing, setBilling] = useState<BillingPeriod>('annual');

  const { portfolioValueZar, leakage, shield, dividends, crash } = useMemo(
    () => ({
      portfolioValueZar: holdings.reduce((sum, h) => sum + h.valueZar, 0),
      leakage: calculateAnnualLeakage(holdings),
      shield: calculateCgtShield(holdings, realisedGainsZar, CGT_BRACKETS[cgtBracket].effectiveRate),
      dividends: estimateDividendCalendar(holdings),
      crash: stressTestPortfolio(holdings, USD_EXCHANGE_RATE, 'crash'),
    }),
    [holdings, realisedGainsZar, cgtBracket]
  );
  // Costs (and so the net value and the recommendation) follow the billing period
  const recommendation = recommendSubscriptionTier(leakage.totalZar, shield.totalCgtShieldZar, billing);

  if (!isOpen) return null;

  const rands = (amount: number) => formatWholeZar(amount, privacyMode);
  const signedRands = (amount: number) => `${amount < 0 ? '−' : '+'}${formatWholeZar(Math.abs(amount), privacyMode)}`;
  const tierValue = (id: SubscriptionTierId) => recommendation.tiers.find((t) => t.tier === id)!;
  const plus = tierValue('plus');
  const pro = tierValue('pro');
  const portfolio = rands(portfolioValueZar);

  // The Rand value each feature measures in this portfolio. Only the leakage and the CGT shield
  // count as money found: the dividend DWT is already inside the leakage figure.
  const featureValues: Record<string, string> = {
    'Full Overlap & TER Fee Audit': `${rands(leakage.totalZar)}/yr of fee and tax leakage found`,
    'Dividend Calendar': `~${rands(dividends.netAnnualZar)}/yr of dividends tracked, after tax`,
    'SARS 28 Feb Tax-Shield & CGT Harvester': `Up to ${rands(shield.totalCgtShieldZar)} saved this tax year, after brokerage`,
    'Portfolio Crash & Rand-Shock Stress Tester': `Shows the ${rands(-crash.changeZar)} a −40% crash would cost you`,
  };

  let headline: string;
  let explainer: string;
  if (recommendation.recommended === 'pro') {
    headline = 'Yes. Pro pays for itself.';
    explainer = `Pro's tools find ${rands(pro.annualSavingsZar)}/yr in your ${portfolio} portfolio: ${rands(leakage.totalZar)} of fee and tax leakage plus a ${rands(shield.totalCgtShieldZar)} CGT shield. That's ${rands(pro.netAnnualZar)} more than its ${rands(pro.annualCostZar)}/yr cost.`;
  } else if (recommendation.recommended === 'plus') {
    headline = 'Not yet. Plus is the better buy.';
    explainer = `Plus finds ${rands(leakage.totalZar)}/yr of fee and tax leakage in your ${portfolio} portfolio, ${rands(plus.netAnnualZar)} more than its ${rands(plus.annualCostZar)}/yr cost. Pro adds a ${rands(shield.totalCgtShieldZar)} CGT shield but costs ${rands(pro.annualCostZar - plus.annualCostZar)}/yr more.`;
  } else {
    headline = 'Stay on Free for now.';
    explainer = `Plus would find ${rands(leakage.totalZar)}/yr of fee and tax leakage in your ${portfolio} portfolio, less than its ${rands(plus.annualCostZar)}/yr cost. Free already shows you what you own.`;
  }

  return (
    <Sheet
      title="EquiLens Plans"
      subtitle="Pick the plan that pays for itself."
      ariaLabel="EquiLens plans"
      onClose={onClose}
      header={
        <div className="px-4 py-3">
          <SegmentedControl ariaLabel="Billing period" options={BILLING_OPTIONS} value={billing} onChange={setBilling} />
        </div>
      }
    >
      <div className="px-4 space-y-3">
        {BETA_ACCESS && (
          <div className="rounded-2xl bg-[#FF9500]/12 px-4 py-3 flex items-start gap-2.5" role="note">
            <Sparkles className="w-4 h-4 text-[#C93400] shrink-0 mt-0.5" />
            <p className="text-[13px] text-black leading-snug">
              <strong className="font-semibold">Beta Access</strong> — All Plus & Pro analytics are currently free while we test with
              early SA investors.
            </p>
          </div>
        )}

          {/* Does Pro Pay For Itself? */}
          <div className="bg-[#1C1C1E] text-white rounded-[22px] p-5 space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#C7C7CC]">
              Does Pro pay for itself?
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight">{headline}</div>
              <p className="text-[13px] text-[#AEAEB2] leading-snug mt-1">{explainer}</p>
            </div>
            <table className="w-full text-[12px] tabular-nums">
              <thead>
                <tr className="text-[#8E8E93] text-left">
                  <th className="font-medium py-1">Plan</th>
                  <th className="font-medium py-1 text-right">Costs</th>
                  <th className="font-medium py-1 text-right">Finds</th>
                  <th className="font-medium py-1 text-right">Net / yr</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 border-t border-white/10">
                {recommendation.tiers.map((t) => {
                  const best = t.tier === recommendation.recommended;
                  return (
                    <tr key={t.tier} className={best ? 'text-white font-semibold' : 'text-[#C7C7CC]'}>
                      <td className="py-1.5">
                        {TIER_SHORT_NAME[t.tier]}
                        {best && (
                          <span className="ml-1.5 text-[10px] font-semibold text-[#34C759] bg-[#34C759]/15 px-1.5 py-0.5 rounded-full">
                            Best value
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 text-right">{formatWholeZar(t.annualCostZar)}</td>
                      <td className="py-1.5 text-right">{rands(t.annualSavingsZar)}</td>
                      <td className={`py-1.5 text-right ${t.netAnnualZar > 0 ? 'text-[#34C759]' : t.netAnnualZar < 0 ? 'text-[#FF453A]' : ''}`}>
                        {t.netAnnualZar === 0 ? 'R0' : signedRands(t.netAnnualZar)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="text-[11px] text-[#8E8E93]">
              Costs a year, {billing === 'annual' ? `billed annually (${Math.round(ANNUAL_BILLING_DISCOUNT * 100)}% off)` : 'billed monthly'}.
            </p>
          </div>

          {/* Tier cards */}
          {TIERS.map((tier) => {
            const value = tierValue(tier.id);
            const recommended = tier.id === recommendation.recommended;
            const chosen = tier.id === chosenTier;
            return (
              <div key={tier.id} className={`ios-card p-5 space-y-3 ${recommended ? 'ring-2 ring-[#007AFF]' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-[17px] font-semibold text-black">{tier.name}</h3>
                      {recommended && (
                        <span className="text-[10px] font-semibold text-white bg-[#007AFF] px-2 py-0.5 rounded-full">
                          Best for you
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#8E8E93] mt-0.5">{tier.tagline}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[22px] font-bold tracking-tight tabular-nums">R{Math.round(value.effectiveMonthlyZar)}</span>
                    <span className="text-xs text-[#8E8E93]">/mo</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#8E8E93] tabular-nums -mt-1">
                  <span>
                    {value.monthlyPriceZar === 0
                      ? 'Free forever · R0/yr'
                      : billing === 'annual'
                        ? `${formatZar(value.effectiveMonthlyZar)}/mo billed annually at ${formatWholeZar(value.annualCostZar)}/yr`
                        : `Billed monthly · ${formatWholeZar(value.annualCostZar)}/yr`}
                  </span>
                  {value.annualSavingZar > 0 && (
                    <span className="text-[10px] font-semibold text-[#248A3D] bg-[#34C759]/15 px-1.5 py-0.5 rounded-full">
                      Save {formatWholeZar(value.annualSavingZar)}/yr
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  {tier.includes && <div className="text-[11px] font-semibold text-[#8E8E93]">{tier.includes}</div>}
                  <ul className="space-y-1.5">
                    {tier.features.map((feature) => (
                      <li key={feature.label} className="flex items-start gap-2 text-[13px] text-black">
                        <Check className="w-4 h-4 text-[#007AFF] shrink-0 mt-px" />
                        <span>
                          {feature.label}
                          {featureValues[feature.label] && (
                            <span className="block text-[11px] text-[#8E8E93] tabular-nums">{featureValues[feature.label]}</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={chosen}
                  onClick={() => setChosenTier(tier.id)}
                  className={`w-full py-2.5 rounded-xl text-[13px] font-semibold transition-transform active:scale-[0.98] ${
                    chosen
                      ? 'bg-[#767680]/12 text-[#8E8E93] cursor-default'
                      : recommended
                        ? 'bg-[#007AFF] text-white cursor-pointer'
                        : 'bg-[#007AFF]/10 text-[#007AFF] cursor-pointer'
                  }`}
                >
                  {chosen ? (tier.id === 'free' ? 'Current Plan' : 'Selected') : `Choose ${TIER_SHORT_NAME[tier.id]}`}
                </button>
              </div>
            );
          })}

          <p className="text-[11px] text-[#8E8E93] text-center px-2 leading-snug">
            {chosenTier !== 'free' && 'In-app billing is coming soon. '}
            Rands found are estimates from your current holdings. Not financial advice.
          </p>
      </div>
    </Sheet>
  );
};
