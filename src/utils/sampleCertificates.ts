// Fake EasyEquities SARS tax certificates, laid out the way the reader receives a real one's text: a
// cover page ("TAX STATEMENT 2025/2026", the investor's name unlabelled, the EE account code), then the
// section banners. Every personal detail is invented. The tests use them, and the demo's Sync sheet
// offers some of them.

const PERIOD_2425 = '01 March 2024 to 28 February 2025';
const PERIOD_2526 = '01 March 2025 to 28 February 2026';
const PERIOD_2627 = '01 March 2026 to 28 February 2027';

/** An older cover with labelled fields */
const cover = (account: string, period: string, name: string, extra: string[] = []) => [
  `EasyEquities ${account}`,
  'Tax Certificate',
  ...extra,
  `Client Name: ${name}`,
  'ID Number: 9001015009087',
  'Income Tax Reference Number: 0123456789',
  'Account Number: 4812395',
  'Postal Address: 12 Jacaranda Street',
  'Rosebank, Johannesburg',
  '2196',
  '',
  `Tax year: ${period}`,
];

/** The cover as EasyEquities prints it now: the name sits unlabelled between the title and the account code */
const statementCover = (yearLabel: string, period: string, name: string) => [
  `TAX STATEMENT ${yearLabel}`,
  name,
  'EE1234567-10293847',
  `Period: ${period}`,
];

const footer = (page: number, pages: number) => `www.easyequities.co.za  EasyEquities is an authorised FSP  Page ${page} of ${pages}`;

const it3cPage = (rows: string[], total: string, page: number, pages: number, subHeader: string[] = []) => [
  '',
  'Tax Statement - IT3(C)',
  `Capital Gains - ${PERIOD_2526}`,
  'Opening Balance Purchases Sales Closing Balance',
  'Instrument Qty Cost Qty Cost Qty Cost Proceeds Profit/loss Qty Cost',
  ...subHeader,
  ...rows,
  total,
  'SARS source code 4250 4251',
  footer(page, pages),
];

/**
 * The 2025/26 ZAR certificate as a real one reads: no disposals (an empty IT3(C) Portfolio total),
 * no dividends (an empty IT3(B) Portfolio total), R18.48 of trust account interest (4201), no other
 * income, and R4.91 of portfolio expenses. The Interest and Portfolio Expenses banners carry the
 * period, so "2026" must never be read as an amount.
 */
export const ZAR_2025_26_REAL = [
  ...statementCover('2025/2026', PERIOD_2526, 'Sipho Dlamini'),
  footer(1, 5),
  ...it3cPage([], 'Portfolio total - - - - - -', 2, 5),
  '',
  'Tax Statement - IT3(B)',
  `Dividends - ${PERIOD_2526}`,
  'Local Foreign REIT',
  'Instrument Gross Withholding Net Gross Withholding Net Taxable',
  'Portfolio total - - - - - - -',
  'SARS source code 4238',
  'Note 1: Local dividends are exempt from income tax but subject to dividends withholding tax.',
  footer(3, 5),
  '',
  `Interest - ${PERIOD_2526}`,
  'Local Foreign',
  'ZAR ZAR',
  'Trust Account 18.48 -',
  'Portfolio total 18.48 -',
  'SARS source code 4201 4218',
  footer(4, 5),
  '',
  `Portfolio Income - ${PERIOD_2526}`,
  'Other Income -',
  'Total -',
  'SARS source code 4214',
  `Portfolio Expenses - ${PERIOD_2526}`,
  'Expenses -4.91',
  'Total -4.91',
  footer(5, 5),
].join('\n');

/** 2025/26 ZAR income certificate for the demo: the same layout with dividends, a REIT line and other income */
export const ZAR_2025_26_INCOME = [
  ...cover('ZAR', PERIOD_2526, 'Sipho Dlamini'),
  footer(1, 5),
  ...it3cPage([], 'Portfolio total - - - - - -', 2, 5),
  '',
  'Tax Statement - IT3(B)',
  `Dividends - ${PERIOD_2526}`,
  'Gross Withholding Tax Net',
  'Local Dividends 52.10 -10.42 41.68',
  'Foreign Dividends 0.00 0.00 0.00',
  'REIT Taxable Dividends 12.40 0.00 12.40',
  'Portfolio total 64.50 -10.42 54.08',
  'SARS source code 4238',
  footer(3, 5),
  '',
  `Interest - ${PERIOD_2526}`,
  'Local Foreign',
  'ZAR ZAR',
  'Trust Account 18.48 -',
  'Portfolio total 18.48 -',
  'SARS source code 4201 4218',
  footer(4, 5),
  '',
  `Portfolio Income - ${PERIOD_2526}`,
  'Other Income 3.20',
  'Total 3.20',
  'SARS source code 4214',
  `Portfolio Expenses - ${PERIOD_2526}`,
  'Expenses -4.91',
  'Total -4.91',
  footer(5, 5),
].join('\n');

