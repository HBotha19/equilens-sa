import React, { useMemo } from 'react';
import { AlertTriangle } from 'lucide-react';
import { CgtBracketId, ContributionFrequency, HoldingItem, TfsaContributionFrequency } from '../types/portfolio';
import { SegmentedControl } from './SegmentedControl';
import { MoneyInput } from './MoneyInput';
import { DepositCheckCard } from './DepositCheckCard';
import { StressTesterCard } from './StressTesterCard';
import { EditableValue, Field, Slider } from './SliderField';
import {
  isAmountRecord,
  isBoolean,
  isNullableNumber,
  isNumberInRange,
  isOneOf,
  usePersistentState,
} from '../utils/persistence';
import {
  calculateBuckets,
  calculateTfsaLifetimeCompounding,
  simulateAllAccounts,
  formatCompactZar,
  formatZar,
  TFSA_LIFETIME_CAP_ZAR,
  TFSA_ANNUAL_LIMIT_ZAR,
  TFSA_MONTHLY_LIMIT_ZAR,
  CGT_BRACKETS,
  SA_CPI_INFLATION,
  highReturnHint,
} from '../utils/portfolioMath';
import { CGT_ANNUAL_EXCLUSION, CURRENT_TAX_YEAR, randFigure } from '../utils/sarsTaxConfig';
import { TfsaLifetimeEstimate } from '../utils/taxCertificateParser';

interface TargetSimulatorTabProps {
  holdings: HoldingItem[];
  privacyMode: boolean;
  cgtBracket: CgtBracketId;
  pastContributed: number; // lifetime TFSA contributions, shared with Deposit Check and filled by IT3(s) certificates
  onPastContributedChange: (value: number) => void;
  tfsaLifetime: TfsaLifetimeEstimate; // uploaded IT3(s) plus this tax year until its own IT3(s) is uploaded
  tfsaThisTaxYear: number; // shared with the app, so a TFSA statement can fill it
  otherProvidersThisYear: number; // other providers' TFSA contributions this tax year (TFSA Guard)
  onTfsaThisTaxYearChange: (value: number) => void;
  tfsaFromStatement: boolean; // the figure came from a TFSA statement's page 3
  isDemo: boolean; // the sample demo starts with sample past TFSA contributions; an account with none
  onOpenPlans?: () => void;
}

const FREQUENCY_OPTIONS: { value: ContributionFrequency; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'annual', label: 'Annual' },
  { value: 'lump', label: 'Lump Sum (Once-Off)' },
];

const FREQUENCY_SUFFIX: Record<ContributionFrequency, string> = {
  monthly: '/mo',
  annual: '/yr',
  lump: ' once-off',
};

// All Accounts has no SARS limits, so each frequency just gets a sensible slider range
const ALL_ACCOUNTS_AMOUNT_RANGE: Record<ContributionFrequency, { max: number; step: number }> = {
  monthly: { max: 50_000, step: 250 },
  annual: { max: 600_000, step: 1_000 },
  lump: { max: 5_000_000, step: 10_000 },
};

const TFSA_FREQUENCY_OPTIONS: { value: TfsaContributionFrequency; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'annual', label: 'Annual' },
];

const TFSA_AMOUNT_STEP: Record<TfsaContributionFrequency, number> = {
  monthly: 50,
  annual: 500,
};

const MILESTONE_OPTIONS = [
  { value: '250000', label: 'R250k' },
  { value: '500000', label: 'R500k' },
  { value: '1000000', label: 'R1M' },
  { value: '2500000', label: 'R2.5M' },
  { value: '5000000', label: 'R5M' },
];

type SimulatorView = 'compounder' | 'deposit' | 'stress';

// One tool at a time instead of three long cards stacked on top of each other
const SIMULATOR_VIEWS: { value: SimulatorView; label: React.ReactNode }[] = [
  { value: 'compounder', label: <span className="whitespace-nowrap">Compounder</span> },
  { value: 'deposit', label: <span className="whitespace-nowrap">Deposit Check</span> },
  { value: 'stress', label: <span className="whitespace-nowrap">Stress Test</span> },
];

