import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_HOLDINGS,
  calculateBuckets,
  calculateLookThrough,
  accountCurrencySplit,
  calculateFeeAndTaxLeakage,
  calculateCurrentExpectedReturn,
  simulateAllAccounts,
  calculateR1MAccelerator,
  calculateYearsToMilestone,
  calculateTfsaLifetimeCompounding,
  monthlyRateFromAnnual,
  toTodaysRands,
  checkDepositImpact,
  parseTypedNumber,
  clampTypedNumber,
  calculateCgtShield,
  statementRealisedGains,
  repairSavedHoldings,
  portfolioWeightedTerPercent,
  jseEtfByTicker,
  findJseEtf,
  etfRegionLabel,
  JSE_ETF_REGISTRY,
  calculateAnnualLeakage,
  recommendSubscriptionTier,
  taxYearEnd,
  daysToTaxYearEnd,
  stressTestPortfolio,
  estimateDividendCalendar,
  CGT_BRACKETS,
  CGT_BRACKET_IDS,
  CGT_MAX_EFFECTIVE_RATE,
  cgtBracketFromSaved,
  isSavedCgtBracket,
  shareableAllocation,
  allocationSummaryText,
  joinNames,
  agreeWith,
  statementFreshness,
  formatStatementDate,
  tfsaContributedThisTaxYear,
  upcomingPayouts,
  formatPayout,
  MIN_PAYOUT_ROW_ZAR,
  snapshotFromPortfolio,
  upsertSnapshot,
  nextStatementMonthName,
  partnerGroupsFor,
  advisorByline,
  buildAuditReport,
  isSectorEtf,
  DEFAULT_ADVISOR,
  highReturnHint,
  DEFAULT_STRESS_SCENARIO,
  subscriptionPricing,
  convertCurrency,
  holdingValueIn,
  formatZar,
  formatWholeZar,
  formatCompactZar,
  TFSA_LIFETIME_CAP_ZAR,
  TFSA_ANNUAL_LIMIT_ZAR,
  TFSA_MONTHLY_LIMIT_ZAR,
} from './portfolioMath';
import { fxImpactZar, isPlausibleUsdZar, parseErApi, parseFrankfurter } from './fx';

const closeTo = (actual: number, expected: number, relTolerance = 1e-9) =>
  Math.abs(actual - expected) <= Math.abs(expected) * relTolerance;

test('Bucket allocation matches EasyEquities default demo values', () => {
  const buckets = calculateBuckets(INITIAL_HOLDINGS);
  assert.equal(buckets.length, 3);

  const tfsa = buckets.find((b) => b.id === 'TFSA')!;
  const zar = buckets.find((b) => b.id === 'ZAR')!;
  const usd = buckets.find((b) => b.id === 'USD')!;

  assert.equal(tfsa.valueZar, 101445.10);
  assert.equal(zar.valueZar, 48905.84);
  assert.equal(usd.valueZar, 34131.30);

  // Check percentages
  assert.equal(tfsa.percentage, 54.99);
  assert.equal(zar.percentage, 26.51);
  assert.equal(usd.percentage, 18.50);

  // Total should equal R184,482.24
  const total = tfsa.valueZar + zar.valueZar + usd.valueZar;
  assert.equal(Number(total.toFixed(2)), 184482.24);
});

test('Look-through unpacking reveals true offshore vs local geographic split', () => {
  const { totalPortfolioValue, geographicSplit, mergedCompanies } = calculateLookThrough(INITIAL_HOLDINGS);

  assert.equal(totalPortfolioValue, 184482.24);

  // Offshore should be ~75.6% and Local SA should be ~24.4%
  assert.ok(Math.abs(geographicSplit.offshorePercent - 75.6) <= 0.5, `Offshore was ${geographicSplit.offshorePercent}`);
  assert.ok(Math.abs(geographicSplit.localPercent - 24.4) <= 0.5, `Local was ${geographicSplit.localPercent}`);

  // Top companies should include MSFT, NVDA, AAPL, CPI, SHP
  const allTickers = mergedCompanies.map((c) => c.ticker);
  assert.ok(allTickers.includes('MSFT'), 'Contains Microsoft');
  assert.ok(allTickers.includes('NVDA'), 'Contains Nvidia');
  assert.ok(allTickers.includes('AAPL'), 'Contains Apple');
  assert.ok(allTickers.includes('CPI'), 'Contains Capitec');
  assert.ok(allTickers.includes('SHP'), 'Contains Shoprite');
});

test('Triple overlap detection detects stocks held across multiple buckets and ETFs', () => {
  const { topOverlaps, bigThreeTechPercentage } = calculateLookThrough(INITIAL_HOLDINGS);

  // Nvidia, Amazon, Microsoft, Apple should be in topOverlaps
  const nvdaOverlap = topOverlaps.find((o) => o.ticker === 'NVDA');
  const amznOverlap = topOverlaps.find((o) => o.ticker === 'AMZN');
  const msftOverlap = topOverlaps.find((o) => o.ticker === 'MSFT');
  const aaplOverlap = topOverlaps.find((o) => o.ticker === 'AAPL');

  assert.ok(nvdaOverlap, 'Nvidia overlap detected');
  assert.ok(amznOverlap, 'Amazon overlap detected');
  assert.ok(msftOverlap, 'Microsoft overlap detected');
  assert.ok(aaplOverlap, 'Apple overlap detected');

  // NVDA and AMZN are present in TFSA, ZAR, and USD buckets (3 buckets!)
  assert.equal(nvdaOverlap?.bucketsCount, 3);
  assert.equal(amznOverlap?.bucketsCount, 3);
  assert.equal(msftOverlap?.bucketsCount, 2);

  // Big 3 tech concentration should be substantial (> 20%)
  assert.ok(bigThreeTechPercentage >= 20 && bigThreeTechPercentage <= 37, `Big three percent was ${bigThreeTechPercentage}`);
});

test('Account currency split: TFSA + ZAR against USD by value, not geography', () => {
  const split = accountCurrencySplit(INITIAL_HOLDINGS);
  const buckets = calculateBuckets(INITIAL_HOLDINGS);
  const value = (id: string) => buckets.find((b) => b.id === id)!.valueZar;
  const total = value('TFSA') + value('ZAR') + value('USD');
  assert.ok(Math.abs(split.zarPercent - ((value('TFSA') + value('ZAR')) / total) * 100) < 0.06);
  assert.equal(Number((split.zarPercent + split.usdPercent).toFixed(1)), 100);
  assert.ok(Math.abs(split.usdValueZar - value('USD')) < 0.01);

  // A Rand feeder ETF counts as a Rand account here, even though look-through calls it offshore
  const feederOnly = INITIAL_HOLDINGS.filter((h) => h.bucket !== 'USD' && h.isEtf);
  assert.ok(feederOnly.length > 0);
  assert.deepEqual(
    [accountCurrencySplit(feederOnly).zarPercent, accountCurrencySplit(feederOnly).usdPercent],
    [100, 0]
  );
  const usdOnly = INITIAL_HOLDINGS.filter((h) => h.bucket === 'USD');
  assert.deepEqual([accountCurrencySplit(usdOnly).zarPercent, accountCurrencySplit(usdOnly).usdPercent], [0, 100]);
  assert.deepEqual(accountCurrencySplit([]), { zarValueZar: 0, usdValueZar: 0, zarPercent: 0, usdPercent: 0 });
});

test('Fee leakage calculator calculates compound cost of fees and tax drag', () => {
  const result = calculateFeeAndTaxLeakage(
    {
      monthlyContributionZar: 3000,
      horizonYears: 15,
      expectedReturnAnnual: 10,
    },
    INITIAL_HOLDINGS
  );

  assert.ok(result.projectedPortfolioValue > 0);
  assert.ok(result.lostToEtfFees > 0);
  assert.ok(result.totalLeakage > 0);
  assert.ok(result.optimizedValue > result.projectedPortfolioValue);
});

test('Privacy mode formatting properly hides or displays balances', () => {
  const val = 184482.24;
  const formatted = formatZar(val, false);
  assert.ok(formatted.includes('184') && formatted.includes('482'), `Formatted was ${formatted}`);
  assert.equal(formatZar(val, true), '••••••');
  assert.equal(formatCompactZar(val, true), '••••');
  assert.equal(formatCompactZar(184482.24, false), 'R184.5k');
  assert.equal(formatCompactZar(2_500_000_000, false), 'R2.50B');
});

test('monthlyRateFromAnnual converts an effective annual rate to the exact monthly rate', () => {
  const monthly = monthlyRateFromAnnual(0.22);
  assert.ok(closeTo(Math.pow(1 + monthly, 12), 1.22, 1e-12), 'Twelve months compound back to exactly 22% p.a.');
  assert.ok(monthly < 0.22 / 12, 'Exact monthly rate is below the naive annual / 12');
});

