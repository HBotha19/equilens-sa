import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scrubPii,
  parseAmount,
  parseEasyEquitiesStatement,
  toHoldingItems,
  mergeStatementIntoPortfolio,
  applyAiHoldings,
  countRedactions,
  normalizeSpacedNumbers,
  rowNeedsTicker,
  instrumentForTicker,
  parseStatementDate,
  toStatementImport,
  parseBrokerStatement,
  comingSoonBrokers,
  BROKER_ADAPTERS,
} from './pdfParser';
import { SAMPLE_STATEMENTS } from './sampleStatements';
import { INITIAL_HOLDINGS } from './portfolioMath';

const parseSample = (id: keyof typeof SAMPLE_STATEMENTS) =>
  parseEasyEquitiesStatement(scrubPii(SAMPLE_STATEMENTS[id].text).text);

test('PII scrubber strips SA ID numbers, emails, phones, account numbers, addresses and names', () => {
  const { text, redactions } = scrubPii(SAMPLE_STATEMENTS.usd.text);

  for (const secret of ['9001015009087', 'thabo.mokoena@example.com', '082', '555 0147', '4812395', 'Jacaranda', 'Rosebank', '2196', 'Thabo']) {
    assert.ok(!text.includes(secret), `${secret} should be removed`);
  }
  assert.deepEqual(redactions, { idNumber: 1, email: 1, phone: 1, accountNumber: 1, address: 3, name: 1 });
  assert.match(text, /^ID Number: \[ID REMOVED\]$/m);

  // Spaced ID numbers, PO boxes, landlines and labelled client codes too
  const tfsa = scrubPii(SAMPLE_STATEMENTS.tfsa.text).text;
  assert.ok(!tfsa.includes('850422 5123 084') && !tfsa.includes('EE7712345') && !tfsa.includes('Durbanville') && !tfsa.includes('7550'));
  const zar = scrubPii(SAMPLE_STATEMENTS.zar.text).text;
  assert.ok(!zar.includes('P.O. Box') && !zar.includes('011 555 0123') && !zar.includes('77441122') && !zar.includes('John Smith'));

  // Unlabelled IDs, emails and long reference numbers inside a line
  const inline = scrubPii('Ref 900101 5009 087 sent to a.b@mail.co.za for client 12345678').text;
  assert.equal(inline, 'Ref [ID REMOVED] sent to [EMAIL REMOVED] for client [ACCOUNT REMOVED]');
});

test('PII scrubber leaves amounts, quantities, dates and tickers untouched', () => {
  const rows = [
    'Micron Technology Inc\tEQU.US.MU\t6.0360\t$98.50\t$594.55\t$661.40\t-$66.85\t-10.11%',
    'Satrix Top 40 ETF (STX40)\t217,8804\tR 93,12\tR 20 289,02',
    'Fractional units 0.12345678',
    'Statement Period: 01 Sep 2026 - 30 Sep 2026',
  ].join('\n');
  const { text, redactions } = scrubPii(rows);
  assert.equal(text, rows);
  assert.equal(countRedactions(redactions), 0);
});

test('parseAmount reads Rand and dollar formats, signs and decimal commas', () => {
  assert.equal(parseAmount('$2,133.41'), 2133.41);
  assert.equal(parseAmount('R 45 650,30'), 45650.3);
  assert.equal(parseAmount('R1 234.56'), 1234.56);
  assert.equal(parseAmount('-$66.85'), -66.85);
  assert.equal(parseAmount('($66.85)'), -66.85);
  assert.equal(parseAmount('−R618.83'), -618.83);
  assert.equal(parseAmount('404,5219'), 404.5219);
  assert.equal(parseAmount('1,234'), 1234);
  assert.equal(parseAmount('594.55 USD'), 594.55);
  assert.equal(parseAmount('EQU.US.MU'), null);
  assert.equal(parseAmount('Sep'), null);
});

