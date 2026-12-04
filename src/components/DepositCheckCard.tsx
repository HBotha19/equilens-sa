import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Layers, Receipt, ShieldCheck } from 'lucide-react';
import { BucketType, DepositTarget, HoldingItem } from '../types/portfolio';
import { SegmentedControl } from './SegmentedControl';
import { ProBadge } from './ProBadge';
import { EditableValue, Field, Slider } from './SliderField';
import { isDepositTarget, isNumberInRange, usePersistentState } from '../utils/persistence';
import {
  checkDepositImpact,
  formatZar,
  formatWholeZar,
  CGT_ANNUAL_EXCLUSION_ZAR,
  TFSA_ANNUAL_LIMIT_ZAR,
  TFSA_EXCESS_CONTRIBUTION_TAX,
  TFSA_LIFETIME_CAP_ZAR,
  TFSA_MONTHLY_LIMIT_ZAR,
  agreeWith,
  joinNames,
} from '../utils/portfolioMath';
import { CGT_ANNUAL_EXCLUSION, CURRENT_TAX_YEAR, TFSA_ANNUAL_LIMIT, TFSA_LIFETIME_LIMIT, randFigure } from '../utils/sarsTaxConfig';

interface DepositCheckCardProps {
  holdings: HoldingItem[];
  privacyMode: boolean;
  lifetimeContributedZar: number; // shared with the Compounder's Past Lifetime Contributions
  onLifetimeContributedChange: (value: number) => void;
  lifetimeVerified?: boolean; // matches the uploaded IT3(s) certificates
  thisTaxYearZar: number; // TFSA contributions since 1 March: typed, or read from a TFSA statement
  onThisTaxYearChange: (value: number) => void;
  thisTaxYearFromStatement: boolean;
  otherProvidersThisYearZar?: number; // other providers' TFSA contributions this tax year, from TFSA Guard
  cgtBracket: { band: string; label: string; effectiveRate: number };
  onOpenPlans?: () => void;
}

const DEPOSIT_MAX_ZAR = 100_000;
const DEFAULT_TARGET: DepositTarget = { bucket: 'TFSA', holdingId: null };

// Labels grouped like every other Rand amount: "R2 000", "R3 833"
const QUICK_AMOUNTS = [2_000, TFSA_MONTHLY_LIMIT_ZAR, 5_000, 10_000].map((value) => ({ value, label: formatWholeZar(value) }));

const BUCKETS: BucketType[] = ['TFSA', 'ZAR', 'USD'];
const BUCKET_OPTIONS = BUCKETS.map((bucket) => ({ value: bucket, label: <span className="whitespace-nowrap">{bucket}</span> }));
const ACCOUNT_NAME: Record<BucketType, string> = { TFSA: 'TFSA', ZAR: 'taxable ZAR account', USD: 'USD account' };

const pct = (value: number) => `${value.toFixed(1)}%`;
const ratePct = (rate: number) => `${Number((rate * 100).toFixed(1))}%`; // 0.072 -> "7.2%", 0.18 -> "18%"

/* ------------------------------ Small pieces ------------------------------ */

const CardHeader: React.FC<{ icon: React.ReactNode; tint: string; title: string; subtitle?: string; badge?: React.ReactNode; id?: string }> = ({
  icon,
  tint,
  title,
  subtitle,
  badge,
  id,
}) => (
  <div className="flex items-start gap-3">
    <div className={`w-8 h-8 rounded-[9px] ${tint} text-white flex items-center justify-center shrink-0`}>{icon}</div>
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <h3 id={id} className="text-[15px] font-semibold text-black">
          {title}
        </h3>
        {badge}
      </div>
      {subtitle && <p className="text-xs text-[#8E8E93] mt-0.5">{subtitle}</p>}
    </div>
  </div>
);

