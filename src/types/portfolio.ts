export type BucketType = 'TFSA' | 'ZAR' | 'USD';

export interface UnderlyingHolding {
  ticker: string;
  name: string;
  percentage: number; // e.g. 22 for 22%
  country: 'US' | 'ZA' | 'Global';
  sector?: string;
}

export interface HoldingItem {
  id: string;
  ticker: string;
  name: string;
  bucket: BucketType;
  valueZar: number;
  valueUsd?: number; // Exact USD dollar value for offshore holdings
  pnlUsd?: number; // Profit/Loss in USD
  pnlPercent?: number; // % Return
  ter?: number; // Total Expense Ratio percentage e.g. 0.35%
  isEtf: boolean;
  expectedReturnAnnual?: number; // Estimated long-term annual return %
  underlying: UnderlyingHolding[];
}

export interface AccountBucket {
  id: BucketType;
  name: string;
  fullName: string;
  valueZar: number;
  percentage: number;
  flag: string;
  currencyLabel: string;
  taxStatus: string;
  description: string;
}

export interface MergedUnderlyingCompany {
  ticker: string;
  name: string;
  country: 'US' | 'ZA' | 'Global';
  sector?: string;
  totalValueZar: number;
  percentageOfPortfolio: number;
  sources: {
    holdingId: string;
    holdingTicker: string;
    bucket: BucketType;
    holdingName: string;
    contributionZar: number;
    shareOfHolding: number;
  }[];
}

export interface GeographicSplit {
  offshoreValueZar: number;
  offshorePercent: number;
  localValueZar: number;
  localPercent: number;
}

export interface OverlapItem {
  ticker: string;
  name: string;
  totalPercent: number;
  totalZar: number;
  bucketsCount: number;
  holdingsCount: number;
  occurrences: {
    holdingTicker: string;
    bucket: BucketType;
    valueZar: number;
    percentOfHolding: number;
  }[];
}

export interface FeeLeakageInputs {
  monthlyContributionZar: number;
  horizonYears: number;
  expectedReturnAnnual: number;
}

export interface FeeLeakageResult {
  projectedPortfolioValue: number;
  lostToEtfFees: number;
  lostToTaxDrag: number;
  totalLeakage: number;
  optimizedValue: number;
  effectiveAverageTer: number;
  currentYearsToR1M: number;
  optimizedYearsToR1M: number;
  yearsShavedToR1M: number;
}

export type ContributionFrequency = 'monthly' | 'annual' | 'lump';

export interface AllAccountsInputs {
  startingBalanceZar: number;
  contributionFrequency: ContributionFrequency;
  contributionAmountZar: number; // per month, per year, or once-off
  horizonYears: number; // 1 to 50
  expectedReturnAnnual: number; // effective % p.a., 4 to 30
  milestoneTargetZar?: number;
  currentAge?: number;
}

export interface AllAccountsResult {
  futureValueZar: number;
  totalContributionsZar: number; // starting balance + new deposits
  newContributionsZar: number;
  totalGrowthZar: number;
  roiPercent: number;
  milestoneTargetZar: number;
  yearsToMilestone: number | null; // null = not reached within the search window
  ageAtMilestone: number | null;
}

// The R46k annual limit makes a once-off lump sum no different from one annual deposit
export type TfsaContributionFrequency = Exclude<ContributionFrequency, 'lump'>;

export interface TfsaLifetimeInputs {
  currentTfsaBalanceZar: number;
  pastLifetimeContributedZar: number; // 0 to 500,000
  contributionFrequency: TfsaContributionFrequency;
  contributionAmountZar: number; // per month or per year
  horizonYears: number; // 1 to 60
  expectedReturnAnnual: number; // effective % p.a., 4 to 30
  currentAge?: number;
  inflationRate?: number; // for the today's-Rands figures, default 5.5% CPI
  effectiveCgtRate?: number; // the investor's bracket (40% inclusion x marginal rate), default the 18% top rate
}

export interface TfsaYearRow {
  year: number;
  age: number;
  contributedZar: number; // deposited during this year
  cumulativeLifetimeContributedZar: number;
  balanceZar: number; // at the end of this year
}

// The headline TFSA figures, in one basis of Rands
export interface TfsaRandsFigures {
  finalValueZar: number;
  roiPercent: number;
  totalContributedZar: number; // lifetime (past + new), never above R500,000 nominal
  newContributionsZar: number;
  totalGrowthZar: number; // final value minus lifetime contributions
  taxableGainZar: number; // the nominal gain above the R40,000 exclusion (SARS doesn't index for inflation)
  cgtSavedZar: number; // effective CGT rate x taxableGainZar
  // Phase 2 of the two-phase breakdown, on the same basis as the figures above
  balanceWhenCappedZar: number | null; // at the end of the cap year (today's balance if already capped)
  untouchedGrowthMultiple: number | null; // final value / balanceWhenCappedZar
}

// Where a planned deposit goes: one holding, or a whole account in its current mix
export interface DepositTarget {
  bucket: BucketType;
  holdingId: string | null; // null = spread over the account's holdings in their current proportions
}

