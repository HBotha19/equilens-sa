import test from 'node:test';
import assert from 'node:assert/strict';
import { scrubPii } from './pdfParser';
import {
  TFSA_ESTIMATE_NOTE,
  carriedForwardLoss,
  certificateCodes,
  certificateTaxYear,
  certificateYears,
  detectCertTypes,
  estimateTfsaLifetime,
  extractRowCells,
  isTaxCertificate,
  parseTaxCertificate,
  sourceCodeSummary,
  upsertCertificate,
  verifiedTfsaLifetime,
  TaxCertificate,
} from './taxCertificateParser';
import {
  TFSA_2024_25_IT3S,
  TFSA_2025_26_IT3S,
  TFSA_2025_26_REAL,
  TFSA_2026_27_IT3S,
  USD_2025_26,
  USD_2025_26_COLUMNS,
  ZAR_2025_26_DISPOSALS,
  ZAR_2025_26_INCOME,
  ZAR_2025_26_REAL,
} from './sampleCertificates';
import { cgtExclusionFor, previousTaxYear, taxYearOf, tfsaAnnualLimitFor } from './sarsTaxConfig';

// Every certificate goes through the same scrubber as statements before it is read
const read = (text: string): TaxCertificate => {
  const scrubbed = scrubPii(text).text;
  const cert = parseTaxCertificate(scrubbed);
  assert.ok(cert, 'parsed');
  return cert!;
};

test('Tax certificates: personal details are scrubbed before reading, source codes survive', () => {
  const scrubbed = scrubPii(ZAR_2025_26_INCOME).text;
  for (const secret of ['Sipho', '9001015009087', '0123456789', '4812395', 'Jacaranda', 'Rosebank', '2196']) {
    assert.ok(!scrubbed.includes(secret), `${secret} removed`);
  }
  assert.ok(scrubbed.includes('4201') && scrubbed.includes('4238') && scrubbed.includes('18.48'));
});

test('Auto-detection: an IT3 certificate is never read as a monthly statement', () => {
  assert.deepEqual(detectCertTypes(ZAR_2025_26_INCOME), ['IT3B', 'IT3C']);
  assert.deepEqual(detectCertTypes(ZAR_2025_26_DISPOSALS), ['IT3C']);
  assert.deepEqual(detectCertTypes(TFSA_2025_26_IT3S), ['IT3S']);
  assert.deepEqual(detectCertTypes('Report 2026_02_IT3S'), ['IT3S']);
  assert.deepEqual(detectCertTypes('Income summary\nSARS source code 4201\nInterest 10.00'), ['IT3B']);
  const monthly = [
    'EasyEquities USD',
    'Monthly Statement',
    'Statement Period: 01 Oct 2026 - 31 Oct 2026',
    'Period Movement Summary (Last 12 Months)',
    'Instrument Exposure at 31 Oct 2026',
    'Nvidia Corp 0.5000 104.00 0.5105 103.46 0.0000 0.00 0.00 1.0105 207.46 205.30 180.45 182.34 9.3%',
  ].join('\n');
  assert.deepEqual(detectCertTypes(monthly), []);
  assert.equal(isTaxCertificate(monthly), false);
  assert.equal(parseTaxCertificate(monthly), null);
});

test('Tax year from the period line, the year of assessment or the IT3(s) file stamp', () => {
  assert.equal(certificateTaxYear('For the period 01 March 2025 to 28 February 2026'), '2025/26');
  assert.equal(certificateTaxYear('01 March 2026 to 28 February 2027'), '2026/27');
  assert.equal(certificateTaxYear('Year of assessment: 2026'), '2025/26');
  assert.equal(certificateTaxYear('2026_02_IT3S'), '2025/26');
  assert.equal(certificateTaxYear('No dates here'), null);
  assert.equal(taxYearOf(new Date(2026, 10, 25)), '2026/27');
  assert.equal(taxYearOf(new Date(2027, 1, 28)), '2026/27');
  assert.equal(previousTaxYear('2026/27'), '2025/26');
});