test('USD statement: header columns map to quantity, price, value, cost and P&L; transactions are skipped', () => {
  const statement = parseSample('usd');
  assert.equal(statement.bucket, 'USD');
  assert.equal(statement.currency, 'USD');
  assert.deepEqual(statement.holdings.map((h) => h.ticker), ['MU', 'NOK', 'AMZN', 'NVDA', 'BE', 'HOOD']);

  const mu = statement.holdings[0];
  assert.equal(mu.name, 'Micron Technology Inc');
  assert.equal(mu.quantity, 6.036);
  assert.equal(mu.price, 98.5);
  assert.equal(mu.marketValue, 594.55);
  assert.equal(mu.costBasis, 661.4);
  assert.equal(mu.pnl, -66.85);
  assert.equal(mu.pnlPercent, -10.11);
  assert.ok(statement.holdings.every((h) => h.confident));

  assert.equal(statement.availableCash, 21.62);
  assert.equal(statement.statementTotal, 2133.41);
  assert.equal(statement.holdingsTotal, 2133.41);
  assert.equal(statement.totalMatches, true);
  assert.equal(statement.isPartial, false);
});

test('TFSA statement: decimal commas, bracketed tickers and a Units / Closing Price / Value header', () => {
  const statement = parseSample('tfsa');
  assert.equal(statement.bucket, 'TFSA');
  assert.equal(statement.currency, 'ZAR');
  assert.deepEqual(statement.holdings.map((h) => [h.ticker, h.quantity, h.price, h.marketValue]), [
    ['ETF5IT', 404.5219, 112.85, 45650.3],
    ['STXWDM', 312.4684, 113.63, 35505.78],
    ['STX40', 217.8804, 93.12, 20289.02],
  ]);
  assert.equal(statement.holdings[1].name, 'Satrix MSCI World Feeder ETF');
  assert.equal(statement.availableCash, 120.5);
  assert.equal(statement.totalMatches, true);
});

test('ZAR statement: single-spaced rows, ticker first, cost and P&L worked out from the numbers', () => {
  const statement = parseSample('zar');
  assert.equal(statement.bucket, 'ZAR');
  assert.deepEqual(statement.holdings.map((h) => h.ticker), ['SYG500', 'CPI', 'SHP']);

  // "500" in the fund name is not an amount, and "1 948.0000" is one quantity
  const syg = statement.holdings[0];
  assert.equal(syg.name, 'Sygnia Itrix S&P 500 ETF');
  assert.deepEqual([syg.quantity, syg.price, syg.marketValue, syg.costBasis, syg.pnl], [1948, 12.55, 24452.92, 22100, 2352.92]);

  const shp = statement.holdings[2];
  assert.equal(shp.pnl, -618.83);
  assert.equal(shp.pnlPercent, -5.95);
  assert.equal(statement.availableCash, 345.91);
  assert.equal(statement.holdingsTotal, 48905.84);
  assert.equal(statement.totalMatches, true);
});

test('Real pdf.js output where columns ran together still reads every row correctly', () => {
  // Captured from the reader on an AES-256 encrypted test statement: two codes swallowed their
  // quantity and two header titles merged into "Purchase Value P&L"
  const extracted = [
    'EasyEquities USD',
    'Portfolio Holdings',
    'Instrument\tCode\tQuantity\tPrice\tMarket Value\tPurchase Value P&L\tP&L %',
    'Micron Technology Inc\tEQU.US.MU\t6.0360\t$98.50\t$594.55\t$661.40\t-$66.85\t-10.11%',
    'Nokia Corp ADR\tEQU.US.NOK\t54.9502\t$6.42\t$352.78\t$354.12\t-$1.34\t-0.38%',
    'Amazon.com Inc\tEQU.US.AMZN 1.3924\t$228.40\t$318.02\t$293.00\t$25.02\t8.54%',
    'Robinhood Markets Inc\tEQU.US.HOOD 2.1647\t$118.30\t$256.08\t$293.00\t-$36.92\t-12.60%',
    'Total Holdings Value\t$1,521.43',
    'Transaction History',
    '2026-09-20\tDividend\tEQU.US.NOK$1.05',
  ].join('\n');
  const statement = parseEasyEquitiesStatement(extracted);
  const rows = statement.holdings.map((h) => [h.ticker, h.name, h.quantity, h.price, h.marketValue, h.costBasis, h.pnl]);
  assert.deepEqual(rows, [
    ['MU', 'Micron Technology Inc', 6.036, 98.5, 594.55, 661.4, -66.85],
    ['NOK', 'Nokia Corp ADR', 54.9502, 6.42, 352.78, 354.12, -1.34],
    ['AMZN', 'Amazon.com Inc', 1.3924, 228.4, 318.02, 293, 25.02],
    ['HOOD', 'Robinhood Markets Inc', 2.1647, 118.3, 256.08, 293, -36.92],
  ]);
  assert.equal(statement.totalMatches, true);
  assert.equal(statement.isPartial, false);
});