// Before → after, with the change in percentage points. `watch` tints a rise orange (more concentration).
const ShiftRow: React.FC<{ label: string; sub?: string; before: number; after: number; watch?: boolean; strong?: boolean }> = ({
  label,
  sub,
  before,
  after,
  watch,
  strong,
}) => {
  const change = Number((after - before).toFixed(1));
  const chip =
    change === 0 || !watch
      ? 'bg-[#767680]/12 text-[#8E8E93]'
      : change > 0
        ? 'bg-[#FF9500]/10 text-[#C93400]'
        : 'bg-[#34C759]/10 text-[#248A3D]';
  return (
    <li className="flex items-center gap-3 py-2.5 pr-5">
      <span className="flex-1 min-w-0">
        <span className={`block text-[15px] text-black ${strong ? 'font-bold' : 'font-semibold'}`}>{label}</span>
        {sub && <span className="block text-[11px] text-[#8E8E93] truncate">{sub}</span>}
      </span>
      <span className="text-[13px] tabular-nums text-[#8E8E93] shrink-0">
        {pct(before)} → <span className="text-black font-semibold">{pct(after)}</span>
      </span>
      <span className={`w-14 text-center text-[11px] font-semibold tabular-nums px-1.5 py-0.5 rounded-full shrink-0 ${chip}`}>
        {change > 0 ? '+' : change < 0 ? '−' : ''}
        {Math.abs(change).toFixed(1)} pt
      </span>
    </li>
  );
};

// A limit bar that stretches past the limit, so an excess shows as a red overflow beyond the tick
const CapBar: React.FC<{ label: string; usedZar: number; depositZar: number; limitZar: number; privacyMode: boolean }> = ({
  label,
  usedZar,
  depositZar,
  limitZar,
  privacyMode,
}) => {
  const afterZar = usedZar + depositZar;
  const scale = Math.max(limitZar, afterZar);
  const fits = Math.max(0, Math.min(depositZar, limitZar - usedZar));
  const excess = Math.max(0, afterZar - Math.max(limitZar, usedZar));
  const width = (amount: number) => `${(amount / scale) * 100}%`;
  const over = afterZar > limitZar;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-semibold text-black">{label}</span>
        <span className={`tabular-nums font-semibold ${over ? 'text-[#D70015]' : 'text-black'}`}>
          {formatWholeZar(afterZar, privacyMode)} <span className="text-[#8E8E93] font-normal">of {formatWholeZar(limitZar, privacyMode)}</span>
        </span>
      </div>
      <div className="relative h-2 rounded-full bg-[#E5E5EA] overflow-hidden" aria-hidden="true">
        <div className="absolute inset-y-0 left-0 flex w-full">
          <div className="bg-[#8E8E93]/50" style={{ width: width(Math.min(usedZar, scale)) }} />
          <div className="bg-[#34C759]" style={{ width: width(fits) }} />
          <div className="bg-[#FF3B30]" style={{ width: width(excess) }} />
        </div>
        {over && <div className="absolute inset-y-0 w-0.5 bg-black" style={{ left: width(limitZar) }} />}
      </div>
    </div>
  );
};

/* ------------------------------ Deposit Check ------------------------------ */