test('2025/26 ZAR IT3(b)/(c): empty Portfolio total, REIT 4238, local interest 4201 of R18.48, 4214 and -R4.91 expenses', () => {
  const cert = read(ZAR_2025_26_INCOME);
  assert.deepEqual([cert.id, cert.taxYear, cert.bucket, cert.currency], ['2025/26:ZAR', '2025/26', 'ZAR', 'ZAR']);
  assert.deepEqual(cert.certTypes, ['IT3B', 'IT3C']);
  // "Portfolio total - - - - - -": no disposals, so nothing for 4250 or 4251
  assert.deepEqual(cert.it3c, { rows: [], proceeds: 0, baseCost: 0, profitLoss: 0 });
  assert.deepEqual(cert.dividends, {
    local: { gross: 52.1, withholding: 10.42, net: 41.68 },
    foreign: { gross: 0, withholding: 0, net: 0 },
    reit: { gross: 12.4, withholding: 0, net: 12.4 },
  });
  // The "SARS source code 4201 / 4218" legend and the page footer are never read as amounts
  assert.deepEqual(cert.interest, { local: 18.48, foreign: 0 });
  assert.equal(cert.otherIncome, 3.2);
  assert.equal(cert.portfolioExpenses, -4.91);
  assert.equal(cert.it3s, null);

  const summary = sourceCodeSummary([cert], '2025/26');
  assert.equal(summary.localInterest4201, 18.48);
  assert.equal(summary.foreignInterest4218, 0);
  assert.deepEqual(summary.reit4238, { gross: 12.4, withholding: 0, net: 12.4 });
  assert.equal(summary.otherIncome4214, 3.2);
  assert.equal(summary.portfolioExpenses, -4.91);
  assert.deepEqual(summary.localCapital, { proceeds: 0, baseCost: 0, profitLoss: 0 });
  assert.equal(summary.exclusion, 40_000); // a closed 2025/26 certificate is checked against that year's R40,000
  assert.equal(summary.assessedLossCarriedForward, 0);
});

test('A populated IT3(c): rows, the Portfolio total, and a net loss carried into the 2026/27 CGT Shield', () => {
  const cert = read(ZAR_2025_26_DISPOSALS);
  assert.deepEqual(cert.certTypes, ['IT3C']);
  assert.equal(cert.it3c!.rows.length, 2);
  assert.deepEqual(cert.it3c!.rows[1], {
    name: 'Capitec Bank Holdings',
    openingQty: 20, openingCost: 80_000, purchasesQty: 0, purchasesCost: 0,
    salesQty: 20, salesCost: 80_000, proceeds: 6_000, profitLoss: -74_000, closingQty: 0, closingCost: 0,
  });
  assert.deepEqual([cert.it3c!.proceeds, cert.it3c!.baseCost, cert.it3c!.profitLoss], [23_600, 85_600, -62_000]);

  // R62,000 net loss, shrunk by 2025/26's R40,000 exclusion: R22,000 carries into 2026/27
  const summary = sourceCodeSummary([cert], '2025/26');
  assert.equal(summary.netCapitalGain, -62_000);
  assert.equal(summary.taxableCapitalGain, 0);
  assert.equal(summary.assessedLossCarriedForward, 22_000);
  assert.equal(carriedForwardLoss([cert], '2026/27'), 22_000);
  assert.equal(carriedForwardLoss([cert], '2027/28'), 0, 'only the year straight before carries in automatically');

  // With the USD account's -$5 (R80 at R16.00) it is foreign capital, counted in the same net figure
  const usd = read(USD_2025_26);
  const both = sourceCodeSummary([cert, usd], '2025/26');
  assert.deepEqual(both.foreignCapital, { proceeds: 720, baseCost: 800, profitLoss: -80 });
  assert.equal(both.assessedLossCarriedForward, 22_080);
  // A USD account's interest is foreign (4218), and its dividends are foreign dividends
  assert.equal(both.foreignInterest4218, 13.6);
  assert.deepEqual(both.foreignDividends, { gross: 19.2, withholding: 2.88, net: 16.32 });

  // A smaller loss inside the exclusion carries nothing
  assert.equal(cgtExclusionFor('2025/26'), 40_000);
  assert.equal(cgtExclusionFor('2026/27'), 50_000);
});