test('Value, cost and P&L columns without a header or quantity are still told apart', () => {
  const statement = parseEasyEquitiesStatement([
    'EasyEquities USD',
    'Nvidia Corp (NVDA)\t$310.24\t$283.28\t$26.96',
    'Robinhood Markets Inc (HOOD)\t$256.08\t($36.92)',
  ].join('\n'));
  const [nvda, hood] = statement.holdings;
  assert.deepEqual([nvda.ticker, nvda.marketValue, nvda.costBasis, nvda.pnl], ['NVDA', 310.24, 283.28, 26.96]);
  assert.deepEqual([hood.ticker, hood.marketValue, hood.pnl, hood.costBasis], ['HOOD', 256.08, -36.92, 293]);
});

test('Unrecognised instruments and totals that do not add up flag the statement as partial', () => {
  const statement = parseEasyEquitiesStatement([
    'EasyEquities ZAR',
    'Holdings',
    'Satrix Top 40 ETF\t10.0000\tR93.12\tR931.20',
    // No known ticker, but quantity x price = value makes it a real position
    'Some Unlisted Widget Holdings\t10.0000\tR500.00\tR5 000.00',
    // No ticker and no quantity x price: not a position
    'Some Other Line\tR5 000.00',
    'Total Value\tR9 999.00',
  ].join('\n'));
  assert.equal(statement.holdings.length, 2);
  assert.equal(statement.holdings[0].ticker, 'STX40');
  assert.equal(statement.holdings[1].ticker, null);
  assert.equal(statement.totalMatches, false);
  assert.equal(statement.isPartial, true);
});

// The exact lines the reader wrongly turned into holdings on a real EasyEquities USD September statement
const STATEMENT_FALSE_POSITIVES = [
  'Apr 2024 Oct 2024 Apr 2025 Oct 2025 Apr 2026 Oct',
  'Jan 2024 Jul 2024 Jan 2025 Jul 2025 Jan 2026 Jul',
  '[www.easyequities.co.za](https://www.easyequities.co.za) Page 2',
  'Opening value 2,418.00',
  'Contributions 2,576.00',
];

test('Regression: chart axes, page footers and summary rows are never holdings, and 2026 is never cash', () => {
  for (const line of STATEMENT_FALSE_POSITIVES) {
    for (const layout of [line, line.replace(/ /g, '\t')]) {
      const statement = parseEasyEquitiesStatement(`EasyEquities USD\n${layout}\nAvailable cash ${layout}`);
      assert.equal(statement.holdings.length, 0, `"${layout}" became a holding`);
      assert.notEqual(statement.availableCash, 2026);
    }
  }

  const summaryPdf = parseEasyEquitiesStatement([
    'EasyEquities USD',
    'Account Summary',
    'Statement period 01 Sep 2026 - 30 Sep 2026',
    ...STATEMENT_FALSE_POSITIVES,
    'Withdrawals 0.00',
    'Closing value 11,074.00',
    'Available cash 2026',
    'Available cash\t2026',
    'www.easyequities.co.za Page 2 of 3',
  ].join('\n'));
  assert.equal(summaryPdf.holdings.length, 0);
  assert.equal(summaryPdf.availableCash, null);
  assert.equal(summaryPdf.kind, 'accountSummary');
  assert.equal(summaryPdf.currency, 'USD');
  assert.deepEqual(summaryPdf.summary, {
    openingValue: 2418,
    contributions: 2576,
    withdrawals: 0,
    netMovement: null,
    closingValue: 11074,
  });
});

test('A holdings PDF with chart and footer noise keeps only the genuine instrument rows', () => {
  const statement = parseEasyEquitiesStatement([
    'EasyEquities USD',
    ...STATEMENT_FALSE_POSITIVES,
    'Micron Technology Inc\tEQU.US.MU\t6.0360\t$98.50\t$594.55',
    'Portfolio growth chart\t2,026.00',
    'Robinhood Markets Inc (HOOD)\t$256.08\t($36.92)',
    'Available cash $21.62',
    'www.easyequities.co.za Page 3 of 3',
  ].join('\n'));
  assert.equal(statement.kind, 'holdings');
  assert.deepEqual(statement.holdings.map((h) => [h.ticker, h.marketValue]), [['MU', 594.55], ['HOOD', 256.08]]);
  assert.equal(statement.availableCash, 21.62);
});