// Saved Simulator inputs are checked against these before use, so a stale or edited value falls back to the default
const isSimulatorView = isOneOf<SimulatorView>(['compounder', 'deposit', 'stress']);
const isCompounderMode = isOneOf(['all', 'tfsa'] as const);
const isFrequency = isOneOf<ContributionFrequency>(['monthly', 'annual', 'lump']);
const isTfsaFrequency = isOneOf<TfsaContributionFrequency>(['monthly', 'annual']);
const isAllAmounts = isAmountRecord<ContributionFrequency>(['monthly', 'annual', 'lump']);
const isTfsaAmounts = isAmountRecord<TfsaContributionFrequency>(['monthly', 'annual']);
const isMilestone = isOneOf(MILESTONE_OPTIONS.map((m) => m.value));
const isReturn = isNumberInRange(4, 30);

const formatRoi = (roi: number) => `${Math.round(roi).toLocaleString('en-ZA')}%`;

const formatSignedZar = (amount: number, hideAmount: boolean) =>
  amount < 0 ? `−${formatCompactZar(-amount, hideAmount)}` : `+${formatCompactZar(amount, hideAmount)}`;

const formatMultiple = (multiple: number) =>
  multiple >= 1_000 ? `${Math.round(multiple).toLocaleString('en-ZA')}×` : `${multiple.toFixed(1)}×`;

const formatYears = (years: number) =>
  `${Number.isInteger(years) ? years : years.toFixed(1)} yr${years === 1 ? '' : 's'}`;

/* ---------------------------- Small building blocks ---------------------------- */

const TextButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className="text-[11px] bg-[#007AFF]/10 text-[#007AFF] font-semibold px-2.5 py-0.5 rounded-full cursor-pointer transition-transform active:scale-95"
  >
    {children}
  </button>
);

interface HeadlineCardProps {
  label: string;
  value: string;
  roiPercent: number;
  sub: React.ReactNode;
  control?: React.ReactNode;
  detail?: React.ReactNode;
}

const HeadlineCard: React.FC<HeadlineCardProps> = ({ label, value, roiPercent, sub, control, detail }) => (
  <div className="bg-[#1C1C1E] text-white rounded-[22px] p-5">
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="font-semibold text-[#C7C7CC]">{label}</span>
      <span className="text-[11px] font-bold text-[#34C759] bg-[#34C759]/15 px-2 py-0.5 rounded-md font-sans tabular-nums">
        ROI {formatRoi(roiPercent)}
      </span>
    </div>
    {control && <div className="mt-3">{control}</div>}
    <div className="text-3xl sm:text-4xl font-bold font-sans tracking-tight tabular-nums mt-2">
      {value}
    </div>
    <p className="text-xs text-[#8E8E93] mt-1">{sub}</p>
    {detail && <p className="text-[11px] leading-snug text-[#8E8E93] mt-1">{detail}</p>}
  </div>
);

interface StatCardProps {
  label: string;
  value: string;
  sub?: React.ReactNode;
  positive?: boolean;
}

