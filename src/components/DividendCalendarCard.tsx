import React, { useState, useMemo } from 'react';
import { CalendarDays, ChevronDown, Info } from 'lucide-react';
import { BucketType, HoldingItem } from '../types/portfolio';
import { ProBadge } from './ProBadge';
import { agreeWith, estimateDividendCalendar, formatPayout, formatWholeZar, joinNames, upcomingPayouts } from '../utils/portfolioMath';

interface DividendCalendarCardProps {
  holdings: HoldingItem[];
  privacyMode: boolean;
  onOpenPlans?: () => void;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const BUCKET_CHIP: Record<BucketType, string> = {
  TFSA: 'bg-[#34C759]/10 text-[#248A3D]',
  ZAR: 'bg-[#FF3B30]/10 text-[#D70015]',
  USD: 'bg-[#007AFF]/10 text-[#0040DD]',
};


export const DividendCalendarCard: React.FC<DividendCalendarCardProps> = ({ holdings, privacyMode, onOpenPlans }) => {
  const [expanded, setExpanded] = useState(false);
  const calendar = useMemo(() => estimateDividendCalendar(holdings), [holdings]);
  const rands = (amount: number) => formatWholeZar(amount, privacyMode);
  const nextPayout = calendar.months.find((m) => m.netZar > 0);
  const tfsaDomestic = calendar.rows.filter((r) => r.bucket === 'TFSA' && r.domesticDividends && r.grossAnnualZar > 0).map((r) => r.ticker);
  const zarDomestic = calendar.rows.filter((r) => r.bucket === 'ZAR' && r.domesticDividends && r.grossAnnualZar > 0).map((r) => r.ticker);

  const busiestMonth = Math.max(...calendar.months.map((m) => m.netZar));
  const upcoming = upcomingPayouts(calendar, 3); // no "R0 (R0 before tax)" dust rows
  const fundLevelUs = calendar.rows.filter((r) => r.usWithholdingInFund).map((r) => r.ticker);

  const byBucket = (['TFSA', 'ZAR', 'USD'] as BucketType[])
    .map((bucket) => {
      const rows = calendar.rows.filter((r) => r.bucket === bucket && r.grossAnnualZar > 0);
      return {
        bucket,
        label: rows[0]?.withholdingLabel ?? '',
        tickers: rows.map((r) => r.ticker),
        gross: rows.reduce((sum, r) => sum + r.grossAnnualZar, 0),
        withheld: rows.reduce((sum, r) => sum + r.withholdingZar, 0),
        net: rows.reduce((sum, r) => sum + r.netAnnualZar, 0),
      };
    })
    .filter((b) => b.tickers.length > 0);

  return (
    <section className="ios-card overflow-hidden" aria-labelledby="dividend-calendar-title">
      {/* Collapsed by default: one summary bar that opens the full calendar */}
      <div className="flex items-center gap-2 pl-4 pr-3 py-3">
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          aria-controls="dividend-calendar-details"
          className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
        >
          <span className="w-8 h-8 rounded-[9px] bg-[#34C759] text-white flex items-center justify-center shrink-0">
            <CalendarDays className="w-4 h-4" />
          </span>
          <span className="min-w-0">
            <span id="dividend-calendar-title" className="block text-[15px] font-semibold text-black">
              Dividend Calendar
            </span>
            <span className="block text-xs text-[#8E8E93] tabular-nums truncate">
              ~{rands(calendar.netAnnualZar)}/yr after tax
              {nextPayout && ` · next ${MONTH_NAMES[nextPayout.month - 1]} ${rands(nextPayout.netZar)}`}
            </span>
          </span>
        </button>
        <ProBadge tier="plus" onClick={onOpenPlans} />
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => setExpanded(!expanded)}
          className="p-1 text-[#C7C7CC] cursor-pointer"
        >
          <ChevronDown className={`w-5 h-5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {expanded && (
      <div id="dividend-calendar-details" className="border-t border-[#C6C6C8]/40">
      <div className="p-5 space-y-4">
        <p className="text-xs text-[#8E8E93]">Estimated dividends for the next 12 months, after tax withheld.</p>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-[#F2F2F7] rounded-xl py-2.5">
            <span className="block text-[11px] text-[#8E8E93]">Gross / yr</span>
            <strong className="text-[15px] tabular-nums">{rands(calendar.grossAnnualZar)}</strong>
          </div>
          <div className="bg-[#F2F2F7] rounded-xl py-2.5">
            <span className="block text-[11px] text-[#8E8E93]">Tax withheld</span>
            <strong className="text-[15px] tabular-nums text-[#D70015]">
              {calendar.withholdingZar > 0 ? '−' : ''}
              {rands(calendar.withholdingZar)}
            </strong>
          </div>
          <div className="bg-[#34C759]/10 rounded-xl py-2.5">
            <span className="block text-[11px] text-[#248A3D]">Net / yr</span>
            <strong className="text-[15px] tabular-nums text-[#248A3D]">{rands(calendar.netAnnualZar)}</strong>
          </div>
        </div>

        {/* 12-month calendar */}
        <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5" role="list" aria-label="Estimated net dividends by month">
          {calendar.months.map((m, i) => {
            const paid = m.netZar >= 0.5; // under 50c shows as an empty month, not "R0 NVDA"
            const isBusiest = paid && m.netZar === busiestMonth;
            return (
              <div
                key={`${m.year}-${m.month}`}
                role="listitem"
                className={`rounded-xl px-2 py-2 ${isBusiest ? 'bg-[#34C759] text-white' : paid ? 'bg-[#34C759]/10' : 'bg-[#F2F2F7]'}`}
              >
                <span className={`block text-[11px] font-semibold ${isBusiest ? 'text-white' : 'text-[#8E8E93]'}`}>
                  {MONTH_NAMES[m.month - 1]}
                  {i === 0 || m.month === 1 ? ` ${String(m.year).slice(2)}` : ''}
                </span>
                <span className={`block text-[13px] font-semibold tabular-nums ${isBusiest ? 'text-white' : paid ? 'text-black' : 'text-[#C7C7CC]'}`}>
                  {paid ? rands(m.netZar) : '–'}
                </span>
                <span className={`block text-[9.5px] truncate ${isBusiest ? 'text-white/80' : 'text-[#8E8E93]'}`}>
                  {paid ? m.payments.map((p) => p.ticker).join(' · ') : '\u00a0'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {upcoming.length > 0 && (
        <div>
          <div className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Next 3 months</div>
          <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
            {upcoming.map((p) => (
              <li key={p.key} className="flex items-center gap-3 py-2.5 pr-5">
                <span className="w-9 text-[11px] font-semibold text-[#8E8E93] shrink-0">{MONTH_NAMES[p.month - 1]}</span>
                <span className="flex-1 min-w-0 flex items-center gap-1.5">
                  <span className="text-[15px] font-semibold text-black">{p.ticker}</span>
                  <span className={`text-[10px] font-semibold px-1.5 py-px rounded-full ${BUCKET_CHIP[p.bucket]}`}>{p.bucket}</span>
                </span>
                <span className="text-right shrink-0 tabular-nums">
                  <span className="block text-[13px] font-semibold text-black">{formatPayout(p.netZar, privacyMode)}</span>
                  {p.grossZar !== p.netZar && (
                    <span className="block text-[11px] text-[#8E8E93]">{formatPayout(p.grossZar, privacyMode)} before tax</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Where the tax goes */}
      <div className="pt-4">
        <div className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Tax by account</div>
        <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
          {byBucket.map((b) => (
            <li key={b.bucket} className="flex items-center gap-3 py-2.5 pr-5">
              <span className={`w-11 text-center text-[10px] font-semibold py-0.5 rounded-full shrink-0 ${BUCKET_CHIP[b.bucket]}`}>
                {b.bucket}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-semibold text-black">{b.label}</span>
                <span className="block text-[11px] text-[#8E8E93] truncate">{b.tickers.join(', ')}</span>
              </span>
              <span className="text-right shrink-0 tabular-nums">
                <span className="block text-[13px] font-semibold text-black">{rands(b.net)}</span>
                <span className="block text-[11px] text-[#8E8E93]">
                  {b.withheld > 0 ? `−${rands(b.withheld)} of ${rands(b.gross)}` : 'nothing withheld'}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="p-5 space-y-2 text-[11px] text-[#8E8E93] leading-snug">
        {calendar.tfsaDwtAvoidedZar > 0 && (
          <p className="text-black bg-[#34C759]/10 rounded-xl px-3 py-2">
            Your TFSA keeps about <strong>{rands(calendar.tfsaDwtAvoidedZar)} a year</strong> of SA dividends (
            {joinNames(tfsaDomestic)}) clear of the 20% SARS dividends tax. That saving applies to SA company dividends
            and REIT income.
          </p>
        )}
        {fundLevelUs.length > 0 && (
          <p className="flex items-start gap-1.5">
            <Info className="w-3.5 h-3.5 text-[#007AFF] shrink-0 mt-px" />
            <span>
              {joinNames(fundLevelUs)} {agreeWith(fundLevelUs, 'holds', 'hold')} US shares, so 15% US dividend tax is withheld inside the fund at source, and a
              TFSA can't reclaim it. USD shares like NVDA and MSFT have the 15% withheld directly.
            </span>
          </p>
        )}
        {calendar.zarDomesticDwtZar > 0 && (
          <p>
            {joinNames(zarDomestic)} {agreeWith(zarDomestic, 'pays', 'pay')} about {rands(calendar.zarDomesticDwtZar)} a year of 20% SARS dividends tax in your
            ZAR account. Individual shares can't be held in a TFSA.
          </p>
        )}
        <p>
          Estimated from typical yields and pay months, not declared dividends.
          {calendar.noDataTickers.length > 0 && ` No dividend data yet for ${joinNames(calendar.noDataTickers)}.`}
        </p>
      </div>
      </div>
      )}
    </section>
  );
};