test('Each row keeps the currency it was printed in, and importing into another account converts it', () => {
  assert.ok(parseSample('usd').holdings.every((h) => h.sourceCurrency === 'USD'));
  assert.ok(parseSample('tfsa').holdings.every((h) => h.sourceCurrency === 'ZAR'));

  // A dollar statement imported into the ZAR account: Rands = dollars x R16.00
  const usdAsZar = toHoldingItems({ ...parseSample('usd'), bucket: 'ZAR' });
  const mu = usdAsZar.find((h) => h.ticker === 'MU')!;
  assert.equal(mu.valueZar, 9512.8);
  assert.equal(mu.valueUsd, undefined);
  assert.equal(mu.pnlUsd, undefined);

  // A Rand statement imported into the USD account: dollars = Rands / R16.00
  const zarAsUsd = toHoldingItems({ ...parseSample('zar'), bucket: 'USD' });
  const syg = zarAsUsd.find((h) => h.ticker === 'SYG500')!;
  assert.equal(syg.valueZar, 24452.92);
  assert.equal(syg.valueUsd, 1528.31);
  assert.equal(syg.pnlUsd, 147.06);

  // The sum the sheet shows converts too: R48,905.84 of rows is $3,056.62 in the USD view
  const zar = parseSample('zar');
  assert.equal(Math.round(zar.holdings.reduce((sum, h) => sum + h.marketValue, 0) / 16 * 100) / 100, 3056.62);
});

test('Statement rows become portfolio holdings that replace only their own bucket', () => {
  const usd = toHoldingItems(parseSample('usd'));
  const mu = usd.find((h) => h.ticker === 'MU')!;
  assert.equal(mu.bucket, 'USD');
  assert.equal(mu.valueUsd, 594.55);
  assert.equal(mu.valueZar, 9512.8); // $594.55 x R16.00
  assert.equal(mu.pnlUsd, -66.85);

  // Known ETFs keep their look-through and TER
  const stxwdm = toHoldingItems(parseSample('tfsa')).find((h) => h.ticker === 'STXWDM')!;
  const template = INITIAL_HOLDINGS.find((h) => h.ticker === 'STXWDM')!;
  assert.deepEqual(stxwdm.underlying, template.underlying);
  assert.equal(stxwdm.ter, 0.35);
  assert.equal(stxwdm.pnlUsd, undefined);

  const merged = mergeStatementIntoPortfolio(INITIAL_HOLDINGS, usd, 'USD');
  assert.equal(merged.filter((h) => h.bucket === 'USD').length, 6);
  assert.deepEqual(
    merged.filter((h) => h.bucket !== 'USD').map((h) => h.id),
    INITIAL_HOLDINGS.filter((h) => h.bucket !== 'USD').map((h) => h.id)
  );
});

test('AI fallback replies are validated before they replace the local rows', () => {
  const local = parseEasyEquitiesStatement('EasyEquities USD\nSome Unknown Co\t$100.00');
  assert.equal(local.isPartial, true);

  const improved = applyAiHoldings(local, {
    holdings: [
      { ticker: 'pltr', name: 'Palantir Technologies', marketValue: 100, costBasis: 80 },
      { ticker: 'BAD', name: '', marketValue: 50 },
      { ticker: 'NEG', name: 'Negative', marketValue: -5 },
    ],
    availableCash: 12.5,
  });
  assert.equal(improved.holdings.length, 1);
  assert.deepEqual(
    [improved.holdings[0].ticker, improved.holdings[0].pnl, improved.holdings[0].pnlPercent, improved.holdings[0].source],
    ['PLTR', 20, 25, 'ai']
  );
  assert.equal(improved.availableCash, 12.5);
  assert.equal(improved.bucket, 'USD');

  assert.equal(applyAiHoldings(local, { holdings: 'nonsense' }), local);
});

/* ------------------------- EasyEquities 6-page monthly statement ------------------------- */

