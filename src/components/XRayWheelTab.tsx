import React, { useState } from 'react';
import {
  Globe,
  Upload,
  Wallet,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Layers,
  Sparkles,
  Info,
  ChevronRight,
  ExternalLink,
  ShieldAlert,
} from 'lucide-react';
import { DonutChart, DonutSegment } from './DonutChart';
import { SegmentedControl } from './SegmentedControl';
import { DividendCalendarCard } from './DividendCalendarCard';
import { EmptyPortfolioCard } from './EmptyPortfolioCard';
import {
  BucketSyncInfo,
  BucketType,
  HoldingItem,
  AccountBucket,
  MergedUnderlyingCompany,
  GeographicSplit,
} from '../types/portfolio';
import {
  formatZar,
  formatPercent,
  formatUsd,
  holdingValueIn,
  convertCurrency,
  formatStatementDate,
  formatWholeZar,
  statementFreshness,
  accountCurrencySplit,
  USD_EXCHANGE_RATE,
} from '../utils/portfolioMath';
import { fxImpactZar, useUsdZar } from '../utils/fx';

interface XRayWheelTabProps {
  holdings: HoldingItem[];
  buckets: AccountBucket[];
  lookThrough: {
    totalPortfolioValue: number;
    mergedCompanies: MergedUnderlyingCompany[];
    geographicSplit: GeographicSplit;
  };
  privacyMode: boolean;
  onOpenSyncModal: () => void;
  onSelectCompany: (company: MergedUnderlyingCompany) => void;
  onOpenPlans?: () => void;
  accountName: string | null; // null = the sample demo
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>; // each account's statement date
  onUploadBucket: (bucket: BucketType | null) => void; // the empty state's upload buttons
  // The list's [% | R | $] switch: starts on the account's Default Holdings Display setting
  holdingsDisplay: 'percent' | 'zar' | 'usd';
  onHoldingsDisplay: (mode: 'percent' | 'zar' | 'usd') => void;
}