export const DepositCheckCard: React.FC<DepositCheckCardProps> = ({
  holdings,
  privacyMode,
  lifetimeContributedZar,
  onLifetimeContributedChange,
  lifetimeVerified = false,
  thisTaxYearZar: thisYear,
  onThisTaxYearChange: setThisYear,
  thisTaxYearFromStatement,
  otherProvidersThisYearZar = 0,
  cgtBracket,
  onOpenPlans,
}) => {
  // SARS counts every provider: the cap check starts from all of this year's contributions
  const allProvidersThisYear = thisYear + Math.max(0, otherProvidersThisYearZar);
  const [amount, setAmount] = usePersistentState('deposit.amount', 5_000, isNumberInRange(0, DEPOSIT_MAX_ZAR));
  const [target, setTarget] = usePersistentState<DepositTarget>('deposit.target', DEFAULT_TARGET, isDepositTarget);

  const accountHoldings = useMemo(
    () => holdings.filter((h) => h.bucket === target.bucket).sort((a, b) => b.valueZar - a.valueZar),
    [holdings, target.bucket]
  );
  // A saved pick that a new statement removed falls back to the whole account
  const picked = accountHoldings.find((h) => h.id === target.holdingId) ?? null;

  const check = useMemo(
    () =>
      checkDepositImpact(
        holdings,
        amount,
        { bucket: target.bucket, holdingId: picked?.id ?? null },
        { thisTaxYearZar: allProvidersThisYear, lifetimeZar: lifetimeContributedZar },
        cgtBracket.effectiveRate
      ),
    [holdings, amount, target.bucket, picked, allProvidersThisYear, lifetimeContributedZar, cgtBracket.effectiveRate]
  );
  const { tfsa, concentration: c, friction: f } = check;

  const rands = (value: number) => formatZar(value, privacyMode);
  const whole = (value: number) => formatWholeZar(value, privacyMode);
  const destination = picked ? picked.ticker : `your ${ACCOUNT_NAME[target.bucket]}`;

  const targetHint = check.asCash
    ? `Nothing in your ${ACCOUNT_NAME[target.bucket]} yet, so this is checked as ${target.bucket === 'USD' ? 'dollar' : 'Rand'} cash.`
    : picked
      ? picked.name
      : `Spread over your ${accountHoldings.length} ${target.bucket} holding${accountHoldings.length === 1 ? '' : 's'} in today's proportions.`;

  // Card 1 status, in plain facts
  let capStatus: React.ReactNode;
  if (!tfsa.applies) {
    capStatus = (
      <p className="text-[13px] text-black leading-snug">
        This deposit goes into your {ACCOUNT_NAME[target.bucket]}, so it uses none of your TFSA room:{' '}
        <strong className="tabular-nums">{whole(Math.min(tfsa.annualRoomZar, tfsa.lifetimeRoomZar))}</strong> left this tax year,{' '}
        <strong className="tabular-nums">{whole(tfsa.lifetimeRoomZar)}</strong> lifetime.
      </p>
    );
  } else if (tfsa.excessZar > 0) {
    capStatus = (
      <p className="flex items-start gap-2 text-[13px] leading-snug bg-[#FF3B30]/10 text-[#D70015] rounded-xl px-3 py-2.5">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
        <span>
          <strong className="tabular-nums">{whole(tfsa.excessZar)}</strong> of this deposit is over your{' '}
          {tfsa.limitHit === 'lifetime' ? `${randFigure(TFSA_LIFETIME_LIMIT)} lifetime cap` : `${randFigure(TFSA_ANNUAL_LIMIT)} limit for this tax year`}. Only{' '}
          <strong className="tabular-nums">{whole(tfsa.withinRoomZar)}</strong> fits. SARS taxes contributions over either
          limit at {Math.round(TFSA_EXCESS_CONTRIBUTION_TAX * 100)}%: about{' '}
          <strong className="tabular-nums">{whole(tfsa.excessTaxZar)}</strong>.
        </span>
      </p>
    );
  } else if (check.depositZar > 0) {
    capStatus = (
      <p className="flex items-start gap-2 text-[13px] leading-snug text-black">
        <CheckCircle2 className="w-4 h-4 shrink-0 mt-px text-[#34C759]" />
        <span>
          Fits. Uses <strong className="tabular-nums">{whole(check.depositZar)}</strong> of the{' '}
          <strong className="tabular-nums">{whole(Math.min(tfsa.annualRoomZar, tfsa.lifetimeRoomZar))}</strong> you can still add
          this tax year, leaving <strong className="tabular-nums">{whole(Math.min(tfsa.annualRoomZar, tfsa.lifetimeRoomZar) - check.depositZar)}</strong>.
        </span>
      </p>
    );
  } else {
    capStatus = <p className="text-[13px] text-[#8E8E93]">Enter an amount to check it against your SARS limits.</p>;
  }

  const wrapperRows: { label: string; sub?: string; cells: Record<BucketType, string> }[] = [
    { label: 'Dividends tax', cells: { TFSA: '0%', ZAR: '20%', USD: '15%' }, sub: 'SARS DWT · US withholding' },
    {
      label: 'CGT when sold',
      cells: { TFSA: '0%', ZAR: ratePct(f.effectiveCgtRate), USD: ratePct(f.effectiveCgtRate) },
      sub: `Your ${cgtBracket.label} bracket`,
    },
    {
      label: 'Dividend tax / yr',
      cells: { TFSA: whole(f.dividendTaxZar.TFSA), ZAR: whole(f.dividendTaxZar.ZAR), USD: whole(f.dividendTaxZar.USD) },
      sub: f.yieldPercent === null ? 'No yield estimate' : `On ${rands(f.annualDividendsZar)} at ~${f.yieldPercent.toFixed(2)}%`,
    },
    {
      label: `CGT per ${formatWholeZar(1_000)} gain`,
      cells: { TFSA: whole(f.cgtPerThousandZar.TFSA), ZAR: whole(f.cgtPerThousandZar.ZAR), USD: whole(f.cgtPerThousandZar.USD) },
      sub: `Above the R${CGT_ANNUAL_EXCLUSION_ZAR / 1000}k exclusion`,
    },
  ];

  const notEligibleNote =
    f.notTfsaEligible.length === 0
      ? null
      : target.bucket === 'USD'
        ? 'Shares in your USD account are US-listed, which a South African TFSA can\'t hold.'
        : `${joinNames(f.notTfsaEligible)} ${agreeWith(f.notTfsaEligible, 'is an individual share', 'are individual shares')}, which a TFSA can't hold.`;

  return (
    <div className="space-y-4">
      {/* Inputs */}
      <section className="ios-card p-5 space-y-5" aria-labelledby="deposit-check-title">
        <CardHeader
          id="deposit-check-title"
          icon={<ClipboardCheck className="w-4 h-4" />}
          tint="bg-[#007AFF]"
          title="Deposit Impact Check"
          subtitle="Test how your next deposit impacts your SARS TFSA cap & portfolio overlap."
          badge={<ProBadge onClick={onOpenPlans} />}
        />

        <Field
          label="Planned Deposit"
          value={
            <EditableValue
              label="Planned Deposit"
              display={rands(amount)}
              value={amount}
              min={0}
              max={DEPOSIT_MAX_ZAR}
              decimals={2}
              prefix="R"
              disabled={privacyMode}
              onChange={setAmount}
            />
          }
        >
          <Slider label="Planned Deposit" min={0} max={DEPOSIT_MAX_ZAR} step={250} value={amount} onChange={setAmount} />
          <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="Quick amounts">
            {QUICK_AMOUNTS.map((quick) => {
              const selected = amount === quick.value;
              return (
                <button
                  key={quick.label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setAmount(quick.value)}
                  className={`text-xs font-semibold px-3 py-1 rounded-full tabular-nums cursor-pointer transition-transform active:scale-95 ${
                    selected ? 'bg-[#007AFF] text-white' : 'bg-[#767680]/12 text-black'
                  }`}
                >
                  {quick.label}
                </button>
              );
            })}
          </div>
        </Field>

        <Field label="Add It To" hint={targetHint}>
          <SegmentedControl
            ariaLabel="Account"
            options={BUCKET_OPTIONS}
            value={target.bucket}
            onChange={(bucket) => setTarget({ bucket, holdingId: null })}
          />
          {accountHoldings.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1" role="radiogroup" aria-label={`${target.bucket} holding`}>
              {[null, ...accountHoldings].map((h) => {
                const selected = (picked?.id ?? null) === (h?.id ?? null);
                return (
                  <button
                    key={h?.id ?? 'whole-account'}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setTarget({ bucket: target.bucket, holdingId: h?.id ?? null })}
                    className={`text-xs font-semibold px-3 py-1 rounded-full whitespace-nowrap cursor-pointer transition-transform active:scale-95 ${
                      selected ? 'bg-[#007AFF] text-white' : 'bg-[#767680]/12 text-black'
                    }`}
                  >
                    {h ? h.ticker : 'Whole account'}
                  </button>
                );
              })}
            </div>
          )}
        </Field>

        {/* This tax year's TFSA room: set it here, so the cap check starts from what you've really used */}
        <Field
          label={otherProvidersThisYearZar > 0 ? 'EasyEquities TFSA This Tax Year (1 Mar – 28 Feb)' : 'TFSA Contributed This Tax Year (1 Mar – 28 Feb)'}
          value={
            <EditableValue
              label="TFSA contributed this tax year"
              display={rands(thisYear)}
              value={thisYear}
              min={0}
              max={TFSA_ANNUAL_LIMIT_ZAR}
              decimals={2}
              prefix="R"
              disabled={privacyMode}
              onChange={setThisYear}
            />
          }
          hint={`${otherProvidersThisYearZar > 0 ? `Plus ${whole(otherProvidersThisYearZar)} at other providers (TFSA tab). ` : ''}${whole(
            Math.max(0, TFSA_ANNUAL_LIMIT_ZAR - allProvidersThisYear)
          )} of this tax year's ${randFigure(TFSA_ANNUAL_LIMIT)} still to use. ${
            thisTaxYearFromStatement ? 'Filled from your TFSA statement; change it if you have paid in since.' : 'Saved with your account.'
          }`}
        >
          <Slider
            label="TFSA contributed this tax year"
            min={0}
            max={TFSA_ANNUAL_LIMIT_ZAR}
            step={500}
            value={thisYear}
            onChange={setThisYear}
          />
        </Field>
      </section>

      {/* 1. SARS TFSA cap guardrail */}
      <section className="ios-card overflow-hidden" aria-labelledby="deposit-cap-title">
        <div className="p-5 space-y-4">
          <CardHeader
            id="deposit-cap-title"
            icon={<ShieldCheck className="w-4 h-4" />}
            tint="bg-[#34C759]"
            title="SARS TFSA Cap Guardrail"
            subtitle={`${randFigure(TFSA_ANNUAL_LIMIT)} per tax year (${CURRENT_TAX_YEAR}: 1 March to end February) and ${randFigure(TFSA_LIFETIME_LIMIT)} for life.`}
          />
          {capStatus}
          <CapBar
            label="This tax year"
            usedZar={tfsa.annualUsedBeforeZar}
            depositZar={tfsa.applies ? check.depositZar : 0}
            limitZar={tfsa.annualLimitZar}
            privacyMode={privacyMode}
          />
          <CapBar
            label="Lifetime"
            usedZar={tfsa.lifetimeUsedBeforeZar}
            depositZar={tfsa.applies ? check.depositZar : 0}
            limitZar={tfsa.lifetimeCapZar}
            privacyMode={privacyMode}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#8E8E93]">
            <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[#8E8E93]/50" />Already contributed</span>
            <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[#34C759]" />This deposit</span>
            <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[#FF3B30]" />Over the limit</span>
          </div>
        </div>
        <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
          <li className="flex items-center justify-between gap-3 py-2.5 pr-5 text-[13px]">
            <span className="text-black">
              Lifetime contributions
              <span className="block text-[11px] text-[#8E8E93]">Including this tax year, shared with the Compounder</span>
              {lifetimeVerified && (
                <span className="inline-block mt-0.5 text-[10px] font-semibold text-[#248A3D] bg-[#34C759]/12 px-1.5 py-0.5 rounded-full">
                  ✓ Verified via IT3(s)
                </span>
              )}
            </span>
            <EditableValue
              label="Lifetime TFSA contributions"
              display={rands(lifetimeContributedZar)}
              value={lifetimeContributedZar}
              min={0}
              max={TFSA_LIFETIME_CAP_ZAR}
              decimals={2}
              prefix="R"
              disabled={privacyMode}
              onChange={onLifetimeContributedChange}
            />
          </li>
        </ul>
      </section>

      {/* 2. Overlap & concentration shift */}
      <section className="ios-card overflow-hidden" aria-labelledby="deposit-overlap-title">
        <div className="p-5 pb-3">
          <CardHeader
            id="deposit-overlap-title"
            icon={<Layers className="w-4 h-4" />}
            tint="bg-[#FF9500]"
            title="Overlap & Concentration Shift"
            subtitle={`Your look-through portfolio before and after ${whole(check.depositZar)} into ${destination}.`}
          />
        </div>
        <div className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {c.topCompaniesAreBigThree ? 'Big Three tech' : 'Your largest companies'}
        </div>
        <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
          {c.topCompanies.map((row) => (
            <ShiftRow key={row.ticker} label={row.ticker} sub={row.name} before={row.beforePercent} after={row.afterPercent} watch />
          ))}
          <ShiftRow
            label="Combined"
            sub={c.topCompanies.map((row) => row.ticker).join(' + ')}
            before={c.topThreeBeforePercent}
            after={c.topThreeAfterPercent}
            watch
            strong
          />
        </ul>
        <div className="px-5 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Split & duplication</div>
        <ul className="ml-5 border-t border-[#C6C6C8]/40 divide-y divide-[#C6C6C8]/40">
          <ShiftRow label="Offshore" before={c.offshoreBeforePercent} after={c.offshoreAfterPercent} />
          <ShiftRow label="South Africa" before={c.saBeforePercent} after={c.saAfterPercent} />
          <ShiftRow
            label="Duplicated"
            sub="In 2+ of your holdings"
            before={c.overlapBeforePercent}
            after={c.overlapAfterPercent}
            watch
          />
        </ul>
        <p className="px-5 py-3 text-[12px] leading-snug text-[#8E8E93] bg-[#F2F2F7]/70">
          {check.depositZar === 0
            ? 'Enter an amount to see the shift.'
            : c.alsoHeldElsewhere.length > 0
              ? `This deposit adds to ${joinNames(c.alsoHeldElsewhere.slice(0, 5))}${c.alsoHeldElsewhere.length > 5 ? ` and ${c.alsoHeldElsewhere.length - 5} more` : ''}, which you already hold through more than one holding.`
              : 'This deposit adds to no company you already hold through more than one holding.'}
        </p>
      </section>

      {/* 3. Tax wrapper friction */}
      <section className="ios-card overflow-hidden" aria-labelledby="deposit-tax-title">
        <div className="p-5 pb-3">
          <CardHeader
            id="deposit-tax-title"
            icon={<Receipt className="w-4 h-4" />}
            tint="bg-[#FF3B30]"
            title="Tax Wrapper Friction"
            subtitle={`What SARS and the US take from ${whole(check.depositZar)} in each account. Yours is highlighted.`}
          />
        </div>
        <div className="px-5 pb-1" role="table" aria-label="Tax by account">
          <div role="row" className="grid grid-cols-[1fr_repeat(3,minmax(0,3.5rem))] gap-x-1 items-end pb-1.5">
            <span role="columnheader">
              <span className="sr-only">Tax</span>
            </span>
            {BUCKETS.map((bucket) => (
              <span
                key={bucket}
                role="columnheader"
                className={`text-center text-[11px] font-semibold rounded-t-lg py-1 ${
                  bucket === target.bucket ? 'bg-[#007AFF]/10 text-[#0040DD]' : 'text-[#8E8E93]'
                }`}
              >
                {bucket}
              </span>
            ))}
          </div>
          {wrapperRows.map((row) => (
            <div
              key={row.label}
              role="row"
              className="grid grid-cols-[1fr_repeat(3,minmax(0,3.5rem))] gap-x-1 items-center border-t border-[#C6C6C8]/40"
            >
              <span role="rowheader" className="py-2.5 pr-2 min-w-0">
                <span className="block text-[13px] font-semibold text-black">{row.label}</span>
                {row.sub && <span className="block text-[11px] text-[#8E8E93] leading-snug">{row.sub}</span>}
              </span>
              {BUCKETS.map((bucket) => (
                <span
                  key={bucket}
                  role="cell"
                  className={`self-stretch flex items-center justify-center text-center text-[12px] font-semibold tabular-nums ${
                    bucket === target.bucket ? 'bg-[#007AFF]/10 text-black' : 'text-[#8E8E93]'
                  }`}
                >
                  {row.cells[bucket]}
                </span>
              ))}
            </div>
          ))}
        </div>
        <div className="px-5 py-3 space-y-1.5 text-[11px] leading-snug text-[#8E8E93] bg-[#F2F2F7]/70">
          {f.feederTickers.length > 0 && (
            <p>
              {joinNames(f.feederTickers)} {agreeWith(f.feederTickers, 'is a feeder fund', 'are feeder funds')}: 15% US tax on
              {f.feederTickers.length === 1 ? ' its' : ' their'} dividends is lost inside the fund in any account, so a TFSA saves
              only the SA tax on {f.feederTickers.length === 1 ? 'it' : 'them'}.
            </p>
          )}
          {notEligibleNote && <p>{notEligibleNote}</p>}
          <p>
            Dividend yields are estimates. CGT counts only gains above the {randFigure(CGT_ANNUAL_EXCLUSION)} annual exclusion ({CURRENT_TAX_YEAR}); change your bracket on
            the Leakage tab.
          </p>
        </div>
      </section>

      <p className="text-[11px] text-[#8E8E93] text-center leading-snug px-4">
        Facts about your own portfolio and SARS rules. EquiLens never tells you what to buy. Not financial advice.
      </p>
    </div>
  );
};
