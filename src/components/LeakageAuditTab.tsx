import React from 'react';
import { Calculator, CheckCircle2, ArrowRight, FileText, Layers } from 'lucide-react';
import {
  BucketType,
  CgtBracketId,
  HoldingItem,
  MergedUnderlyingCompany,
  GeographicSplit,
  OverlapItem,
} from '../types/portfolio';
import {
  calculateAnnualLeakage,
  convertCurrency,
  formatUsd,
  formatWholeZar,
  formatZar,
  holdingValueIn,
  JSE_FEEDER_BENCHMARK_TER,
  CGT_BRACKETS,
  agreeWith,
  joinNames,
  partnerGroupsFor,
} from '../utils/portfolioMath';
import { CgtShieldCard, StatementRealised } from './CgtShieldCard';
import { PartnerToolsCard } from './PartnerToolsCard';
import { CGT_ANNUAL_EXCLUSION, CURRENT_TAX_YEAR, randFigure } from '../utils/sarsTaxConfig';

const WALLETS: BucketType[] = ['TFSA', 'ZAR', 'USD'];
const WALLET_CHIP: Record<BucketType, string> = {
  TFSA: 'bg-[#34C759]/10 text-[#248A3D]',
  ZAR: 'bg-[#FF3B30]/10 text-[#D70015]',
  USD: 'bg-[#007AFF]/10 text-[#0040DD]',
};

interface LeakageAuditTabProps {
  holdings: HoldingItem[];
  lookThrough: {
    totalPortfolioValue: number;
    mergedCompanies: MergedUnderlyingCompany[];
    geographicSplit: GeographicSplit;
    topOverlaps: OverlapItem[];
    bigThreeTechPercentage: number;
  };
  privacyMode: boolean;
  realisedGainsZar: number; // typed in by the user
  onRealisedGainsChange: (value: number) => void;
  statementRealised: StatementRealised; // from synced statements, added on top
  carriedForwardLossZar: number; // assessed capital loss from last year's IT3(c), in the Tax Vault
  cgtBracket: CgtBracketId;
  goal: number; // the account's milestone goal (profiles.target_goal_zar), for the Simulator prompt
  onCgtBracketChange: (bracket: CgtBracketId) => void;
  onNavigateToSimulator?: () => void;
  onExportReport: () => void;
  onOpenPlans?: () => void;
}