test('IT3(s): the TFSA annual cap of that year (R36,000 in 2025/26, R46,000 in 2026/27) and the lifetime R500,000', () => {
  const y2526 = read(TFSA_2025_26_IT3S);
  assert.deepEqual([y2526.id, y2526.bucket, y2526.certTypes], ['2025/26:TFSA', 'TFSA', ['IT3S']]);
  assert.deepEqual(y2526.it3s, {
    contributions: 40_000, withdrawals: 2_500, transfersIn: 0, transfersOut: 0,
    interest: 12.3, dividends: 845.2, capitalGainsLosses: 0, closingMarketValue: 61_250.75,
    openingMarketValue: 21_400, purchasesCost: 40_000, salesCost: 0, salesProceeds: 0,
    capitalGain: 0, capitalLoss: 0, closingCost: 60_000,
  });
  assert.equal(y2526.portfolioExpenses, -3.1);
  assert.equal(y2526.interest, null, 'TFSA interest is not IT3(b) income');

  const s2526 = sourceCodeSummary([y2526], '2025/26');
  assert.equal(tfsaAnnualLimitFor('2025/26'), 36_000);
  assert.deepEqual([s2526.tfsa.annualLimit, s2526.tfsa.excessContribution, s2526.tfsa.excessPenalty], [36_000, 4_000, 1_600]);
  assert.equal(s2526.localInterest4201, 0, 'A TFSA never feeds the taxable source codes');

  const y2627 = read(TFSA_2026_27_IT3S);
  const s2627 = sourceCodeSummary([y2627], '2026/27');
  assert.deepEqual([s2627.tfsa.annualLimit, s2627.tfsa.excessContribution], [46_000, 0]);

  // Lifetime: every uploaded year's contributions; a withdrawal never gives room back
  const y2425 = read(TFSA_2024_25_IT3S);
  const all = [y2425, y2526, y2627];
  const lifetime = sourceCodeSummary(all, '2025/26').tfsa;
  assert.deepEqual([lifetime.lifetimeVerified, lifetime.lifetimeRoom, lifetime.withdrawalsToDate, lifetime.yearsVerified], [
    76_000, 424_000, 2_500, ['2024/25', '2025/26'],
  ]);
  assert.deepEqual(verifiedTfsaLifetime(all), { total: 116_000, years: ['2024/25', '2025/26', '2026/27'], withdrawals: 2_500 });
  assert.equal(tfsaAnnualLimitFor('2016/17'), 30_000);
  assert.equal(tfsaAnnualLimitFor('2019/20'), 33_000);
});

test('The vault keeps one record per account per tax year, newest year first', () => {
  const income = read(ZAR_2025_26_INCOME);
  const disposals = read(ZAR_2025_26_DISPOSALS); // same id: 2025/26:ZAR
  const tfsa27 = read(TFSA_2026_27_IT3S);
  const list = upsertCertificate(upsertCertificate(upsertCertificate([], income), tfsa27), disposals);
  assert.deepEqual(list.map((c) => c.id), ['2026/27:TFSA', '2025/26:ZAR']);
  assert.equal(list[1].it3c!.profitLoss, -62_000, 'the newer IT3(c) replaced the older one');
  // A separate IT3(c) upload keeps the IT3(b) sections already saved for that account and year
  assert.deepEqual(list[1].certTypes, ['IT3B', 'IT3C']);
  assert.equal(list[1].interest!.local, 18.48);
  assert.equal(list[1].dividends!.reit.gross, 12.4);
  assert.deepEqual(certificateYears(list), ['2026/27', '2025/26']);
});