/** 2025/26 ZAR capital gains: a R12,000 gain and a R74,000 loss, a R62,000 net loss */
export const ZAR_2025_26_DISPOSALS = [
  ...cover('ZAR', PERIOD_2526, 'Lerato Mokoena'),
  footer(1, 2),
  ...it3cPage(
    [
      'Satrix MSCI World Feeder ETF 100.0000 9 000.00 50.0000 5 000.00 60.0000 5 600.00 17 600.00 12 000.00 90.0000 8 400.00',
      'Capitec Bank Holdings 20.0000 80 000.00 0.0000 0.00 20.0000 80 000.00 6 000.00 -74 000.00 0.0000 0.00',
    ],
    'Portfolio total 89 000.00 5 000.00 85 600.00 23 600.00 -62 000.00 8 400.00',
    2,
    2
  ),
].join('\n');

/** 2025/26 USD certificate: dollars, foreign dividends with 15% US tax, interest in the USD trust account */
export const USD_2025_26 = [
  ...cover('USD', PERIOD_2526, 'Sipho Dlamini'),
  footer(1, 4),
  ...it3cPage(
    ['Micron Technology Inc 3.0000 300.00 0.0000 0.00 0.5000 50.00 45.00 -5.00 2.5000 250.00'],
    'Portfolio total 300.00 0.00 50.00 45.00 -5.00 250.00',
    2,
    4
  ),
  '',
  'Tax Statement - IT3(B)',
  `Dividends - ${PERIOD_2526}`,
  'Local Dividends 0.00 0.00 0.00',
  'Foreign Dividends 1.20 -0.18 1.02',
  'REIT Taxable Dividends - - -',
  footer(3, 4),
  '',
  `Interest - ${PERIOD_2526}`,
  'Local Foreign',
  'USD USD',
  'Trust Account USD 0.85 -',
  'Portfolio total 0.85 -',
  'SARS source code 4201 4218',
  footer(4, 4),
].join('\n');

/**
 * A 2025/26 USD certificate in the column layout, nothing on its cover but the title, the name and the
 * account code (no "USD" or "ZAR" words): USD sub-headers, an IT3(C) Portfolio total whose Opening
 * column is "-", a dividends table whose Local and REIT groups are all "-", and interest only in the
 * Foreign column ("Portfolio total - 12.45").
 */
export const USD_2025_26_COLUMNS = [
  ...statementCover('2025/2026', PERIOD_2526, 'Sipho Dlamini'),
  footer(1, 4),
  ...it3cPage(
    ['Apple Inc - - 2.0000 400.00 0.5000 100.00 115.00 15.00 1.5000 300.00'],
    'Portfolio total - 400.00 100.00 115.00 15.00 300.00',
    2,
    4,
    ['USD USD USD USD USD USD USD USD USD USD']
  ),
  '',
  'Tax Statement - IT3(B)',
  `Dividends - ${PERIOD_2526}`,
  'Local Dividends Foreign Dividends REIT Taxable Dividends',
  'Instrument Gross Withholding Net Gross Withholding Net Gross Withholding Net',
  'USD USD USD USD USD USD USD USD USD',
  'Apple Inc - - - 2.40 -0.36 2.04 - - -',
  'Portfolio total - - - 2.40 -0.36 2.04 - - -',
  'SARS source code 4238',
  footer(3, 4),
  '',
  `Interest - ${PERIOD_2526}`,
  'Local Foreign',
  'USD USD',
  'Trust Account - 12.45',
  'Portfolio total - 12.45',
  'SARS source code 4201 4218',
  footer(4, 4),
].join('\n');

interface TfsaFigures {
  yearLabel: string; // "2025/2026"
  period: string;
  name: string;
  scheduleRows?: string[];
  scheduleTotal: string; // cost columns: opening, purchases, sales cost, proceeds, profit/loss, closing
  dividendsTotal: string;
  interestTotal: string;
  expensesTotal: string;
  flowsTotal: string; // contributions, withdrawals, transfers in, transfers out
  marketValues: string; // opening, closing
}