test('All Accounts: R100,000 at 22% p.a. for 40 years with no deposits equals R100,000 x 1.22^40', () => {
  const result = simulateAllAccounts({
    startingBalanceZar: 100_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: 0,
    horizonYears: 40,
    expectedReturnAnnual: 22,
  });

  const expected = 100_000 * Math.pow(1.22, 40);
  assert.ok(closeTo(result.futureValueZar, expected), `Future value was ${result.futureValueZar}, expected ${expected}`);
  assert.ok(result.futureValueZar > 284_000_000 && result.futureValueZar < 285_500_000, '~R284.7M');

  // The old annualReturn / 12 shortcut compounds to ~R612M
  const inflated = 100_000 * Math.pow(1 + 0.22 / 12, 40 * 12);
  assert.ok(inflated > 600_000_000, `Inflated value was ${inflated}`);
  assert.ok(result.futureValueZar < inflated / 2, 'Not inflated by annual / 12 compounding');

  assert.equal(result.newContributionsZar, 0);
  assert.equal(result.totalContributionsZar, 100_000);
  assert.ok(closeTo(result.totalGrowthZar, expected - 100_000));
  assert.ok(closeTo(result.roiPercent, ((expected - 100_000) / 100_000) * 100, 1e-6));
});

test('All Accounts: monthly, annual and lump sum deposits are scheduled correctly', () => {
  const base = { startingBalanceZar: 0, contributionAmountZar: 1_000, horizonYears: 3, expectedReturnAnnual: 0 };

  assert.equal(simulateAllAccounts({ ...base, contributionFrequency: 'monthly' }).newContributionsZar, 36_000);
  assert.equal(simulateAllAccounts({ ...base, contributionFrequency: 'annual' }).newContributionsZar, 3_000);
  assert.equal(simulateAllAccounts({ ...base, contributionFrequency: 'lump' }).newContributionsZar, 1_000);

  // A lump sum lands on day one and compounds for the full year
  const lump = simulateAllAccounts({
    startingBalanceZar: 0,
    contributionFrequency: 'lump',
    contributionAmountZar: 100_000,
    horizonYears: 1,
    expectedReturnAnnual: 10,
  });
  assert.ok(closeTo(lump.futureValueZar, 110_000), `Lump future value was ${lump.futureValueZar}`);
  assert.ok(closeTo(lump.totalGrowthZar, 10_000, 1e-6));
  assert.equal(lump.roiPercent, 10);
});

test('All Accounts: years to milestone is solved exactly and dynamically', () => {
  // R100k doubling at 10% p.a. takes ln(2) / ln(1.1) = 7.27 years
  const doubling = simulateAllAccounts({
    startingBalanceZar: 100_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: 0,
    horizonYears: 1,
    expectedReturnAnnual: 10,
    milestoneTargetZar: 200_000,
  });
  assert.equal(doubling.yearsToMilestone, Number((Math.log(2) / Math.log(1.1)).toFixed(1)));
  assert.equal(doubling.ageAtMilestone, Number((21 + doubling.yearsToMilestone!).toFixed(1)));

  const fromPortfolio = simulateAllAccounts({
    startingBalanceZar: 184_482.24,
    contributionFrequency: 'monthly',
    contributionAmountZar: 3_833.33,
    horizonYears: 17,
    expectedReturnAnnual: 18,
  });
  assert.ok(fromPortfolio.yearsToMilestone! > 0 && fromPortfolio.yearsToMilestone! < 17, `Years was ${fromPortfolio.yearsToMilestone}`);

  const alreadyThere = simulateAllAccounts({
    startingBalanceZar: 1_500_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: 0,
    horizonYears: 5,
    expectedReturnAnnual: 10,
  });
  assert.equal(alreadyThere.yearsToMilestone, 0);

  const neverReached = simulateAllAccounts({
    startingBalanceZar: 1_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: 0,
    horizonYears: 5,
    expectedReturnAnnual: 0,
  });
  assert.equal(neverReached.yearsToMilestone, null);
});

test('calculateR1MAccelerator derives its trajectory dynamically (no hardcoded demo values)', () => {
  const result = calculateR1MAccelerator(INITIAL_HOLDINGS);
  const currentReturn = calculateCurrentExpectedReturn(INITIAL_HOLDINGS);
  assert.ok(currentReturn >= 12.0 && currentReturn <= 17.0, `Current expected return was ${currentReturn}`);

  assert.equal(result.currentValueZar, 184482.24);
  assert.equal(result.progressPercent, 18.4);
  assert.equal(
    result.currentYearsToR1M,
    calculateYearsToMilestone(184482.24, 3833.33, (currentReturn - 1.3) / 100, 1_000_000)
  );
  assert.equal(result.optimizedYearsToR1M, calculateYearsToMilestone(184482.24, 3833.33, 0.185, 1_000_000));
  assert.ok(result.optimizedYearsToR1M < result.currentYearsToR1M);
  assert.equal(result.yearsShaved, Number((result.currentYearsToR1M - result.optimizedYearsToR1M).toFixed(1)));
  assert.equal(result.currentAgeAtR1M, Number((21 + result.currentYearsToR1M).toFixed(1)));
  assert.equal(result.optimizedAgeAtR1M, Number((21 + result.optimizedYearsToR1M).toFixed(1)));
});

test('calculateYearsToMilestone calculates compounding time correctly', () => {
  // P0 = 184482.24, monthly = 3833.33, r = 18.5%, M = 1,000,000
  const years = calculateYearsToMilestone(184482.24, 3833.33, 0.185, 1000000);
  assert.ok(years >= 4.0 && years <= 7.0, `Years was ${years}`);

  // Pure compounding at the exact monthly rate: doubling at 10% p.a. = ln(2) / ln(1.1)
  assert.equal(calculateYearsToMilestone(100_000, 0, 0.10, 200_000), 7.3);

  // Already reached milestone
  const zeroYears = calculateYearsToMilestone(1000000, 3833.33, 0.185, 1000000);
  assert.equal(zeroYears, 0);
});

test('TFSA: R100,000 at 22% p.a. for 40 years with no new deposits equals R100,000 x 1.22^40', () => {
  const expected = 100_000 * Math.pow(1.22, 40);

  for (const inputs of [
    { pastLifetimeContributedZar: TFSA_LIFETIME_CAP_ZAR, contributionAmountZar: TFSA_MONTHLY_LIMIT_ZAR },
    { pastLifetimeContributedZar: 90_000, contributionAmountZar: 0 },
  ]) {
    const result = calculateTfsaLifetimeCompounding({
      currentTfsaBalanceZar: 100_000,
      contributionFrequency: 'monthly',
      horizonYears: 40,
      expectedReturnAnnual: 22,
      ...inputs,
    });
    assert.ok(closeTo(result.finalValueZar, expected), `Final value was ${result.finalValueZar}, expected ${expected}`);
    assert.equal(result.newContributionsZar, 0);
  }
});

test('TFSA: monthly deposits stop exactly at the R500,000 lifetime cap, then the balance keeps compounding', () => {
  const result = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 101_445.10,
    pastLifetimeContributedZar: 90_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: TFSA_MONTHLY_LIMIT_ZAR,
    horizonYears: 40,
    expectedReturnAnnual: 18,
    currentAge: 21,
  });

  assert.equal(result.totalContributedZar, TFSA_LIFETIME_CAP_ZAR, 'Lifetime contributions end at exactly R500,000');
  assert.equal(result.newContributionsZar, 410_000);
  assert.equal(result.remainingLifetimeRoomZar, 0);

  // R410,000 at R3,833.33/mo = 106 full deposits + a final R3,667.02 top-up in month 107 (year 9)
  assert.equal(result.capReachedMonth, 107);
  assert.equal(result.capReachedYear, 9);
  assert.equal(result.ageAtCapReached, Number((21 + 106 / 12).toFixed(1)));

  assert.equal(result.yearly.length, 40);
  for (const row of result.yearly) {
    assert.ok(row.cumulativeLifetimeContributedZar <= TFSA_LIFETIME_CAP_ZAR, `Year ${row.year} exceeded the lifetime cap`);
    assert.ok(row.contributedZar <= TFSA_ANNUAL_LIMIT_ZAR, `Year ${row.year} exceeded the annual limit`);
    if (row.year > 9) assert.equal(row.contributedZar, 0, `Year ${row.year} should have no deposits`);
  }

  // After the cap, each year is pure compounding at exactly 18% p.a.
  for (let i = 9; i < result.yearly.length; i++) {
    const growth = result.yearly[i].balanceZar / result.yearly[i - 1].balanceZar;
    assert.ok(closeTo(growth, 1.18, 1e-8), `Year ${result.yearly[i].year} grew by ${growth}`);
  }

  // A longer horizon adds growth but never more contributions
  const longer = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 101_445.10,
    pastLifetimeContributedZar: 90_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: TFSA_MONTHLY_LIMIT_ZAR,
    horizonYears: 60,
    expectedReturnAnnual: 18,
  });
  assert.equal(longer.totalContributedZar, TFSA_LIFETIME_CAP_ZAR);
  assert.ok(closeTo(longer.finalValueZar, result.finalValueZar * Math.pow(1.18, 20), 1e-8));

  // CGT saved = 18% (the top rate, by default) of the growth above the R50,000 annual exclusion (2026/27)
  assert.ok(closeTo(result.totalGrowthZar, result.finalValueZar - TFSA_LIFETIME_CAP_ZAR, 1e-9));
  assert.ok(closeTo(result.cgtSavedZar, 0.18 * (result.totalGrowthZar - 50_000), 1e-9));

  // The Compounder uses the investor's own bracket: 7.2% at the 18% marginal rate, in both views
  const starter = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 101_445.10,
    pastLifetimeContributedZar: 90_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: TFSA_MONTHLY_LIMIT_ZAR,
    horizonYears: 40,
    expectedReturnAnnual: 18,
    effectiveCgtRate: CGT_BRACKETS['18'].effectiveRate,
  });
  assert.equal(starter.finalValueZar, result.finalValueZar);
  assert.ok(closeTo(starter.cgtSavedZar, 0.072 * (result.totalGrowthZar - 50_000), 1e-9));
  assert.ok(closeTo(starter.todaysRands.cgtSavedZar, starter.cgtSavedZar / Math.pow(1.055, 40), 1e-6)); // both rounded to cents
});