export const XRayWheelTab: React.FC<XRayWheelTabProps> = ({
  holdings,
  buckets,
  lookThrough,
  privacyMode,
  onOpenSyncModal,
  onSelectCompany,
  onOpenPlans,
  accountName,
  syncInfo,
  onUploadBucket,
  holdingsDisplay: currencyDisplayMode,
  onHoldingsDisplay: setCurrencyDisplayMode,
}) => {
  const [viewMode, setViewMode] = useState<'buckets' | 'xray'>('xray');
  const [selectedBucket, setSelectedBucket] = useState<BucketType | null>(null);
  const [showAllCompanies, setShowAllCompanies] = useState(false);
  // Live USD/ZAR, measured against the rate on the latest statement's date
  const latestStatementDate = Object.values(syncInfo)
    .map((info) => info?.statementDate ?? null)
    .filter((d): d is string => d !== null)
    .sort()
    .pop() ?? null;
  const fx = useUsdZar(latestStatementDate);

  if (holdings.length === 0) {
    return (
      <div className="space-y-4 pb-20 animate-fadeIn">
        <EmptyPortfolioCard
          onUpload={onUploadBucket}
          title={accountName ? `Welcome, ${accountName.split(' ')[0]}` : 'Your portfolio is empty'}
        />
      </div>
    );
  }

  // Daily pulse, from the holdings' own P&L: the two best and two worst, and the dollar wallet's total
  const withPnl = holdings.filter((h) => h.pnlPercent !== undefined && h.pnlPercent !== 0);
  // Each ticker once: an ETF in two accounts is one name, not "ETF5IT & ETF5IT"
  const firstPerTicker = (list: HoldingItem[]) => list.filter((h, i) => list.findIndex((o) => o.ticker === h.ticker) === i);
  const winners = firstPerTicker([...withPnl].filter((h) => h.pnlPercent! > 0).sort((a, b) => b.pnlPercent! - a.pnlPercent!)).slice(0, 2);
  const losers = firstPerTicker([...withPnl].filter((h) => h.pnlPercent! < 0).sort((a, b) => a.pnlPercent! - b.pnlPercent!)).slice(0, 2);
  const usdHoldings = holdings.filter((h) => h.bucket === 'USD');
  const usdTotal = usdHoldings.reduce((sum, h) => sum + holdingValueIn(h, 'USD'), 0);
  const pnlText = (h: HoldingItem) => `${h.ticker} ${h.pnlPercent! > 0 ? '+' : ''}${h.pnlPercent!.toFixed(1)}%`;
  const offshorePct = lookThrough.geographicSplit.offshorePercent;
  // FX Pulse: share prices held at the statement's, only the exchange rate moves
  const offshoreValue = lookThrough.geographicSplit.offshoreValueZar;
  const fxRate = fx.rate;
  const fxBaseline = fx.baselineRate ?? USD_EXCHANGE_RATE;
  const fxBaselineLabel = fx.baselineRate && latestStatementDate
    ? `R${fx.baselineRate.toFixed(2)} on ${formatStatementDate(latestStatementDate)}`
    : `the R${USD_EXCHANGE_RATE.toFixed(2)} values use`;
  const fxMovePercent = (fxRate / fxBaseline - 1) * 100;
  const fxImpact = fxImpactZar(offshoreValue, fxBaseline, fxRate);
  const localPct = lookThrough.geographicSplit.localPercent;
  // The bar above the donut follows the toggle: account currency in Account Buckets, true geography in Look-Through
  const currencySplit = accountCurrencySplit(holdings);
  const exposureBar =
    viewMode === 'buckets'
      ? {
          icon: Wallet,
          title: 'Account Currency Split:',
          first: { pct: currencySplit.zarPercent, label: 'ZAR Accounts', color: '#34C759', text: '#248A3D', tip: 'TFSA + ZAR accounts (Rand)' },
          second: { pct: currencySplit.usdPercent, label: 'USD Account', color: '#007AFF', text: '#007AFF', tip: 'USD account (dollars)' },
          caption: 'Which currency each account is in, not where the companies are.',
        }
      : {
          icon: Globe,
          title: 'True Geographic Exposure:',
          first: { pct: offshorePct, label: 'Offshore', color: '#007AFF', text: '#007AFF', tip: 'offshore exposure via US stocks & feeder ETFs' },
          second: { pct: localPct, label: 'SA', color: '#34C759', text: '#248A3D', tip: 'true South African business exposure' },
          caption: holdings.some((h) => h.isEtf) ? `Feeder ETFs unpacked: ${offshorePct}% is offshore.` : null,
        };
  const ExposureIcon = exposureBar.icon;

  // EasyEquities-inspired color palette
  const bucketColors: Record<BucketType, string> = {
    TFSA: '#34C759', // Emerald green
    ZAR: '#FF3B30',  // EasyEquities Red
    USD: '#007AFF',  // EasyEquities USD Blue
  };

  const companyPalette = [
    '#007AFF', // USD Blue (MSFT)
    '#34C759', // Emerald (NVDA)
    '#FF3B30', // EasyEquities Red (AMZN)
    '#FF9500', // Gold/Yellow (CPI)
    '#AF52DE', // Purple (AAPL)
    '#32ADE6', // Cyan (MU)
    '#FF2D55', // Pink (SHP)
    '#8E8E93', // Slate (Rest)
  ];

  // Bucket segments
  const bucketSegments: DonutSegment[] = buckets.map((b) => ({
    id: b.id,
    label: `${b.flag} ${b.name}`,
    secondaryLabel: b.fullName,
    value: b.valueZar,
    percentage: b.percentage,
    color: bucketColors[b.id],
  }));

  // Look-through segments
  const namedCompanies = lookThrough.mergedCompanies.filter(
    (c) => !c.ticker.startsWith('OTHER_')
  );
  const topNamed = namedCompanies.slice(0, 7);
  const residualValue =
    lookThrough.totalPortfolioValue -
    topNamed.reduce((sum, c) => sum + c.totalValueZar, 0);
  const residualPercent =
    lookThrough.totalPortfolioValue > 0
      ? Number(((residualValue / lookThrough.totalPortfolioValue) * 100).toFixed(2))
      : 0;

  const xraySegments: DonutSegment[] = [
    ...topNamed.map((c, i) => ({
      id: c.ticker,
      label: c.ticker,
      secondaryLabel: c.name,
      value: c.totalValueZar,
      percentage: c.percentageOfPortfolio,
      color: companyPalette[i % companyPalette.length],
    })),
    ...(residualPercent > 0
      ? [
          {
            id: 'REMAINING_INDEX',
            label: 'Other ETF Holdings',
            secondaryLabel: 'Smaller companies inside your ETFs',
            value: residualValue,
            percentage: residualPercent,
            color: '#C7C7CC',
          },
        ]
      : []),
  ];

  // Look-Through lists the merged companies (index baskets last); Account Buckets lists the raw holdings
  const indexBaskets = lookThrough.mergedCompanies.filter((c) => c.ticker.startsWith('OTHER_'));
  const listedCompanies = [...namedCompanies, ...indexBaskets];
  const COMPANY_PREVIEW_COUNT = 8;
  const shownCompanies = showAllCompanies ? listedCompanies : listedCompanies.slice(0, COMPANY_PREVIEW_COUNT);
  // One set of counts for the donut, the list header, the expand button and the footer
  const companyCount = namedCompanies.length;
  const companyCountText = `${companyCount} ${companyCount === 1 ? 'company' : 'companies'}`;
  const holdingCountText = `${holdings.length} holding${holdings.length === 1 ? '' : 's'}`;
  const hiddenCompanies = Math.max(0, companyCount - COMPANY_PREVIEW_COUNT);
  const hiddenOtherSlices = Math.max(0, indexBaskets.length - Math.max(0, COMPANY_PREVIEW_COUNT - companyCount));
  // The real statement dates, never "updated today"; a statement over 35 days old gets a quiet nudge
  const freshness = statementFreshness(syncInfo).filter((f) => !selectedBucket || f.bucket === selectedBucket);
  const sameDate = freshness.length > 0 && freshness.every((f) => f.date === freshness[0].date);
  const statementText =
    freshness.length === 0
      ? accountName === null ? 'Sample demo holdings' : 'No statement synced yet'
      : sameDate
        ? freshness[0].label
        : `Statements: ${freshness.map((f) => `${f.bucket} ${f.label.replace('Statement: ', '')}`).join(' · ')}`;
  const staleStatements = freshness.filter((f) => f.stale);
  const expandText = [
    hiddenCompanies > 0 ? `${hiddenCompanies} more ${hiddenCompanies === 1 ? 'company' : 'companies'}` : null,
    hiddenOtherSlices > 0 ? 'Other ETF Holdings' : null,
  ].filter(Boolean).join(' + ');
  const visibleHoldings = selectedBucket ? holdings.filter((h) => h.bucket === selectedBucket) : holdings;
  const BUCKET_ORDER: BucketType[] = ['TFSA', 'ZAR', 'USD'];
  const bucketChip = (bucket: BucketType) =>
    bucket === 'TFSA'
      ? 'bg-[#34C759]/10 text-[#248A3D]'
      : bucket === 'ZAR'
        ? 'bg-[#FF3B30]/10 text-[#D70015]'
        : 'bg-[#007AFF]/10 text-[#0040DD]';

  return (
    <div className="space-y-4 pb-20 animate-fadeIn">
      {/* 1. DAILY PORTFOLIO PULSE: 3 Story Chips in a single horizontally swipeable row (~44px on mobile).
          Account admin (Upload / Update / Clear) lives in the Sync sheet, so the analysis starts right here */}

      <div className="flex overflow-x-auto gap-2 no-scrollbar py-0.5">
        {/* Chip 1: live USD/ZAR FX Pulse: what the Rand's move since the statement did to the offshore part */}
        {offshoreValue > 0 && (
          <div className="ios-card px-3.5 py-2.5 flex items-center gap-2.5 shrink-0 min-w-[260px] sm:min-w-0 sm:flex-1" aria-label="USD/ZAR FX Pulse">
            <div className="w-6 h-6 rounded-lg bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center shrink-0">
              <Globe className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-black tabular-nums truncate">
                  USD/ZAR R{fxRate.toFixed(2)}
                </span>
                <span
                  className={`text-[10px] font-bold px-1.5 py-px rounded-full shrink-0 ${
                    fx.status === 'live' ? 'bg-[#34C759]/12 text-[#248A3D]' : 'bg-[#767680]/12 text-[#8E8E93]'
                  }`}
                >
                  {fx.status === 'live' ? 'Daily FX' : fx.status === 'cached' ? 'Last known' : fx.status === 'loading' ? 'Loading…' : 'Estimate'}
                </span>
              </div>
              <div className="text-[10px] text-[#8E8E93] tabular-nums truncate">
                {fxMovePercent >= 0 ? '+' : '−'}
                {Math.abs(fxMovePercent).toFixed(1)}% vs {fxBaselineLabel}
              </div>
              <div className="text-[10px] text-[#8E8E93] tabular-nums truncate">
                Offshore {formatWholeZar(offshoreValue, privacyMode)} · FX move{' '}
                <span className={fxImpact >= 0 ? 'text-[#248A3D] font-semibold' : 'text-[#D70015] font-semibold'}>
                  {fxImpact >= 0 ? '+' : '−'}
                  {formatWholeZar(Math.abs(fxImpact), privacyMode)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Chip 1: best performers */}
        {winners.length > 0 && (
          <div className="ios-card px-3.5 py-2.5 flex items-center justify-between shrink-0 min-w-[230px] sm:min-w-0 sm:flex-1">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-lg bg-[#34C759]/10 text-[#34C759] flex items-center justify-center font-bold text-xs shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-black truncate">
                  {winners.map((h) => h.ticker).join(' & ')} {winners.length > 1 ? 'Lead' : 'Leads'}
                </div>
                <div className="text-[10px] text-[#8E8E93] truncate">{winners.map(pnlText).join(' · ')}</div>
              </div>
            </div>
            <span className="text-[10px] font-bold tabular-nums text-[#248A3D] bg-[#34C759]/10 px-2 py-0.5 rounded-full shrink-0 ml-2">
              Gainers
            </span>
          </div>
        )}

        {/* Chip 2: worst performers */}
        {losers.length > 0 && (
          <div className="ios-card px-3.5 py-2.5 flex items-center justify-between shrink-0 min-w-[230px] sm:min-w-0 sm:flex-1">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-lg bg-[#FF3B30]/10 text-[#FF3B30] flex items-center justify-center font-bold text-xs shrink-0">
                <TrendingDown className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-black truncate">
                  {losers.map((h) => h.ticker).join(' & ')} {losers.length > 1 ? 'Dip' : 'Dips'}
                </div>
                <div className="text-[10px] text-[#8E8E93] truncate">{losers.map(pnlText).join(' · ')}</div>
              </div>
            </div>
            <span className="text-[10px] font-bold tabular-nums text-[#D70015] bg-[#FF3B30]/10 px-2 py-0.5 rounded-full shrink-0 ml-2">
              Pullback
            </span>
          </div>
        )}

      </div>

      {/* 2. VIEW TOGGLE */}
      <SegmentedControl
        ariaLabel="Portfolio view"
        options={[
          { value: 'xray', label: 'Look-Through X-Ray' },
          { value: 'buckets', label: 'Account Buckets (3)' },
        ]}
        value={viewMode}
        onChange={(mode) => {
          setViewMode(mode);
          setSelectedBucket(null);
        }}
      />

      {/* Responsive Grid: Wheel on left, Holdings on right on desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* 3. CORE DONUT WHEEL & ALLOCATION CARD (Left Col on Desktop) */}
        <div className="ios-card lg:col-span-5 p-4 sm:p-5 relative space-y-3">
          {/* Exposure bar: account currency (Account Buckets) or true geography (Look-Through); the two
              segments keep their place, so width and colour animate when the toggle switches */}
          <div className="bg-[#F2F2F7] rounded-xl p-3 space-y-2" aria-live="polite">
            {/* On a phone the longer Account Buckets labels wrap under the title rather than squeezing it */}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <span className="font-bold text-black flex items-center gap-1.5 whitespace-nowrap">
                <ExposureIcon className="w-3.5 h-3.5 shrink-0 transition-colors duration-300" style={{ color: exposureBar.first.color }} />
                {exposureBar.title}
              </span>
              <div className="flex items-center gap-2 tabular-nums text-[11px] font-bold shrink-0">
                <span className="transition-colors duration-300" style={{ color: exposureBar.first.text }}>
                  {exposureBar.first.pct}% {exposureBar.first.label}
                </span>
                <span className="text-[#C7C7CC]">·</span>
                <span className="transition-colors duration-300" style={{ color: exposureBar.second.text }}>
                  {exposureBar.second.pct}% {exposureBar.second.label}
                </span>
              </div>
            </div>

            <div className="h-2 w-full bg-[#E5E5EA] rounded-full overflow-hidden flex">
              {[exposureBar.first, exposureBar.second].map((part, i) => (
                <div
                  key={i}
                  className="h-full transition-all duration-300"
                  style={{ width: `${part.pct}%`, backgroundColor: part.color }}
                  title={`${part.pct}% ${part.tip}`}
                />
              ))}
            </div>

            {exposureBar.caption && <p className="text-[10px] text-[#8E8E93] leading-tight">{exposureBar.caption}</p>}
          </div>

          {/* Donut Chart */}
          <div className="py-1">
            <DonutChart
              segments={viewMode === 'xray' ? xraySegments : bucketSegments}
              totalValue={lookThrough.totalPortfolioValue}
              centerTitle={viewMode === 'xray' ? 'Look-Through X-Ray' : 'EasyEquities'}
              centerSubtitle={viewMode === 'xray' ? `${companyCountText} from ${holdingCountText}` : holdingCountText}
              hideAmount={privacyMode}
            />
          </div>

          {/* Multi-segment pill row */}
          <div className="space-y-1.5 pt-1 border-t border-[#C6C6C8]/40">
            <span className="text-[10.5px] font-semibold text-[#8E8E93] block">
              {viewMode === 'xray' ? 'Largest companies' : 'By account'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {viewMode === 'xray'
                ? topNamed.map((c, i) => (
                    <button
                      key={c.ticker}
                      onClick={() => onSelectCompany(c)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#F2F2F7] hover:bg-[#767680]/12 transition-all cursor-pointer group"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: companyPalette[i % companyPalette.length] }}
                      />
                      <span className="font-bold text-black group-hover:text-[#007AFF]">
                        {c.ticker}
                      </span>
                      <span className="tabular-nums text-[#8E8E93] text-[11px]">
                        {c.percentageOfPortfolio}%
                      </span>
                    </button>
                  ))
                : buckets.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => setSelectedBucket(selectedBucket === b.id ? null : b.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                        selectedBucket === b.id
                          ? 'bg-[#007AFF] text-white'
                          : 'bg-[#F2F2F7] hover:bg-[#767680]/12 text-black'
                      }`}
                    >
                      <span>{b.flag}</span>
                      <span className="font-bold">{b.name}</span>
                      <span className="tabular-nums opacity-80 text-[11px]">{b.percentage}%</span>
                    </button>
                  ))}
            </div>
          </div>
        </div>

        {/* 4. LIST: merged companies (Look-Through) or raw holdings (Account Buckets), with a [% | R | $] switch */}
        <section className="lg:col-span-7 space-y-2">
          <div className="flex items-center justify-between gap-3 px-4">
            <h3 className="text-[13px] font-medium uppercase tracking-wide text-[#8E8E93]">
              {viewMode === 'xray'
                ? `Look-through exposure · ${companyCountText}`
                : `${selectedBucket ? `${selectedBucket} holdings` : 'Holdings'} · ${visibleHoldings.length}`}
            </h3>
            <SegmentedControl
              size="sm"
              ariaLabel="Value display"
              className="w-[180px] shrink-0"
              options={[
                { value: 'percent', label: '%' },
                { value: 'zar', label: 'R' },
                { value: 'usd', label: '$' },
              ]}
              value={currencyDisplayMode}
              onChange={setCurrencyDisplayMode}
            />
          </div>

          {viewMode === 'xray' ? (
            <div className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
              {shownCompanies.map((c) => {
                const isBasket = c.ticker.startsWith('OTHER_');
                const wallets = BUCKET_ORDER.filter((b) => c.sources.some((source) => source.bucket === b));
                return (
                  <button
                    key={c.ticker}
                    type="button"
                    onClick={() => onSelectCompany(c)}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left cursor-pointer group"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[15px] font-semibold text-black group-hover:text-[#007AFF] transition-colors">
                          {isBasket ? 'Other ETF Holdings' : c.ticker}
                        </span>
                        {wallets.map((b) => (
                          <span key={b} className={`text-[10px] font-semibold px-1.5 py-px rounded-full ${bucketChip(b)}`}>
                            {b}
                          </span>
                        ))}
                      </div>
                      <div className="text-[12px] text-[#8E8E93] truncate max-w-[200px] sm:max-w-xs">
                        {c.name}
                        {!isBasket && wallets.length > 1 && ` · in ${wallets.length} wallets`}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[15px] font-semibold tabular-nums text-black">
                        {currencyDisplayMode === 'percent' && `${c.percentageOfPortfolio.toFixed(1)}%`}
                        {currencyDisplayMode === 'zar' && formatZar(c.totalValueZar, privacyMode)}
                        {currencyDisplayMode === 'usd' && formatUsd(convertCurrency(c.totalValueZar, 'ZAR', 'USD'), privacyMode)}
                      </div>
                      {currencyDisplayMode !== 'percent' && (
                        <div className="text-[11px] text-[#8E8E93] tabular-nums mt-0.5">
                          {c.percentageOfPortfolio.toFixed(1)}% of portfolio
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
              {listedCompanies.length > COMPANY_PREVIEW_COUNT && (
                <button
                  type="button"
                  onClick={() => setShowAllCompanies(!showAllCompanies)}
                  aria-expanded={showAllCompanies}
                  className="w-full py-3 text-left text-[15px] text-[#007AFF] cursor-pointer"
                >
                  {showAllCompanies ? `Show top ${COMPANY_PREVIEW_COUNT}` : `Show ${expandText}`}
                </button>
              )}
            </div>
          ) : (
          <div className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
            {visibleHoldings.map((h) => {
              const pctOfPortfolio = Number(
                ((h.valueZar / lookThrough.totalPortfolioValue) * 100).toFixed(1)
              );
              // Dollars: the statement's own dollar value for USD holdings, Rands / R16.00 for the rest
              const usdEquivalent = holdingValueIn(h, 'USD');

              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    const match = lookThrough.mergedCompanies.find((c) => c.ticker === h.ticker);
                    if (match) onSelectCompany(match);
                  }}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left cursor-pointer group"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[15px] font-semibold text-black group-hover:text-[#007AFF] transition-colors">
                        {h.ticker}
                      </span>
                      <span className={`text-[10px] font-semibold px-1.5 py-px rounded-full ${bucketChip(h.bucket)}`}>
                        {h.bucket}
                      </span>
                      {h.isEtf && (
                        <span className="text-[10px] text-[#8E8E93] tabular-nums">TER {h.ter}%</span>
                      )}
                    </div>
                    <div className="text-[12px] text-[#8E8E93] truncate max-w-[190px] sm:max-w-xs">
                      {h.name}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-[15px] font-semibold tabular-nums text-black">
                      {currencyDisplayMode === 'percent' && `${pctOfPortfolio}%`}
                      {currencyDisplayMode === 'zar' && formatZar(holdingValueIn(h, 'ZAR'), privacyMode)}
                      {currencyDisplayMode === 'usd' && formatUsd(usdEquivalent, privacyMode)}
                    </div>
                    {h.pnlPercent !== undefined ? (
                      <span
                        className={`inline-block mt-0.5 rounded-[5px] px-1.5 py-px text-[11px] font-semibold tabular-nums text-white ${
                          h.pnlPercent >= 0 ? 'bg-[#34C759]' : 'bg-[#FF3B30]'
                        }`}
                      >
                        {h.pnlPercent >= 0 ? `+${h.pnlPercent}%` : `${h.pnlPercent}%`}
                      </span>
                    ) : currencyDisplayMode !== 'percent' ? (
                      <div className="text-[11px] text-[#8E8E93] tabular-nums mt-0.5">
                        {pctOfPortfolio}% of portfolio
                      </div>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
          )}

          <div className="flex items-center justify-between gap-3 px-4 text-[12px]">
            <span className="text-[#8E8E93] min-w-0">
              {viewMode === 'xray'
                ? `${companyCountText} from ${holdingCountText} · ${statementText}`
                : `${statementText} · tap a holding to unpack it`}
            </span>
            <button
              type="button"
              onClick={onOpenSyncModal}
              className="font-medium text-[#007AFF] flex items-center gap-0.5 cursor-pointer shrink-0"
            >
              <span>Sync Statement</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          {/* One quiet line, not an amber pill per account */}
          {staleStatements.length > 0 && (
            <button
              type="button"
              onClick={() => (staleStatements.length === 1 ? onUploadBucket(staleStatements[0].bucket) : onOpenSyncModal())}
              className="px-4 text-left text-[11px] text-[#8E8E93] cursor-pointer"
            >
              {staleStatements.length === 1 ? `A newer ${staleStatements[0].bucket} statement` : 'Newer statements'} may be ready in
              EasyEquities · <span className="font-semibold text-[#007AFF]">Update</span>
            </button>
          )}
        </section>
      </div>

      <DividendCalendarCard holdings={holdings} privacyMode={privacyMode} onOpenPlans={onOpenPlans} />
    </div>
  );
};
