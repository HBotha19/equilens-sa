import React, { useState, useMemo } from 'react';
import { Zap } from 'lucide-react';
import { BucketType, DrawdownScenarioId, HoldingItem } from '../types/portfolio';
import { SegmentedControl } from './SegmentedControl';
import { ProBadge } from './ProBadge';
import { useUsdZar } from '../utils/fx';
import {
  stressTestPortfolio,
  formatWholeZar,
  DEFAULT_STRESS_SCENARIO,
  DRAWDOWN_SCENARIOS,
  USD_EXCHANGE_RATE,
  USD_ZAR_SHOCK_RANGE,
} from '../utils/portfolioMath';

interface StressTesterCardProps {
  holdings: HoldingItem[];
  privacyMode: boolean;
  onOpenPlans?: () => void;
}

const SCENARIO_OPTIONS = (Object.keys(DRAWDOWN_SCENARIOS) as DrawdownScenarioId[]).map((id) => ({
  value: id,
  label: <span className="whitespace-nowrap">{DRAWDOWN_SCENARIOS[id].label}</span>,
}));

const BUCKET_CHIP: Record<BucketType, string> = {
  TFSA: 'bg-[#34C759]/10 text-[#248A3D]',
  ZAR: 'bg-[#FF3B30]/10 text-[#D70015]',
  USD: 'bg-[#007AFF]/10 text-[#0040DD]',
};