test('TFSA: annual deposits respect both the R46,000 annual limit and the lifetime cap', () => {
  const result = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 101_445.10,
    pastLifetimeContributedZar: 90_000,
    contributionFrequency: 'annual',
    contributionAmountZar: 100_000, // above the annual limit on purpose
    horizonYears: 20,
    expectedReturnAnnual: 18,
  });

  const deposits = result.yearly.map((row) => row.contributedZar);
  assert.deepEqual(deposits.slice(0, 9), [46_000, 46_000, 46_000, 46_000, 46_000, 46_000, 46_000, 46_000, 42_000]);
  assert.ok(deposits.slice(9).every((d) => d === 0));
  assert.equal(result.capReachedMonth, 97);
  assert.equal(result.capReachedYear, 9);
  assert.equal(result.totalContributedZar, TFSA_LIFETIME_CAP_ZAR);
});

test('TFSA: two-phase breakdown splits the final value into the cap-year balance x untouched compounding', () => {
  // Annual R46k with R40k already used: the R460k of room fills exactly over 10 years
  const result = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 101_445.10,
    pastLifetimeContributedZar: 40_000,
    contributionFrequency: 'annual',
    contributionAmountZar: TFSA_ANNUAL_LIMIT_ZAR,
    horizonYears: 40,
    expectedReturnAnnual: 20,
  });

  assert.equal(result.capReachedYear, 10);
  assert.equal(result.balanceWhenCappedZar, result.yearly[9].balanceZar, 'Balance at the end of year 10');
  assert.equal(result.untouchedYears, 30);
  assert.ok(closeTo(result.untouchedGrowthMultiple!, Math.pow(1.2, 30), 1e-8), `Multiple was ${result.untouchedGrowthMultiple}`);
  assert.ok(closeTo(result.balanceWhenCappedZar! * result.untouchedGrowthMultiple!, result.finalValueZar, 1e-9));

  // Today's Rands: the cap-year balance is discounted from the end of year 10, so the whole line is real.
  // Real multiple = nominal multiple / CPI over the 30 untouched years, and cap balance x multiple = real final value
  const real = result.todaysRands;
  assert.ok(closeTo(real.balanceWhenCappedZar!, result.balanceWhenCappedZar! / Math.pow(1.055, 10), 1e-8)); // rounded to cents
  assert.ok(closeTo(real.untouchedGrowthMultiple!, result.untouchedGrowthMultiple! / Math.pow(1.055, 30), 1e-8));
  assert.ok(closeTo(real.balanceWhenCappedZar! * real.untouchedGrowthMultiple!, real.finalValueZar, 1e-8));
  assert.ok(real.balanceWhenCappedZar! < result.balanceWhenCappedZar!, 'Never the nominal figure in the real view');

  // Already capped: today's balance compounds untouched for the whole horizon
  const capped = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 100_000,
    pastLifetimeContributedZar: TFSA_LIFETIME_CAP_ZAR,
    contributionFrequency: 'monthly',
    contributionAmountZar: TFSA_MONTHLY_LIMIT_ZAR,
    horizonYears: 40,
    expectedReturnAnnual: 22,
  });
  assert.equal(capped.capReachedYear, 0);
  assert.equal(capped.balanceWhenCappedZar, 100_000);
  assert.equal(capped.untouchedYears, 40);
  assert.ok(closeTo(capped.untouchedGrowthMultiple!, Math.pow(1.22, 40), 1e-8));
  // Today's balance is already in today's Rands; only the multiple loses 40 years of CPI
  assert.equal(capped.todaysRands.balanceWhenCappedZar, 100_000);
  assert.ok(closeTo(capped.todaysRands.untouchedGrowthMultiple!, Math.pow(1.22 / 1.055, 40), 1e-8));

  // Cap never hit: no untouched phase to explain
  const notCapped = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 100_000,
    pastLifetimeContributedZar: 0,
    contributionFrequency: 'annual',
    contributionAmountZar: 10_000,
    horizonYears: 20,
    expectedReturnAnnual: 18,
  });
  assert.equal(notCapped.capReachedYear, null);
  assert.equal(notCapped.balanceWhenCappedZar, null);
  assert.equal(notCapped.untouchedYears, 0);
  assert.equal(notCapped.untouchedGrowthMultiple, null);
  assert.equal(notCapped.todaysRands.balanceWhenCappedZar, null);
  assert.equal(notCapped.todaysRands.untouchedGrowthMultiple, null);
});

test("TFSA: today's Rands discounts each deposit from the month it is paid in", () => {
  const result = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 101_445.10,
    pastLifetimeContributedZar: 90_000,
    contributionFrequency: 'monthly',
    contributionAmountZar: TFSA_MONTHLY_LIMIT_ZAR,
    horizonYears: 40,
    expectedReturnAnnual: 18,
  });
  const real = result.todaysRands;

  // 106 deposits of R3,833.33 then R3,667.02, each at the start of its month
  let expectedNew = 0;
  for (let m = 1; m <= 107; m++) expectedNew += (m < 107 ? 3_833.33 : 3_667.02) / Math.pow(1.055, (m - 1) / 12);

  assert.ok(closeTo(real.newContributionsZar, expectedNew, 1e-8), `Real new contributions were ${real.newContributionsZar}`);
  assert.ok(closeTo(real.totalContributedZar, 90_000 + expectedNew, 1e-8), 'Past contributions count at face value');
  assert.ok(real.totalContributedZar > 400_000 && real.totalContributedZar < 500_000, `Was ${real.totalContributedZar}`);

  // Final value and CGT are discounted over the whole horizon; growth and ROI follow from them
  assert.ok(closeTo(real.finalValueZar, result.finalValueZar / Math.pow(1.055, 40), 1e-9));
  assert.ok(closeTo(real.cgtSavedZar, result.cgtSavedZar / Math.pow(1.055, 40), 1e-9));
  // CGT is the rate x the taxable gain on both bases: SARS taxes the nominal gain, shown in today's Rands
  assert.ok(closeTo(result.taxableGainZar, result.totalGrowthZar - 50_000, 1e-9));
  assert.ok(closeTo(real.taxableGainZar, result.taxableGainZar / Math.pow(1.055, 40), 1e-9));
  assert.ok(closeTo(result.cgtSavedZar, 0.18 * result.taxableGainZar, 1e-9));
  assert.ok(closeTo(real.cgtSavedZar, 0.18 * real.taxableGainZar, 1e-8));
  assert.ok(closeTo(real.totalGrowthZar, real.finalValueZar - real.totalContributedZar, 1e-9));
  assert.ok(closeTo(real.roiPercent, (real.totalGrowthZar / real.totalContributedZar) * 100, 1e-4));
  assert.ok(real.roiPercent < result.roiPercent, 'Real ROI is below nominal ROI');

  // Already capped: nothing new to discount
  const capped = calculateTfsaLifetimeCompounding({
    currentTfsaBalanceZar: 100_000,
    pastLifetimeContributedZar: TFSA_LIFETIME_CAP_ZAR,
    contributionFrequency: 'monthly',
    contributionAmountZar: TFSA_MONTHLY_LIMIT_ZAR,
    horizonYears: 40,
    expectedReturnAnnual: 22,
  });
  assert.equal(capped.todaysRands.totalContributedZar, TFSA_LIFETIME_CAP_ZAR);
  assert.equal(capped.todaysRands.newContributionsZar, 0);
});