// The October 2026 USD statement as the reader extracts it. The Amazon row, every total, the cash,
// the page 2 and 3 figures and the dividends are the statement's own; the other five holding rows
// are rebuilt so their columns add up to the printed totals ($2 229.42 cost, $1 950.34 value).
// Personal details are fake. `sep` is the gap between columns: one space when they sit close,
// a tab when they sit far apart.
const EXPOSURE_ROWS: [string, string[]][] = [
  ['Amazon.Com Inc', ['1.2129', '294.88', '0.0000', '0.00', '0.0000', '0.00', '0.00', '1.2129', '294.88', '243.12', '239.74', '290.77', '14.9%']],
  ['Bloom Energy Corp', ['3.5120', '324.51', '0.0000', '0.00', '0.0000', '0.00', '0.00', '3.5120', '324.51', '92.40', '71.85', '252.34', '12.9%']],
  ['Micron Technology Inc', ['2.4416', '1 018.78', '0.0000', '0.00', '0.0000', '0.00', '0.00', '2.4416', '1 018.78', '417.26', '344.10', '840.15', '43.1%']],
  ['Nokia Corporation', ['30.0000', '165.60', '0.0000', '0.00', '0.0000', '0.00', '0.00', '30.0000', '165.60', '5.52', '6.10', '183.00', '9.4%']],
  ['Nvidia Corp', ['0.5000', '104.00', '0.5105', '103.46', '0.0000', '0.00', '0.00', '1.0105', '207.46', '205.30', '180.45', '182.34', '9.3%']],
  ['Robinhood Markets Inc', ['1.6810', '218.19', '0.0000', '0.00', '0.0000', '0.00', '0.00', '1.6810', '218.19', '129.80', '120.01', '201.74', '10.3%']],
];

const MONTHS_HEADER = 'Nov 2025 Dec 2025 Jan 2026 Feb 2026 Mar 2026 Apr 2026 May 2026 Jun 2026 Jul 2026 Aug 2026 Sep 2026 Oct 2026';