export const StressTesterCard: React.FC<StressTesterCardProps> = ({ holdings, privacyMode, onOpenPlans }) => {
  // Opens on a live scenario (-20% tech at R18.50/$) so the Rand cushion shows straight away
  const [usdZarRate, setUsdZarRate] = useState(DEFAULT_STRESS_SCENARIO.usdZarRate);
  const [scenario, setScenario] = useState<DrawdownScenarioId>(DEFAULT_STRESS_SCENARIO.scenario);
  // "Today" is the live USD/ZAR rate (R16.00 until it loads, or if it can't be fetched)
  const fx = useUsdZar();
  const fxKnown = fx.status === 'live' || fx.status === 'cached';
  const todayRate = fxKnown ? Number(fx.rate.toFixed(2)) : USD_EXCHANGE_RATE;
  const result = useMemo(
    () => stressTestPortfolio(holdings, usdZarRate, scenario, todayRate),
    [holdings, usdZarRate, scenario, todayRate]
  );

  const rands = (amount: number) => formatWholeZar(amount, privacyMode);
  const signed = (amount: number) => (Math.round(amount) === 0 ? 'R0' : `${amount < 0 ? '−' : '+'}${rands(Math.abs(amount))}`);
  const tone = (amount: number) => (Math.round(amount) === 0 ? 'text-[#8E8E93]' : amount < 0 ? 'text-[#FF453A]' : 'text-[#34C759]');
  const toneLight = (amount: number) => (Math.round(amount) === 0 ? 'text-[#8E8E93]' : amount < 0 ? 'text-[#D70015]' : 'text-[#248A3D]');

  const signedPercent = (value: number) =>
    `${value > 0.05 ? '+' : value < -0.05 ? '−' : ''}${Math.abs(value).toFixed(1)}%`;

  const rateLabel = `R${usdZarRate.toFixed(2)}/$`;
  const baseLabel = `R${todayRate.toFixed(2)}/$` + (fxKnown ? '' : ' (estimate)');
  const hasDrop = scenario !== 'none';
  const hasFxMove = usdZarRate !== todayRate;
  const hardestHit = result.holdings.filter((h) => h.changeZar < 0).slice(0, 4);

  return (
    <section className="ios-card overflow-hidden" aria-labelledby="stress-tester-title">
      <div className="p-5 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-[9px] bg-[#FF9500] text-white flex items-center justify-center shrink-0">
            <Zap className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 id="stress-tester-title" className="text-[15px] font-semibold text-black">
                Crash & Rand-Shock Stress Tester
              </h3>
              <ProBadge onClick={onOpenPlans} />
            </div>
            <p className="text-xs text-[#8E8E93] mt-0.5">
              What a weaker Rand or a market crash does to your portfolio, in Rands.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-black">USD/ZAR Exchange Rate Shock</span>
            <span className="flex items-center gap-2">
              {hasFxMove && (
                <button
                  type="button"
                  onClick={() => setUsdZarRate(todayRate)}
                  className="text-[11px] bg-[#007AFF]/10 text-[#007AFF] font-semibold px-2.5 py-0.5 rounded-full cursor-pointer"
                >
                  Reset
                </button>
              )}
              <strong className="text-sm font-bold tabular-nums">{rateLabel}</strong>
            </span>
          </div>
          <input
            type="range"
            aria-label="USD/ZAR exchange rate"
            aria-valuetext={rateLabel}
            min={USD_ZAR_SHOCK_RANGE.min}
            max={USD_ZAR_SHOCK_RANGE.max}
            step={0.25}
            value={usdZarRate}
            onChange={(e) => setUsdZarRate(Number(e.target.value))}
            className="w-full accent-[#007AFF] bg-[#E5E5EA] rounded-lg h-2 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-[#8E8E93] tabular-nums">
            <span>R{USD_ZAR_SHOCK_RANGE.min.toFixed(2)} Strong Rand</span>
            <span>Today {baseLabel}</span>
            <span>R{USD_ZAR_SHOCK_RANGE.max.toFixed(2)} Rand Blowout</span>
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-semibold text-black">Global Tech / Market Drawdown</span>
          <SegmentedControl size="sm" ariaLabel="Market drawdown" options={SCENARIO_OPTIONS} value={scenario} onChange={setScenario} />
          <p className="text-[11px] text-[#8E8E93]">{DRAWDOWN_SCENARIOS[scenario].description}</p>
        </div>
      </div>

      {/* Scenario result */}
      <div className="mx-4 bg-[#1C1C1E] text-white rounded-[22px] p-5" aria-live="polite">
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="font-semibold text-[#C7C7CC]">Portfolio value in this scenario</span>
          <span className={`text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-md bg-white/10 ${tone(result.changeZar)}`}>
            {signedPercent(result.changePercent)}
          </span>
        </div>
        <div className="text-3xl font-bold tracking-tight tabular-nums mt-2">{rands(result.afterZar)}</div>
        <p className={`text-sm font-semibold tabular-nums mt-0.5 ${tone(result.changeZar)}`}>
          {signed(result.changeZar)} vs {rands(result.beforeZar)} today
        </p>
        <div className="mt-3 pt-3 border-t border-white/10 space-y-1.5 text-[12px] text-[#AEAEB2] tabular-nums">
          <div className="flex justify-between gap-3">
            <span>Market drop alone (at {baseLabel})</span>
            <span className={tone(result.marketOnlyChangeZar)}>{signed(result.marketOnlyChangeZar)}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span>
              Rand move ({result.dollarMovePercent > 0 ? '+' : ''}
              {result.dollarMovePercent.toFixed(1)}% on the $)
            </span>
            <span className={tone(result.cushionZar)}>{signed(result.cushionZar)}</span>
          </div>
        </div>
        <p className="text-[11px] leading-snug text-[#8E8E93] mt-3">
          {hasFxMove && result.cushionZar > 0
            ? `Your ${result.offshorePercent}% offshore look-through is worth more Rands at ${rateLabel}${hasDrop ? ', cushioning the drop' : ''}.`
            : hasFxMove && result.cushionZar < 0
              ? `A stronger Rand shrinks your ${result.offshorePercent}% offshore look-through in Rand terms.`
              : `${result.offshorePercent}% of your look-through is offshore, so a weaker Rand lifts most of the portfolio. Slide the rate to see it.`}
        </p>
      </div>

      {/* By account */}
      <div className="pt-4">
        <div className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">By account</div>
        <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
          {(['TFSA', 'ZAR', 'USD'] as BucketType[]).map((bucket) => {
            const impact = result.byBucket[bucket];
            return (
              <li key={bucket} className="flex items-center gap-3 py-2.5 pr-5">
                <span className={`w-11 text-center text-[10px] font-semibold py-0.5 rounded-full shrink-0 ${BUCKET_CHIP[bucket]}`}>
                  {bucket}
                </span>
                <span className="flex-1 text-[13px] tabular-nums text-[#8E8E93]">
                  {rands(impact.beforeZar)} → <span className="text-black font-semibold">{rands(impact.afterZar)}</span>
                </span>
                <span className={`text-[13px] font-semibold tabular-nums ${toneLight(impact.changeZar)}`}>{signed(impact.changeZar)}</span>
              </li>
            );
          })}
        </ul>
      </div>

      {hardestHit.length > 0 && (
        <div className="pt-4">
          <div className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Hit hardest</div>
          <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
            {hardestHit.map((h) => (
              <li key={h.holdingId} className="flex items-center justify-between gap-3 py-2.5 pr-5">
                <span className="min-w-0">
                  <span className="text-[15px] font-semibold text-black">{h.ticker}</span>
                  <span className="block text-[11px] text-[#8E8E93] truncate">{h.name}</span>
                </span>
                <span className="text-right shrink-0 tabular-nums">
                  <span className="block text-[13px] font-semibold text-[#D70015]">{signed(h.changeZar)}</span>
                  <span className="block text-[11px] text-[#8E8E93]">
                    {signedPercent((h.changeZar / h.beforeZar) * 100)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="px-5 py-4 text-[11px] text-[#8E8E93] leading-snug">
        Each ETF is re-priced through its underlying companies. SA companies stay at today's Rand prices, though Rand
        hedges such as Naspers would also gain when the Rand weakens. Illustrative scenarios, not a forecast.
      </p>
    </section>
  );
};