test("toTodaysRands discounts a future nominal amount by 5.5% CPI a year", () => {
  assert.ok(closeTo(toTodaysRands(477_280_000, 40), 477_280_000 / Math.pow(1.055, 40)));
  assert.equal(formatCompactZar(toTodaysRands(477_280_000, 40)), 'R56.06M');
  assert.equal(toTodaysRands(100_000, 0), 100_000);
  assert.ok(closeTo(toTodaysRands(110_000, 1, 0.10), 100_000));
});

const DEMO_TFSA = { thisTaxYearZar: 0, lifetimeZar: 90_000 };

test('Deposit check: R5,000 into the TFSA fits the SARS caps and shows the Big Three and SA shift', () => {
  const check = checkDepositImpact(INITIAL_HOLDINGS, 5_000, { bucket: 'TFSA', holdingId: null }, DEMO_TFSA);
  assert.equal(check.holdingTicker, null);
  assert.equal(check.asCash, false);
  assert.deepEqual(
    [check.tfsa.applies, check.tfsa.annualUsedAfterZar, check.tfsa.lifetimeUsedAfterZar, check.tfsa.withinRoomZar, check.tfsa.excessZar, check.tfsa.limitHit],
    [true, 5_000, 95_000, 5_000, 0, null]
  );

  // The TFSA's current mix (ETF5IT 45%, STXWDM 35%, STX40 20%) is a third Big Three, so they rise
  const c = check.concentration;
  assert.equal(c.topCompaniesAreBigThree, true);
  assert.deepEqual(c.topCompanies.map((r) => [r.ticker, r.beforePercent, r.afterPercent]), [['NVDA', 9.6, 9.6], ['AAPL', 7.4, 7.5], ['MSFT', 6.7, 6.8]]);
  assert.equal(c.topThreeBeforePercent, calculateLookThrough(INITIAL_HOLDINGS).bigThreeTechPercentage);
  assert.deepEqual([c.topThreeBeforePercent, c.topThreeAfterPercent], [23.6, 23.9]);
  assert.deepEqual([c.saBeforePercent, c.saAfterPercent, c.offshoreBeforePercent, c.offshoreAfterPercent], [24.3, 24.1, 75.7, 75.9]);
  assert.ok(['NVDA', 'MSFT', 'AAPL'].every((t) => c.alsoHeldElsewhere.includes(t)));

  // Wrapper friction: ~1.31% blended yield, 0% in the TFSA vs 20% SARS dividends tax in ZAR
  const f = check.friction;
  assert.equal(f.yieldPercent, 1.31);
  assert.equal(f.annualDividendsZar, 65.5);
  assert.deepEqual(f.dividendTaxZar, { TFSA: 0, ZAR: 13.1, USD: 9.82 });
  assert.deepEqual(f.feederTickers, ['ETF5IT', 'STXWDM']);
  assert.deepEqual(f.notTfsaEligible, []);
});

test('Deposit check: one holding grows by the whole deposit (ETF5IT adds Big Three, STX40 and CPI dilute it)', () => {
  const concentration = (id: string, bucket: 'TFSA' | 'ZAR') =>
    checkDepositImpact(INITIAL_HOLDINGS, 5_000, { bucket, holdingId: id }, DEMO_TFSA).concentration;

  const etf5it = concentration('h-etf5it', 'TFSA');
  assert.equal(etf5it.topThreeAfterPercent, 24.7); // (23.61% of R184,482 + 63.3% of R5,000) / R189,482
  assert.deepEqual(etf5it.alsoHeldElsewhere, ['NVDA', 'AAPL', 'MSFT']);

  const stx40 = concentration('h-stx40', 'TFSA');
  assert.deepEqual([stx40.topThreeAfterPercent, stx40.saAfterPercent], [23, 26.3]);
  assert.deepEqual(stx40.alsoHeldElsewhere, ['CPI']); // Capitec is also held directly in ZAR

  // A taxable deposit uses no TFSA room; CPI is an individual share a TFSA can't hold
  const cpi = checkDepositImpact(INITIAL_HOLDINGS, 5_000, { bucket: 'ZAR', holdingId: 'h-cpi' }, DEMO_TFSA, CGT_BRACKETS['18'].effectiveRate);
  assert.deepEqual([cpi.holdingTicker, cpi.tfsa.applies, cpi.tfsa.withinRoomZar, cpi.tfsa.annualUsedAfterZar], ['CPI', false, 0, 0]);
  assert.deepEqual([cpi.concentration.saBeforePercent, cpi.concentration.saAfterPercent], [24.3, 26.3]);
  assert.deepEqual(cpi.friction.notTfsaEligible, ['CPI']);
  assert.deepEqual(cpi.friction.dividendTaxZar, { TFSA: 0, ZAR: 18, USD: 13.5 }); // 1.8% of R5,000 = R90
  assert.deepEqual(cpi.friction.cgtPerThousandZar, { TFSA: 0, ZAR: 72, USD: 72 }); // 7.2% effective at the 18% bracket
});

test('Deposit check: flags the part of a TFSA deposit over the annual or lifetime limit, taxed at 40%', () => {
  const annual = checkDepositImpact(INITIAL_HOLDINGS, 50_000, { bucket: 'TFSA', holdingId: null }, { thisTaxYearZar: 10_000, lifetimeZar: 90_000 }).tfsa;
  assert.deepEqual(
    [annual.annualRoomZar, annual.withinRoomZar, annual.excessZar, annual.excessTaxZar, annual.limitHit, annual.annualUsedAfterZar],
    [36_000, 36_000, 14_000, 5_600, 'annual', 60_000]
  );

  const lifetime = checkDepositImpact(INITIAL_HOLDINGS, 30_000, { bucket: 'TFSA', holdingId: null }, { thisTaxYearZar: 0, lifetimeZar: 480_000 }).tfsa;
  assert.deepEqual([lifetime.lifetimeRoomZar, lifetime.withinRoomZar, lifetime.excessZar, lifetime.excessTaxZar, lifetime.limitHit], [20_000, 20_000, 10_000, 4_000, 'lifetime']);

  // This tax year's contributions set the room: R0 leaves all R46,000, R46,000 leaves none, R20,000 leaves R26,000
  const room = (thisTaxYearZar: number) =>
    checkDepositImpact(INITIAL_HOLDINGS, 30_000, { bucket: 'TFSA', holdingId: null }, { thisTaxYearZar, lifetimeZar: 100_000 }).tfsa;
  assert.deepEqual([room(0).annualRoomZar, room(0).withinRoomZar, room(0).excessZar], [46_000, 30_000, 0]);
  assert.deepEqual([room(20_000).annualRoomZar, room(20_000).withinRoomZar, room(20_000).excessZar], [26_000, 26_000, 4_000]);
  assert.deepEqual([room(46_000).annualRoomZar, room(46_000).withinRoomZar, room(46_000).excessZar, room(46_000).limitHit], [0, 0, 30_000, 'annual']);
  assert.equal(room(20_000).annualUsedAfterZar, 50_000); // the cap bar shows the R4,000 over the limit

  // Lifetime contributions include this tax year's, so a lower lifetime figure is lifted to match
  const lifted = checkDepositImpact(INITIAL_HOLDINGS, 1_000, { bucket: 'TFSA', holdingId: null }, { thisTaxYearZar: 20_000, lifetimeZar: 5_000 }).tfsa;
  assert.deepEqual([lifted.lifetimeUsedBeforeZar, lifted.annualRoomZar], [20_000, 26_000]);
});

test('Deposit check: R0 changes nothing; an empty account holds the deposit as cash; no Big Three falls back to the largest names', () => {
  const nothing = checkDepositImpact(INITIAL_HOLDINGS, 0, { bucket: 'TFSA', holdingId: null }, DEMO_TFSA);
  assert.ok(nothing.concentration.topCompanies.every((r) => r.beforePercent === r.afterPercent));
  assert.equal(nothing.concentration.saAfterPercent, nothing.concentration.saBeforePercent);
  assert.deepEqual(nothing.concentration.alsoHeldElsewhere, []);
  assert.equal(nothing.tfsa.excessZar, 0);

  const noUsd = INITIAL_HOLDINGS.filter((h) => h.bucket !== 'USD');
  const cash = checkDepositImpact(noUsd, 10_000, { bucket: 'USD', holdingId: null }, DEMO_TFSA);
  assert.equal(cash.asCash, true);
  assert.equal(cash.friction.yieldPercent, null);
  assert.ok(cash.concentration.offshoreAfterPercent > cash.concentration.offshoreBeforePercent); // dollar cash is offshore
  assert.ok(closeTo(cash.concentration.saAfterPercent + cash.concentration.offshoreAfterPercent, 100, 1e-3));

  const noBigThree = INITIAL_HOLDINGS.filter((h) => !['ETF5IT', 'STXWDM', 'SYG500', 'NVDA'].includes(h.ticker));
  const fallback = checkDepositImpact(noBigThree, 5_000, { bucket: 'ZAR', holdingId: null }, DEMO_TFSA).concentration;
  assert.equal(fallback.topCompaniesAreBigThree, false);
  assert.deepEqual(fallback.topCompanies.map((r) => r.ticker), ['CPI', 'SHP', 'MU']);
});