const StatCard: React.FC<StatCardProps> = ({ label, value, sub, positive }) => (
  <div className="ios-card px-5 py-4">
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-xs font-semibold text-[#8E8E93]">{label}</span>
      <span className={`text-lg font-bold font-sans tabular-nums ${positive ? 'text-[#34C759]' : 'text-black'}`}>
        {value}
      </span>
    </div>
    {sub && <div className="text-[11px] text-[#8E8E93] mt-1 space-y-0.5">{sub}</div>}
  </div>
);

/* --------------------------------- Simulator ---------------------------------- */

// Above 15% p.a.: a quiet amber note under the slider. It never blocks or changes the value.
const ReturnRealismHint: React.FC<{ value: number }> = ({ value }) => {
  const hint = highReturnHint(value);
  return hint ? (
    <p className="flex items-start gap-1.5 text-[11px] leading-snug text-[#C93400] bg-[#FF9500]/10 rounded-lg px-2.5 py-1.5" role="note">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
      <span>{hint}</span>
    </p>
  ) : null;
};

export const TargetSimulatorTab: React.FC<TargetSimulatorTabProps> = ({
  holdings,
  privacyMode,
  cgtBracket,
  pastContributed,
  onPastContributedChange: setPastContributed,
  tfsaLifetime,
  tfsaThisTaxYear,
  otherProvidersThisYear,
  onTfsaThisTaxYearChange,
  tfsaFromStatement,
  isDemo,
  onOpenPlans,
}) => {
  // One SARS bracket for the whole app: Settings, the Leakage tab's CGT Shield and these simulators
  const bracket = CGT_BRACKETS[cgtBracket];
  const bracketRate = `${Number((bracket.effectiveRate * 100).toFixed(1))}%`;
  // Every input is saved on this device, so a refresh or a tab switch keeps it
  const [simulatorView, setSimulatorView] = usePersistentState<SimulatorView>('sim.view', 'compounder', isSimulatorView);
  const [simulatorMode, setSimulatorMode] = usePersistentState<'all' | 'tfsa'>('sim.mode', 'all', isCompounderMode);

  const portfolioValueZar = useMemo(
    () => Number(holdings.reduce((sum, h) => sum + h.valueZar, 0).toFixed(2)),
    [holdings]
  );
  const currentTfsaHoldingValue = useMemo(
    () => calculateBuckets(holdings).find((b) => b.id === 'TFSA')?.valueZar ?? 0,
    [holdings]
  );

  // All Accounts inputs (balance follows the live portfolio until the user types their own)
  const [startingBalanceOverride, setStartingBalanceOverride] = usePersistentState<number | null>(
    'sim.startingBalanceOverride', null, isNullableNumber
  );
  const [allFrequency, setAllFrequency] = usePersistentState<ContributionFrequency>('sim.allFrequency', 'monthly', isFrequency);
  const [allAmounts, setAllAmounts] = usePersistentState<Record<ContributionFrequency, number>>(
    'sim.allAmounts', { monthly: 4_000, annual: 46_000, lump: 100_000 }, isAllAmounts
  );
  const [horizonYears, setHorizonYears] = usePersistentState('sim.horizonYears', 17, isNumberInRange(1, 50));
  // Defaults sit inside long-run equity averages (8-12% a year nominal); a higher figure is the user's own choice, with a note
  const [expectedReturn, setExpectedReturn] = usePersistentState('sim.expectedReturn', 10, isReturn);
  const [milestone, setMilestone] = usePersistentState('sim.milestone', '1000000', isMilestone);

  // Tax-Free (TFSA) inputs
  const [tfsaBalanceOverride, setTfsaBalanceOverride] = usePersistentState<number | null>(
    'sim.tfsaBalanceOverride', null, isNullableNumber
  );
  // Lifetime TFSA contributions to date; the Deposit Check uses the same figure
  // Verified when it matches the contributions on the uploaded IT3(s) certificates
  // Matches the uploaded IT3(s) alone, or IT3(s) plus this tax year's estimate; any other figure is the user's own
  const matches = (amount: number) => amount > 0 && Math.abs(pastContributed - Math.min(TFSA_LIFETIME_CAP_ZAR, amount)) < 0.01;
  const lifetimeVerified = tfsaLifetime.currentYearEstimate === 0 && matches(tfsaLifetime.verified);
  const lifetimeEstimated = tfsaLifetime.currentYearEstimate > 0 && matches(tfsaLifetime.estimated);
  const lifetimeSuggestion = !lifetimeVerified && !lifetimeEstimated && tfsaLifetime.estimated > 0 ? tfsaLifetime.estimated : null;
  const [tfsaFrequency, setTfsaFrequency] = usePersistentState<TfsaContributionFrequency>('sim.tfsaFrequency', 'monthly', isTfsaFrequency);
  const [tfsaAmounts, setTfsaAmounts] = usePersistentState<Record<TfsaContributionFrequency, number>>(
    'sim.tfsaAmounts', { monthly: TFSA_MONTHLY_LIMIT_ZAR, annual: TFSA_ANNUAL_LIMIT_ZAR }, isTfsaAmounts
  );
  const [tfsaHorizonYears, setTfsaHorizonYears] = usePersistentState('sim.tfsaHorizonYears', 40, isNumberInRange(1, 60));
  const [tfsaReturn, setTfsaReturn] = usePersistentState('sim.tfsaReturn', 10, isReturn);
  // Today's Rands first: a 40-year figure in future Rands overstates what it will buy
  const [showTodaysRands, setShowTodaysRands] = usePersistentState('sim.showTodaysRands', true, isBoolean);

  const startingBalance = startingBalanceOverride ?? portfolioValueZar;
  const allRange = ALL_ACCOUNTS_AMOUNT_RANGE[allFrequency];
  const allAmount = allAmounts[allFrequency];
  const milestoneLabel = MILESTONE_OPTIONS.find((m) => m.value === milestone)?.label ?? 'R1M';

  const tfsaBalance = tfsaBalanceOverride ?? currentTfsaHoldingValue;
  const lifetimeRoom = Math.max(0, TFSA_LIFETIME_CAP_ZAR - pastContributed);
  const tfsaFrequencyLimit = tfsaFrequency === 'monthly' ? TFSA_MONTHLY_LIMIT_ZAR : TFSA_ANNUAL_LIMIT_ZAR;
  const tfsaMaxAmount = Math.min(tfsaFrequencyLimit, lifetimeRoom);
  const tfsaAmount = Math.min(tfsaAmounts[tfsaFrequency], tfsaMaxAmount);

  const allResult = useMemo(
    () =>
      simulateAllAccounts({
        startingBalanceZar: startingBalance,
        contributionFrequency: allFrequency,
        contributionAmountZar: allAmount,
        horizonYears,
        expectedReturnAnnual: expectedReturn,
        milestoneTargetZar: Number(milestone),
      }),
    [startingBalance, allFrequency, allAmount, horizonYears, expectedReturn, milestone]
  );

  const tfsaResult = useMemo(
    () =>
      calculateTfsaLifetimeCompounding({
        currentTfsaBalanceZar: tfsaBalance,
        pastLifetimeContributedZar: pastContributed,
        contributionFrequency: tfsaFrequency,
        contributionAmountZar: tfsaAmount,
        horizonYears: tfsaHorizonYears,
        expectedReturnAnnual: tfsaReturn,
        effectiveCgtRate: bracket.effectiveRate, // the SARS bracket chosen in Settings and on the Leakage tab
      }),
    [tfsaBalance, pastContributed, tfsaFrequency, tfsaAmount, tfsaHorizonYears, tfsaReturn, bracket.effectiveRate]
  );

  const milestoneValue =
    allResult.yearsToMilestone === null ? '100+ yrs'
      : allResult.yearsToMilestone === 0 ? 'Reached'
        : `${allResult.yearsToMilestone.toFixed(1)} yrs`;

  const capStatus =
    tfsaResult.capReachedMonth === 0
      ? 'R500k cap already reached, so no new deposits are allowed.'
      : tfsaResult.capReachedMonth !== null
        ? `R500k cap hit in year ${tfsaResult.capReachedYear}. Deposits stop there; growth continues.`
        : `${formatCompactZar(tfsaResult.remainingLifetimeRoomZar, privacyMode)} of lifetime room still unused.`;

  const cpiLabel = `${(SA_CPI_INFLATION * 100).toFixed(1)}% CPI`;
  const tfsaFigures = showTodaysRands ? tfsaResult.todaysRands : tfsaResult;
  // Why the final number is so large: deposits stop at the cap, then the balance compounds untouched.
  // On the same basis as the card (nominal, or all in today's Rands), so cap balance x multiple = final value.
  let phaseBreakdown: string | undefined;
  if (
    tfsaResult.capReachedYear !== null &&
    tfsaFigures.balanceWhenCappedZar !== null &&
    tfsaFigures.untouchedGrowthMultiple !== null
  ) {
    const capBalance = formatCompactZar(tfsaFigures.balanceWhenCappedZar, privacyMode);
    const multiple = formatMultiple(tfsaFigures.untouchedGrowthMultiple);
    const years = formatYears(tfsaResult.untouchedYears);
    phaseBreakdown = tfsaResult.capReachedYear === 0
      ? `R500k cap already used → ${capBalance} compounds ${multiple} untouched for all ${years}`
      : `Reaches ${capBalance} in Yr ${tfsaResult.capReachedYear} when R500k cap hits → compounds ${multiple} untouched for the remaining ${years}`;
  }

  return (
    <div className="space-y-4 pb-20 animate-fadeIn text-black">
      <SegmentedControl ariaLabel="Simulator tool" options={SIMULATOR_VIEWS} value={simulatorView} onChange={setSimulatorView} />

      {simulatorView === 'deposit' && (
        <DepositCheckCard
          holdings={holdings}
          privacyMode={privacyMode}
          lifetimeContributedZar={pastContributed}
          onLifetimeContributedChange={setPastContributed}
          lifetimeVerified={lifetimeVerified}
          thisTaxYearZar={tfsaThisTaxYear}
          otherProvidersThisYearZar={otherProvidersThisYear}
          onThisTaxYearChange={onTfsaThisTaxYearChange}
          thisTaxYearFromStatement={tfsaFromStatement}
          cgtBracket={bracket}
          onOpenPlans={onOpenPlans}
        />
      )}

      {simulatorView === 'stress' && (
        <StressTesterCard holdings={holdings} privacyMode={privacyMode} onOpenPlans={onOpenPlans} />
      )}

      {simulatorView === 'compounder' && (
      <>
      {/* All Accounts or Tax-Free (TFSA) compounding */}
      <SegmentedControl
        size="sm"
        ariaLabel="Compounder accounts"
        options={[
          { value: 'all', label: 'All Accounts' },
          { value: 'tfsa', label: 'Tax-Free (TFSA)' },
        ]}
        value={simulatorMode}
        onChange={setSimulatorMode}
      />

      {simulatorMode === 'all' ? (
        /* ================= ALL ACCOUNTS ================= */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="ios-card lg:col-span-7 p-5 space-y-5">
            <Field
              label="Starting Balance"
              action={startingBalanceOverride !== null && (
                <TextButton onClick={() => setStartingBalanceOverride(null)}>Reset to portfolio</TextButton>
              )}
            >
              <MoneyInput
                label="Starting Balance"
                value={startingBalance}
                onChange={setStartingBalanceOverride}
                privacyMode={privacyMode}
              />
            </Field>

            <Field label="Contribution Frequency">
              <SegmentedControl
                ariaLabel="Contribution frequency"
                options={FREQUENCY_OPTIONS}
                value={allFrequency}
                onChange={setAllFrequency}
              />
            </Field>

            <Field
              label="Contribution Amount"
              value={
                <EditableValue
                  label="Contribution Amount"
                  display={`${formatZar(allAmount, privacyMode)}${FREQUENCY_SUFFIX[allFrequency]}`}
                  value={allAmount}
                  min={0}
                  max={allRange.max}
                  decimals={2}
                  prefix="R"
                  suffix={FREQUENCY_SUFFIX[allFrequency].trim()}
                  disabled={privacyMode}
                  onChange={(v) => setAllAmounts((prev) => ({ ...prev, [allFrequency]: v }))}
                />
              }
            >
              <Slider
                label="Contribution Amount"
                min={0}
                max={allRange.max}
                step={allRange.step}
                value={allAmount}
                onChange={(v) => setAllAmounts((prev) => ({ ...prev, [allFrequency]: v }))}
              />
            </Field>

            <Field
              label="Time Horizon"
              value={
                <EditableValue
                  label="Time Horizon"
                  display={`${horizonYears} yrs`}
                  value={horizonYears}
                  min={1}
                  max={50}
                  decimals={0}
                  suffix="yrs"
                  onChange={setHorizonYears}
                />
              }
            >
              <Slider label="Time Horizon" min={1} max={50} step={1} value={horizonYears} onChange={setHorizonYears} />
            </Field>

            <Field
              label="Expected Annual Return"
              value={
                <EditableValue
                  label="Expected Annual Return"
                  display={`${expectedReturn.toFixed(1)}% p.a.`}
                  value={expectedReturn}
                  min={4}
                  max={30}
                  decimals={1}
                  suffix="% p.a."
                  onChange={setExpectedReturn}
                />
              }
            >
              <Slider
                label="Expected Annual Return"
                min={4}
                max={30}
                step={0.5}
                value={expectedReturn}
                onChange={setExpectedReturn}
              />
              <ReturnRealismHint value={expectedReturn} />
            </Field>

            <Field label="Milestone">
              <SegmentedControl ariaLabel="Milestone" options={MILESTONE_OPTIONS} value={milestone} onChange={setMilestone} />
            </Field>
          </div>

          <div className="lg:col-span-5 space-y-3">
            <HeadlineCard
              label="Total Future Value"
              value={formatCompactZar(allResult.futureValueZar, privacyMode)}
              roiPercent={allResult.roiPercent}
              sub={`After ${horizonYears} yrs at ${expectedReturn.toFixed(1)}% p.a.`}
            />
            <StatCard
              label="Total Contributions"
              value={formatCompactZar(allResult.totalContributionsZar, privacyMode)}
              sub={`${formatCompactZar(startingBalance, privacyMode)} starting balance + ${formatCompactZar(allResult.newContributionsZar, privacyMode)} deposits`}
            />
            <StatCard
              label="Total Compound Growth"
              value={formatSignedZar(allResult.totalGrowthZar, privacyMode)}
              positive={allResult.totalGrowthZar >= 0}
            />
            <StatCard
              label={`Years to ${milestoneLabel}`}
              value={milestoneValue}
              sub={
                allResult.yearsToMilestone !== null && allResult.yearsToMilestone > 0
                  ? 'Keeping the same plan'
                  : undefined
              }
            />
          </div>
        </div>
      ) : (
        /* ================= TAX-FREE (TFSA) ================= */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="ios-card lg:col-span-7 p-5 space-y-5">
            <Field
              label="Current TFSA Balance"
              action={tfsaBalanceOverride !== null && (
                <TextButton onClick={() => setTfsaBalanceOverride(null)}>Reset to TFSA</TextButton>
              )}
            >
              <MoneyInput
                label="Current TFSA Balance"
                value={tfsaBalance}
                onChange={setTfsaBalanceOverride}
                privacyMode={privacyMode}
              />
            </Field>

            <Field
              label="Past Lifetime Contributions"
              value={
                <EditableValue
                  label="Past Lifetime Contributions"
                  display={formatZar(pastContributed, privacyMode)}
                  value={pastContributed}
                  min={0}
                  max={TFSA_LIFETIME_CAP_ZAR}
                  decimals={2}
                  prefix="R"
                  disabled={privacyMode}
                  onChange={setPastContributed}
                />
              }
              hint={
                <>
                  {lifetimeVerified && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#248A3D] bg-[#34C759]/12 px-1.5 py-0.5 rounded-full mr-1.5">
                      ✓ Verified via IT3(s)
                    </span>
                  )}
                  {lifetimeEstimated && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#248A3D] bg-[#34C759]/12 px-1.5 py-0.5 rounded-full mr-1.5">
                      ✓ {tfsaLifetime.verified > 0 ? 'IT3(s)' : 'Synced'} + {CURRENT_TAX_YEAR} est.
                    </span>
                  )}
                  {formatZar(lifetimeRoom, privacyMode)} lifetime room remaining
                  {tfsaLifetime.withdrawals > 0 &&
                    ` · ${formatZar(tfsaLifetime.withdrawals, privacyMode)} withdrawn: withdrawals never give lifetime room back`}
                  {lifetimeSuggestion !== null && (
                    <span className="block mt-1">
                      {tfsaLifetime.verified > 0 ? 'IT3(s)' : 'Synced'}
                      {tfsaLifetime.currentYearEstimate > 0 ? ` + ${CURRENT_TAX_YEAR} est.` : ''}:{' '}
                      {formatZar(lifetimeSuggestion, privacyMode)}{' '}
                      <button
                        type="button"
                        onClick={() => setPastContributed(lifetimeSuggestion)}
                        className="text-[#007AFF] font-semibold cursor-pointer"
                      >
                        Use it
                      </button>
                    </span>
                  )}
                </>
              }
            >
              <Slider
                label="Past Lifetime Contributions"
                min={0}
                max={TFSA_LIFETIME_CAP_ZAR}
                step={1_000}
                value={pastContributed}
                onChange={setPastContributed}
              />
            </Field>

            <Field label="Contribution Frequency">
              <SegmentedControl
                ariaLabel="TFSA contribution frequency"
                options={TFSA_FREQUENCY_OPTIONS}
                value={tfsaFrequency}
                onChange={setTfsaFrequency}
              />
            </Field>

            <Field
              label="Contribution Amount"
              value={
                <EditableValue
                  label="TFSA Contribution Amount"
                  display={`${formatZar(tfsaAmount, privacyMode)}${FREQUENCY_SUFFIX[tfsaFrequency]}`}
                  value={tfsaAmount}
                  min={0}
                  max={tfsaMaxAmount}
                  decimals={2}
                  prefix="R"
                  suffix={FREQUENCY_SUFFIX[tfsaFrequency].trim()}
                  disabled={privacyMode || tfsaMaxAmount <= 0}
                  onChange={(v) => setTfsaAmounts((prev) => ({ ...prev, [tfsaFrequency]: v }))}
                />
              }
              action={
                lifetimeRoom > 0 && (
                  <TextButton onClick={() => setTfsaAmounts((prev) => ({ ...prev, [tfsaFrequency]: tfsaMaxAmount }))}>
                    Max SARS Limit
                  </TextButton>
                )
              }
              hint={lifetimeRoom === 0 ? 'Lifetime cap already used up.' : undefined}
            >
              <Slider
                label="Contribution Amount"
                min={0}
                max={tfsaMaxAmount}
                step={TFSA_AMOUNT_STEP[tfsaFrequency]}
                value={tfsaAmount}
                onChange={(v) => setTfsaAmounts((prev) => ({ ...prev, [tfsaFrequency]: v }))}
              />
            </Field>

            <Field
              label="Time Horizon"
              value={
                <EditableValue
                  label="TFSA Time Horizon"
                  display={`${tfsaHorizonYears} yrs`}
                  value={tfsaHorizonYears}
                  min={1}
                  max={60}
                  decimals={0}
                  suffix="yrs"
                  onChange={setTfsaHorizonYears}
                />
              }
            >
              <Slider label="Time Horizon" min={1} max={60} step={1} value={tfsaHorizonYears} onChange={setTfsaHorizonYears} />
            </Field>

            <Field
              label="Expected Annual Return"
              value={
                <EditableValue
                  label="TFSA Expected Annual Return"
                  display={`${tfsaReturn.toFixed(1)}% p.a.`}
                  value={tfsaReturn}
                  min={4}
                  max={30}
                  decimals={1}
                  suffix="% p.a."
                  onChange={setTfsaReturn}
                />
              }
            >
              <Slider
                label="Expected Annual Return"
                min={4}
                max={30}
                step={0.5}
                value={tfsaReturn}
                onChange={setTfsaReturn}
              />
              <ReturnRealismHint value={tfsaReturn} />
            </Field>
          </div>

          <div className="lg:col-span-5 space-y-3">
            <HeadlineCard
              label="Final Tax-Free Value"
              value={formatCompactZar(tfsaFigures.finalValueZar, privacyMode)}
              roiPercent={tfsaFigures.roiPercent}
              sub={`After ${tfsaHorizonYears} yrs at ${tfsaReturn.toFixed(1)}% p.a.`}
              detail={phaseBreakdown}
              control={
                <SegmentedControl
                  tone="dark"
                  size="sm"
                  ariaLabel="Rands basis"
                  options={[
                    { value: 'nominal', label: 'Nominal' },
                    { value: 'today', label: `Today's Rands · ${cpiLabel}` },
                  ]}
                  value={showTodaysRands ? 'today' : 'nominal'}
                  onChange={(basis) => setShowTodaysRands(basis === 'today')}
                />
              }
            />
            <StatCard
              label="Total Out-of-Pocket Contributed"
              value={formatCompactZar(tfsaFigures.totalContributedZar, privacyMode)}
              sub={
                <>
                  <p>
                    {formatCompactZar(tfsaFigures.totalContributedZar - tfsaFigures.newContributionsZar, privacyMode)} past
                    {' + '}
                    {formatCompactZar(tfsaFigures.newContributionsZar, privacyMode)} new
                    {showTodaysRands && ", each deposit in today's Rands"}
                  </p>
                  <p>{capStatus}</p>
                </>
              }
            />
            <StatCard
              label="Total Tax-Free Compound Growth"
              value={formatSignedZar(tfsaFigures.totalGrowthZar, privacyMode)}
              positive={tfsaFigures.totalGrowthZar >= 0}
              sub={`Final value minus everything contributed${showTodaysRands ? ", in today's Rands" : ''}`}
            />
            <StatCard
              label="CGT saved (projection)"
              value={formatCompactZar(tfsaFigures.cgtSavedZar, privacyMode)}
              positive
              sub={
                showTodaysRands
                  ? `${bracketRate} effective CGT (your ${bracket.label} bracket) on the ${formatCompactZar(tfsaFigures.taxableGainZar, privacyMode)} taxable gain above the ${randFigure(CGT_ANNUAL_EXCLUSION)} annual exclusion (${CURRENT_TAX_YEAR}), in today's Rands`
                  : `${bracketRate} effective CGT (your ${bracket.label} bracket) on the ${formatCompactZar(tfsaFigures.taxableGainZar, privacyMode)} gain above the ${randFigure(CGT_ANNUAL_EXCLUSION)} annual exclusion (${CURRENT_TAX_YEAR})`
              }
            />
          </div>
        </div>
      )}

      <div className="text-[11px] text-[#8E8E93] text-center pt-2 border-t border-[#C6C6C8]/60">
        Illustrative projections at a constant annual return. Not financial advice.
      </div>
      </>
      )}
    </div>
  );
};