test('2026/27 SARS figures live in one place, and every older tax year keeps its own limits', async () => {
  const cfg = await import('./sarsTaxConfig');
  assert.deepEqual(
    [cfg.CURRENT_TAX_YEAR, cfg.TFSA_ANNUAL_LIMIT, cfg.TFSA_LIFETIME_LIMIT, cfg.CGT_ANNUAL_EXCLUSION, cfg.CGT_INCLUSION_RATE],
    ['2026/27', 46_000, 500_000, 50_000, 0.4]
  );
  assert.deepEqual([cfg.INTEREST_EXEMPTION_UNDER_65, cfg.INTEREST_EXEMPTION_65_PLUS, cfg.RA_DEDUCTION_CAP, cfg.OFFSHORE_SDA_LIMIT], [23_800, 34_500, 430_000, 2_000_000]);
  assert.equal(cfg.SARS_BRACKETS_2026_27.length, 7);
  const plain = (text: string) => text.replace(/\s/g, ' ');
  assert.equal(plain(cfg.bracketIncomeRange(cfg.SARS_BRACKETS_2026_27[0])), 'R1 – R245 100');
  assert.equal(plain(cfg.bracketIncomeRange(cfg.SARS_BRACKETS_2026_27[6])), 'R1 878 601+');
  // Brackets run on without gaps
  for (let i = 1; i < cfg.SARS_BRACKETS_2026_27.length; i++) {
    assert.equal(cfg.SARS_BRACKETS_2026_27[i].from, cfg.SARS_BRACKETS_2026_27[i - 1].to! + 1);
  }
  const math = await import('./portfolioMath');
  assert.equal(math.CGT_ANNUAL_EXCLUSION_ZAR, 50_000);
  assert.equal(math.TFSA_MONTHLY_LIMIT_ZAR, 3_833.33);
  assert.equal(plain(math.CGT_BRACKETS['18'].incomeRange), 'R1 – R245 100');
  // Caps read like the amounts beside them: "R36 000,00 of R36 000", never "of R36,000"
  assert.equal(plain(cfg.randFigure(1_878_601)), 'R1 878 601');
  assert.equal(plain(cfg.randFigure(cfg.TFSA_LIFETIME_LIMIT)), 'R500 000');
  assert.equal(cfg.randFigure(46_000), math.formatWholeZar(46_000));
  assert.ok(!/R\d+,\d{3}/.test(cfg.randFigure(36_000)));
});

test('Parser feedback: what is sent has no personal details and no amounts', async () => {
  const { feedbackSafeText } = await import('./feedback');
  const line = 'Satrix Global Aggregate Bond Feeder 12.3456 1 234.56 R1 250.00 Account Number: 4812395';
  const safe = feedbackSafeText(line, 200);
  assert.ok(!safe.includes('4812395'));
  assert.ok(!/\d+\.\d+/.test(safe), `no amounts left: ${safe}`);
  assert.ok(safe.startsWith('Satrix Global Aggregate Bond Feeder'));
  assert.ok(!feedbackSafeText('Call me on 082 555 0147, ID 9001015009087', 200).match(/0825550147|082 555 0147|9001015009087/));
  assert.equal(feedbackSafeText('x'.repeat(500), 200).length, 200);
});

test('Private tables merge: the server copy of the same record wins, others are kept', async () => {
  const { mergeById } = await import('./privateTables');
  const merged = mergeById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'b', v: 2 }, { id: 'c', v: 2 }], (x) => x.id);
  assert.deepEqual(merged, [{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: 'c', v: 2 }]);
});

test('Regression: the real 2025/26 ZAR certificate gives 4201 = R18.48 and expenses -R4.91, never R2,021.09', () => {
  const cert = read(ZAR_2025_26_REAL);
  assert.deepEqual([cert.taxYear, cert.bucket, cert.certTypes], ['2025/26', 'ZAR', ['IT3B', 'IT3C']]);
  const codes = certificateCodes(cert);
  assert.equal(codes.localInterest, 18.48); // 4201, from Page 4's Portfolio total "18.48 -"
  assert.equal(codes.foreignInterest, 0); // 4218, the "-" column
  // "Portfolio Expenses - 01 March 2025 to 28 February 2026" is a banner: its 2026 is a year, not an amount,
  // and only the Total row counts (not Expenses + Total)
  assert.equal(codes.portfolioExpenses, -4.91);
  assert.equal(Math.abs(codes.portfolioExpenses), 4.91);
  assert.notEqual(codes.portfolioExpenses, 2021.09);
  assert.notEqual(Math.abs(codes.portfolioExpenses), 9.82);
  assert.equal(codes.capitalGain, 0); // 4250: the empty IT3(C) Portfolio total
  assert.equal(codes.capitalLoss, 0); // 4251
  assert.equal(codes.reitDividends, 0); // 4238: the empty IT3(B) Portfolio total
  assert.equal(codes.otherIncome, 0); // 4214: "Total -"
  // The "SARS source code 4201 4218" line is never read as R4,201
  assert.deepEqual(cert.interest, { local: 18.48, foreign: 0 });

  const summary = sourceCodeSummary([cert], '2025/26');
  assert.deepEqual([summary.localInterest4201, summary.foreignInterest4218, summary.portfolioExpenses], [18.48, 0, -4.91]);
  assert.deepEqual(summary.localCapital, { proceeds: 0, baseCost: 0, profitLoss: 0 });
});