test('Typed numbers: decimal commas, thousands separators, symbols and clamping to the slider range', () => {
  assert.equal(parseTypedNumber('3833.33'), 3833.33);
  assert.equal(parseTypedNumber('3 833,33'), 3833.33);
  assert.equal(parseTypedNumber('R46,000'), 46_000);
  assert.equal(parseTypedNumber('3,833.33'), 3833.33);
  assert.equal(parseTypedNumber('21.5%'), 21.5);
  assert.equal(parseTypedNumber('42 yrs'), 42);
  assert.equal(parseTypedNumber('1,5'), 1.5);
  assert.equal(parseTypedNumber(''), null);
  assert.equal(parseTypedNumber('abc'), null);
  assert.equal(parseTypedNumber('4-5'), null);

  assert.equal(clampTypedNumber(3833.333, 0, TFSA_MONTHLY_LIMIT_ZAR, 2), 3833.33);
  assert.equal(clampTypedNumber(5_000, 0, TFSA_MONTHLY_LIMIT_ZAR, 2), TFSA_MONTHLY_LIMIT_ZAR);
  assert.equal(clampTypedNumber(42.6, 1, 50, 0), 43);
  assert.equal(clampTypedNumber(2, 4, 30, 1), 4);
  assert.equal(clampTypedNumber(21.55, 4, 30, 1), 21.6);
});

test('CGT shield: scans taxable gains and losses; gains fit in the R50k exclusion, losses wait for a bigger-gain year', () => {
  const shield = calculateCgtShield(INITIAL_HOLDINGS);

  assert.deepEqual(shield.gains.map((p) => p.ticker), ['NVDA', 'AMZN']);
  assert.equal(shield.unrealisedGainsZar, 831.68); // (26.96 + 25.02) x R16
  assert.deepEqual(shield.losses.map((p) => p.ticker), ['MU', 'HOOD', 'BE']);
  assert.equal(shield.harvestableLossesZar, 2_142.08); // (66.85 + 36.92 + 30.11) x R16
  assert.deepEqual(shield.tooSmallLosses.map((p) => p.ticker), ['NOK']); // -$1.34 is under R100
  assert.ok([...shield.gains, ...shield.losses].every((p) => p.bucket !== 'TFSA'));

  assert.equal(shield.exclusionUsedZar, 0);
  assert.equal(shield.exclusionRoomZar, 50_000); // 2026/27: R50,000 (R40,000 until 2025/26)
  assert.equal(shield.gainHarvestZar, 831.68);
  assert.equal(shield.gainHarvestCgtShieldedZar, 149.7); // 18% of the gains, before costs
  // Selling and buying back NVDA and AMZN trades R10,051.19, which costs ~0.60%
  assert.equal(shield.gainHarvestTradeValueZar, 10_051.19);
  assert.equal(shield.gainHarvestBrokerageZar, 60.31);
  assert.equal(shield.gainHarvestNetZar, 89.4);
  // With no realised gains above R50k, harvesting losses saves nothing this year
  assert.equal(shield.lossOffsetZar, 0);
  assert.equal(shield.totalCgtShieldZar, 89.4);
});

test('CGT shield: the tax bracket sets the effective rate, and brokerage is netted off', () => {
  // Each SARS marginal rate has its own option, at exactly 40% inclusion x that rate: 7.2% up to 18%
  assert.deepEqual(CGT_BRACKET_IDS, ['18', '26', '31', '36', '39', '41', '45']);
  assert.deepEqual(Object.values(CGT_BRACKETS).map((b) => b.effectiveRate), [0.072, 0.104, 0.124, 0.144, 0.156, 0.164, 0.18]);
  // 7.2% (40% of the lowest 18% bracket) is the floor; 18% (40% of 45%) the ceiling
  assert.equal(Math.min(...Object.values(CGT_BRACKETS).map((b) => b.effectiveRate)), 0.072);
  assert.equal(Math.max(...Object.values(CGT_BRACKETS).map((b) => b.effectiveRate)), 0.18);
  assert.equal(CGT_BRACKETS['45'].effectiveRate, CGT_MAX_EFFECTIVE_RATE);

  const net = (bracket: keyof typeof CGT_BRACKETS) =>
    calculateCgtShield(INITIAL_HOLDINGS, 0, CGT_BRACKETS[bracket].effectiveRate);
  // At 7.2% the R59.88 of tax shielded doesn't cover the R60.31 of brokerage, so that harvest counts for R0
  assert.deepEqual([net('18').gainHarvestCgtShieldedZar, net('18').gainHarvestNetZar, net('18').totalCgtShieldZar], [59.88, -0.43, 0]);
  assert.deepEqual([net('26').gainHarvestCgtShieldedZar, net('26').gainHarvestNetZar], [86.49, 26.19]); // 10.4%
  assert.deepEqual([net('36').gainHarvestCgtShieldedZar, net('36').gainHarvestNetZar], [119.76, 59.45]); // 14.4%
  assert.deepEqual([net('45').gainHarvestCgtShieldedZar, net('45').gainHarvestNetZar], [149.7, 89.4]); // 18%

  // A bracket saved before the seven rates (four bands) opens on its band's lowest rate
  assert.deepEqual(['starter', 'mid', 'upper', 'top', '41', 'nonsense'].map(cgtBracketFromSaved), ['18', '31', '39', '45', '41', '18']);
  assert.ok(isSavedCgtBracket('mid') && isSavedCgtBracket('26') && !isSavedCgtBracket('50') && !isSavedCgtBracket(18));

  // When the trade costs more than the tax it shields, the harvest counts for nothing
  const tiny = calculateCgtShield(INITIAL_HOLDINGS, 0, 0.05);
  assert.ok(tiny.gainHarvestNetZar < 0);
  assert.equal(tiny.totalCgtShieldZar, 0);
});

test('CGT shield: harvested losses save 18% only on realised gains above the R50k exclusion', () => {
  const over = calculateCgtShield(INITIAL_HOLDINGS, 55_000);
  assert.equal(over.exclusionRoomZar, 0);
  assert.equal(over.gainHarvestZar, 0);
  assert.equal(over.realisedAboveExclusionZar, 5_000);
  assert.equal(over.lossOffsetZar, 2_142.08);
  assert.equal(over.lossHarvestCgtSavedZar, 385.57);
  assert.equal(over.lossHarvestBrokerageZar, 110.62); // 0.60% of the R18,436.17 of MU, HOOD and BE sold
  assert.equal(over.lossHarvestNetZar, 274.96);
  assert.equal(over.totalCgtShieldZar, 274.96);

  // Only the part of the losers needed is sold, so brokerage scales with the R1,000 offset
  const justOver = calculateCgtShield(INITIAL_HOLDINGS, 51_000);
  assert.equal(justOver.lossOffsetZar, 1_000);
  assert.equal(justOver.lossHarvestCgtSavedZar, 180);
  assert.equal(justOver.lossHarvestBrokerageZar, 51.64);
  assert.equal(justOver.lossHarvestNetZar, 128.36);
});

test('SARS tax year ends on the last day of February, leap years included', () => {
  const end = taxYearEnd(new Date(2026, 9, 26));
  assert.deepEqual([end.getFullYear(), end.getMonth(), end.getDate()], [2027, 1, 28]);
  assert.equal(daysToTaxYearEnd(new Date(2026, 9, 26)), 125);
  assert.equal(taxYearEnd(new Date(2028, 0, 10)).getDate(), 29);
  assert.equal(taxYearEnd(new Date(2027, 2, 1)).getFullYear(), 2028);
  assert.equal(daysToTaxYearEnd(new Date(2027, 1, 28)), 0);
});