/** An EasyEquities TFSA IT3(s) over four pages, each figure on a summary row under its own column headers */
const tfsaCertificate = (f: TfsaFigures) =>
  [
    ...statementCover(f.yearLabel, f.period, f.name),
    footer(1, 4),
    '',
    `Schedule of Investments and Movements - ${f.period}`,
    'Opening Balance Purchases Sales Closing Balance',
    'Instrument Qty Cost Qty Cost Qty Cost Proceeds Profit/loss Qty Cost',
    ...(f.scheduleRows ?? []),
    `Portfolio total ${f.scheduleTotal}`,
    'SARS source code 4243 4244',
    footer(2, 4),
    '',
    `Dividends - ${f.period}`,
    'Instrument Amount',
    `Portfolio total ${f.dividendsTotal}`,
    'SARS source code 4242',
    `Interest - ${f.period}`,
    'Instrument Amount',
    `Trust Account ${f.interestTotal}`,
    `Portfolio total ${f.interestTotal}`,
    'SARS source code 4241',
    footer(3, 4),
    '',
    `Portfolio Expenses - ${f.period}`,
    `Expenses ${f.expensesTotal}`,
    `Total ${f.expensesTotal}`,
    `Portfolio Capital Flows - ${f.period}`,
    'Contributions Withdrawals Transfers In Transfers Out',
    `Total flows ${f.flowsTotal}`,
    'SARS source code 4219 4248 4246 4247',
    `Portfolio Market Values - ${f.period}`,
    'Opening Market Value Closing Market Value',
    `Portfolio market values ${f.marketValues}`,
    footer(4, 4),
  ].join('\n');

/**
 * The 2025/26 TFSA IT3(s) as a real one reads: R36,000 contributed, nothing withdrawn or transferred,
 * R54,918.27 bought, units costing R18,001.81 sold for R18,914.63 (a R912.81 tax-free gain), R8.03 of
 * interest, no dividends, R2.04 of expenses, and a R33,294.54 closing market value from nothing.
 */
export const TFSA_2025_26_REAL = tfsaCertificate({
  yearLabel: '2025/2026',
  period: PERIOD_2526,
  name: 'Sipho Dlamini',
  scheduleRows: [
    'Satrix MSCI World Feeder ETF - - 520.0000 54 918.27 170.0000 18 001.81 18 914.63 912.81 350.0000 36 916.45',
  ],
  scheduleTotal: '- 54 918.27 18 001.81 18 914.63 912.81 36 916.45',
  dividendsTotal: '-',
  interestTotal: '8.03',
  expensesTotal: '-2.04',
  flowsTotal: '36 000.00 - - -',
  marketValues: '- 33 294.54',
});

/** 2025/26 TFSA IT3(s): R40,000 paid in (R4,000 over that year's R36,000 limit) and R2,500 withdrawn */
export const TFSA_2025_26_IT3S = tfsaCertificate({
  yearLabel: '2025/2026',
  period: PERIOD_2526,
  name: 'Sipho Dlamini',
  scheduleTotal: '20 000.00 40 000.00 - - - 60 000.00',
  dividendsTotal: '845.20',
  interestTotal: '12.30',
  expensesTotal: '-3.10',
  flowsTotal: '40 000.00 2 500.00 - -',
  marketValues: '21 400.00 61 250.75',
});
/** 2024/25 TFSA IT3(s): R36,000 paid in, the limit then */
export const TFSA_2024_25_IT3S = tfsaCertificate({
  yearLabel: '2024/2025',
  period: PERIOD_2425,
  name: 'Sipho Dlamini',
  scheduleTotal: '- 36 000.00 - - - 36 000.00',
  dividendsTotal: '410.00',
  interestTotal: '6.10',
  expensesTotal: '-1.80',
  flowsTotal: '36 000.00 - - -',
  marketValues: '- 37 150.00',
});
/** The same R40,000 in 2026/27, under that year's R46,000 limit */
export const TFSA_2026_27_IT3S = tfsaCertificate({
  yearLabel: '2026/2027',
  period: PERIOD_2627,
  name: 'Sipho Dlamini',
  scheduleTotal: '60 000.00 40 000.00 - - - 100 000.00',
  dividendsTotal: '1 210.40',
  interestTotal: '15.75',
  expensesTotal: '-4.20',
  flowsTotal: '40 000.00 - - -',
  marketValues: '61 250.75 104 980.10',
});