export interface DepositConcentrationRow {
  ticker: string;
  name: string;
  beforePercent: number;
  afterPercent: number;
}

// Facts about one planned deposit. It never suggests what to buy.
export interface DepositImpactCheck {
  depositZar: number;
  bucket: BucketType;
  holdingTicker: string | null; // the holding topped up, or null for the account's current mix
  asCash: boolean; // the account holds nothing yet, so the deposit sits there as cash
  tfsa: {
    applies: boolean; // the deposit goes into the TFSA
    annualLimitZar: number;
    lifetimeCapZar: number;
    annualUsedBeforeZar: number;
    annualUsedAfterZar: number; // can pass the limit; the excess is flagged
    lifetimeUsedBeforeZar: number;
    lifetimeUsedAfterZar: number;
    annualRoomZar: number; // before this deposit
    lifetimeRoomZar: number;
    withinRoomZar: number; // the part of this deposit that fits under both limits
    excessZar: number;
    excessTaxZar: number; // SARS's 40% tax on the excess
    limitHit: 'annual' | 'lifetime' | null;
  };
  concentration: {
    topCompaniesAreBigThree: boolean; // false when none of NVDA, MSFT, AAPL is held
    topCompanies: DepositConcentrationRow[]; // the Big Three, or else the 3 largest named look-through companies
    topThreeBeforePercent: number;
    topThreeAfterPercent: number;
    saBeforePercent: number;
    saAfterPercent: number;
    offshoreBeforePercent: number;
    offshoreAfterPercent: number;
    overlapBeforePercent: number; // companies reached through 2+ holdings
    overlapAfterPercent: number;
    alsoHeldElsewhere: string[]; // named companies this deposit adds to that you already reach through another holding
  };
  friction: {
    yieldPercent: number | null; // estimated, value-weighted; null without yield data
    annualDividendsZar: number;
    dividendTaxZar: Record<BucketType, number>; // a year's tax on those dividends in each account
    cgtPerThousandZar: Record<BucketType, number>; // CGT on R1,000 of gain above the R40k annual exclusion
    effectiveCgtRate: number;
    feederTickers: string[]; // lose 15% US tax inside the fund in any account
    notTfsaEligible: string[]; // individual shares and USD-account holdings can't sit in a TFSA
  };
}

export interface CgtPosition {
  ticker: string;
  name: string;
  bucket: BucketType;
  valueZar: number; // what selling the whole position trades
  pnlUsd: number;
  pnlZar: number;
}

// Marginal income tax bands; effective CGT is the 40% inclusion rate x the marginal rate
export type CgtBracketId = '18' | '26' | '31' | '36' | '39' | '41' | '45'; // the SARS marginal rate, in %

export interface CgtShieldResult {
  exclusionZar: number;
  realisedGainsZar: number; // already realised since 1 March; negative is a net realised loss
  exclusionUsedZar: number;
  exclusionRoomZar: number; // tax-free gain room left, including any realised loss that gains offset first
  realisedLossOffsetZar: number;
  gains: CgtPosition[]; // unrealised, largest first
  losses: CgtPosition[]; // unrealised and worth harvesting, largest first
  tooSmallLosses: CgtPosition[]; // smaller than the trading costs of harvesting them
  unrealisedGainsZar: number;
  harvestableLossesZar: number; // as a positive amount
  effectiveCgtRate: number;
  gainHarvestZar: number; // unrealised gains that can be realised tax-free this year
  gainHarvestCgtShieldedZar: number; // gross, before trading costs
  gainHarvestTradeValueZar: number; // value sold and bought back to realise those gains
  gainHarvestBrokerageZar: number;
  gainHarvestNetZar: number; // negative when the trade costs more than it shields
  realisedAboveExclusionZar: number;
  lossOffsetZar: number; // harvested losses that cancel realised gains above the exclusion
  lossHarvestCgtSavedZar: number; // gross, before trading costs
  lossHarvestBrokerageZar: number;
  lossHarvestNetZar: number;
  totalCgtShieldZar: number; // net of brokerage, counting only harvests that pay for themselves
}

/** One ETF's fee above the 0.20% JSE feeder benchmark, merged across the accounts it sits in */
export interface EtfFeeLine {
  ticker: string;
  name: string;
  terPercent: number; // e.g. 0.35
  valueZar: number; // its market value, all accounts together
  excessPercent: number; // TER above the benchmark, e.g. 0.15
  dragZar: number; // excessPercent x valueZar, a year
  sectorEtf: boolean; // one sector (ETF5IT: US tech): no cheaper JSE equivalent of the same sector
}

export interface AnnualLeakage {
  etfFeeDragZar: number; // strictly the sum of (TER − 0.20%) x each ETF's market value
  etfFeeLines: EtfFeeLine[]; // the ETFs above the benchmark, largest drag first
  usdCustodyZar: number; // the USD account's custody cost, shown on its own
  weightedEtfTerPercent: number;
  taxableZarValueZar: number;
  dividendTaxZar: number; // 20% SARS dividends tax on the ZAR account's estimated dividends: every year
  illustrativeCgtZar: number; // turnover CGT estimate: only on realised gains above the R40,000 exclusion
  taxWrapperDragZar: number; // the recurring part of the ZAR wrapper leak (the dividends tax)
  totalZar: number; // ETF fee drag + USD custody + dividends tax (illustrative CGT is not added)
}