test('Annual leakage and the "Does Pro pay for itself?" recommendation come from the holdings', () => {
  const leakage = calculateAnnualLeakage(INITIAL_HOLDINGS);
  // Only ETF5IT and STXWDM (0.35%) sit above the 0.20% JSE feeder benchmark: strictly 0.15% of each one's value
  assert.deepEqual(
    leakage.etfFeeLines.map((l) => [l.ticker, l.excessPercent, l.valueZar, l.dragZar, l.sectorEtf]),
    [['ETF5IT', 0.15, 45_650.3, 68.48, true], ['STXWDM', 0.15, 35_505.78, 53.26, false]]
  );
  assert.equal(leakage.etfFeeDragZar, 121.73); // custody is no longer hidden inside the ETF fee figure
  assert.equal(leakage.usdCustodyZar, 140);
  // 20% dividends tax on the ZAR account's estimated dividends: the same figure the Dividend Calendar shows
  const zarWithholding = estimateDividendCalendar(INITIAL_HOLDINGS).rows.filter((r) => r.bucket === 'ZAR').reduce((sum, r) => sum + r.withholdingZar, 0);
  assert.equal(leakage.dividendTaxZar, Number(zarWithholding.toFixed(2)));
  assert.equal(leakage.dividendTaxZar, 157.48);
  // Illustrative CGT (1/30 of R48,905.84 realised a year at 18%) stays out of the total
  assert.equal(leakage.illustrativeCgtZar, 293.44);
  assert.equal(leakage.totalZar, 419.21); // 121.73 + 140 + 157.48
  assert.equal(leakage.weightedEtfTerPercent, 0.27); // SYG500 is 0.15%

  // R184,482: Plus (R708/yr) costs more than the R419/yr it finds, so Free is the honest pick
  const demo = recommendSubscriptionTier(leakage.totalZar, calculateCgtShield(INITIAL_HOLDINGS).totalCgtShieldZar);
  assert.equal(demo.recommended, 'free');
  assert.deepEqual(demo.tiers.map((t) => t.netAnnualZar), [0, -288.79, -1_639.39]);

  assert.equal(recommendSubscriptionTier(300, 0).recommended, 'free');
  assert.equal(recommendSubscriptionTier(3_000, 2_000).recommended, 'pro');
  assert.equal(recommendSubscriptionTier(calculateAnnualLeakage([]).totalZar, 0).recommended, 'free');
});

test('Stress tester: a weaker Rand lifts only the offshore look-through, cushioning a crash', () => {
  const today = stressTestPortfolio(INITIAL_HOLDINGS, 16, 'none');
  assert.equal(today.changeZar, 0);
  assert.equal(today.offshorePercent, 75.7);

  // R16 -> R24 makes the dollar 50% dearer: R139,740.30 of offshore companies gain half again
  const blowout = stressTestPortfolio(INITIAL_HOLDINGS, 24, 'none');
  assert.equal(blowout.dollarMovePercent, 50);
  assert.equal(blowout.changeZar, 69_870.15);
  assert.equal(blowout.changePercent, 37.9);
  assert.equal(stressTestPortfolio(INITIAL_HOLDINGS, 14, 'none').changePercent, -9.5);

  const crash = stressTestPortfolio(INITIAL_HOLDINGS, 16, 'crash');
  assert.equal(crash.changePercent, -40);
  assert.equal(crash.changeZar, -73_792.9);

  const crashAndBlowout = stressTestPortfolio(INITIAL_HOLDINGS, 24, 'crash');
  assert.equal(crashAndBlowout.marketOnlyChangeZar, -73_792.9);
  assert.equal(crashAndBlowout.cushionZar, 41_922.09);
  assert.equal(crashAndBlowout.changePercent, -17.3);
  const bucketTotal = Object.values(crashAndBlowout.byBucket).reduce((sum, b) => sum + b.afterZar, 0);
  assert.ok(closeTo(bucketTotal, crashAndBlowout.afterZar, 1e-9));
});

test('Stress tester: a tech drawdown hits tech look-through harder than everything else', () => {
  const bear = stressTestPortfolio(INITIAL_HOLDINGS, 16, 'techBear');
  const change = (ticker: string) => bear.holdings.find((h) => h.ticker === ticker)!.changeZar;
  assert.ok(closeTo(change('ETF5IT'), -45_650.3 * 0.20, 1e-6)); // all tech
  assert.ok(closeTo(change('SHP'), -9_781.17 * 0.10, 1e-5)); // consumer staples, to the cent
  assert.equal(bear.changeZar, -27_184.66);
  assert.equal(bear.holdings[0].ticker, 'ETF5IT'); // biggest Rand loss first
});

test('Stress tester opens on a live scenario: -20% tech at R18.50/$, cushioned by the weaker Rand', () => {
  const { usdZarRate, scenario } = DEFAULT_STRESS_SCENARIO;
  assert.deepEqual([usdZarRate, scenario], [18.5, 'techBear']);
  const live = stressTestPortfolio(INITIAL_HOLDINGS, usdZarRate, scenario);
  assert.equal(live.marketOnlyChangeZar, -27_184.66);
  assert.equal(live.cushionZar, 18_336.63);
  assert.equal(live.changeZar, -8_848.03);
  assert.equal(live.changePercent, -4.8);
});

test('Dividend calendar: 0% tax in the TFSA, 20% SARS DWT in ZAR and 15% US withholding in USD', () => {
  const calendar = estimateDividendCalendar(INITIAL_HOLDINGS, new Date(2026, 9, 26));
  const row = (ticker: string) => calendar.rows.find((r) => r.ticker === ticker)!;

  assert.equal(row('STX40').grossAnnualZar, 608.67); // R20,289.02 x 3.0%
  assert.equal(row('STX40').withholdingZar, 0);
  assert.equal(row('CPI').withholdingRate, 0.2);
  assert.equal(row('CPI').netAnnualZar, 211.27);
  assert.equal(row('NOK').withholdingRate, 0.15);
  assert.equal(row('AMZN').grossAnnualZar, 0);
  assert.ok(row('STXWDM').usWithholdingInFund && row('SYG500').usWithholdingInFund);

  assert.equal(calendar.grossAnnualZar, 2_318.95);
  assert.equal(calendar.withholdingZar, 187.11);
  assert.equal(calendar.netAnnualZar, 2_131.85);
  // The 20% DWT saving only covers SA dividends (STX40's R608.67); feeders lose 15% US tax in the fund regardless
  assert.deepEqual(calendar.rows.filter((r) => r.domesticDividends).map((r) => r.ticker), ['STX40', 'CPI', 'SHP']);
  assert.equal(calendar.tfsaDwtAvoidedZar, 121.73);
  assert.equal(calendar.zarDomesticDwtZar, 103.68); // CPI and SHP, which can't be held in a TFSA
  assert.deepEqual(calendar.noDataTickers, []);

  // Twelve months from October 2026, each pay month once, so the months add up to the year
  assert.equal(calendar.months.length, 12);
  assert.deepEqual([calendar.months[0].year, calendar.months[0].month], [2026, 10]);
  assert.deepEqual(calendar.months[0].payments.map((p) => p.ticker), ['STX40', 'SHP', 'MU']);
  const monthsTotal = calendar.months.reduce((sum, m) => sum + m.netZar, 0);
  assert.ok(closeTo(monthsTotal, calendar.netAnnualZar, 1e-4));
});

test('Annual billing takes 20% off: Plus R566/yr (R47.20/mo, save R142), Pro R1,718/yr (R143.20/mo, save R430)', () => {
  assert.deepEqual(subscriptionPricing('plus', 'monthly'), { monthlyPriceZar: 59, effectiveMonthlyZar: 59, annualCostZar: 708, annualSavingZar: 0 });
  assert.deepEqual(subscriptionPricing('plus', 'annual'), { monthlyPriceZar: 59, effectiveMonthlyZar: 47.2, annualCostZar: 566.4, annualSavingZar: 141.6 });
  assert.deepEqual(subscriptionPricing('pro', 'monthly'), { monthlyPriceZar: 179, effectiveMonthlyZar: 179, annualCostZar: 2148, annualSavingZar: 0 });
  assert.deepEqual(subscriptionPricing('pro', 'annual'), { monthlyPriceZar: 179, effectiveMonthlyZar: 143.2, annualCostZar: 1718.4, annualSavingZar: 429.6 });
  assert.deepEqual(subscriptionPricing('free', 'annual'), { monthlyPriceZar: 0, effectiveMonthlyZar: 0, annualCostZar: 0, annualSavingZar: 0 });

  // The comparison's Costs and Net columns follow the billing period
  const annual = recommendSubscriptionTier(880.13, 149.7, 'annual');
  assert.deepEqual(annual.tiers.map((t) => t.annualCostZar), [0, 566.4, 1718.4]);
  assert.deepEqual(annual.tiers.map((t) => t.netAnnualZar), [0, 313.73, -688.57]);
  assert.equal(annual.recommended, 'plus');
  assert.deepEqual(recommendSubscriptionTier(880.13, 149.7, 'monthly').tiers.map((t) => t.netAnnualZar), [0, 172.13, -1118.17]);
});