function octoberUsdStatement(layout: 'spaced' | 'tabbed'): string {
  const sep = layout === 'spaced' ? ' ' : '\t';
  const row = (...cells: string[]) => cells.join(sep);
  const page2 = layout === 'spaced'
    ? [
        'Portfolio Summary',
        'Cumulative Account Summary',
        'Contributions 2,576',
        'Withdrawals -250',
        'Sub Total 2,326',
        'Net Profit/Loss -376',
        'Closing Value 1,951',
        'Performance Results',
        'Last Month Last 3 Months YTD Since Inception Annualised',
        '-16.53% -3.32% -19.08% -19.08% -48.93%',
        '-20% -10% 0% 10% 20%',
        'Apr 2026 Jun 2026 Aug 2026 Oct 2026',
      ]
    : [
        // Two tables side by side, so each line carries a figure from both
        'Portfolio Summary',
        'Cumulative Account Summary\tPerformance Results',
        'Contributions\t2,576.00\tLast Month\t-16.53%',
        'Withdrawals\t-250.00\tLast 3 Months\t-3.32%',
        'Sub Total\t2,326.00\tYTD\t-19.08%',
        'Net Profit/Loss\t-375.29\tSince Inception\t-19.08%',
        'Closing Value\t1,950.71\tAnnualised\t-48.93%',
        'Apr 2024 Oct 2024 Apr 2025 Oct 2025 Apr 2026 Oct',
      ];
  return [
    'EasyEquities USD',
    'Monthly Statement',
    'Client Name: Sipho Dlamini',
    'ID Number: 9001015009087',
    'Account Number: 4812395',
    'Statement Period: 01 Oct 2026 - 31 Oct 2026',
    'www.easyequities.co.za Page 1 of 6',
    '',
    ...page2,
    'www.easyequities.co.za Page 2 of 6',
    '',
    'Period Movement Summary (Last 12 Months)',
    layout === 'spaced' ? MONTHS_HEADER : MONTHS_HEADER.replace(/(\d{4}) /g, '$1\t'),
    row('Opening Value', '0', '0', '0', '0', '0', '0', '1 860', '2 012', '2 205', '2 345', '2 418', '2 337'),
    row('Contributions', '0', '0', '0', '0', '0', '0', '2 000', '150', '176', '100', '150', '0'),
    row('Withdrawals', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '-250', '0'),
    row('Realised Gains/Losses', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '-83', '0'),
    row('Dividends', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0'),
    row('Expenses', '0', '0', '0', '0', '0', '0', '-3', '-2', '-3', '-2', '-3', '-2'),
    'www.easyequities.co.za Page 3 of 6',
    '',
    'Cash at 31 Oct 2026',
    row('Account', 'Opening Balance', 'Closing Balance'),
    row('Trust Account USD', '-0.01', '0.37'),
    'Instrument Exposure at 31 Oct 2026',
    row('Opening Balance', 'Purchases', 'Sales', 'Closing Balance'),
    row('Instrument', 'Quantity', 'Cost', 'Quantity', 'Cost', 'Quantity', 'Proceeds', 'P/L', 'Quantity', 'Cost', 'Cost Price', 'Curr Price', 'Curr Value', 'Weight'),
    ...EXPOSURE_ROWS.map(([name, cells]) => row(name, ...cells)),
    row('Total', '2 125.96', '103.46', '0.00', '0.00', '2 229.42', '1 950.34', '100.0%'),
    'www.easyequities.co.za Page 5 of 6',
    '',
    'Detailed Transactions - Dividends and Withholding Tax',
    row('Date', 'Instrument', 'Gross Amount', 'Withholding Tax', 'Net Amount'),
    row('2026/10/02', 'Nvidia Corp', '0.35', '-0.05', '0.30'),
    row('2026/10/21', 'Micron Technology Inc', '0.10', '-0.01', '0.08'),
    row('Total', '0.45', '-0.07', '0.38'),
    'www.easyequities.co.za Page 6 of 6',
  ].join('\n');
}

for (const layout of ['spaced', 'tabbed'] as const) {
  test(`October 2026 USD monthly statement (${layout}): holdings, cash, cost, contributions and dividends`, () => {
    const scrubbed = scrubPii(octoberUsdStatement(layout));
    assert.ok(!scrubbed.text.includes('Sipho') && !scrubbed.text.includes('9001015009087') && !scrubbed.text.includes('4812395'));
    const s = parseEasyEquitiesStatement(scrubbed.text);

    assert.equal(s.layout, 'monthlyStatement');
    assert.equal(s.kind, 'holdings');
    assert.equal(s.bucket, 'USD');
    assert.equal(s.currency, 'USD');
    assert.equal(s.statementDate, '2026-10-31');

    // Section A: names without tickers map to their ticker; the Total row is a check, not a holding
    assert.deepEqual(s.holdings.map((h) => h.ticker), ['AMZN', 'BE', 'MU', 'NOK', 'NVDA', 'HOOD']);
    assert.ok(s.holdings.every((h) => h.confident && h.sourceCurrency === 'USD'));
    const amzn = s.holdings[0];
    assert.deepEqual(
      [amzn.quantity, amzn.costBasis, amzn.costPrice, amzn.price, amzn.marketValue, amzn.weightPercent, amzn.pnl, amzn.pnlPercent],
      [1.2129, 294.88, 243.12, 239.74, 290.77, 14.9, -4.11, -1.39]
    );
    const mu = s.holdings[2];
    assert.deepEqual([mu.quantity, mu.costBasis, mu.marketValue], [2.4416, 1018.78, 840.15]); // "1 018.78" is one number
    assert.equal(s.holdings[4].quantity, 1.0105); // opening 0.5000 + 0.5105 bought: the closing quantity

    assert.equal(s.holdingsTotal, 1950.34);
    assert.equal(s.equitiesTotal, 1950.34);
    assert.equal(s.totalMatches, true);
    assert.equal(s.costTotal, 2229.42);
    assert.equal(s.isPartial, false);

    // Section B: the trust account's closing balance is the cash, never the account total
    assert.equal(s.availableCash, 0.37);
    assert.equal(s.statementTotal, 1950.71); // $1 950.34 + $0.37

    // Section C
    assert.deepEqual(s.cumulative, layout === 'spaced'
      ? { contributionsIn: 2576, withdrawalsOut: -250, netInvested: 2326, netProfitLoss: -376, closingValue: 1951 }
      : { contributionsIn: 2576, withdrawalsOut: -250, netInvested: 2326, netProfitLoss: -375.29, closingValue: 1950.71 });
    assert.deepEqual(s.performance, { lastMonth: -16.53, last3Months: -3.32, ytd: -19.08, sinceInception: -19.08, annualised: -48.93 });

    // Section D: summed over the 2026/27 tax year (1 Mar 2026 to 28 Feb 2027)
    assert.equal(s.movement?.taxYearEnd, '2027-02-28');
    assert.equal(s.movement?.months.length, 12);
    assert.equal(s.movement?.realisedTaxYear, -83);
    assert.equal(s.movement?.expensesTaxYear, -15);
    // Contributions from March 2026 on: R2,000 + 150 + 176 + 100 + 150 (the TFSA limit counts these)
    assert.equal(s.movement?.contributionsTaxYear, 2_576);
    assert.equal(toStatementImport(s, 'oct.pdf').info.contributionsTaxYear, 2_576);

    // Section E
    assert.deepEqual(s.dividends, {
      rows: [
        { ticker: 'NVDA', name: 'Nvidia Corp', gross: 0.35, withholding: 0.05, net: 0.3 },
        { ticker: 'MU', name: 'Micron Technology Inc', gross: 0.1, withholding: 0.01, net: 0.08 },
      ],
      gross: 0.45,
      withholding: 0.07,
      net: 0.38,
    });

    // Into the portfolio: only these six USD holdings, nothing from the demo
    const items = toHoldingItems(s);
    const merged = mergeStatementIntoPortfolio([], items, 'USD');
    assert.equal(merged.length, 6);
    assert.ok(merged.every((h) => h.bucket === 'USD'));
    assert.equal(Math.round(merged.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0) * 100) / 100, 1950.34);
    assert.equal(merged.find((h) => h.ticker === 'AMZN')!.pnlUsd, -4.11);
  });
}