test('Banners and period lines never give amounts, wherever they appear', () => {
  const lines = [
    'EasyEquities ZAR',
    'Tax Statement - IT3(B)',
    'For the period 01 March 2025 to 28 February 2026',
    'Interest - 01 March 2025 to 28 February 2026',
    'Local Foreign',
    'Trust Account 7.10 -',
    'Notice Deposit 2.90 1.50',
    'www.easyequities.co.za Page 4 of 5',
    'Portfolio Expenses - 01 March 2025 to 28 February 2026',
    'Expenses -2.00',
  ].join('\n');
  const cert = parseTaxCertificate(lines)!;
  // No Portfolio total row: the Trust Account and instrument rows are summed, column by column
  assert.deepEqual(cert.interest, { local: 10, foreign: 1.5 });
  // No Total row: the one Expenses row, never the banner's 2026
  assert.equal(cert.portfolioExpenses, -2);
  // Positive expenses on a certificate are still stored as a cost
  const positive = parseTaxCertificate(lines.replace('Expenses -2.00', 'Total 3.25'))!;
  assert.equal(positive.portfolioExpenses, -3.25);
});

test('Row cells are positional: spaced thousands join and every "-" stays a 0 in its own column', () => {
  assert.deepEqual(extractRowCells('Total flows 36 000.00 - - -'), { label: 'Total flows', cells: [36_000, 0, 0, 0] });
  assert.deepEqual(extractRowCells('Portfolio market values - 33 294.54'), { label: 'Portfolio market values', cells: [0, 33_294.54] });
  assert.deepEqual(extractRowCells('Portfolio total - 12.45'), { label: 'Portfolio total', cells: [0, 12.45] });
  assert.deepEqual(extractRowCells('Portfolio total - 54 918.27 18 001.81 18 914.63 912.81 36 916.45').cells, [
    0, 54_918.27, 18_001.81, 18_914.63, 912.81, 36_916.45,
  ]);
  assert.deepEqual(extractRowCells('Expenses -2.04').cells, [-2.04]);
});