test('Rand / dollar views convert at R16.00/$ instead of just swapping the symbol', () => {
  assert.equal(convertCurrency(594.55, 'USD', 'ZAR'), 9512.8);
  assert.equal(convertCurrency(16, 'ZAR', 'USD'), 1);
  assert.equal(convertCurrency(123.45, 'ZAR', 'ZAR'), 123.45);

  const holding = (ticker: string) => INITIAL_HOLDINGS.find((h) => h.ticker === ticker)!;
  assert.equal(holdingValueIn(holding('STX40'), 'ZAR'), 20289.02);
  assert.equal(holdingValueIn(holding('STX40'), 'USD'), 1268.06); // R20,289.02 / 16
  assert.equal(holdingValueIn(holding('MU'), 'USD'), 594.55); // the statement's own dollar value
  assert.ok(INITIAL_HOLDINGS.every((h) => holdingValueIn(h, 'USD') !== holdingValueIn(h, 'ZAR')));
});

test('CGT shield: a realised loss from a statement lets that much more gain through tax-free', () => {
  // -$83 realised on the USD statement = -R1,328 at R16.00
  const shield = calculateCgtShield(INITIAL_HOLDINGS, -1_328);
  assert.equal(shield.realisedGainsZar, -1_328);
  assert.equal(shield.exclusionUsedZar, 0);
  assert.equal(shield.realisedLossOffsetZar, 1_328);
  assert.equal(shield.exclusionRoomZar, 51_328); // R50,000 + the R1,328 loss
  assert.equal(shield.lossOffsetZar, 0); // no realised gains above the exclusion to offset
});

test('Statement realised gains: taxable accounts in this tax year only, converted to Rands', () => {
  const info = (currency: 'USD' | 'ZAR', realisedTaxYear: number | null, taxYearEnd: string | null) => ({
    fileName: null,
    statementDate: '2026-10-31',
    syncedAt: '2026-11-18T08:00:00.000Z',
    currency,
    holdingsCount: 1,
    equitiesTotal: 100,
    cash: 0,
    netInvested: null,
    sinceInceptionPercent: null,
    realisedTaxYear,
    taxYearEnd,
    netDividends: null,
  });
  const today = new Date(2026, 10, 18);
  const result = statementRealisedGains(
    {
      USD: info('USD', -83, '2027-02-28'),
      ZAR: info('ZAR', 500, '2026-02-28'), // last tax year: no longer counts
      TFSA: info('ZAR', 9_999, '2027-02-28'), // never taxed
    },
    today
  );
  assert.deepEqual(result, { totalZar: -1_328, sources: [{ bucket: 'USD', amount: -83, currency: 'USD', amountZar: -1_328 }] });
  assert.deepEqual(statementRealisedGains({}, today), { totalZar: 0, sources: [] });
});

test('JSE ETF registry: geography follows what an ETF tracks, never the account; saved TECIS holdings are repaired', () => {
  // ETF5IT in the TFSA and in ZAR plus direct US shares is 100% offshore, and Nvidia shows up in all three wallets
  const etf5it = jseEtfByTicker('ETF5IT')!;
  const asSaved = (id: string, bucket: 'TFSA' | 'ZAR', valueZar: number) => ({
    id, ticker: 'TECIS', name: 'Tech Index STANLIB', bucket, valueZar, isEtf: true,
    underlying: [{ ticker: 'TECIS', name: 'Tech Index STANLIB', percentage: 100, country: 'ZA' as const, sector: 'Unclassified' }],
  });
  const nvda = INITIAL_HOLDINGS.find((h) => h.ticker === 'NVDA')!;
  const saved = [asSaved('a', 'TFSA', 100_000), asSaved('b', 'ZAR', 25_000), nvda];
  assert.equal(calculateLookThrough(saved).geographicSplit.localPercent, 96.2); // the old, bucket-based mistake: R125,000 of R129,963

  const repaired = repairSavedHoldings(saved);
  assert.deepEqual(repaired.slice(0, 2).map((h) => [h.ticker, h.name, h.ter, h.valueZar]), [
    ['ETF5IT', etf5it.name, 0.35, 100_000],
    ['ETF5IT', etf5it.name, 0.35, 25_000],
  ]);
  assert.equal(repaired[2], nvda);
  assert.equal(repairSavedHoldings(repaired), repaired); // nothing left to fix: same array back
  assert.equal(repairSavedHoldings(INITIAL_HOLDINGS), INITIAL_HOLDINGS);

  const look = calculateLookThrough(repaired);
  assert.deepEqual([look.geographicSplit.offshorePercent, look.geographicSplit.localPercent], [100, 0]);
  const nvdaOverlap = look.topOverlaps.find((o) => o.ticker === 'NVDA')!;
  assert.equal(nvdaOverlap.bucketsCount, 3);
  assert.deepEqual(nvdaOverlap.occurrences.map((o) => [o.holdingTicker, o.bucket, o.percentOfHolding]), [
    ['ETF5IT', 'TFSA', 21], ['ETF5IT', 'ZAR', 21], ['NVDA', 'USD', 100],
  ]);

  // Whole-portfolio TER: 80% in a 0.35% ETF and 20% in direct shares is 0.28%
  assert.equal(portfolioWeightedTerPercent([{ ...repaired[0], valueZar: 80 }, { ...nvda, valueZar: 20 }]), 0.28);
  assert.equal(portfolioWeightedTerPercent([]), 0);
  assert.equal(etfRegionLabel(etf5it.region), '100% Offshore (US)');
  assert.equal(findJseEtf('Tech Index STANLIB')?.ticker, 'ETF5IT');
  assert.ok(JSE_ETF_REGISTRY.every((e) => Math.abs(e.underlying.reduce((sum, u) => sum + u.percentage, 0) - 100) < 1e-9), 'every look-through sums to 100%');
});

test('Profile % card: percentages only, from the look-through, never a Rand amount', () => {
  const lookThrough = calculateLookThrough(INITIAL_HOLDINGS);
  const card = shareableAllocation(INITIAL_HOLDINGS, lookThrough);
  assert.equal(card.offshorePercent, lookThrough.geographicSplit.offshorePercent);
  assert.ok(Math.abs(card.offshorePercent + card.saPercent - 100) < 0.11);
  assert.equal(card.topCompanies.length, 5);
  assert.ok(card.topCompanies.every((c) => !c.ticker.startsWith('OTHER_')), 'Index baskets are not companies');
  assert.deepEqual(card.topCompanies.map((c) => c.ticker), lookThrough.mergedCompanies.filter((c) => !c.ticker.startsWith('OTHER_')).slice(0, 5).map((c) => c.ticker));
  assert.equal(card.avgTerPercent, portfolioWeightedTerPercent(INITIAL_HOLDINGS));

  const text = allocationSummaryText(card, '@heinz', 'https://equilens.example');
  assert.match(text, /@heinz/);
  assert.match(text, new RegExp(`${card.offshorePercent}% offshore`));
  assert.match(text, /^1\. \S+ \(.+\) \d+(\.\d)?%$/m);
  assert.doesNotMatch(text, /R\s?\d|\$\s?\d/, 'No Rand or dollar amounts');
});

test('Simulator: returns above 15% p.a. get a gentle realism note, never a block', () => {
  assert.equal(highReturnHint(10), null);
  assert.equal(highReturnHint(15), null);
  assert.equal(highReturnHint(15.5), 'High return assumption — long-term global equity averages are typically 8%–12% p.a. nominal.');
  assert.ok(highReturnHint(30));
});

test('Fee drag is strictly (TER − 0.20%) x ETF market value; an ETF in two accounts is one line', () => {
  const etf5it = repairSavedHoldings(INITIAL_HOLDINGS).find((h) => h.ticker === 'ETF5IT')!;
  // The example from the audit: 0.15% of R150,965 is R226/yr, not R366 (R140 of that was USD custody)
  const one = calculateAnnualLeakage([{ ...etf5it, valueZar: 150_965 }]);
  assert.deepEqual([one.etfFeeDragZar, one.etfFeeLines[0].dragZar, one.usdCustodyZar, one.totalZar], [226.45, 226.45, 0, 226.45]);
  // Split over the TFSA and the ZAR account: still one ETF5IT line, with both values
  const split = calculateAnnualLeakage([
    { ...etf5it, id: 'a', bucket: 'TFSA', valueZar: 100_000 },
    { ...etf5it, id: 'b', bucket: 'ZAR', valueZar: 50_965 },
  ]);
  assert.deepEqual(split.etfFeeLines.map((l) => [l.ticker, l.valueZar, l.dragZar]), [['ETF5IT', 150_965, 226.45]]);
  assert.ok(isSectorEtf(etf5it), 'ETF5IT is a sector ETF: no cheaper JSE fund tracks US tech alone');
});

test('Ticker lists name each ticker once, and the verb agrees', () => {
  assert.equal(joinNames(['ETF5IT', 'ETF5IT']), 'ETF5IT');
  assert.equal(joinNames(['ETF5IT', 'STXWDM', 'ETF5IT']), 'ETF5IT and STXWDM');
  assert.equal(joinNames(['A', 'B', 'C']), 'A, B and C');
  assert.equal(joinNames([]), '');
  assert.equal(`${joinNames(['ETF5IT', 'ETF5IT'])} ${agreeWith(['ETF5IT', 'ETF5IT'], 'holds', 'hold')} US shares`, 'ETF5IT holds US shares');
  assert.equal(agreeWith(['ETF5IT', 'STXWDM'], 'charges', 'charge'), 'charge');
});