test('Monthly statement: unknown names get no made-up ticker, wrapped names join, sold-out rows drop', () => {
  const s = parseEasyEquitiesStatement([
    'EasyEquities USD',
    'Instrument Exposure at 31 Oct 2026',
    'Quantum Widgets Corporation 0.0000 0.00 2.0000 50.00 0.0000 0.00 0.00 2.0000 50.00 25.00 30.00 60.00 40.0%',
    'Robinhood Markets',
    'Inc 1.0000 100.00 0.0000 0.00 0.0000 0.00 0.00 1.0000 100.00 100.00 90.00 90.00 60.0%',
    'Bloom Energy Corp 1.0000 80.00 0.0000 0.00 1.0000 95.00 15.00 0.0000 0.00 0.00 95.00 0.00 0.0%',
    'Total 180.00 50.00 95.00 15.00 150.00 150.00 100.0%',
  ].join('\n'));
  assert.deepEqual(s.holdings.map((h) => [h.ticker, h.name, h.marketValue]), [
    [null, 'Quantum Widgets Corporation', 60],
    ['HOOD', 'Robinhood Markets Inc', 90],
  ]);
  assert.equal(s.totalMatches, true);
  assert.equal(s.isPartial, true); // the unknown row waits for the user to pick its ticker
  assert.deepEqual(s.holdings.map(rowNeedsTicker), [true, false]);
  // Rows without a ticker never become holdings; a typed ticker with a chosen exposure does
  assert.deepEqual(toHoldingItems(s).map((h) => h.ticker), ['HOOD']);
  const picked = { ...s, holdings: [{ ...s.holdings[0], ticker: 'QWDG', region: 'US' as const }, s.holdings[1]] };
  assert.equal(rowNeedsTicker(picked.holdings[0]), false);
  assert.deepEqual(toHoldingItems(picked)[0].underlying[0].country, 'US');
});

test('Spaced thousands join only where they are unambiguous, and table zeros are never phone numbers', () => {
  assert.equal(normalizeSpacedNumbers('Total 2 229.42 1 950.34 100.0%'), 'Total 2229.42 1950.34 100.0%');
  assert.equal(normalizeSpacedNumbers('0 294.88 -1 018.78'), '0 294.88 -1018.78');
  assert.equal(normalizeSpacedNumbers('1.2129 294.88'), '1.2129 294.88');
  const row = 'Realised Gains/Losses 0 0 0 0 0 0 0 0 0 0 -83 0';
  assert.equal(scrubPii(row).text, row);
  assert.equal(scrubPii('Call 082 555 0147 or +27 82 555 0147').text, 'Call [PHONE REMOVED] or [PHONE REMOVED]');
});