test('Regression: the real 2025/26 TFSA IT3(s) reads every summary row, and the cover name is scrubbed', () => {
  // The investor's name sits unlabelled under "TAX STATEMENT 2025/2026", above the EE account code
  const text = TFSA_2025_26_REAL.replace('Sipho Dlamini', 'Heinz Botha');
  assert.ok(text.includes('Heinz Botha'));
  const scrubbed = scrubPii(text).text;
  assert.ok(!scrubbed.includes('Heinz Botha'), 'the name never reaches the scrubbed text');
  assert.ok(!scrubbed.includes('Heinz') && !scrubbed.includes('Botha'));
  assert.ok(scrubbed.split('\n')[1] === '[NAME REMOVED]');
  assert.ok(!scrubbed.includes('EE1234567') && !scrubbed.includes('10293847'), 'the EE account code is removed too');

  const cert = parseTaxCertificate(scrubbed)!;
  assert.deepEqual([cert.id, cert.bucket, cert.currency, cert.certTypes], ['2025/26:TFSA', 'TFSA', 'ZAR', ['IT3S']]);
  const s = cert.it3s!;
  // Page 4, Portfolio Capital Flows: "Total flows 36 000.00 - - -" (4219, 4248, 4246, 4247)
  assert.equal(s.contributions, 36_000);
  assert.equal(s.withdrawals, 0);
  assert.equal(s.transfersIn, 0);
  assert.equal(s.transfersOut, 0);
  // Page 4, Portfolio Market Values: "Portfolio market values - 33 294.54"
  assert.equal(s.openingMarketValue, 0);
  assert.equal(s.closingMarketValue, 33_294.54);
  // Page 3: Interest (4241) and Dividends (4242) Portfolio totals
  assert.equal(s.interest, 8.03);
  assert.equal(s.dividends, 0);
  // Page 4, Portfolio Expenses: the Total row only, stored as a cost (shown as -R2,04)
  assert.equal(cert.portfolioExpenses, -2.04);
  assert.equal(Math.abs(cert.portfolioExpenses!), 2.04);
  // Page 2, Schedule of Investments and Movements: the Portfolio total row (4243 / 4244)
  assert.equal(s.purchasesCost, 54_918.27);
  assert.equal(s.salesProceeds, 18_914.63);
  assert.equal(s.salesCost, 18_001.81);
  assert.equal(s.capitalGain, 912.81);
  assert.equal(s.capitalLoss, 0);
  assert.equal(s.capitalGainsLosses, 912.81);
  assert.equal(s.closingCost, 36_916.45);
  // None of it is taxable income
  assert.deepEqual([cert.it3c, cert.dividends, cert.interest, cert.otherIncome], [null, null, null, null]);
  const summary = sourceCodeSummary([cert], '2025/26');
  assert.deepEqual([summary.localInterest4201, summary.portfolioExpenses, summary.tfsa.excessContribution], [0, 0, 0]);
  assert.equal(summary.tfsa.lifetimeVerified, 36_000);
});

test('USD IT3(b)/(c) in columns: "-" in Local keeps dollars under Foreign, and USD sub-headers mark the account', () => {
  const cert = read(USD_2025_26_COLUMNS);
  // Nothing on the cover says USD: the "USD USD" sub-headers do
  assert.deepEqual([cert.id, cert.bucket, cert.currency, cert.certTypes], ['2025/26:USD', 'USD', 'USD', ['IT3B', 'IT3C']]);
  // "Portfolio total - 12.45": the dollars are Foreign interest (4218), never Local (4201)
  assert.deepEqual(cert.interest, { local: 0, foreign: 12.45 });
  const codes = certificateCodes(cert);
  assert.equal(codes.localInterest, 0);
  assert.equal(codes.foreignInterest, 12.45);
  // Nine dividend columns: Local "- - -", Foreign "2.40 -0.36 2.04", REIT "- - -"
  assert.deepEqual(cert.dividends, {
    local: { gross: 0, withholding: 0, net: 0 },
    foreign: { gross: 2.4, withholding: 0.36, net: 2.04 },
    reit: { gross: 0, withholding: 0, net: 0 },
  });
  assert.equal(codes.foreignDividends, 2.4);
  assert.equal(codes.localDividends, 0);
  // IT3(C) Portfolio total "- 400.00 100.00 115.00 15.00 300.00": the empty Opening column moves nothing
  assert.deepEqual([cert.it3c!.baseCost, cert.it3c!.proceeds, cert.it3c!.profitLoss], [100, 115, 15]);

  // In the eFiling summary the dollars become Rands at R16.00/$, and the dollar figures stay alongside
  const summary = sourceCodeSummary([cert], '2025/26');
  assert.equal(summary.foreignInterest4218, 199.2);
  assert.equal(summary.localInterest4201, 0);
  assert.deepEqual(summary.foreignDividends, { gross: 38.4, withholding: 5.76, net: 32.64 });
  assert.deepEqual(summary.foreignCapital, { proceeds: 1_840, baseCost: 1_600, profitLoss: 240 });
  assert.deepEqual(summary.usdAccount, {
    interest: 12.45,
    dividends: { gross: 2.4, withholding: 0.36, net: 2.04 },
    capital: { proceeds: 115, baseCost: 100, profitLoss: 15 },
  });

  // "Trust Account USD" alone also marks the account
  const trust = parseTaxCertificate(
    ['TAX STATEMENT 2025/2026', 'Tax Statement - IT3(B)', `Interest - 01 March 2025 to 28 February 2026`, 'Trust Account USD - 3.10'].join('\n')
  )!;
  assert.deepEqual([trust.currency, trust.interest], ['USD', { local: 0, foreign: 3.1 }]);
});