test('Statement dates: real dates per account, and a nudge after 35 days', () => {
  const info = (statementDate: string | null) => ({
    fileName: null, statementDate, syncedAt: '2026-11-01T00:00:00Z', currency: 'ZAR' as const, holdingsCount: 1,
    equitiesTotal: 1, cash: null, netInvested: null, sinceInceptionPercent: null, realisedTaxYear: null, taxYearEnd: null, netDividends: null,
  });
  const today = new Date(2026, 10, 20); // 20 Nov 2026
  const fresh = statementFreshness({ TFSA: info('2026-09-30'), USD: info('2026-10-31'), ZAR: info(null) }, today);
  assert.deepEqual(fresh.map((f) => [f.bucket, f.label, f.ageDays, f.stale]), [
    ['TFSA', 'Statement: 30 Sep 2026', 51, true],
    ['USD', 'Statement: 31 Oct 2026', 20, false],
  ]);
  assert.equal(fresh[0].staleLabel, 'Sep 2026 statement · Newer month may be ready');
  assert.equal(formatStatementDate('2026-03-01'), '1 Mar 2026');
});

test('TFSA contributed this tax year comes from a current-tax-year statement, else stays the user\'s (default R0)', () => {
  const base = {
    fileName: null, statementDate: '2026-10-31', syncedAt: 'x', currency: 'ZAR' as const, holdingsCount: 1, equitiesTotal: 1,
    cash: null, netInvested: null, sinceInceptionPercent: null, realisedTaxYear: null, netDividends: null,
  };
  const today = new Date(2026, 10, 20);
  assert.equal(tfsaContributedThisTaxYear({ ...base, taxYearEnd: '2027-02-28', contributionsTaxYear: 2_576 }, today), 2_576);
  assert.equal(tfsaContributedThisTaxYear({ ...base, taxYearEnd: '2027-02-28', contributionsTaxYear: 60_000 }, today), 46_000);
  assert.equal(tfsaContributedThisTaxYear({ ...base, taxYearEnd: '2026-02-28', contributionsTaxYear: 30_000 }, today), null);
  assert.equal(tfsaContributedThisTaxYear({ ...base, taxYearEnd: '2027-02-28', contributionsTaxYear: null }, today), null);
  assert.equal(tfsaContributedThisTaxYear({ ...base, taxYearEnd: '2027-02-28' }, today), null); // saved before this field existed
  assert.equal(tfsaContributedThisTaxYear(undefined, today), null);
});

test('Dividend Calendar: no dust rows, and payouts under R10 keep their cents', () => {
  const calendar = estimateDividendCalendar(INITIAL_HOLDINGS, new Date(2026, 10, 1));
  const rows = upcomingPayouts(calendar, 3);
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.netZar >= MIN_PAYOUT_ROW_ZAR), 'Never "R0 (R0 before tax)"');
  const all = calendar.months.slice(0, 3).flatMap((m) => m.payments);
  assert.ok(all.some((p) => p.netZar < MIN_PAYOUT_ROW_ZAR), 'The demo has dust (NVDA) that the list drops');
  assert.equal(formatPayout(0.4), formatZar(0.4)); // cents only below R1
  assert.equal(formatPayout(9.44), formatWholeZar(9.44)); // "R9" beside "R265", never "R9,44"
  assert.equal(formatPayout(25.4), formatWholeZar(25.4));
  assert.equal(formatPayout(1.2, true), formatZar(1.2, true));
});

test('Monthly snapshots: one per statement month, oldest first', () => {
  const cash = { TFSA: 0, ZAR: 1_000, USD: 0 };
  const sep = snapshotFromPortfolio(INITIAL_HOLDINGS, cash, '2026-09-30')!;
  assert.equal(sep.month, '2026-09');
  assert.equal(sep.totalZar, Number((INITIAL_HOLDINGS.reduce((s, h) => s + h.valueZar, 0) + 1_000).toFixed(2)));
  assert.equal(sep.offshorePct, 75.7);
  assert.equal(snapshotFromPortfolio(INITIAL_HOLDINGS, cash, 'not a date'), null);
  const oct = { ...sep, month: '2026-10', totalZar: 190_000 };
  const octAgain = { ...oct, totalZar: 191_000 };
  const list = upsertSnapshot(upsertSnapshot(upsertSnapshot([], oct), sep), octAgain);
  assert.deepEqual(list.map((x) => [x.month, x.totalZar]), [['2026-09', sep.totalZar], ['2026-10', 191_000]]);
  assert.equal(nextStatementMonthName([sep]), 'October');
  assert.equal(nextStatementMonthName([{ ...sep, month: '2026-12' }]), 'January');
});

test('Live USD/ZAR: provider replies are checked, and the FX move is offshore value x (live / statement rate − 1)', () => {
  assert.deepEqual(parseFrankfurter({ amount: 1, base: 'USD', date: '2026-11-19', rates: { ZAR: 17.2806 } }), { rate: 17.2806, asOf: '2026-11-19' });
  assert.equal(parseFrankfurter({ rates: { ZAR: 'x' } }), null);
  assert.equal(parseFrankfurter(null), null);
  assert.deepEqual(parseErApi({ result: 'success', time_last_update_unix: 1795132952, rates: { ZAR: 17.41 } }), { rate: 17.41, asOf: '2026-11-20' });
  assert.equal(parseErApi({ result: 'error' }), null);
  assert.ok(isPlausibleUsdZar(17.3) && !isPlausibleUsdZar(0) && !isPlausibleUsdZar(1_700));
  // R100,000 offshore, Rand from R16.69 to R17.28: about +R3,535 from the exchange rate alone
  assert.equal(fxImpactZar(100_000, 16.69, 17.28), 3_535.05);
  assert.equal(fxImpactZar(100_000, 0, 17.28), 0);
});

test('Partner tools only show on facts, as neutral alphabetical lists', () => {
  // The demo: TFSA holdings, 18% bracket, 18.5% in USD: only the offshore FX comparison
  assert.deepEqual(partnerGroupsFor(INITIAL_HOLDINGS, '18').map((g) => g.id), ['offshore-fx']);
  assert.deepEqual(partnerGroupsFor(INITIAL_HOLDINGS, '31').map((g) => g.id), ['tax-deductions', 'offshore-fx']);
  const noTfsa = INITIAL_HOLDINGS.filter((h) => h.bucket !== 'TFSA' && h.bucket !== 'USD');
  assert.deepEqual(partnerGroupsFor(noTfsa, '18').map((g) => g.id), ['tfsa-platforms']);
  assert.deepEqual(partnerGroupsFor([], '45'), []);
  for (const group of partnerGroupsFor(INITIAL_HOLDINGS, '45')) {
    const names = group.links.map((l) => l.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), `${group.id} is alphabetical`);
  }
});

test('Audit report: figures from the holdings, and the advisor line only in Advisor Mode', () => {
  const report = buildAuditReport({
    holdings: INITIAL_HOLDINGS,
    cashZar: { TFSA: 0, ZAR: 1_000, USD: 0 },
    syncInfo: {},
    tfsaThisTaxYearZar: 20_000,
    cgtBracket: '18',
    realisedGainsZar: 0,
    today: new Date(2026, 10, 20),
  });
  assert.equal(report.holdingsTotalZar, Number(INITIAL_HOLDINGS.reduce((s, h) => s + h.valueZar, 0).toFixed(2)));
  assert.equal(report.totalZar, Number((report.holdingsTotalZar + 1_000).toFixed(2)));
  assert.equal(report.topCompanies.length, 10);
  assert.ok(report.topCompanies.every((c) => !c.ticker.startsWith('OTHER_')));
  assert.deepEqual([report.sars.taxYearEnd, report.sars.daysLeft, report.sars.tfsaRoomZar], ['2027-02-28', 100, 26_000]);
  assert.equal(report.fees.totalLeakageZar, calculateAnnualLeakage(INITIAL_HOLDINGS, 0.072).totalZar);

  assert.equal(advisorByline(DEFAULT_ADVISOR), null);
  assert.equal(advisorByline({ enabled: false, firmName: 'Karoo Wealth', advisorName: 'Thandi', fspNumber: '12345' }), null);
  assert.equal(advisorByline({ enabled: true, firmName: 'Karoo Wealth', advisorName: 'Thandi', fspNumber: '12345' }), 'Prepared by Karoo Wealth · Thandi (FSP 12345)');
  assert.equal(advisorByline({ enabled: true, firmName: 'Karoo Wealth', advisorName: '', fspNumber: '12a' }), 'Prepared by Karoo Wealth');
});