/**
 * A second provider's 2025/26 IT3(s), in a plain "Label  amount" layout with its website in the footer:
 * R10 000 contributed. With EasyEquities' R36 000 in the same year, SARS sees R46 000 against that
 * year's R36 000 limit.
 */
export const SYGNIA_2025_26_IT3S = [
  'Sygnia Asset Management',
  'Tax Free Investment Certificate - IT3(s)',
  `Tax year: ${PERIOD_2526}`,
  'Investor: Sipho Dlamini',
  'Contributions 10 000.00',
  'Withdrawals 0.00',
  'Transfers in 0.00',
  'Transfers out 0.00',
  'Interest 0.00',
  'Dividends 120.00',
  'Closing market value 10 850.00',
  'www.sygnia.co.za',
].join('\n');

/**
 * A bank's TFSA IT3(s) in Afrikaans, laid out as Absa prints it (all names, numbers and amounts here are
 * made up): decimal commas and spaced thousands ("145 406,62"), one table row per account with Capital
 * balance, current-year contributions, transfers in and out and interest earned, the source code 4241 and
 * the investor's client code (their surname) repeated on the last line.
 */
export const ABSA_AFRIKAANS_2025_26_IT3S = [
  'eStamp',
  '02/12/2026',
  'General Enquiries',
  'Stuur terug aan:',
  '08600 08600',
  'Private Sak X13 Johannesburg, 2000',
  'Absa Bank Ltd',
  'MNR P JANSEN',
  'POSBUS 11111',
  'DORP',
  '1500',
  'IT3(s) Inkomstebelastingsertifikaat',
  '1 Mar 2025 tot 28 Feb 2026',
  'Klientkode: JANSENP0001 Uitgereik op: 28 Feb 2026',
  'Persoonlike inligting',
  'Voorname : Pieter',
  'Vir verdere inligting oor hierdie',
  'staat, kontak asseblief u naaste ID nr./Reg. nr. : 9001015800087',
  'tak.',
  'Inkomstebelastingverwysingsnommer : Geen',
  'Woonadres : 12 Voorbeeld Str',
  'Dorp',
  '1500',
  'Belastingvrye belegging',
  'Huidige',
  'Rente',
  'Rekeningnommer Kapitaal bydraes Oordrag in Oordrag uit verdien',
  '12-3456-7890 60 250,00 12 000,00 0,00 0,00 4 100,50',
  'Totale rente hierdie belastingjaar verdien 4 100,50',
  'Inkomstebronkode 4241',
  'Die maksimum bydraes is R36 000 per belastingjaar en R500 000 in u leeftyd. Indien u veelvoudige belastingvrye beleggings open, mag u nie meer as',
  'Let wel:',
  'hierdie limiete tot alle beleggings wat in u naam gehou word, bydra nie.',
  'Bladsy 1 van 1 Absa Bank Beperk BTW-registrasienommer 4940112230',
  'Gemagtigde Finansiëlediensteverskaffer',
  'Geregistreerde Kredietverskaffer, Reg. nr. NCRCP7',
  'DGP004IT (06/2025) Registrasienommer 1986/004794/06 JANSENP0001',
].join('\n');

export const SAMPLE_CERTIFICATES = [
  { id: 'zar-income', label: 'ZAR IT3(b)/(c) 2025/26', fileName: 'EasyEquities_ZAR_IT3B_IT3C_2026.pdf', text: ZAR_2025_26_INCOME },
  { id: 'zar-disposals', label: 'ZAR IT3(c) with disposals 2025/26', fileName: 'EasyEquities_ZAR_IT3C_2026.pdf', text: ZAR_2025_26_DISPOSALS },
  { id: 'usd', label: 'USD IT3(b)/(c) 2025/26', fileName: 'EasyEquities_USD_IT3B_IT3C_2026.pdf', text: USD_2025_26_COLUMNS },
  { id: 'tfsa', label: 'TFSA IT3(s) 2025/26', fileName: '2026_02_IT3S.pdf', text: TFSA_2025_26_IT3S },
  { id: 'tfsa-sygnia', label: 'Second provider IT3(s) 2025/26', fileName: 'Sygnia_IT3s_2026.pdf', text: SYGNIA_2025_26_IT3S },
  { id: 'tfsa-absa-af', label: 'Bank IT3(s) in Afrikaans 2025/26', fileName: 'TaxCertificate_Absa.pdf', text: ABSA_AFRIKAANS_2025_26_IT3S },
] as const;