test('Cover-page names are scrubbed under any statement title, and only the full name elsewhere', () => {
  const monthly = scrubPii(['MONTHLY STATEMENT', 'Thandi van der Merwe', 'EE7654321 ZAR', 'Kraft Heinz Co 2.0000 30.00 60.00'].join('\n')).text;
  assert.ok(!monthly.includes('Thandi') && !monthly.includes('Merwe'));
  assert.ok(!monthly.includes('EE7654321'));
  const details = scrubPii(['Investor Details', 'Heinz Botha', 'Trust Account', 'Kraft Heinz Co', 'Page header: Heinz Botha'].join('\n')).text;
  assert.ok(!details.includes('Heinz Botha'), 'the full name goes wherever it appears');
  assert.ok(details.includes('Kraft Heinz Co'), 'one word of the name alone is left, so a share keeps its name');
  // A title followed by a statement line removes nothing
  const plain = scrubPii(['TAX STATEMENT 2025/2026', 'Tax Free Savings Account', 'Interest - 01 March 2025 to 28 February 2026'].join('\n')).text;
  assert.ok(plain.includes('Tax Free Savings Account'));
});

test('Lifetime TFSA estimate: verified IT3(s) plus this tax year, never counted twice', () => {
  const tfsa2526 = read(TFSA_2025_26_REAL); // R36,000 in 2025/26
  // No 2026/27 IT3(s) yet: this year's R46,000 from the synced statement / Deposit Check is added
  const est = estimateTfsaLifetime([tfsa2526], '2026/27', 46_000);
  assert.deepEqual(
    [est.verified, est.verifiedYears, est.hasCurrentYearCertificate, est.currentYearEstimate, est.estimated, est.roomLeft],
    [36_000, ['2025/26'], false, 46_000, 82_000, 418_000]
  );
  // Once the 2026/27 IT3(s) is uploaded, it replaces the estimate rather than adding to it
  const tfsa2627 = read(TFSA_2026_27_IT3S); // R40,000 in 2026/27
  const verified = estimateTfsaLifetime([tfsa2526, tfsa2627], '2026/27', 46_000);
  assert.deepEqual([verified.verified, verified.currentYearEstimate, verified.estimated, verified.roomLeft], [76_000, 0, 76_000, 424_000]);
  // Nothing uploaded and nothing contributed: nothing to estimate
  assert.deepEqual([estimateTfsaLifetime([], '2026/27', 0).estimated, estimateTfsaLifetime([], '2026/27', 12_000).estimated], [0, 12_000]);
  // Never past the R500,000 lifetime limit
  assert.equal(estimateTfsaLifetime([tfsa2526], '2026/27', 480_000).roomLeft, 0);
  assert.match(TFSA_ESTIMATE_NOTE, /other providers/);
});

test('Negative money puts the minus before the currency: -R1 122, never R-1 122', async () => {
  const math = await import('./portfolioMath');
  const plain = (text: string) => text.replace(/\s/g, ' ');
  assert.equal(plain(math.formatWholeZar(-1_122)), '−R1 122');
  assert.equal(plain(math.formatZar(-1_122.5)), '−R1 122,50');
  assert.equal(math.formatCompactZar(-1_122), '−R1.1k');
  assert.equal(math.formatCompactZar(-480), '−R480');
  assert.equal(math.formatUsd(-5), '−$5.00');
  assert.equal(plain(math.formatZarMinus(-62_080)), '−R62 080,00');
  for (const text of [math.formatWholeZar(-1_122), math.formatZar(-4.91), math.formatCompactZar(-2_500_000), math.formatUsd(-0.36)]) {
    assert.ok(!/R-|\$-/.test(text), text);
  }
  // Positive amounts, amounts that round to nothing, and Privacy Mode carry no sign
  assert.equal(plain(math.formatWholeZar(51_122)), 'R51 122');
  assert.equal(math.formatWholeZar(-0.4), 'R0');
  assert.equal(math.formatZar(-0.001), 'R0,00');
  assert.equal(math.formatWholeZar(-1_122, true), '••••••');
});