export const LeakageAuditTab: React.FC<LeakageAuditTabProps> = ({
  holdings,
  lookThrough,
  privacyMode,
  realisedGainsZar,
  onRealisedGainsChange,
  statementRealised,
  carriedForwardLossZar,
  cgtBracket,
  goal,
  onCgtBracketChange,
  onNavigateToSimulator,
  onOpenPlans,
  onExportReport,
}) => {
  // Exact annual calculations on current uploaded holdings
  const leakage = calculateAnnualLeakage(holdings, CGT_BRACKETS[cgtBracket].effectiveRate);
  const totalAnnualLeakage = Math.round(leakage.totalZar);

  // Overlap card: the two largest companies reached through more than one holding
  const shownOverlaps = lookThrough.topOverlaps.slice(0, 2);
  const maxWallets = Math.max(0, ...shownOverlaps.map((o) => o.bucketsCount));
  // A fact, not an alarm: the same fund in a TFSA and a taxable account is common once the TFSA limit is used
  const overlapTitle = maxWallets >= 2 ? 'Held through more than one account' : 'Held through more than one holding';
  // "Nvidia Corp reaches you through 3 accounts, Capitec Bank Holdings through 2": each company's own spread
  const spread = (o: OverlapItem) =>
    o.bucketsCount > 1 ? `${o.bucketsCount} accounts` : `${o.holdingsCount} ${o.occurrences[0].bucket} holdings`;
  const overlapSubtitle = shownOverlaps
    .map((o, i) => (i === 0 ? `${o.name} reaches you through ${spread(o)}` : `${o.name} through ${spread(o)}`))
    .join(', ');
  // A direct share shows the holding's own value, in dollars for the USD account
  const directValue = (holdingTicker: string, wallet: BucketType, valueZar: number) => {
    const holding = holdings.find((h) => h.ticker === holdingTicker && h.bucket === wallet);
    return wallet === 'USD'
      ? formatUsd(holding ? holdingValueIn(holding, 'USD') : convertCurrency(valueZar, 'ZAR', 'USD'), privacyMode)
      : formatWholeZar(holding?.valueZar ?? valueZar, privacyMode);
  };

  // Fee drag: strictly (TER − 0.20%) x each ETF's market value, each ETF once even when it sits in two accounts
  const benchmark = `${(JSE_FEEDER_BENCHMARK_TER * 100).toFixed(2)}%`;
  const feeLines = leakage.etfFeeLines;
  const feeTickers = feeLines.map((l) => l.ticker);
  const sameTer = feeLines.length > 0 && feeLines.every((l) => l.terPercent === feeLines[0].terPercent);
  const sectorTickers = feeLines.filter((l) => l.sectorEtf).map((l) => l.ticker);
  const feeDragText = feeLines.length > 0
    ? `${sameTer
        ? `${joinNames(feeTickers)} ${agreeWith(feeTickers, 'charges', 'charge')} ${feeLines[0].terPercent}%`
        : `${joinNames(feeLines.map((l) => `${l.ticker} (${l.terPercent}%)`))} ${agreeWith(feeTickers, 'charges', 'charge')} more`}, above the ${benchmark} that broad JSE global and S&P 500 feeders (such as SYG500) charge.${
        sectorTickers.length > 0
          ? ` ${joinNames(sectorTickers)} ${agreeWith(sectorTickers, 'is a sector ETF', 'are sector ETFs')}: no cheaper JSE fund tracks the same sector, so ${agreeWith(sectorTickers, 'its', 'their')} gap is the price of that sector bet.`
          : ''
      }`
    : `None of your ETFs charge more than the ${benchmark} that broad JSE global and S&P 500 feeders charge.`;
  const feeFormula = (l: (typeof feeLines)[number]) =>
    `${l.ticker}: (${l.terPercent.toFixed(2)}% − ${benchmark}) × ${formatWholeZar(l.valueZar, privacyMode)} = ${formatWholeZar(l.dragZar, privacyMode)}/yr`;

  // ZAR wrapper: the dividends tax every year, and CGT only when gains above the annual exclusion are realised
  const bracket = CGT_BRACKETS[cgtBracket];
  const zarHoldings = holdings.filter((h) => h.bucket === 'ZAR').sort((a, b) => b.valueZar - a.valueZar);
  const zarTickers = zarHoldings.map((h) => h.ticker);
  const taxWrapperText = zarHoldings.length > 0
    ? `${joinNames(zarTickers.slice(0, 3))}${zarTickers.length > 3 ? ` and ${new Set(zarTickers).size - 3} more` : ''} in your taxable ZAR account ${agreeWith(zarTickers, 'loses', 'lose')} about ${formatWholeZar(leakage.dividendTaxZar, privacyMode)} a year to the 20% SARS dividends tax on estimated dividends, which a TFSA doesn't charge.`
    : 'You hold nothing in a taxable ZAR account, so no SA dividends tax leaks here. Gains in your USD account are covered by the CGT Shield below.';

  return (
    <div className="space-y-4 pb-28 animate-fadeIn text-black">
      {/* 1. COMPANIES REACHED THROUGH 2+ HOLDINGS: facts in neutral colours, no grade (a score implies a "right" portfolio) */}
      <div className="ios-card p-4 sm:p-5 space-y-3">
        {shownOverlaps.length === 0 ? (
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#34C759]/10 text-[#34C759] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs font-bold text-black">No Overlap Found</h3>
              <p className="text-[11px] text-[#8E8E93]">Each company you own is held through one holding only.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center font-bold text-xs shrink-0">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-black">{overlapTitle}</h3>
                  <p className="text-[11px] text-[#8E8E93]">{overlapSubtitle}</p>
                </div>
              </div>
              <span className="text-[10px] font-bold text-[#0040DD] bg-[#007AFF]/10 px-2 py-0.5 rounded-full shrink-0">
                {maxWallets > 1 ? `${maxWallets} accounts` : `${shownOverlaps[0].holdingsCount} holdings`}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {shownOverlaps.map((overlap) => {
                const company = lookThrough.mergedCompanies.find((c) => c.ticker === overlap.ticker);
                return (
                  <div key={overlap.ticker} className="p-3 rounded-xl bg-[#F2F2F7] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-bold text-black text-sm">
                          {overlap.name} ({overlap.ticker})
                        </span>
                        {company && (
                          <span className="text-[11px] text-[#8E8E93] block">
                            {[company.sector, company.country].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                      <span className="text-black font-bold font-sans text-sm shrink-0">
                        {overlap.totalPercent.toFixed(1)}% of portfolio
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1 text-[10px]">
                      {WALLETS.filter((w) => overlap.occurrences.some((o) => o.bucket === w)).map((wallet) => (
                        <span key={wallet} className={`px-2 py-0.5 rounded font-semibold ${WALLET_CHIP[wallet]}`}>
                          {wallet}:{' '}
                          {overlap.occurrences
                            .filter((o) => o.bucket === wallet)
                            .map((o) =>
                              o.percentOfHolding >= 100
                                ? `Direct ${wallet === 'USD' ? 'Stock' : 'Share'} (${directValue(o.holdingTicker, wallet, o.valueZar)})`
                                : `${o.holdingTicker} (${Number(o.percentOfHolding.toFixed(1))}%)`
                            )
                            .join(' + ')}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* 2. FEES AND TAX EACH YEAR */}
      <div className="ios-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#C6C6C8]/40 pb-3">
          <div>
            <span className="text-xs font-bold text-black flex items-center gap-1.5">
              <Calculator className="w-3.5 h-3.5 text-[#007AFF]" />
              Fees and tax each year
            </span>
            <p className="text-[11px] text-[#8E8E93] mt-0.5">Estimated from your synced holdings</p>
          </div>

          <div className="text-left sm:text-right">
            <span className="text-[10px] text-[#8E8E93] block font-medium">ETF fees above the benchmark + dividends tax:</span>
            <div className="text-xl font-bold font-sans text-black tabular-nums">
              {formatWholeZar(totalAnnualLeakage, privacyMode)}/yr
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* ETF Fee Drag Subcard */}
          <div className="p-3.5 rounded-xl bg-[#F2F2F7] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-black">ETF fees above {benchmark}</span>
              <span className="text-xs font-bold text-black font-sans tabular-nums">
                ~{formatWholeZar(leakage.etfFeeDragZar, privacyMode)}/yr
              </span>
            </div>
            <p className="text-[11px] text-[#8E8E93] leading-relaxed">{feeDragText}</p>
            {feeLines.length > 0 && (
              <ul className="text-[10.5px] text-black tabular-nums space-y-0.5" aria-label="How the fee drag is worked out">
                {feeLines.map((l) => (
                  <li key={l.ticker}>{feeFormula(l)}</li>
                ))}
              </ul>
            )}
            <div className="text-[10.5px] text-[#8E8E93] font-sans pt-0.5 space-y-0.5">
              <p>
                Weighted ETF TER: <strong>{leakage.weightedEtfTerPercent.toFixed(2)}%</strong> vs the {benchmark} broad-feeder benchmark
              </p>
              {leakage.usdCustodyZar > 0 && (
                <p>
                  Plus USD account custody: ~{formatWholeZar(leakage.usdCustodyZar, privacyMode)}/yr (not an ETF fee, counted in the total)
                </p>
              )}
            </div>
          </div>

          {/* Tax Wrapper Drag Subcard */}
          <div className="p-3.5 rounded-xl bg-[#F2F2F7] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-black">Dividends tax in your ZAR account</span>
              <span className="text-xs font-bold text-black font-sans tabular-nums">
                ~{formatWholeZar(leakage.dividendTaxZar, privacyMode)}/yr
              </span>
            </div>
            <p className="text-[11px] text-[#8E8E93] leading-relaxed">{taxWrapperText}</p>
            {zarHoldings.length > 0 && (
              <p className="text-[10.5px] text-black leading-snug">
                Illustrative CGT: ~{formatWholeZar(leakage.illustrativeCgtZar, privacyMode)}/yr at your {bracket.label} bracket (
                {Number((bracket.effectiveRate * 100).toFixed(1))}% effective), not in the total. CGT only applies to realised gains
                exceeding your {randFigure(CGT_ANNUAL_EXCLUSION)} annual SARS exclusion ({CURRENT_TAX_YEAR}).
              </p>
            )}
            <div className="text-[10.5px] text-[#8E8E93] font-sans pt-0.5">
              ZAR account value: <strong>{formatZar(leakage.taxableZarValueZar, privacyMode)}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* 4. PRO: SARS 28 FEB CGT SHIELD & TAX-LOSS HARVESTER */}
      <CgtShieldCard
        holdings={holdings}
        privacyMode={privacyMode}
        realisedGainsZar={realisedGainsZar}
        onRealisedGainsChange={onRealisedGainsChange}
        statementRealised={statementRealised}
        carriedForwardLossZar={carriedForwardLossZar}
        cgtBracket={cgtBracket}
        onCgtBracketChange={onCgtBracketChange}
        onOpenPlans={onOpenPlans}
      />

      {/* Neutral partner lists, only when a fact triggers them (empty TFSA, 31%+ bracket, over 15% in USD) */}
      <PartnerToolsCard groups={partnerGroupsFor(holdings, cgtBracket)} placement="leakage" />

      {/* Printable audit: valuation, look-through, overlap, fees and SARS readiness */}
      <button
        type="button"
        onClick={onExportReport}
        className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
      >
        <FileText className="w-4 h-4" /> Export Audit Report (PDF)
      </button>

      {/* 5. CTA BUTTON: MODEL LONG-TERM COMPOUNDING IN SIMULATOR */}
      <div className="ios-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h4 className="text-xs font-bold text-black">
            See your milestone and the TFSA lifetime limit over time
          </h4>
          <p className="text-[11px] text-[#8E8E93]">
            Track your {formatWholeZar(goal, privacyMode)} milestone and the two-phase TFSA lifetime cap in the Simulator tab.
          </p>
        </div>

        <button
          onClick={onNavigateToSimulator}
          className="px-4 py-2.5 rounded-full bg-[#007AFF] text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-transform shrink-0 active:scale-95"
        >
          <span>Model in Simulator</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* 6. TRANSPARENT EDUCATIONAL DISCLAIMER FOOTER */}
      <div className="text-[11px] text-[#8E8E93] text-center pt-2 border-t border-[#C6C6C8]/60">
        Diagnostic audit based on actual uploaded holdings and published ETF factsheets. Not financial advice.
      </div>
    </div>
  );
};