export type DrawdownScenarioId = 'none' | 'correction' | 'techBear' | 'crash';

export interface StressImpact {
  beforeZar: number;
  afterZar: number;
  changeZar: number;
}

export interface StressHoldingImpact extends StressImpact {
  holdingId: string;
  ticker: string;
  name: string;
  bucket: BucketType;
}

export interface StressTestResult extends StressImpact {
  usdZarRate: number;
  baseUsdZarRate: number;
  dollarMovePercent: number; // how much the dollar costs more (+) or less (-) in Rands
  scenario: DrawdownScenarioId;
  offshorePercent: number; // look-through share in non-SA companies
  changePercent: number;
  marketOnlyChangeZar: number; // the drawdown at today's exchange rate
  fxOnlyChangeZar: number; // the exchange-rate move with no drawdown
  cushionZar: number; // how much the exchange-rate move offsets (+) or deepens (-) the drawdown
  byBucket: Record<BucketType, StressImpact>;
  holdings: StressHoldingImpact[]; // biggest Rand loss first
}

export interface DividendRow {
  holdingId: string;
  ticker: string;
  name: string;
  bucket: BucketType;
  valueZar: number;
  hasData: boolean;
  yieldPercent: number;
  payMonths: number[]; // 1 = January
  grossAnnualZar: number;
  withholdingRate: number;
  withholdingLabel: string;
  withholdingZar: number;
  netAnnualZar: number;
  usWithholdingInFund: boolean; // a JSE feeder whose fund already lost 15% US tax on its dividends
  domesticDividends: boolean; // SA company dividends, the ones the 20% SARS dividends tax applies to
}

export interface DividendPayment {
  year: number;
  month: number; // 1 = January
  ticker: string;
  bucket: BucketType;
  grossZar: number;
  netZar: number;
}

export interface DividendMonth {
  year: number;
  month: number;
  netZar: number;
  payments: DividendPayment[];
}

export interface DividendCalendar {
  rows: DividendRow[];
  grossAnnualZar: number;
  withholdingZar: number;
  netAnnualZar: number;
  tfsaDwtAvoidedZar: number; // the 20% DWT the TFSA's SA dividends would have paid in a taxable account
  zarDomesticDwtZar: number; // 20% DWT paid on SA dividends in the ZAR account (individual shares can't go in a TFSA)
  months: DividendMonth[]; // the next 12 months, starting this month
  noDataTickers: string[];
}

export type SubscriptionTierId = 'free' | 'plus' | 'pro';

export type BillingPeriod = 'monthly' | 'annual';

export interface SubscriptionTierValue {
  tier: SubscriptionTierId;
  billing: BillingPeriod;
  monthlyPriceZar: number; // the list price, billed monthly
  effectiveMonthlyZar: number; // what a month works out to on this billing period
  annualCostZar: number; // what a year costs on this billing period
  annualSavingZar: number; // saved against paying monthly
  annualSavingsZar: number; // Rands per year this tier's tools find in the portfolio
  netAnnualZar: number;
}

export interface SubscriptionRecommendation {
  recommended: SubscriptionTierId;
  tiers: SubscriptionTierValue[];
}

export interface TfsaLifetimeResult extends TfsaRandsFigures {
  // Same figures in today's Rands: each new deposit discounted from the month it is paid in,
  // past contributions at face value, final value, taxable gain and CGT over the full horizon,
  // and the cap-year balance from the end of the cap year
  todaysRands: TfsaRandsFigures;
  capReachedMonth: number | null; // 0 = already capped, null = not reached within the horizon
  capReachedYear: number | null;
  ageAtCapReached: number | null;
  remainingLifetimeRoomZar: number;
  // Phase 2: from the end of the cap year, the balance compounds with no further deposits
  untouchedYears: number;
  yearly: TfsaYearRow[];
}

/* ------------------------------ Synced statements ------------------------------ */

/** What the last applied statement said about one EasyEquities account, in the statement's currency */
export interface BucketSyncInfo {
  fileName: string | null;
  statementDate: string | null; // 'YYYY-MM-DD' the holdings were valued at
  syncedAt: string; // ISO time it was applied
  currency: 'USD' | 'ZAR';
  holdingsCount: number;
  equitiesTotal: number;
  cash: number | null;
  netInvested: number | null; // contributions less withdrawals since the account opened
  sinceInceptionPercent: number | null;
  realisedTaxYear: number | null; // realised gains (+) or losses (-) this SARS tax year
  taxYearEnd: string | null; // 'YYYY-MM-DD' the realised figure's tax year ends on
  contributionsTaxYear?: number | null; // paid in from March of that tax year (page 3); older saves don't have it
  netDividends: number | null; // dividends after withholding tax in the statement period
}

/** A statement ready to replace one account: its holdings, its cash in Rands and what it said */
export interface StatementImport {
  bucket: BucketType;
  holdings: HoldingItem[];
  cashZar: number;
  info: BucketSyncInfo;
}