test('Legacy STANLIB names map to the real JSE ETF: "Tech Index STANLIB" is ETF5IT, 100% US, 0.35% TER', () => {
  // A TFSA monthly statement row: 1 066.4321 units, costing R98 762.28, worth R125 039.16
  const s = parseEasyEquitiesStatement([
    'EasyEquities Tax Free Savings Account',
    'Instrument Exposure at 31 Oct 2026',
    'Tech Index STANLIB 1 066.4321 98 762.28 0.0000 0.00 0.0000 0.00 0.00 1 066.4321 98 762.28 92.61 117.25 125 039.16 100.0%',
    'Total 98 762.28 0.00 0.00 0.00 98 762.28 125 039.16 100.0%',
  ].join('\n'));
  assert.equal(s.bucket, 'TFSA');
  assert.equal(s.holdings.length, 1);
  const row = s.holdings[0];
  assert.deepEqual([row.ticker, row.quantity, row.costBasis, row.marketValue], ['ETF5IT', 1066.4321, 98762.28, 125039.16]);
  assert.equal(rowNeedsTicker(row), false);
  assert.equal(s.isPartial, false);

  const [etf] = toHoldingItems(s);
  assert.equal(etf.name, '1nvest S&P 500 Info Tech Index Feeder ETF');
  assert.equal(etf.ter, 0.35);
  assert.equal(etf.isEtf, true);
  assert.equal(instrumentForTicker('ETF5IT')?.regionLabel, '100% Offshore (US)');
  // Unpacks into the iShares S&P 500 Info Tech constituents, all US, summing to 100%
  assert.deepEqual(etf.underlying.slice(0, 4).map((u) => [u.ticker, u.percentage]), [['AAPL', 22.5], ['NVDA', 21], ['MSFT', 19.8], ['AVGO', 5.4]]);
  assert.ok(etf.underlying.every((u) => u.country === 'US'));
  assert.equal(Math.round(etf.underlying.reduce((sum, u) => sum + u.percentage, 0) * 10) / 10, 100);

  // Truncated and older names resolve too; nothing turns into a made-up ticker such as TECIS
  const names: [string, string][] = [
    ['Tech Index STANL', 'ETF5IT'],
    ['S&P500 Info Tech', 'ETF5IT'],
    ['S&P500 Index STANLIB', 'ETF500'],
    ['World Index STANLIB', 'ETFWLD'],
    ['Top 40 STANLIB', 'ETFT40'],
    ['1nvest SWIX 40', 'ETFT40'],
    ['Satrix World Equity', 'STXWDM'],
    ['Satrix MSCI Emerg', 'STXEMG'],
    ['Satrix Divi', 'STXDIV'],
    ['Sygnia EM 50', 'SYGEMF'],
    ['Sygnia 4IR', 'SYG4IR'],
    ['10X S&P 500', 'CSP500'],
    ['CoreShares Total World', 'GLOBAL'],
    ['Ivy EasyETFs AI', 'EASYAI'],
  ];
  for (const [name, ticker] of names) {
    const line = `${name} 1.0000 10.00 0.0000 0.00 0.0000 0.00 0.00 1.0000 10.00 10.00 12.00 12.00 100.0%`;
    const parsed = parseEasyEquitiesStatement(`EasyEquities ZAR
Instrument Exposure at 31 Oct 2026
${line}`);
    assert.equal(parsed.holdings[0]?.ticker, ticker, name);
  }
});

test('Statement dates: the valuation line, else the end of the statement period', () => {
  assert.equal(parseStatementDate('Instrument Exposure at 30 September 2026'), '2026-09-30');
  assert.equal(parseStatementDate('Cash at 30 September 2026'), '2026-09-30');
  assert.equal(parseStatementDate('Cash at 30 Sep 2026'), '2026-09-30');
  // A generic statement keeps its date too, so X-Ray can say "Statement: 30 Sep 2026" instead of "updated today"
  const generic = parseEasyEquitiesStatement(['EasyEquities ZAR', 'Statement Period: 01 Sep 2026 - 30 Sep 2026', 'STX40 Satrix 40 10 R80.00 R800.00'].join('\n'));
  assert.equal(generic.statementDate, '2026-09-30');
});

test('Broker adapters: EasyEquities is live; the rest are listed as coming soon', () => {
  assert.deepEqual(BROKER_ADAPTERS.map((b) => [b.name, b.status]), [
    ['EasyEquities', 'live'],
    ['Sygnia', 'comingSoon'],
    ['Allan Gray', 'comingSoon'],
    ['SatrixNOW', 'comingSoon'],
    ['10X', 'comingSoon'],
  ]);
  assert.deepEqual(comingSoonBrokers().map((b) => b.id), ['sygnia', 'allangray', 'satrixnow', '10x']);
  const text = scrubPii(octoberUsdStatement('spaced')).text;
  assert.deepEqual(parseBrokerStatement(text), parseEasyEquitiesStatement(text));
  assert.deepEqual(parseBrokerStatement(text, 'sygnia'), parseEasyEquitiesStatement(text)); // not live yet: EasyEquities reads it
});
