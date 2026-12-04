import {
  AnnualLeakage,
  EtfFeeLine,
  BillingPeriod,
  BucketSyncInfo,
  BucketType,
  CgtPosition,
  CgtBracketId,
  CgtShieldResult,
  DepositImpactCheck,
  DepositTarget,
  DividendCalendar,
  DividendMonth,
  DividendRow,
  DrawdownScenarioId,
  StressHoldingImpact,
  StressImpact,
  StressTestResult,
  HoldingItem,
  SubscriptionRecommendation,
  SubscriptionTierId,
  AccountBucket,
  MergedUnderlyingCompany,
  GeographicSplit,
  OverlapItem,
  FeeLeakageInputs,
  FeeLeakageResult,
  AllAccountsInputs,
  AllAccountsResult,
  TfsaLifetimeInputs,
  TfsaLifetimeResult,
  TfsaRandsFigures,
  TfsaYearRow,
  UnderlyingHolding,
} from '../types/portfolio';
import {
  CGT_ANNUAL_EXCLUSION,
  CGT_INCLUSION_RATE,
  SARS_BRACKETS_2026_27,
  TFSA_ANNUAL_LIMIT,
  TFSA_EXCESS_PENALTY_RATE,
  TFSA_LIFETIME_LIMIT,
  bracketIncomeRange,
  randFigure,
} from './sarsTaxConfig';

/* ------------------------- JSE ETF registry (statement names) ------------------------- */

/** Where an ETF's money actually goes: what it tracks, never the account it sits in or where it is listed */
export type EtfRegion = 'US' | 'Global' | 'EM' | 'India' | 'China' | 'Japan' | 'SA';

export interface JseEtfInfo {
  ticker: string;
  name: string; // the official fund name
  ter: number; // percent, e.g. 0.35
  region: EtfRegion;
  // One sector or theme (ETF5IT: US information technology). The 0.20% broad-market feeders are not the
  // same exposure, so there is no cheaper JSE equivalent of it
  sector?: string;
  expectedReturnAnnual?: number;
  // Names EasyEquities statements print, matched case-insensitively and on truncated prefixes.
  // 1nvest was STANLIB Index Investments, so statements still say "Tech Index STANLIB" for ETF5IT.
  statementNames: RegExp;
  underlying: UnderlyingHolding[]; // look-through constituents, summing to 100%
}

const usCompany = (ticker: string, name: string, percentage: number, sector: string): UnderlyingHolding => ({
  ticker,
  name,
  percentage,
  country: 'US',
  sector,
});

// One index basket when the fund's constituents aren't listed here: geography stays right,
// company-level overlap is simply not claimed
const basket = (ticker: string, name: string, country: UnderlyingHolding['country'], sector: string): UnderlyingHolding[] => [
  { ticker: `OTHER_${ticker}`, name, percentage: 100, country, sector },
];

// iShares S&P 500 Information Technology Sector UCITS ETF, which ETF5IT feeds into
const SP500_INFO_TECH: UnderlyingHolding[] = [
  usCompany('AAPL', 'Apple Inc', 22.5, 'Consumer Electronics'),
  usCompany('NVDA', 'Nvidia Corp', 21.0, 'Semiconductors'),
  usCompany('MSFT', 'Microsoft Corp', 19.8, 'Software'),
  usCompany('AVGO', 'Broadcom Inc', 5.4, 'Semiconductors'),
  usCompany('CRM', 'Salesforce Inc', 2.2, 'Software'),
  usCompany('ORCL', 'Oracle Corp', 1.9, 'Software'),
  usCompany('AMD', 'Advanced Micro Devices Inc', 1.8, 'Semiconductors'),
  usCompany('ACN', 'Accenture plc', 1.6, 'IT Services & Technology'),
  usCompany('CSCO', 'Cisco Systems Inc', 1.6, 'Networking Technology'),
  usCompany('ADBE', 'Adobe Inc', 1.5, 'Software'),
  usCompany('OTHER_USTECH', 'Other US Info Tech companies', 20.7, 'Information Technology'),
];

const SP500: UnderlyingHolding[] = [
  usCompany('MSFT', 'Microsoft Corp', 7.0, 'Software'),
  usCompany('AAPL', 'Apple Inc', 7.0, 'Consumer Electronics'),
  usCompany('NVDA', 'Nvidia Corp', 6.5, 'Semiconductors'),
  usCompany('AMZN', 'Amazon.com Inc', 4.0, 'E-Commerce & Cloud'),
  usCompany('GOOGL', 'Alphabet / Google', 3.5, 'Interactive Media'),
  usCompany('META', 'Meta Platforms', 2.5, 'Interactive Media'),
  usCompany('OTHER_SP500', 'Other S&P 500 Companies', 69.5, 'Diversified US'),
];

const MSCI_WORLD: UnderlyingHolding[] = [
  usCompany('AAPL', 'Apple Inc', 4.5, 'Consumer Electronics'),
  usCompany('MSFT', 'Microsoft Corp', 4.5, 'Software'),
  usCompany('NVDA', 'Nvidia Corp', 4.2, 'Semiconductors'),
  usCompany('AMZN', 'Amazon.com Inc', 3.0, 'E-Commerce & Cloud'),
  usCompany('GOOGL', 'Alphabet / Google', 2.5, 'Interactive Media'),
  usCompany('META', 'Meta Platforms', 2.0, 'Interactive Media'),
  { ticker: 'OTHER_GLOBAL', name: 'Other Global Equities (1,400+ stocks)', percentage: 79.3, country: 'Global', sector: 'Diversified Global' },
];

const JSE_TOP_40: UnderlyingHolding[] = [
  { ticker: 'NPN', name: 'Naspers / Prosus', percentage: 16.0, country: 'ZA', sector: 'Tech / E-Commerce' },
  { ticker: 'FSR', name: 'FirstRand Ltd', percentage: 10.0, country: 'ZA', sector: 'Financial Services' },
  { ticker: 'SBK', name: 'Standard Bank Group', percentage: 8.0, country: 'ZA', sector: 'Financial Services' },
  { ticker: 'GFI', name: 'Gold Fields Ltd', percentage: 7.0, country: 'ZA', sector: 'Basic Materials' },
  { ticker: 'CPI', name: 'Capitec Bank Holdings', percentage: 6.0, country: 'ZA', sector: 'Financial Services' },
  { ticker: 'OTHER_JSE', name: 'Other JSE Top 40 Blue Chips', percentage: 53.0, country: 'ZA', sector: 'Diversified SA' },
];

/** The authoritative statement name -> JSE ticker list. Most specific first: Info Tech before plain S&P 500 */
export const JSE_ETF_REGISTRY: JseEtfInfo[] = [
  {
    ticker: 'ETF5IT',
    name: '1nvest S&P 500 Info Tech Index Feeder ETF',
    sector: 'US information technology',
    ter: 0.35,
    region: 'US',
    expectedReturnAnnual: 23.0, // 5-yr historical return ~23% p.a.
    statementNames: /tech index stan|1nvest s&p ?500 info(?:rmation)? ?tech|stanlib s&p ?500 info|s&p ?500 info(?:rmation)? ?tech/i,
    underlying: SP500_INFO_TECH,
  },
  {
    ticker: 'ETF500',
    name: '1nvest S&P 500 Index Feeder ETF',
    ter: 0.27,
    region: 'US',
    expectedReturnAnnual: 13.0,
    statementNames: /s&p ?500 index stan|1nvest s&p ?500(?! ?info)|stanlib s&p ?500(?! ?info)/i,
    underlying: SP500,
  },
  {
    ticker: 'ETFWLD',
    name: '1nvest MSCI World Index Feeder ETF',
    ter: 0.40,
    region: 'Global',
    expectedReturnAnnual: 12.0,
    statementNames: /world index stan|1nvest msci world|stanlib msci world/i,
    underlying: MSCI_WORLD,
  },
  {
    ticker: 'ETFT40',
    name: '1nvest Top 40 ETF',
    ter: 0.29,
    region: 'SA',
    expectedReturnAnnual: 9.5,
    statementNames: /top ?40 stan|1nvest (?:top|swix) ?40/i,
    underlying: JSE_TOP_40,
  },
  {
    ticker: 'STXWDM',
    name: 'Satrix MSCI World Feeder ETF',
    ter: 0.35,
    region: 'Global',
    expectedReturnAnnual: 12.0,
    statementNames: /satrix msci world|satrix world equity/i,
    underlying: MSCI_WORLD,
  },
  {
    ticker: 'STX500',
    name: 'Satrix S&P 500 Feeder ETF',
    ter: 0.25,
    region: 'US',
    expectedReturnAnnual: 13.0,
    statementNames: /satrix s&p ?500/i,
    underlying: SP500,
  },
  {
    ticker: 'STXNDQ',
    name: 'Satrix Nasdaq 100 Feeder ETF',
    ter: 0.48,
    region: 'US',
    statementNames: /satrix nasdaq/i,
    underlying: basket('NDQ', 'Nasdaq 100 companies', 'US', 'Diversified US'),
  },
  {
    ticker: 'STXEMG',
    name: 'Satrix MSCI Emerging Markets Feeder ETF',
    ter: 0.40,
    region: 'EM',
    statementNames: /satrix msci emerg|satrix em\b/i,
    underlying: basket('EM', 'Emerging market companies', 'Global', 'Emerging Markets'),
  },
  {
    ticker: 'STXNDA',
    name: 'Satrix MSCI India Feeder ETF',
    ter: 0.49,
    region: 'India',
    statementNames: /satrix msci india/i,
    underlying: basket('INDIA', 'Indian companies', 'Global', 'India'),
  },
  {
    ticker: 'STXCHN',
    name: 'Satrix MSCI China Feeder ETF',
    ter: 0.63,
    region: 'China',
    statementNames: /satrix msci china/i,
    underlying: basket('CHINA', 'Chinese companies', 'Global', 'China'),
  },
  {
    ticker: 'STX40',
    name: 'Satrix Top 40 ETF',
    ter: 0.10,
    region: 'SA',
    expectedReturnAnnual: 9.5,
    statementNames: /satrix (?:top )?40\b/i,
    underlying: JSE_TOP_40,
  },
  {
    ticker: 'STXDIV',
    name: 'Satrix Dividend Plus ETF',
    ter: 0.42,
    region: 'SA',
    statementNames: /satrix divi/i,
    underlying: basket('JSEDIV', 'JSE dividend-paying companies', 'ZA', 'Diversified SA'),
  },
  {
    ticker: 'SYGEMF',
    name: 'Sygnia Itrix MSCI Emerging Markets 50 ETF',
    ter: 0.42,
    region: 'EM',
    statementNames: /sygnia (?:itrix )?(?:msci )?em(?:erging markets)? ?50/i,
    underlying: basket('EM50', 'Emerging market companies (50 largest)', 'Global', 'Emerging Markets'),
  },
  {
    ticker: 'SYG500',
    name: 'Sygnia Itrix S&P 500 ETF',
    ter: 0.15,
    region: 'US',
    expectedReturnAnnual: 13.0,
    statementNames: /sygnia (?:itrix )?s&p ?500/i,
    underlying: SP500,
  },
  {
    ticker: 'SYGWD',
    name: 'Sygnia Itrix MSCI World Index ETF',
    ter: 0.69,
    region: 'Global',
    expectedReturnAnnual: 12.0,
    statementNames: /sygnia (?:itrix )?msci world/i,
    underlying: MSCI_WORLD,
  },
  {
    ticker: 'SYGUS',
    name: 'Sygnia Itrix MSCI US Index ETF',
    ter: 0.69,
    region: 'US',
    statementNames: /sygnia (?:itrix )?msci usa?\b/i,
    underlying: basket('MSCIUS', 'US companies (MSCI USA)', 'US', 'Diversified US'),
  },
  {
    ticker: 'SYGJP',
    name: 'Sygnia Itrix MSCI Japan Index ETF',
    ter: 0.69,
    region: 'Japan',
    statementNames: /sygnia (?:itrix )?msci japan/i,
    underlying: basket('JAPAN', 'Japanese companies', 'Global', 'Japan'),
  },
  {
    ticker: 'SYG4IR',
    name: 'Sygnia Itrix 4th Industrial Revolution Global Equity ETF',
    sector: '4th Industrial Revolution theme',
    ter: 0.58,
    region: 'Global',
    statementNames: /sygnia (?:itrix )?(?:4(?:th)? ?ind|4ir)/i,
    underlying: basket('4IR', '4th Industrial Revolution companies', 'Global', 'Global Technology'),
  },
  {
    ticker: 'SYGFNG',
    name: 'Sygnia Itrix FANG.AI Actively Managed ETF',
    sector: 'FANG.AI technology theme',
    ter: 0.78,
    region: 'US',
    statementNames: /sygnia (?:itrix )?fang/i,
    underlying: basket('FANG', 'FANG and AI companies', 'US', 'US Technology'),
  },
  {
    ticker: 'CSP500',
    name: '10X S&P 500 Index Feeder ETF',
    ter: 0.36,
    region: 'US',
    expectedReturnAnnual: 13.0,
    statementNames: /(?:10x|coreshares) s&p ?500/i,
    underlying: SP500,
  },
  {
    ticker: 'GLOBAL',
    name: '10X Total World Stock Feeder ETF',
    ter: 0.29,
    region: 'Global',
    statementNames: /(?:10x|coreshares) total world/i,
    underlying: basket('TOTALWORLD', 'Total world stock market', 'Global', 'Diversified Global'),
  },
  {
    ticker: 'EASYAI',
    name: 'EasyETFs AI Innovation Actively Managed ETF',
    ter: 0.75,
    region: 'US',
    statementNames: /easyetfs ai/i,
    underlying: basket('EASYAI', 'AI innovation companies', 'US', 'US Technology'),
  },
];

/** The registry ETF a statement line names, matched case-insensitively (also on truncated names) */
export const findJseEtf = (text: string): JseEtfInfo | undefined =>
  JSE_ETF_REGISTRY.find((etf) => etf.statementNames.test(text));

export const jseEtfByTicker = (ticker: string): JseEtfInfo | undefined =>
  JSE_ETF_REGISTRY.find((etf) => etf.ticker === ticker.toUpperCase());

/** "100% Offshore (US)", "100% SA" */
export const etfRegionLabel = (region: EtfRegion) => (region === 'SA' ? '100% SA' : `100% Offshore (${region})`);

// The demo's ETFs come straight from the registry, so a statement's ETF5IT matches the demo's
const demoEtf = (id: string, ticker: string, bucket: BucketType, valueZar: number): HoldingItem => {
  const etf = jseEtfByTicker(ticker)!;
  return {
    id,
    ticker: etf.ticker,
    name: etf.name,
    bucket,
    valueZar,
    ter: etf.ter,
    isEtf: true,
    expectedReturnAnnual: etf.expectedReturnAnnual,
    underlying: etf.underlying,
  };
};

export const INITIAL_HOLDINGS: HoldingItem[] = [
  // 1. TFSA Bucket (R101,445.10)
  demoEtf('h-etf5it', 'ETF5IT', 'TFSA', 45650.30),
  demoEtf('h-stxwdm', 'STXWDM', 'TFSA', 35505.78),
  demoEtf('h-stx40', 'STX40', 'TFSA', 20289.02),

  // 2. ZAR Taxable Bucket (R48,905.84)
  demoEtf('h-syg500', 'SYG500', 'ZAR', 24452.92),
  {
    id: 'h-cpi',
    ticker: 'CPI',
    name: 'Capitec Bank Holdings Ltd',
    bucket: 'ZAR',
    valueZar: 14671.75,
    isEtf: false,
    expectedReturnAnnual: 14.5,
    underlying: [
      { ticker: 'CPI', name: 'Capitec Bank Holdings', percentage: 100.0, country: 'ZA', sector: 'Financial Services' },
    ],
  },
  {
    id: 'h-shp',
    ticker: 'SHP',
    name: 'Shoprite Holdings Ltd',
    bucket: 'ZAR',
    valueZar: 9781.17,
    isEtf: false,
    expectedReturnAnnual: 10.5,
    underlying: [
      { ticker: 'SHP', name: 'Shoprite Holdings', percentage: 100.0, country: 'ZA', sector: 'Consumer Staples' },
    ],
  },

  // 3. USD Offshore Bucket (R34,131.30 | $2,133.41 across 6 exact stocks)
  {
    id: 'h-mu',
    ticker: 'MU',
    name: 'Micron Technology Inc',
    bucket: 'USD',
    valueZar: 9511.90,
    valueUsd: 594.55,
    pnlUsd: -66.85,
    pnlPercent: -10.11,
    isEtf: false,
    expectedReturnAnnual: 17.0,
    underlying: [
      { ticker: 'MU', name: 'Micron Technology', percentage: 100.0, country: 'US', sector: 'Semiconductors' },
    ],
  },
  {
    id: 'h-nok',
    ticker: 'NOK',
    name: 'Nokia Corp ADR',
    bucket: 'USD',
    valueZar: 5643.94,
    valueUsd: 352.78,
    pnlUsd: -1.34,
    pnlPercent: -0.38,
    isEtf: false,
    expectedReturnAnnual: 9.0,
    underlying: [
      { ticker: 'NOK', name: 'Nokia Corp ADR', percentage: 100.0, country: 'Global', sector: 'Telecommunications' },
    ],
  },
  {
    id: 'h-amzn',
    ticker: 'AMZN',
    name: 'Amazon.com Inc',
    bucket: 'USD',
    valueZar: 5087.83,
    valueUsd: 318.02,
    pnlUsd: 25.02,
    pnlPercent: 8.54,
    isEtf: false,
    expectedReturnAnnual: 16.5,
    underlying: [
      { ticker: 'AMZN', name: 'Amazon.com Inc', percentage: 100.0, country: 'US', sector: 'E-Commerce & Cloud' },
    ],
  },
  {
    id: 'h-nvda',
    ticker: 'NVDA',
    name: 'Nvidia Corp',
    bucket: 'USD',
    valueZar: 4963.36,
    valueUsd: 310.24,
    pnlUsd: 26.96,
    pnlPercent: 9.52,
    isEtf: false,
    expectedReturnAnnual: 22.0,
    underlying: [
      { ticker: 'NVDA', name: 'Nvidia Corp', percentage: 100.0, country: 'US', sector: 'Semiconductors' },
    ],
  },
  {
    id: 'h-be',
    ticker: 'BE',
    name: 'Bloom Energy Corp',
    bucket: 'USD',
    valueZar: 4827.37,
    valueUsd: 301.74,
    pnlUsd: -30.11,
    pnlPercent: -9.07,
    isEtf: false,
    expectedReturnAnnual: 14.0,
    underlying: [
      { ticker: 'BE', name: 'Bloom Energy Corp', percentage: 100.0, country: 'US', sector: 'Clean Energy & Fuel Cells' },
    ],
  },
  {
    id: 'h-hood',
    ticker: 'HOOD',
    name: 'Robinhood Markets Inc',
    bucket: 'USD',
    valueZar: 4096.90,
    valueUsd: 256.08,
    pnlUsd: -36.92,
    pnlPercent: -12.60,
    isEtf: false,
    expectedReturnAnnual: 15.0,
    underlying: [
      { ticker: 'HOOD', name: 'Robinhood Markets Inc', percentage: 100.0, country: 'US', sector: 'Fintech & Brokerage' },
    ],
  },
];

export const USD_EXCHANGE_RATE = 16.00;
export const DEMO_CASH_ZAR = 345.91;
export const DEFAULT_MONTHLY_DEPOSIT_ZAR = 3833.33; // R46,000 / 12 (New SA TFSA Limit)
export const R1_MILLION_TARGET = 1000000;
export const USER_CURRENT_AGE = 21.0;
const BIG_THREE_TICKERS = ['NVDA', 'MSFT', 'AAPL'];

/**
 * Converts an effective annual rate (0.22 = 22% p.a.) to the exact equivalent monthly rate,
 * so that 12 months of compounding gives back exactly 1 + annualRate.
 * Never use annualRate / 12: at 22% p.a. that compounds to 24.36% p.a. effective.
 */
export function monthlyRateFromAnnual(annualRate: number): number {
  return Math.pow(1 + annualRate, 1 / 12) - 1;
}

// Never -0: a sum that rounds to nothing is plain zero
const roundCents = (amount: number) => Math.round(amount * 100) / 100 + 0;

/**
 * Calculates bucket allocations as EasyEquities shows them
 */
export function calculateBuckets(holdings: HoldingItem[]): AccountBucket[] {
  const total = holdings.reduce((sum, h) => sum + h.valueZar, 0);

  const bucketMap: Record<BucketType, { value: number; name: string; fullName: string; flag: string; currency: string; tax: string; desc: string }> = {
    TFSA: {
      value: 0,
      name: 'TFSA',
      fullName: 'Tax-Free Savings Account',
      flag: '🇿🇦',
      currency: 'ZAR (Rand)',
      tax: '100% Tax Free',
      desc: `Annual cap ${randFigure(TFSA_ANNUAL_LIMIT)} / Lifetime ${randFigure(TFSA_LIFETIME_LIMIT)}. JSE-listed feeder ETFs.`,
    },
    ZAR: {
      value: 0,
      name: 'ZAR',
      fullName: 'EasyEquities ZAR Standard',
      flag: '🇿🇦',
      currency: 'ZAR (Rand)',
      tax: 'Taxable Account',
      desc: 'Subject to Capital Gains Tax (CGT) & Dividend Withholding Tax (20%).',
    },
    USD: {
      value: 0,
      name: 'USD',
      fullName: 'EasyEquities USD Offshore',
      flag: '🇺🇸',
      currency: 'USD ($)',
      tax: 'Direct Offshore',
      desc: 'Direct US equities via EasyEquities USD / DriveWealth custodian.',
    },
  };

  for (const h of holdings) {
    if (bucketMap[h.bucket]) {
      bucketMap[h.bucket].value += h.valueZar;
    }
  }

  return (['TFSA', 'ZAR', 'USD'] as BucketType[]).map((id) => {
    const b = bucketMap[id];
    const pct = total > 0 ? (b.value / total) * 100 : 0;
    return {
      id,
      name: b.name,
      fullName: b.fullName,
      valueZar: Number(b.value.toFixed(2)),
      percentage: Number(pct.toFixed(2)),
      flag: b.flag,
      currencyLabel: b.currency,
      taxStatus: b.tax,
      description: b.desc,
    };
  });
}

/**
 * Unpacks all ETFs and merges underlying individual stocks across all 3 buckets
 */
export function calculateLookThrough(holdings: HoldingItem[]): {
  totalPortfolioValue: number;
  mergedCompanies: MergedUnderlyingCompany[];
  geographicSplit: GeographicSplit;
  topOverlaps: OverlapItem[];
  bigThreeTechPercentage: number;
} {
  const totalPortfolioValue = holdings.reduce((sum, h) => sum + h.valueZar, 0);
  const companyMap = new Map<string, MergedUnderlyingCompany>();

  for (const holding of holdings) {
    for (const under of holding.underlying) {
      const shareValue = (holding.valueZar * under.percentage) / 100;
      const key = under.ticker;

      if (!companyMap.has(key)) {
        companyMap.set(key, {
          ticker: under.ticker,
          name: under.name,
          country: under.country,
          sector: under.sector,
          totalValueZar: 0,
          percentageOfPortfolio: 0,
          sources: [],
        });
      }

      const entry = companyMap.get(key)!;
      entry.totalValueZar += shareValue;
      entry.sources.push({
        holdingId: holding.id,
        holdingTicker: holding.ticker,
        bucket: holding.bucket,
        holdingName: holding.name,
        contributionZar: shareValue,
        shareOfHolding: under.percentage,
      });
    }
  }

  // Calculate percentage of portfolio and sort descending
  const mergedCompanies = Array.from(companyMap.values()).map((c) => ({
    ...c,
    percentageOfPortfolio: totalPortfolioValue > 0 ? Number(((c.totalValueZar / totalPortfolioValue) * 100).toFixed(2)) : 0,
    totalValueZar: Number(c.totalValueZar.toFixed(2)),
  })).sort((a, b) => b.totalValueZar - a.totalValueZar);

  // Geographic split
  let localValueZar = 0;
  let offshoreValueZar = 0;

  for (const c of mergedCompanies) {
    if (c.country === 'ZA') {
      localValueZar += c.totalValueZar;
    } else {
      offshoreValueZar += c.totalValueZar;
    }
  }

  const localPercent = totalPortfolioValue > 0 ? Number(((localValueZar / totalPortfolioValue) * 100).toFixed(1)) : 0;
  const offshorePercent = totalPortfolioValue > 0 ? Number(((offshoreValueZar / totalPortfolioValue) * 100).toFixed(1)) : 0;

  // Overlap detection
  const overlaps: OverlapItem[] = [];
  for (const c of mergedCompanies) {
    const bucketsSet = new Set(c.sources.map((s) => s.bucket));
    if (c.sources.length > 1 && !c.ticker.startsWith('OTHER_')) {
      overlaps.push({
        ticker: c.ticker,
        name: c.name,
        totalPercent: c.percentageOfPortfolio,
        totalZar: c.totalValueZar,
        bucketsCount: bucketsSet.size,
        holdingsCount: c.sources.length,
        occurrences: c.sources.map((s) => ({
          holdingTicker: s.holdingTicker,
          bucket: s.bucket,
          valueZar: Number(s.contributionZar.toFixed(2)),
          percentOfHolding: s.shareOfHolding,
        })),
      });
    }
  }

  // Big Three Tech concentration (NVDA, MSFT, AAPL)
  const bigThreeVal = mergedCompanies
    .filter((c) => BIG_THREE_TICKERS.includes(c.ticker))
    .reduce((sum, c) => sum + c.totalValueZar, 0);

  const bigThreeTechPercentage = totalPortfolioValue > 0 ? Number(((bigThreeVal / totalPortfolioValue) * 100).toFixed(1)) : 0;

  return {
    totalPortfolioValue: Number(totalPortfolioValue.toFixed(2)),
    mergedCompanies,
    geographicSplit: {
      localValueZar: Number(localValueZar.toFixed(2)),
      localPercent,
      offshoreValueZar: Number(offshoreValueZar.toFixed(2)),
      offshorePercent,
    },
    topOverlaps: overlaps.sort((a, b) => b.totalPercent - a.totalPercent),
    bigThreeTechPercentage,
  };
}

/**
 * The split by account currency only: the Rand accounts (TFSA + ZAR) against the USD account, by
 * value. It says nothing about geography (a Rand feeder ETF can be all offshore); that is the
 * look-through split. The two percentages add to 100 when there is anything to split.
 */
export function accountCurrencySplit(holdings: HoldingItem[]): {
  zarValueZar: number;
  usdValueZar: number;
  zarPercent: number;
  usdPercent: number;
} {
  const zarValue = holdings.filter((h) => h.bucket !== 'USD').reduce((sum, h) => sum + h.valueZar, 0);
  const usdValue = holdings.filter((h) => h.bucket === 'USD').reduce((sum, h) => sum + h.valueZar, 0);
  const total = zarValue + usdValue;
  if (!(total > 0)) return { zarValueZar: 0, usdValueZar: 0, zarPercent: 0, usdPercent: 0 };
  const zarPercent = Number(((zarValue / total) * 100).toFixed(1));
  return {
    zarValueZar: roundCents(zarValue),
    usdValueZar: roundCents(usdValue),
    zarPercent,
    usdPercent: Number((100 - zarPercent).toFixed(1)),
  };
}

/**
 * Calculates current weighted expected annual return of user's portfolio
 */
export function calculateCurrentExpectedReturn(holdings: HoldingItem[]): number {
  const totalVal = holdings.reduce((sum, h) => sum + h.valueZar, 0);
  if (totalVal <= 0) return 14.8;

  let weightedSum = 0;
  for (const h of holdings) {
    const ret = h.expectedReturnAnnual ?? (h.isEtf ? 14.0 : 15.0);
    weightedSum += h.valueZar * ret;
  }

  return Number((weightedSum / totalVal).toFixed(1));
}

/**
 * Solve time in years to reach a target milestone amount M given balance P0, monthly deposit C, and annual net rate r
 */
export function calculateYearsToMilestone(
  currentBalanceZar: number,
  monthlyDepositZar: number,
  annualReturnRate: number,
  milestoneTargetZar: number
): number {
  if (currentBalanceZar >= milestoneTargetZar) return 0;
  if (annualReturnRate <= 0 && monthlyDepositZar <= 0) return 99;

  const rMonthly = monthlyRateFromAnnual(annualReturnRate);

  if (rMonthly <= 0) {
    return Number(((milestoneTargetZar - currentBalanceZar) / (monthlyDepositZar * 12)).toFixed(1));
  }

  const pmtOverR = monthlyDepositZar / rMonthly;
  const numerator = Math.log((milestoneTargetZar + pmtOverR) / (currentBalanceZar + pmtOverR));
  const denominator = Math.log(1 + rMonthly);

  const months = numerator / denominator;
  return Number(Math.max(0, months / 12).toFixed(1));
}

/**
 * Calculate R1 Million Accelerator trajectory summary for persistent hero card
 */
export function calculateR1MAccelerator(
  holdings: HoldingItem[],
  monthlyDepositZar = DEFAULT_MONTHLY_DEPOSIT_ZAR
): {
  currentValueZar: number;
  progressPercent: number;
  currentExpectedReturn: number;
  currentYearsToR1M: number;
  currentAgeAtR1M: number;
  optimizedYearsToR1M: number;
  optimizedAgeAtR1M: number;
  yearsShaved: number;
} {
  const currentValueZar = holdings.reduce((sum, h) => sum + h.valueZar, 0);
  const progressPercent = Number(((currentValueZar / R1_MILLION_TARGET) * 100).toFixed(1));
  const currentExpectedReturn = calculateCurrentExpectedReturn(holdings);

  // Current baseline trajectory (weighted expected return minus ~1.3% fee & tax drag)
  const currentNetAnnual = (currentExpectedReturn - 1.3) / 100;
  const currentYearsToR1M = calculateYearsToMilestone(currentValueZar, monthlyDepositZar, currentNetAnnual, R1_MILLION_TARGET);
  const currentAgeAtR1M = Number((USER_CURRENT_AGE + currentYearsToR1M).toFixed(1));

  // Optimized trajectory (maxing R46k/yr TFSA, low-cost ETF core & eliminating duplicate tax drag -> ~18.5% net)
  const optimizedNetAnnual = 0.185;
  const optimizedYearsToR1M = calculateYearsToMilestone(currentValueZar, monthlyDepositZar, optimizedNetAnnual, R1_MILLION_TARGET);
  const optimizedAgeAtR1M = Number((USER_CURRENT_AGE + optimizedYearsToR1M).toFixed(1));
  const yearsShaved = Number(Math.max(0, currentYearsToR1M - optimizedYearsToR1M).toFixed(1));

  return {
    currentValueZar: Number(currentValueZar.toFixed(2)),
    progressPercent,
    currentExpectedReturn,
    currentYearsToR1M,
    currentAgeAtR1M,
    optimizedYearsToR1M,
    optimizedAgeAtR1M,
    yearsShaved,
  };
}

/**
 * Calculates ETF fee drag, taxable account leak, and exact years delayed to R1M
 */
export function calculateFeeAndTaxLeakage(
  inputs: FeeLeakageInputs,
  currentHoldings: HoldingItem[]
): FeeLeakageResult {
  const { monthlyContributionZar, horizonYears, expectedReturnAnnual } = inputs;
  const months = horizonYears * 12;

  let etfValue = 0;
  let weightedTerSum = 0;
  for (const h of currentHoldings) {
    if (h.isEtf && h.ter) {
      etfValue += h.valueZar;
      weightedTerSum += h.valueZar * (h.ter / 100);
    }
  }
  const effectiveAverageTer = etfValue > 0 ? (weightedTerSum / etfValue) : 0.003;
  const optimizedTer = 0.0012;
  const taxableDragAnnual = 0.009; // 0.90% annual drag from CGT and 20% DWT on duplicate ZAR taxable

  const currentTotal = currentHoldings.reduce((s, h) => s + h.valueZar, 0);

  const currentNetAnnual = expectedReturnAnnual / 100 - effectiveAverageTer - (taxableDragAnnual * 0.35);
  const currentMonthlyNet = monthlyRateFromAnnual(currentNetAnnual);

  const optimizedNetAnnual = expectedReturnAnnual / 100 - optimizedTer;
  const optimizedMonthlyNet = monthlyRateFromAnnual(optimizedNetAnnual);

  const grossMonthly = monthlyRateFromAnnual(expectedReturnAnnual / 100);

  const calculateFv = (monthlyRate: number) => {
    const fvCurrent = currentTotal * Math.pow(1 + monthlyRate, months);
    const fvContrib = monthlyRate > 0
      ? monthlyContributionZar * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate)
      : monthlyContributionZar * months;
    return fvCurrent + fvContrib;
  };

  const projectedValue = calculateFv(currentMonthlyNet);
  const optimizedValue = calculateFv(optimizedMonthlyNet);
  const grossValue = calculateFv(grossMonthly);

  const valueWithOnlyFees = calculateFv(monthlyRateFromAnnual(expectedReturnAnnual / 100 - effectiveAverageTer));
  const lostToEtfFees = Math.max(0, grossValue - valueWithOnlyFees);
  const lostToTaxDrag = Math.max(0, optimizedValue - projectedValue - (lostToEtfFees * 0.25));
  const totalLeakage = Math.max(0, optimizedValue - projectedValue);

  // Time delayed to R1 Million
  const currentYearsToR1M = calculateYearsToMilestone(currentTotal, monthlyContributionZar, currentNetAnnual, R1_MILLION_TARGET);
  const optimizedYearsToR1M = calculateYearsToMilestone(currentTotal, monthlyContributionZar, optimizedNetAnnual, R1_MILLION_TARGET);
  const yearsShavedToR1M = Number(Math.max(0.2, currentYearsToR1M - optimizedYearsToR1M).toFixed(1));

  return {
    projectedPortfolioValue: Math.round(projectedValue),
    lostToEtfFees: Math.round(lostToEtfFees),
    lostToTaxDrag: Math.round(lostToTaxDrag),
    totalLeakage: Math.round(totalLeakage),
    optimizedValue: Math.round(optimizedValue),
    effectiveAverageTer: Number((effectiveAverageTer * 100).toFixed(2)),
    currentYearsToR1M,
    optimizedYearsToR1M,
    yearsShavedToR1M,
  };
}

const MILESTONE_SEARCH_YEARS = 100;

/**
 * All Accounts compounding simulator, run month by month at the exact monthly rate.
 * Deposits land at the start of their period: every month (monthly), the first month
 * of every year (annual), or once in month 1 (lump sum).
 * Years to milestone keeps the same plan running past the horizon (up to 100 years).
 */
export function simulateAllAccounts(inputs: AllAccountsInputs): AllAccountsResult {
  const {
    startingBalanceZar,
    contributionFrequency,
    contributionAmountZar,
    horizonYears,
    expectedReturnAnnual,
    milestoneTargetZar = R1_MILLION_TARGET,
    currentAge = USER_CURRENT_AGE,
  } = inputs;

  const monthlyRate = monthlyRateFromAnnual(expectedReturnAnnual / 100);
  const horizonMonths = Math.max(1, Math.round(horizonYears * 12));
  const searchMonths = Math.max(horizonMonths, MILESTONE_SEARCH_YEARS * 12);
  const amount = Math.max(0, contributionAmountZar);

  let balance = Math.max(0, startingBalanceZar);
  let newContributions = 0;
  let futureValue = balance;
  let milestoneMonths: number | null = balance >= milestoneTargetZar ? 0 : null;

  for (let m = 1; m <= searchMonths; m++) {
    const isFirstMonthOfYear = (m - 1) % 12 === 0;
    let deposit = 0;
    if (contributionFrequency === 'monthly') deposit = amount;
    else if (contributionFrequency === 'annual') deposit = isFirstMonthOfYear ? amount : 0;
    else deposit = m === 1 ? amount : 0;

    balance += deposit;
    if (m <= horizonMonths) newContributions += deposit;
    if (milestoneMonths === null && balance >= milestoneTargetZar) milestoneMonths = m - 1;

    const grown = balance * (1 + monthlyRate);
    if (milestoneMonths === null && grown >= milestoneTargetZar) {
      // Exact point within this month where compounding crosses the milestone
      milestoneMonths = m - 1 + Math.log(milestoneTargetZar / balance) / Math.log(1 + monthlyRate);
    }
    balance = grown;

    if (m === horizonMonths) futureValue = balance;
    if (m >= horizonMonths && milestoneMonths !== null) break;
  }

  const totalContributions = Math.max(0, startingBalanceZar) + newContributions;
  const totalGrowth = futureValue - totalContributions;
  const yearsToMilestone = milestoneMonths === null ? null : Number((milestoneMonths / 12).toFixed(1));

  return {
    futureValueZar: roundCents(futureValue),
    totalContributionsZar: roundCents(totalContributions),
    newContributionsZar: roundCents(newContributions),
    totalGrowthZar: roundCents(totalGrowth),
    roiPercent: totalContributions > 0 ? Number(((totalGrowth / totalContributions) * 100).toFixed(1)) : 0,
    milestoneTargetZar,
    yearsToMilestone,
    ageAtMilestone: yearsToMilestone === null ? null : Number((currentAge + yearsToMilestone).toFixed(1)),
  };
}

// Every money formatter puts the sign before the currency: "−R1 122", never "R-1 122"; an amount that
// rounds to nothing has no sign
const MINUS = '−';
const signed = (amount: number, decimals: number, text: string) =>
  amount < 0 && Math.round(Math.abs(amount) * 10 ** decimals) > 0 ? `${MINUS}${text}` : text;

/**
 * Format Rand currency with South African conventions: "R36 000,00", "−R62 080,00"
 */
export function formatZar(amount: number, hideAmount = false): string {
  if (hideAmount) return '••••••';
  const text = `R${Math.abs(amount).toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return signed(amount, 2, text);
}

/** The same as formatZar, which now puts the minus first itself; kept for existing imports */
export function formatZarMinus(amount: number, hideAmount = false): string {
  return formatZar(amount, hideAmount);
}

/** The same as formatUsd ("−$5.00"); kept for existing imports */
export function formatUsdMinus(amount: number, hideAmount = false): string {
  return formatUsd(amount, hideAmount);
}

export function formatCompactZar(amount: number, hideAmount = false): string {
  if (hideAmount) return '••••';
  const size = Math.abs(amount);
  const text =
    size >= 1_000_000_000 ? `R${(size / 1_000_000_000).toFixed(2)}B`
      : size >= 1_000_000 ? `R${(size / 1_000_000).toFixed(2)}M`
        : size >= 1_000 ? `R${(size / 1_000).toFixed(1)}k`
          : `R${size.toFixed(0)}`;
  return signed(amount, size >= 1_000 ? 2 : 0, text);
}

/**
 * Converts between Rands and dollars at the app's exchange rate (R16.00/$ by default)
 */
export function convertCurrency(amount: number, from: 'USD' | 'ZAR', to: 'USD' | 'ZAR', usdRate = USD_EXCHANGE_RATE): number {
  if (from === to) return amount;
  return from === 'USD' ? amount * usdRate : amount / usdRate;
}

/** A holding in Rands, or in dollars: its own statement dollar value when it has one, else its Rands / R16.00 */
export function holdingValueIn(holding: HoldingItem, currency: 'USD' | 'ZAR'): number {
  if (currency === 'ZAR') return holding.valueZar;
  return holding.valueUsd ?? roundCents(convertCurrency(holding.valueZar, 'ZAR', 'USD'));
}

export function formatWholeZar(amount: number, hideAmount = false): string {
  if (hideAmount) return '••••••';
  return signed(amount, 0, `R${Math.round(Math.abs(amount)).toLocaleString('en-ZA')}`);
}

/**
 * Reads a number typed into a value pill: "3833.33", "3 833,33", "R46,000", "21.5%" or "42 yrs".
 * A comma followed by one or two final digits is a decimal comma; any other comma groups thousands.
 */
export function parseTypedNumber(text: string): number | null {
  let cleaned = text.replace(/[^\d.,-]/g, '');
  if (cleaned.includes('.')) cleaned = cleaned.replace(/,/g, '');
  else cleaned = cleaned.replace(/,(?=\d{1,2}$)/, '.').replace(/,/g, '');
  if (!/\d/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Rounds a typed value to the field's precision and keeps it inside the slider's range */
export function clampTypedNumber(value: number, min: number, max: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.min(max, Math.max(min, Math.round(value * factor) / factor));
}

export function formatPercent(value: number): string {
  return `${value.toFixed(1)}%`;
}

export function formatUsd(amount: number, hideAmount = false): string {
  if (hideAmount) return '••••••';
  const text = `$${Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return signed(amount, 2, text);
}

// SARS figures come from sarsTaxConfig.ts (the 2026/27 tax year); these names keep the rest of the app unchanged
export const TFSA_LIFETIME_CAP_ZAR = TFSA_LIFETIME_LIMIT;
export const TFSA_ANNUAL_LIMIT_ZAR = TFSA_ANNUAL_LIMIT;
export const TFSA_MONTHLY_LIMIT_ZAR = Math.floor((TFSA_ANNUAL_LIMIT / 12) * 100) / 100; // R46,000 / 12 = R3,833.33
export const CGT_ANNUAL_EXCLUSION_ZAR = CGT_ANNUAL_EXCLUSION; // R50,000 from 2026/27
export const CGT_MAX_EFFECTIVE_RATE = 0.18; // 40% inclusion x 45% top marginal rate
export const SA_CPI_INFLATION = 0.055;

/**
 * Converts a nominal amount `years` from now into today's Rands at a constant CPI rate.
 */
export function toTodaysRands(amount: number, years: number, inflationRate = SA_CPI_INFLATION): number {
  return amount / Math.pow(1 + inflationRate, years);
}

/**
 * SARS TFSA lifetime simulator, run month by month at the exact monthly rate.
 * Deposits land at the start of every month (monthly) or the first month of every year (annual).
 * Every deposit is capped so the year's deposits never pass R46,000 and lifetime
 * deposits (past + new) never pass R500,000. Once the lifetime cap is hit, all
 * further deposits are R0 and the balance keeps compounding for the rest of the horizon.
 */
export function calculateTfsaLifetimeCompounding(
  inputs: TfsaLifetimeInputs
): TfsaLifetimeResult {
  const {
    currentTfsaBalanceZar,
    pastLifetimeContributedZar,
    contributionFrequency,
    contributionAmountZar,
    horizonYears,
    expectedReturnAnnual,
    currentAge = USER_CURRENT_AGE,
    inflationRate = SA_CPI_INFLATION,
    effectiveCgtRate = CGT_MAX_EFFECTIVE_RATE,
  } = inputs;

  const monthlyRate = monthlyRateFromAnnual(expectedReturnAnnual / 100);
  const totalMonths = Math.max(1, Math.round(horizonYears * 12));
  const amount = Math.max(0, contributionAmountZar);
  const startingBalance = Math.max(0, currentTfsaBalanceZar);

  let balance = startingBalance;
  let cumulative = Math.min(TFSA_LIFETIME_CAP_ZAR, Math.max(0, pastLifetimeContributedZar));
  let capReachedMonth: number | null = cumulative >= TFSA_LIFETIME_CAP_ZAR ? 0 : null;
  let contributedThisYear = 0;
  let newContributionsToday = 0;
  const yearly: TfsaYearRow[] = [];

  for (let m = 1; m <= totalMonths; m++) {
    const isFirstMonthOfYear = (m - 1) % 12 === 0;
    if (isFirstMonthOfYear) contributedThisYear = 0;

    const requested = contributionFrequency === 'monthly' || isFirstMonthOfYear ? amount : 0;

    const deposit = roundCents(Math.max(0, Math.min(
      requested,
      TFSA_ANNUAL_LIMIT_ZAR - contributedThisYear,
      TFSA_LIFETIME_CAP_ZAR - cumulative,
    )));

    if (deposit > 0) {
      contributedThisYear = roundCents(contributedThisYear + deposit);
      cumulative = roundCents(cumulative + deposit);
      newContributionsToday += toTodaysRands(deposit, (m - 1) / 12, inflationRate);
      if (capReachedMonth === null && cumulative >= TFSA_LIFETIME_CAP_ZAR) capReachedMonth = m;
    }

    balance = (balance + deposit) * (1 + monthlyRate);

    if (m % 12 === 0 || m === totalMonths) {
      const year = Math.ceil(m / 12);
      yearly.push({
        year,
        age: Number((currentAge + m / 12).toFixed(1)),
        contributedZar: contributedThisYear,
        cumulativeLifetimeContributedZar: cumulative,
        balanceZar: roundCents(balance),
      });
    }
  }

  const pastContributed = Math.min(TFSA_LIFETIME_CAP_ZAR, Math.max(0, pastLifetimeContributedZar));
  // SARS taxes the nominal gain (no inflation indexing), above the R40,000 annual exclusion
  const taxableGain = Math.max(0, balance - cumulative - CGT_ANNUAL_EXCLUSION_ZAR);
  const horizon = totalMonths / 12;

  const figures = (
    finalValue: number,
    contributed: number,
    newContributions: number,
    taxable: number,
    capBalance: number | null,
  ): TfsaRandsFigures => {
    const growth = finalValue - contributed;
    return {
      finalValueZar: roundCents(finalValue),
      roiPercent: contributed > 0 ? Number(((growth / contributed) * 100).toFixed(1)) : 0,
      totalContributedZar: roundCents(contributed),
      newContributionsZar: roundCents(newContributions),
      totalGrowthZar: roundCents(growth),
      taxableGainZar: roundCents(taxable),
      cgtSavedZar: roundCents(effectiveCgtRate * taxable),
      balanceWhenCappedZar: capBalance === null ? null : roundCents(capBalance),
      untouchedGrowthMultiple: capBalance !== null && capBalance > 0 && untouchedMonths > 0 ? finalValue / capBalance : null,
    };
  };

  // A deposit lands at the start of its month, so month m is (m - 1) months from today
  const capReachedYear = capReachedMonth === null ? null : Math.ceil(capReachedMonth / 12);
  const ageAtCapReached = capReachedMonth === null
    ? null
    : Number((currentAge + Math.max(0, capReachedMonth - 1) / 12).toFixed(1));

  // Phase 2: from the end of the cap year (or today, if already capped) it is pure compounding
  const balanceWhenCapped = capReachedYear === null
    ? null
    : capReachedYear === 0
      ? startingBalance
      : yearly.find((row) => row.year === capReachedYear)?.balanceZar ?? null;
  const untouchedMonths = capReachedYear === null ? 0 : Math.max(0, totalMonths - capReachedYear * 12);

  return {
    ...figures(balance, cumulative, cumulative - pastContributed, taxableGain, balanceWhenCapped),
    // Every figure in today's Rands: the cap-year balance is discounted from the end of its year,
    // so its growth multiple is the real one (nominal multiple / CPI over the untouched years)
    todaysRands: figures(
      toTodaysRands(balance, horizon, inflationRate),
      pastContributed + newContributionsToday,
      newContributionsToday,
      toTodaysRands(taxableGain, horizon, inflationRate),
      balanceWhenCapped === null ? null : toTodaysRands(balanceWhenCapped, capReachedYear ?? 0, inflationRate),
    ),
    capReachedMonth,
    capReachedYear,
    ageAtCapReached,
    remainingLifetimeRoomZar: roundCents(TFSA_LIFETIME_CAP_ZAR - cumulative),
    untouchedYears: untouchedMonths / 12,
    yearly,
  };
}

/* ------------------------------ Annual leakage ------------------------------ */

// 0.20%: about what the cheapest JSE-listed feeder equivalents cost, which a TFSA can actually hold.
// A 0.12% global ETF is not available inside a SA TFSA; direct USD ETFs only suit taxable overflow.
export const JSE_FEEDER_BENCHMARK_TER = 0.0020;
const USD_CUSTODY_DRAG_ZAR = 140; // ~R140/yr USD custodian drag
export const DIVIDEND_WITHHOLDING_TAX = 0.20; // SARS dividends tax
export const US_DIVIDEND_WITHHOLDING_TAX = 0.15; // US treaty rate for SA residents
// Illustrative turnover: about 1/30 of the taxable account realised as gains a year (0.6% of value at the 18% top rate)
const ILLUSTRATIVE_REALISED_GAIN_SHARE = 1 / 30;

/** A sector or theme ETF (ETF5IT is all US tech): the 0.20% broad-market feeders aren't the same exposure */
export function isSectorEtf(holding: HoldingItem): boolean {
  return holding.isEtf === true && JSE_ETF_REGISTRY.some((e) => e.ticker === holding.ticker && e.sector !== undefined);
}

/**
 * Avoidable fee and tax friction a year: each ETF's TER above the 0.20% JSE feeder benchmark
 * (plus USD custody) and dividend tax and turnover CGT on the taxable ZAR account
 */
/**
 * A year of avoidable friction, each part on its own:
 * - ETF fee drag: strictly (TER − 0.20% JSE feeder benchmark) x each ETF's market value, an ETF held in
 *   two accounts counted once with both values. Sector ETFs (ETF5IT) are flagged: no cheaper JSE
 *   equivalent of the same sector exists, the gap is the price of the sector bet.
 * - USD custody: the USD account's own cost, not an ETF fee.
 * - ZAR wrapper: the 20% SARS dividends tax on the ZAR account's estimated dividends (the same yields as
 *   the Dividend Calendar), and separately an illustrative turnover CGT at the investor's bracket, which
 *   only applies to gains realised above the R40,000 annual exclusion, so it is never added to the total.
 */
export function calculateAnnualLeakage(holdings: HoldingItem[], effectiveCgtRate = CGT_MAX_EFFECTIVE_RATE): AnnualLeakage {
  const etfHoldings = holdings.filter((h) => h.isEtf && h.ter);
  const totalEtfValue = etfHoldings.reduce((sum, h) => sum + h.valueZar, 0);
  const terDrag = etfHoldings.reduce((sum, h) => sum + h.valueZar * ((h.ter || 0) / 100), 0);

  const lines = new Map<string, EtfFeeLine>();
  for (const h of etfHoldings) {
    const excess = (h.ter || 0) / 100 - JSE_FEEDER_BENCHMARK_TER;
    if (excess <= 1e-9) continue;
    const line = lines.get(h.ticker) ?? {
      ticker: h.ticker,
      name: h.name,
      terPercent: h.ter || 0,
      valueZar: 0,
      excessPercent: Number((excess * 100).toFixed(2)),
      dragZar: 0,
      sectorEtf: isSectorEtf(h),
    };
    line.valueZar += h.valueZar;
    line.dragZar += h.valueZar * excess;
    lines.set(h.ticker, line);
  }
  const etfFeeLines = [...lines.values()]
    .map((l) => ({ ...l, valueZar: roundCents(l.valueZar), dragZar: roundCents(l.dragZar) }))
    .sort((a, b) => b.dragZar - a.dragZar);
  const etfFeeDrag = [...lines.values()].reduce((sum, l) => sum + l.dragZar, 0);
  const custody = holdings.some((h) => h.bucket === 'USD') ? USD_CUSTODY_DRAG_ZAR : 0;

  const zarHoldings = holdings.filter((h) => h.bucket === 'ZAR');
  const taxableZarValue = zarHoldings.reduce((sum, h) => sum + h.valueZar, 0);
  const dividendTax = zarHoldings.reduce(
    (sum, h) => sum + h.valueZar * ((DIVIDEND_PROFILES[h.ticker]?.yieldPercent ?? 0) / 100) * DIVIDEND_WITHHOLDING_TAX,
    0
  );
  const illustrativeCgt = taxableZarValue * ILLUSTRATIVE_REALISED_GAIN_SHARE * effectiveCgtRate;

  return {
    etfFeeDragZar: roundCents(etfFeeDrag),
    etfFeeLines,
    usdCustodyZar: custody,
    weightedEtfTerPercent: totalEtfValue > 0 ? Number(((terDrag / totalEtfValue) * 100).toFixed(2)) : 0,
    taxableZarValueZar: roundCents(taxableZarValue),
    dividendTaxZar: roundCents(dividendTax),
    illustrativeCgtZar: roundCents(illustrativeCgt),
    taxWrapperDragZar: roundCents(dividendTax),
    totalZar: roundCents(etfFeeDrag + custody + dividendTax),
  };
}

/* -------------------- Pro: SARS 28 Feb CGT Shield & Tax-Loss Harvester -------------------- */

export const MIN_HARVEST_LOSS_ZAR = 100; // smaller losses rarely cover the costs of selling and buying back
export const EASYEQUITIES_ROUND_TRIP_COST = 0.006; // ~0.60% brokerage, fees and spread to sell and buy back

export { CGT_INCLUSION_RATE }; // 40% of an individual's net capital gain is taxable income (sarsTaxConfig.ts)

const sarsBracket = (marginalPercent: number) => ({
  label: `${marginalPercent}%`,
  band: `${marginalPercent}% marginal rate`,
  // 2026/27 taxable income for this rate: "R1 – R245,100"
  incomeRange: bracketIncomeRange(SARS_BRACKETS_2026_27.find((b) => b.ratePercent === marginalPercent)!),
  marginalRate: marginalPercent / 100,
  // Exactly 40% inclusion x the marginal rate: 7.2% at 18% up to 18% at 45%
  effectiveRate: Number(((CGT_INCLUSION_RATE * marginalPercent) / 100).toFixed(4)),
});

/** The seven SARS marginal income tax rates, each with its exact effective CGT rate */
export const CGT_BRACKETS: Record<CgtBracketId, { label: string; band: string; incomeRange: string; marginalRate: number; effectiveRate: number }> = {
  '18': sarsBracket(18), // 7.2%
  '26': sarsBracket(26), // 10.4%
  '31': sarsBracket(31), // 12.4%
  '36': sarsBracket(36), // 14.4%
  '39': sarsBracket(39), // 15.6%
  '41': sarsBracket(41), // 16.4%
  '45': sarsBracket(45), // 18%
};
export const CGT_BRACKET_IDS = Object.keys(CGT_BRACKETS) as CgtBracketId[];
export const DEFAULT_CGT_BRACKET: CgtBracketId = '18';

// Before each rate had its own option there were four bands; a saved band opens on its lowest rate
const LEGACY_CGT_BRACKETS: Record<string, CgtBracketId> = { starter: '18', mid: '31', upper: '39', top: '45' };

/** A saved bracket: one of the seven rates, or one of the old four bands (repaired by `cgtBracketFromSaved`) */
export const isSavedCgtBracket = (value: unknown): value is CgtBracketId =>
  typeof value === 'string' && (value in CGT_BRACKETS || value in LEGACY_CGT_BRACKETS);

export function cgtBracketFromSaved(value: string): CgtBracketId {
  if (value in CGT_BRACKETS) return value as CgtBracketId;
  return LEGACY_CGT_BRACKETS[value] ?? DEFAULT_CGT_BRACKET;
}

/**
 * Last day of the SARS tax year (1 March to the end of February) that `today` falls in
 */
export function taxYearEnd(today: Date): Date {
  const endYear = today.getMonth() >= 2 ? today.getFullYear() + 1 : today.getFullYear();
  return new Date(endYear, 2, 0); // day 0 of March is the last day of February, leap years included
}

export function daysToTaxYearEnd(today: Date): number {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((taxYearEnd(today).getTime() - start.getTime()) / 86_400_000);
}

/**
 * Scans the taxable buckets for unrealised gains and losses and works out this tax year's CGT shield
 * at the investor's effective CGT rate (40% inclusion x marginal rate: 7.2% at 18% up to 18% at 45%).
 * - Gains that fit in what is left of the R40,000 annual exclusion can be realised (and bought back)
 *   tax-free, resetting their base cost; that shields the effective rate of them from future CGT.
 * - Harvested losses only save tax against realised gains above the exclusion. Below it, SARS first
 *   shrinks a net capital loss by the same R40,000, so the loss would not carry forward.
 * - A net loss already realised this year (from a synced statement) offsets gains first, so that much
 *   more gain fits tax-free on top of the R40,000.
 * Each harvest pays ~0.60% of the value traded in brokerage, fees and spread to sell and buy back,
 * so only the net saving counts, and a harvest that costs more than it shields counts as R0.
 * TFSA holdings are skipped: their growth is never taxed.
 */
export function calculateCgtShield(
  holdings: HoldingItem[],
  realisedGainsThisYearZar = 0,
  effectiveCgtRate = CGT_MAX_EFFECTIVE_RATE,
  usdRate = USD_EXCHANGE_RATE
): CgtShieldResult {
  const positions: CgtPosition[] = holdings
    .filter((h) => h.bucket !== 'TFSA' && h.pnlUsd !== undefined && h.pnlUsd !== 0)
    .map((h) => ({
      ticker: h.ticker,
      name: h.name,
      bucket: h.bucket,
      valueZar: h.valueZar,
      pnlUsd: h.pnlUsd!,
      pnlZar: roundCents(h.pnlUsd! * usdRate),
    }));

  const gains = positions.filter((p) => p.pnlZar > 0).sort((a, b) => b.pnlZar - a.pnlZar);
  const allLosses = positions.filter((p) => p.pnlZar < 0).sort((a, b) => a.pnlZar - b.pnlZar);
  const losses = allLosses.filter((p) => -p.pnlZar >= MIN_HARVEST_LOSS_ZAR);
  const tooSmallLosses = allLosses.filter((p) => -p.pnlZar < MIN_HARVEST_LOSS_ZAR);

  const realised = realisedGainsThisYearZar; // signed: negative is a net realised loss
  const exclusionUsed = Math.min(Math.max(realised, 0), CGT_ANNUAL_EXCLUSION_ZAR);
  const realisedLossOffset = Math.max(0, -realised);
  const exclusionRoom = CGT_ANNUAL_EXCLUSION_ZAR - exclusionUsed + realisedLossOffset;
  const unrealisedGains = gains.reduce((sum, p) => sum + p.pnlZar, 0);
  const harvestableLosses = -losses.reduce((sum, p) => sum + p.pnlZar, 0);

  const gainHarvest = Math.min(unrealisedGains, exclusionRoom);
  const realisedAboveExclusion = Math.max(0, realised - CGT_ANNUAL_EXCLUSION_ZAR);
  const lossOffset = Math.min(harvestableLosses, realisedAboveExclusion);
  const gainShield = effectiveCgtRate * gainHarvest;
  const lossSaving = effectiveCgtRate * lossOffset;

  // Selling and buying back only the part of each list that is actually needed
  const tradedValue = (positions: CgtPosition[], used: number, available: number) =>
    available > 0 ? positions.reduce((sum, p) => sum + p.valueZar, 0) * (used / available) : 0;
  const gainTradeValue = tradedValue(gains, gainHarvest, unrealisedGains);
  const gainBrokerage = EASYEQUITIES_ROUND_TRIP_COST * gainTradeValue;
  const lossBrokerage = EASYEQUITIES_ROUND_TRIP_COST * tradedValue(losses, lossOffset, harvestableLosses);
  const gainNet = gainShield - gainBrokerage;
  const lossNet = lossSaving - lossBrokerage;

  return {
    exclusionZar: CGT_ANNUAL_EXCLUSION_ZAR,
    realisedGainsZar: roundCents(realised),
    exclusionUsedZar: roundCents(exclusionUsed),
    exclusionRoomZar: roundCents(exclusionRoom),
    realisedLossOffsetZar: roundCents(realisedLossOffset),
    gains,
    losses,
    tooSmallLosses,
    unrealisedGainsZar: roundCents(unrealisedGains),
    harvestableLossesZar: roundCents(harvestableLosses),
    effectiveCgtRate,
    gainHarvestZar: roundCents(gainHarvest),
    gainHarvestCgtShieldedZar: roundCents(gainShield),
    gainHarvestTradeValueZar: roundCents(gainTradeValue),
    gainHarvestBrokerageZar: roundCents(gainBrokerage),
    gainHarvestNetZar: roundCents(gainNet),
    realisedAboveExclusionZar: roundCents(realisedAboveExclusion),
    lossOffsetZar: roundCents(lossOffset),
    lossHarvestCgtSavedZar: roundCents(lossSaving),
    lossHarvestBrokerageZar: roundCents(lossBrokerage),
    lossHarvestNetZar: roundCents(lossNet),
    totalCgtShieldZar: roundCents(Math.max(0, gainNet) + Math.max(0, lossNet)),
  };
}

/* ------------------------------ Subscription tiers ------------------------------ */

export const SUBSCRIPTION_MONTHLY_PRICE_ZAR: Record<SubscriptionTierId, number> = {
  free: 0,
  plus: 59,
  pro: 179,
};

export const ANNUAL_BILLING_DISCOUNT = 0.20;

/** What a tier costs on each billing period: annual billing takes 20% off twelve monthly payments */
export function subscriptionPricing(tier: SubscriptionTierId, billing: BillingPeriod) {
  const monthlyPriceZar = SUBSCRIPTION_MONTHLY_PRICE_ZAR[tier];
  const listAnnualZar = monthlyPriceZar * 12;
  const annualCostZar = roundCents(billing === 'annual' ? listAnnualZar * (1 - ANNUAL_BILLING_DISCOUNT) : listAnnualZar);
  return {
    monthlyPriceZar,
    effectiveMonthlyZar: roundCents(annualCostZar / 12),
    annualCostZar,
    annualSavingZar: roundCents(listAnnualZar - annualCostZar),
  };
}

/**
 * "Does Pro pay for itself?": compares each tier's yearly cost on the chosen billing period with the
 * Rands a year its tools find in this portfolio. Plus finds the fee and tax leakage; Pro adds this
 * tax year's CGT shield. Recommends the best net value, with ties going to the cheaper tier, so Free
 * wins when no paid tier pays.
 */
export function recommendSubscriptionTier(
  annualLeakageZar: number,
  cgtShieldZar: number,
  billing: BillingPeriod = 'monthly'
): SubscriptionRecommendation {
  const savings: Record<SubscriptionTierId, number> = {
    free: 0,
    plus: Math.max(0, annualLeakageZar),
    pro: Math.max(0, annualLeakageZar) + Math.max(0, cgtShieldZar),
  };

  const tiers = (['free', 'plus', 'pro'] as SubscriptionTierId[]).map((tier) => {
    const pricing = subscriptionPricing(tier, billing);
    return {
      tier,
      billing,
      ...pricing,
      annualSavingsZar: roundCents(savings[tier]),
      netAnnualZar: roundCents(savings[tier] - pricing.annualCostZar),
    };
  });

  const recommended = tiers.reduce((best, t) => (t.netAnnualZar > best.netAnnualZar ? t : best)).tier;
  return { recommended, tiers };
}

/* ---------------------- Pro: Crash & Rand-Shock Stress Tester ---------------------- */

export const USD_ZAR_SHOCK_RANGE = { min: 14, max: 24 };
// Opens on a live scenario rather than an all-R0 "nothing happened" view
export const DEFAULT_STRESS_SCENARIO: { usdZarRate: number; scenario: DrawdownScenarioId } = { usdZarRate: 18.5, scenario: 'techBear' };

export const DRAWDOWN_SCENARIOS: Record<DrawdownScenarioId, { label: string; techDrop: number; otherDrop: number; description: string }> = {
  none: { label: 'None', techDrop: 0, otherDrop: 0, description: 'Exchange-rate move only' },
  correction: { label: '−10%', techDrop: 0.10, otherDrop: 0.10, description: '−10% correction: every share falls 10%' },
  techBear: { label: '−20% Tech', techDrop: 0.20, otherDrop: 0.10, description: '−20% tech drawdown: tech falls 20%, everything else 10%' },
  crash: { label: '−40%', techDrop: 0.40, otherDrop: 0.40, description: '−40% 2008/2022-style crash: every share falls 40%' },
};

const TECH_SECTOR_RE = /tech|software|semiconductor|electronics|interactive media|e-commerce|cloud|fintech/i;

const roundImpact = (before: number, after: number): StressImpact => ({
  beforeZar: roundCents(before),
  afterZar: roundCents(after),
  changeZar: roundCents(after - before),
});

/**
 * Re-prices every look-through company: the drawdown hits share prices (tech harder in a tech
 * bear market), then offshore companies are converted at the shocked USD/ZAR rate. SA companies
 * stay at today's Rand prices, so a weaker Rand lifts only the offshore part of the portfolio.
 */
export function stressTestPortfolio(
  holdings: HoldingItem[],
  usdZarRate: number,
  scenario: DrawdownScenarioId,
  baseRate = USD_EXCHANGE_RATE
): StressTestResult {
  const { techDrop, otherDrop } = DRAWDOWN_SCENARIOS[scenario];
  const fx = usdZarRate / baseRate;
  let before = 0;
  let after = 0;
  let marketOnly = 0;
  let fxOnly = 0;
  let offshore = 0;
  const buckets: Record<BucketType, { before: number; after: number }> = {
    TFSA: { before: 0, after: 0 },
    ZAR: { before: 0, after: 0 },
    USD: { before: 0, after: 0 },
  };

  const holdingImpacts: StressHoldingImpact[] = holdings.map((h) => {
    // Any part of the holding its look-through does not cover counts as a non-tech company in its own market
    const covered = h.underlying.reduce((sum, u) => sum + u.percentage, 0);
    const parts = [
      ...h.underlying.map((u) => ({ share: u.percentage / 100, isTech: TECH_SECTOR_RE.test(u.sector ?? ''), isOffshore: u.country !== 'ZA' })),
      ...(covered < 100 ? [{ share: (100 - covered) / 100, isTech: false, isOffshore: h.bucket === 'USD' }] : []),
    ];

    let holdingAfter = 0;
    for (const part of parts) {
      const value = h.valueZar * part.share;
      const priced = value * (1 - (part.isTech ? techDrop : otherDrop));
      const partFx = part.isOffshore ? fx : 1;
      holdingAfter += priced * partFx;
      marketOnly += priced;
      fxOnly += value * partFx;
      if (part.isOffshore) offshore += value;
    }

    before += h.valueZar;
    after += holdingAfter;
    buckets[h.bucket].before += h.valueZar;
    buckets[h.bucket].after += holdingAfter;
    return { holdingId: h.id, ticker: h.ticker, name: h.name, bucket: h.bucket, ...roundImpact(h.valueZar, holdingAfter) };
  });

  return {
    ...roundImpact(before, after),
    usdZarRate,
    baseUsdZarRate: baseRate,
    dollarMovePercent: Number(((fx - 1) * 100).toFixed(1)),
    scenario,
    offshorePercent: before > 0 ? Number(((offshore / before) * 100).toFixed(1)) : 0,
    changePercent: before > 0 ? Number((((after - before) / before) * 100).toFixed(1)) : 0,
    marketOnlyChangeZar: roundCents(marketOnly - before),
    fxOnlyChangeZar: roundCents(fxOnly - before),
    cushionZar: roundCents(after - marketOnly),
    byBucket: {
      TFSA: roundImpact(buckets.TFSA.before, buckets.TFSA.after),
      ZAR: roundImpact(buckets.ZAR.before, buckets.ZAR.after),
      USD: roundImpact(buckets.USD.before, buckets.USD.after),
    },
    holdings: holdingImpacts.sort((a, b) => a.changeZar - b.changeZar),
  };
}

/* ------------------------- Plus: Dividend & Income Calendar ------------------------- */

interface DividendProfile {
  yieldPercent: number;
  payMonths: number[]; // 1 = January
  usWithholdingInFund?: boolean;
}

// Approximate trailing distribution yields and the months each usually pays. Planning estimates,
// not declared dividends: update them from the latest factsheets and SENS announcements.
export const DIVIDEND_PROFILES: Record<string, DividendProfile> = {
  STX40: { yieldPercent: 3.0, payMonths: [1, 4, 7, 10] },
  STXWDM: { yieldPercent: 1.4, payMonths: [5, 11], usWithholdingInFund: true },
  ETF5IT: { yieldPercent: 0.5, payMonths: [5, 11], usWithholdingInFund: true },
  SYG500: { yieldPercent: 1.1, payMonths: [3, 6, 9, 12], usWithholdingInFund: true },
  CPI: { yieldPercent: 1.8, payMonths: [6, 12] },
  SHP: { yieldPercent: 2.6, payMonths: [4, 10] },
  MU: { yieldPercent: 0.4, payMonths: [1, 4, 7, 10] },
  NVDA: { yieldPercent: 0.03, payMonths: [3, 6, 9, 12] },
  NOK: { yieldPercent: 2.8, payMonths: [2, 5, 8, 11] },
  MSFT: { yieldPercent: 0.7, payMonths: [3, 6, 9, 12] },
  AAPL: { yieldPercent: 0.4, payMonths: [2, 5, 8, 11] },
  AMZN: { yieldPercent: 0, payMonths: [] },
  BE: { yieldPercent: 0, payMonths: [] },
  HOOD: { yieldPercent: 0, payMonths: [] },
  TSLA: { yieldPercent: 0, payMonths: [] },
};

const DIVIDEND_TAX_BY_BUCKET: Record<BucketType, { rate: number; label: string }> = {
  TFSA: { rate: 0, label: '0% in TFSA' },
  ZAR: { rate: DIVIDEND_WITHHOLDING_TAX, label: '20% SARS DWT' },
  USD: { rate: US_DIVIDEND_WITHHOLDING_TAX, label: '15% US withholding' },
};

/**
 * Estimates a year of dividends: each holding's value x its yield, less the tax withheld where it
 * is held (0% in the TFSA, 20% SARS dividends tax in ZAR, 15% US withholding in USD), spread
 * evenly over its usual pay months for the next 12 months.
 */
export function estimateDividendCalendar(holdings: HoldingItem[], today = new Date()): DividendCalendar {
  const rows: DividendRow[] = holdings.map((h) => {
    const profile = DIVIDEND_PROFILES[h.ticker];
    const tax = DIVIDEND_TAX_BY_BUCKET[h.bucket];
    const gross = profile ? h.valueZar * (profile.yieldPercent / 100) : 0;
    const withholding = gross * tax.rate;
    return {
      holdingId: h.id,
      ticker: h.ticker,
      name: h.name,
      bucket: h.bucket,
      valueZar: h.valueZar,
      hasData: Boolean(profile),
      yieldPercent: profile?.yieldPercent ?? 0,
      payMonths: profile?.payMonths ?? [],
      grossAnnualZar: roundCents(gross),
      withholdingRate: tax.rate,
      withholdingLabel: tax.label,
      withholdingZar: roundCents(withholding),
      netAnnualZar: roundCents(gross - withholding),
      usWithholdingInFund: Boolean(profile?.usWithholdingInFund),
      domesticDividends: h.underlying.length > 0 && h.underlying.every((u) => u.country === 'ZA'),
    };
  });

  const payers = rows.filter((r) => r.grossAnnualZar > 0 && r.payMonths.length > 0);
  const months: DividendMonth[] = Array.from({ length: 12 }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth() + i, 1);
    const month = date.getMonth() + 1;
    const payments = payers
      .filter((r) => r.payMonths.includes(month))
      .map((r) => ({
        year: date.getFullYear(),
        month,
        ticker: r.ticker,
        bucket: r.bucket,
        grossZar: roundCents(r.grossAnnualZar / r.payMonths.length),
        netZar: roundCents(r.netAnnualZar / r.payMonths.length),
      }))
      .sort((a, b) => b.netZar - a.netZar);
    return { year: date.getFullYear(), month, netZar: roundCents(payments.reduce((sum, p) => sum + p.netZar, 0)), payments };
  });

  const sum = (pick: (r: DividendRow) => number) => roundCents(rows.reduce((total, r) => total + pick(r), 0));
  return {
    rows,
    grossAnnualZar: sum((r) => r.grossAnnualZar),
    withholdingZar: sum((r) => r.withholdingZar),
    netAnnualZar: sum((r) => r.netAnnualZar),
    // The 20% dividends tax only applies to SA dividends; feeder ETFs lose 15% US tax inside the fund either way
    tfsaDwtAvoidedZar: roundCents(
      sum((r) => (r.bucket === 'TFSA' && r.domesticDividends ? r.grossAnnualZar : 0)) * DIVIDEND_WITHHOLDING_TAX
    ),
    zarDomesticDwtZar: sum((r) => (r.bucket === 'ZAR' && r.domesticDividends ? r.withholdingZar : 0)),
    months,
    noDataTickers: rows.filter((r) => !r.hasData).map((r) => r.ticker),
  };
}

/* ---------------------- Pro: Deposit Impact Check (facts only, never picks) ---------------------- */

export const TFSA_EXCESS_CONTRIBUTION_TAX = TFSA_EXCESS_PENALTY_RATE; // SARS taxes contributions above either TFSA limit at 40%

const percentOf = (part: number, total: number) => (total > 0 ? Number(((part / total) * 100).toFixed(1)) : 0);

/**
 * Shows what one planned deposit does, without suggesting what to buy:
 * 1. SARS TFSA cap: how much of the R46,000 tax-year limit and R500,000 lifetime cap it uses, and any
 *    excess, which SARS taxes at 40%. Lifetime contributions include this tax year's.
 * 2. Concentration: the Big Three (NVDA, MSFT, AAPL), SA vs offshore, and the share of the portfolio
 *    reached through 2+ holdings, before and after. A deposit into one holding grows that holding; a
 *    deposit into an account grows its holdings in their current proportions; an empty account holds
 *    it as cash (Rand cash counts as SA, dollar cash as offshore).
 * 3. Tax wrapper friction: a year of estimated dividends on the deposit taxed in each account (0% TFSA,
 *    20% SARS dividends tax in ZAR, 15% US withholding in USD), and CGT on R1,000 of gain (0% in the
 *    TFSA, the investor's effective rate elsewhere, above the R40,000 annual exclusion).
 */
export function checkDepositImpact(
  holdings: HoldingItem[],
  depositZar: number,
  target: DepositTarget,
  tfsaContributions: { thisTaxYearZar: number; lifetimeZar: number },
  effectiveCgtRate = CGT_MAX_EFFECTIVE_RATE
): DepositImpactCheck {
  const deposit = roundCents(Math.max(0, depositZar));
  const accountHoldings = holdings.filter((h) => h.bucket === target.bucket);
  const picked = target.holdingId ? accountHoldings.find((h) => h.id === target.holdingId) ?? null : null;
  const accountValue = accountHoldings.reduce((sum, h) => sum + Math.max(0, h.valueZar), 0);
  const weights: [HoldingItem, number][] = picked
    ? [[picked, 1]]
    : accountValue > 0
      ? accountHoldings.filter((h) => h.valueZar > 0).map((h): [HoldingItem, number] => [h, h.valueZar / accountValue])
      : [];
  const asCash = weights.length === 0;

  // The portfolio after the deposit
  const added = new Map(weights.map(([h, w]) => [h.id, deposit * w]));
  const after = holdings.map((h) => (added.has(h.id) ? { ...h, valueZar: h.valueZar + added.get(h.id)! } : h));
  if (asCash && deposit > 0) {
    const dollars = target.bucket === 'USD';
    after.push({
      id: 'deposit-cash',
      ticker: dollars ? 'USD' : 'ZAR',
      name: dollars ? 'Dollar cash' : 'Rand cash',
      bucket: target.bucket,
      valueZar: deposit,
      isEtf: false,
      underlying: [{ ticker: `CASH_${target.bucket}`, name: dollars ? 'Dollar cash' : 'Rand cash', percentage: 100, country: dollars ? 'US' : 'ZA' }],
    });
  }

  // 1. SARS TFSA cap
  const thisYear = roundCents(Math.max(0, tfsaContributions.thisTaxYearZar));
  const lifetime = roundCents(Math.max(thisYear, tfsaContributions.lifetimeZar));
  const annualRoom = roundCents(Math.max(0, TFSA_ANNUAL_LIMIT_ZAR - thisYear));
  const lifetimeRoom = roundCents(Math.max(0, TFSA_LIFETIME_CAP_ZAR - lifetime));
  const applies = target.bucket === 'TFSA';
  const tfsaDeposit = applies ? deposit : 0;
  const withinRoom = roundCents(Math.min(tfsaDeposit, annualRoom, lifetimeRoom));
  const excess = roundCents(tfsaDeposit - withinRoom);

  // 2. Concentration before and after
  const before = calculateLookThrough(holdings);
  const afterLook = calculateLookThrough(after);
  const afterValue = (ticker: string) => afterLook.mergedCompanies.find((c) => c.ticker === ticker)?.totalValueZar ?? 0;
  // The Big Three (NVDA, MSFT, AAPL) the rest of the app tracks; without any of them, the 3 largest named companies
  const bigThree = before.mergedCompanies.filter((c) => BIG_THREE_TICKERS.includes(c.ticker));
  const top = bigThree.length > 0 ? bigThree : before.mergedCompanies.filter((c) => !c.ticker.startsWith('OTHER_')).slice(0, 3);
  const overlapValue = (look: typeof before) => look.topOverlaps.reduce((sum, o) => sum + o.totalZar, 0);
  const touched = new Set(weights.map(([h]) => h.id));
  const alsoHeldElsewhere = deposit > 0
    ? afterLook.topOverlaps.filter((o) => afterLook.mergedCompanies
        .find((c) => c.ticker === o.ticker)?.sources.some((src) => touched.has(src.holdingId))).map((o) => o.ticker)
    : [];

  // 3. Tax wrapper friction
  const withYield = weights.filter(([h]) => DIVIDEND_PROFILES[h.ticker]);
  const yieldWeight = withYield.reduce((sum, [, w]) => sum + w, 0);
  const yieldPercent = yieldWeight > 0
    ? Number((withYield.reduce((sum, [h, w]) => sum + w * DIVIDEND_PROFILES[h.ticker].yieldPercent, 0) / yieldWeight).toFixed(2))
    : null;
  const annualDividends = roundCents(deposit * ((yieldPercent ?? 0) / 100));
  const byBucket = (pick: (bucket: BucketType) => number) =>
    ({ TFSA: pick('TFSA'), ZAR: pick('ZAR'), USD: pick('USD') }) as Record<BucketType, number>;

  return {
    depositZar: deposit,
    bucket: target.bucket,
    holdingTicker: picked?.ticker ?? null,
    asCash,
    tfsa: {
      applies,
      annualLimitZar: TFSA_ANNUAL_LIMIT_ZAR,
      lifetimeCapZar: TFSA_LIFETIME_CAP_ZAR,
      annualUsedBeforeZar: thisYear,
      annualUsedAfterZar: roundCents(thisYear + tfsaDeposit),
      lifetimeUsedBeforeZar: lifetime,
      lifetimeUsedAfterZar: roundCents(lifetime + tfsaDeposit),
      annualRoomZar: annualRoom,
      lifetimeRoomZar: lifetimeRoom,
      withinRoomZar: withinRoom,
      excessZar: excess,
      excessTaxZar: roundCents(excess * TFSA_EXCESS_CONTRIBUTION_TAX),
      limitHit: excess > 0 ? (lifetimeRoom < annualRoom ? 'lifetime' : 'annual') : null,
    },
    concentration: {
      topCompaniesAreBigThree: bigThree.length > 0,
      topCompanies: top.map((c) => ({
        ticker: c.ticker,
        name: c.name,
        beforePercent: percentOf(c.totalValueZar, before.totalPortfolioValue),
        afterPercent: percentOf(afterValue(c.ticker), afterLook.totalPortfolioValue),
      })),
      topThreeBeforePercent: percentOf(top.reduce((sum, c) => sum + c.totalValueZar, 0), before.totalPortfolioValue),
      topThreeAfterPercent: percentOf(top.reduce((sum, c) => sum + afterValue(c.ticker), 0), afterLook.totalPortfolioValue),
      saBeforePercent: before.geographicSplit.localPercent,
      saAfterPercent: afterLook.geographicSplit.localPercent,
      offshoreBeforePercent: before.geographicSplit.offshorePercent,
      offshoreAfterPercent: afterLook.geographicSplit.offshorePercent,
      overlapBeforePercent: percentOf(overlapValue(before), before.totalPortfolioValue),
      overlapAfterPercent: percentOf(overlapValue(afterLook), afterLook.totalPortfolioValue),
      alsoHeldElsewhere,
    },
    friction: {
      yieldPercent,
      annualDividendsZar: annualDividends,
      dividendTaxZar: byBucket((bucket) => roundCents(annualDividends * DIVIDEND_TAX_BY_BUCKET[bucket].rate)),
      cgtPerThousandZar: byBucket((bucket) => (bucket === 'TFSA' ? 0 : roundCents(1_000 * effectiveCgtRate))),
      effectiveCgtRate,
      feederTickers: weights.filter(([h]) => DIVIDEND_PROFILES[h.ticker]?.usWithholdingInFund).map(([h]) => h.ticker),
      notTfsaEligible: weights
        .filter(([h]) => h.bucket === 'USD' || (h.bucket === 'ZAR' && !h.isEtf))
        .map(([h]) => h.ticker),
    },
  };
}

/* ------------------------- Realised gains from synced statements ------------------------- */

const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/**
 * Realised gains (+) and losses (-) this SARS tax year from the taxable accounts' synced statements,
 * in Rands. TFSA gains are never taxed, and a statement from an earlier tax year no longer counts.
 */
export function statementRealisedGains(
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>,
  today: Date,
  usdRate = USD_EXCHANGE_RATE
): { totalZar: number; sources: { bucket: BucketType; amount: number; currency: 'USD' | 'ZAR'; amountZar: number }[] } {
  const yearEnd = isoDate(taxYearEnd(today));
  const sources = (['ZAR', 'USD'] as const).flatMap((bucket) => {
    const info = syncInfo[bucket];
    if (!info || info.realisedTaxYear === null || info.taxYearEnd !== yearEnd) return [];
    return [{
      bucket,
      amount: info.realisedTaxYear,
      currency: info.currency,
      amountZar: roundCents(convertCurrency(info.realisedTaxYear, info.currency, 'ZAR', usdRate)),
    }];
  });
  return { totalZar: roundCents(sources.reduce((sum, source) => sum + source.amountZar, 0)), sources };
}

/* ------------------------------ Saved-holding repairs ------------------------------ */

/**
 * Brings saved holdings in line with the JSE ETF registry when the app loads: a holding saved
 * under a made-up ticker such as "TECIS" (from the statement name "Tech Index STANLIB") becomes
 * ETF5IT with its real name, TER and US look-through, so its geography stops following the account
 * it sits in. Values, P&L and ids stay. Returns the same array when nothing needed fixing.
 */
export function repairSavedHoldings(holdings: HoldingItem[]): HoldingItem[] {
  let changed = false;
  const repaired = holdings.map((h) => {
    const etf = h.ticker === 'TECIS' ? jseEtfByTicker('ETF5IT') : jseEtfByTicker(h.ticker) ?? findJseEtf(h.name);
    if (!etf) return h;
    const fixed: HoldingItem = {
      ...h,
      ticker: etf.ticker,
      name: etf.name,
      ter: etf.ter,
      isEtf: true,
      expectedReturnAnnual: etf.expectedReturnAnnual ?? h.expectedReturnAnnual,
      underlying: etf.underlying,
    };
    if (JSON.stringify(fixed) === JSON.stringify(h)) return h;
    changed = true;
    return fixed;
  });
  return changed ? repaired : holdings;
}

/** TER across the whole portfolio, value-weighted, with direct shares at 0%: 80% in a 0.35% ETF = 0.28% */
export function portfolioWeightedTerPercent(holdings: HoldingItem[]): number {
  const total = holdings.reduce((sum, h) => sum + h.valueZar, 0);
  if (total <= 0) return 0;
  const weighted = holdings.reduce((sum, h) => sum + h.valueZar * (h.ter ?? 0), 0);
  return Number((weighted / total).toFixed(2));
}

/* ------------------------- Profile: shareable % card ------------------------- */

export interface ShareableAllocation {
  offshorePercent: number; // from what each instrument holds, never the account it sits in
  saPercent: number;
  topCompanies: { ticker: string; name: string; percent: number }[]; // the 5 largest look-through companies
  avgTerPercent: number; // value-weighted across the whole portfolio, direct shares at 0%
}

/** What the Profile's % card shows: percentages only, never a Rand amount */
export function shareableAllocation(
  holdings: HoldingItem[],
  lookThrough: { geographicSplit: GeographicSplit; mergedCompanies: MergedUnderlyingCompany[] }
): ShareableAllocation {
  return {
    offshorePercent: lookThrough.geographicSplit.offshorePercent,
    saPercent: lookThrough.geographicSplit.localPercent,
    topCompanies: lookThrough.mergedCompanies
      .filter((c) => !c.ticker.startsWith('OTHER_'))
      .slice(0, 5)
      .map((c) => ({ ticker: c.ticker, name: c.name, percent: Number(c.percentageOfPortfolio.toFixed(1)) })),
    avgTerPercent: portfolioWeightedTerPercent(holdings),
  };
}

/** The % card as plain text, for Reddit, WhatsApp or X */
export function allocationSummaryText(allocation: ShareableAllocation, handle: string, link?: string): string {
  const lines = [
    `My EasyEquities portfolio, X-rayed with EquiLens SA (${handle})`,
    '',
    `True geographic exposure: ${allocation.offshorePercent}% offshore · ${allocation.saPercent}% SA`,
  ];
  if (allocation.topCompanies.length > 0) {
    lines.push('', 'Top look-through holdings:');
    allocation.topCompanies.forEach((c, i) => lines.push(`${i + 1}. ${c.ticker} (${c.name}) ${c.percent}%`));
  }
  lines.push('', `Weighted avg TER: ${allocation.avgTerPercent.toFixed(2)}%`, 'Percentages only, no Rand amounts.');
  if (link) lines.push(link);
  return lines.join('\n');
}

/* ---------------------- Simulator: realism guardrail on returns ---------------------- */

export const HIGH_RETURN_THRESHOLD_PERCENT = 15;

/** A gentle note when an expected return is above 15% p.a.; null at or below it. Never blocks the input. */
export function highReturnHint(expectedReturnPercent: number): string | null {
  return expectedReturnPercent > HIGH_RETURN_THRESHOLD_PERCENT
    ? 'High return assumption — long-term global equity averages are typically 8%–12% p.a. nominal.'
    : null;
}

/* ---------------------- Synced statements: freshness and TFSA room ---------------------- */

export const STALE_STATEMENT_DAYS = 35; // EasyEquities statements are monthly: after ~5 weeks a newer one is usually out
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BUCKET_ORDER: BucketType[] = ['TFSA', 'ZAR', 'USD'];

const isoLocalDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** "30 Sep 2026" from "2026-09-30", the same on every device (no locale month names) */
export function formatStatementDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return `${day} ${MONTH_SHORT[month - 1]} ${year}`;
}

export interface StatementFreshness {
  bucket: BucketType;
  date: string; // 'YYYY-MM-DD' the holdings were valued at
  label: string; // "Statement: 30 Sep 2026"
  ageDays: number;
  stale: boolean; // more than 35 days old
  staleLabel: string; // "Sep 2026 statement · Newer month may be ready"
}

/** Each synced account's statement date, and whether a newer monthly statement is probably out */
export function statementFreshness(
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>,
  today = new Date()
): StatementFreshness[] {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return BUCKET_ORDER.flatMap((bucket) => {
    const date = syncInfo[bucket]?.statementDate;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    const [year, month, day] = date.split('-').map(Number);
    const ageDays = Math.round((start - new Date(year, month - 1, day).getTime()) / 86_400_000);
    return [{
      bucket,
      date,
      label: `Statement: ${formatStatementDate(date)}`,
      ageDays,
      stale: ageDays > STALE_STATEMENT_DAYS,
      staleLabel: `${MONTH_SHORT[month - 1]} ${year} statement · Newer month may be ready`,
    }];
  });
}

/**
 * This tax year's TFSA contributions from a TFSA statement's page 3, when that statement covers the
 * current SARS tax year. Null when it doesn't say, so the user's own figure (default R0) stays.
 */
export function tfsaContributedThisTaxYear(info: BucketSyncInfo | undefined, today = new Date()): number | null {
  if (!info || info.contributionsTaxYear === undefined || info.contributionsTaxYear === null) return null;
  if (info.taxYearEnd !== isoLocalDate(taxYearEnd(today))) return null; // an older tax year's total says nothing about this one
  return roundCents(Math.min(TFSA_ANNUAL_LIMIT_ZAR, Math.max(0, info.contributionsTaxYear)));
}

/* ------------------------------ Copy: lists of tickers ------------------------------ */

/** "ETF5IT", "ETF5IT and STX40", "A, B and C": each name once, even when it sits in two accounts */
export function joinNames(names: string[]): string {
  const unique = Array.from(new Set(names));
  return unique.length <= 1 ? unique.join('') : `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}`;
}

/** The verb that agrees with a deduplicated list: agreeWith(['ETF5IT', 'ETF5IT'], 'holds', 'hold') is 'holds' */
export function agreeWith(names: string[], singular: string, plural: string): string {
  return new Set(names).size === 1 ? singular : plural;
}

/* ------------------------------ Dividend Calendar: payout rows ------------------------------ */

export const MIN_PAYOUT_ROW_ZAR = 0.5; // smaller estimated payouts are dust, not a row

/** The next few months' estimated payouts, without dust rows that would read "R0 (R0 before tax)" */
export function upcomingPayouts(calendar: DividendCalendar, months = 3) {
  return calendar.months
    .slice(0, months)
    .flatMap((m) => m.payments.map((p) => ({ ...p, key: `${m.year}-${m.month}-${p.ticker}-${p.bucket}` })))
    .filter((p) => p.netZar >= MIN_PAYOUT_ROW_ZAR);
}

/** Payouts under R10 keep their cents ("R1,20"); larger ones are whole Rands */
export function formatPayout(amountZar: number, hide = false): string {
  return amountZar < 1 ? formatZar(amountZar, hide) : formatWholeZar(amountZar, hide);
}

/* ------------------------- Profile Roadmap: monthly statement snapshots ------------------------- */

export interface PortfolioSnapshot {
  month: string; // 'YYYY-MM' of the statement date
  totalZar: number; // holdings plus cash in every account, after that statement was applied
  offshorePct: number;
  weightedTer: number;
}

export const MAX_SNAPSHOTS = 60; // five years of months

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The portfolio as one statement leaves it, filed under that statement's month */
export function snapshotFromPortfolio(
  holdings: HoldingItem[],
  cashZar: Record<BucketType, number>,
  statementDate: string
): PortfolioSnapshot | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(statementDate)) return null;
  const holdingsTotal = holdings.reduce((sum, h) => sum + h.valueZar, 0);
  const cash = Object.values(cashZar).reduce((sum, c) => sum + c, 0);
  return {
    month: statementDate.slice(0, 7),
    totalZar: roundCents(holdingsTotal + cash),
    offshorePct: calculateLookThrough(holdings).geographicSplit.offshorePercent,
    weightedTer: portfolioWeightedTerPercent(holdings),
  };
}

/** One snapshot per month: a newer statement for the same month replaces it; oldest first */
export function upsertSnapshot(snapshots: PortfolioSnapshot[], next: PortfolioSnapshot): PortfolioSnapshot[] {
  return [...snapshots.filter((s) => s.month !== next.month), next]
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-MAX_SNAPSHOTS);
}

/** "Oct 2026" from "2026-10" */
export const snapshotMonthLabel = (month: string) => `${MONTH_SHORT[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** The month after the latest snapshot, by name ("October"), for the one-month nudge */
export function nextStatementMonthName(snapshots: PortfolioSnapshot[]): string {
  const last = snapshots[snapshots.length - 1];
  if (!last) return 'next';
  return MONTH_LONG[Number(last.month.slice(5, 7)) % 12];
}

/* ------------------------- Advisor Mode and the printable audit report ------------------------- */

export interface AdvisorSettings {
  enabled: boolean;
  firmName: string;
  advisorName: string;
  fspNumber: string; // FSCA-licensed financial services provider number, digits only
}

export const DEFAULT_ADVISOR: AdvisorSettings = { enabled: false, firmName: '', advisorName: '', fspNumber: '' };

export const isValidFspNumber = (value: string) => /^\d{1,10}$/.test(value.trim());

/** "Prepared by Firm · Advisor (FSP 12345)" when Advisor Mode is on and filled in; null otherwise */
export function advisorByline(advisor: AdvisorSettings): string | null {
  if (!advisor.enabled) return null;
  const firm = advisor.firmName.trim();
  const name = advisor.advisorName.trim();
  const fsp = advisor.fspNumber.trim();
  if (!firm && !name) return null;
  const who = [firm, name].filter(Boolean).join(' · ');
  return `Prepared by ${who}${isValidFspNumber(fsp) ? ` (FSP ${fsp})` : ''}`;
}

export interface AuditReportInput {
  holdings: HoldingItem[];
  cashZar: Record<BucketType, number>;
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>;
  tfsaThisTaxYearZar: number;
  cgtBracket: CgtBracketId;
  realisedGainsZar: number;
  today?: Date;
}

/** Everything the audit report prints, worked out from the holdings: no figure is typed in */
export function buildAuditReport(input: AuditReportInput) {
  const { holdings, cashZar, syncInfo, tfsaThisTaxYearZar, cgtBracket, realisedGainsZar } = input;
  const today = input.today ?? new Date();
  const lookThrough = calculateLookThrough(holdings);
  const bracket = CGT_BRACKETS[cgtBracket];
  const leakage = calculateAnnualLeakage(holdings, bracket.effectiveRate);
  const shield = calculateCgtShield(holdings, realisedGainsZar, bracket.effectiveRate);
  const freshness = statementFreshness(syncInfo, today);

  const accounts = BUCKET_ORDER.map((bucket) => {
    const inBucket = holdings.filter((h) => h.bucket === bucket);
    const fresh = freshness.find((f) => f.bucket === bucket);
    return {
      bucket,
      holdingsCount: inBucket.length,
      valueZar: roundCents(inBucket.reduce((sum, h) => sum + h.valueZar, 0)),
      cashZar: roundCents(cashZar[bucket] ?? 0),
      statementDate: fresh?.date ?? null,
      stale: fresh?.stale ?? false,
    };
  });
  const holdingsTotal = accounts.reduce((sum, a) => sum + a.valueZar, 0);
  const cashTotal = accounts.reduce((sum, a) => sum + a.cashZar, 0);
  const unique = <T,>(items: T[]) => Array.from(new Set(items));
  const yearEnd = taxYearEnd(today);

  return {
    generatedOn: isoLocalDate(today),
    accounts,
    holdingsTotalZar: roundCents(holdingsTotal),
    cashTotalZar: roundCents(cashTotal),
    totalZar: roundCents(holdingsTotal + cashTotal),
    geography: {
      offshorePct: lookThrough.geographicSplit.offshorePercent,
      saPct: lookThrough.geographicSplit.localPercent,
      offshoreZar: lookThrough.geographicSplit.offshoreValueZar,
      saZar: lookThrough.geographicSplit.localValueZar,
    },
    topCompanies: lookThrough.mergedCompanies
      .filter((c) => !c.ticker.startsWith('OTHER_'))
      .slice(0, 10)
      .map((c, i) => ({
        rank: i + 1,
        ticker: c.ticker,
        name: c.name,
        percent: Number(c.percentageOfPortfolio.toFixed(1)),
        valueZar: roundCents(c.totalValueZar),
        accounts: unique(c.sources.map((s) => s.bucket)),
      })),
    overlaps: lookThrough.topOverlaps.map((o) => ({
      ticker: o.ticker,
      name: o.name,
      percent: Number(o.totalPercent.toFixed(1)),
      valueZar: roundCents(o.totalZar),
      accounts: unique(o.occurrences.map((x) => x.bucket)),
      through: unique(o.occurrences.map((x) => x.holdingTicker)),
    })),
    fees: {
      portfolioTerPercent: portfolioWeightedTerPercent(holdings),
      etfTerPercent: leakage.weightedEtfTerPercent,
      lines: leakage.etfFeeLines,
      etfFeeDragZar: leakage.etfFeeDragZar,
      usdCustodyZar: leakage.usdCustodyZar,
      dividendTaxZar: leakage.dividendTaxZar,
      illustrativeCgtZar: leakage.illustrativeCgtZar,
      totalLeakageZar: leakage.totalZar,
    },
    sars: {
      taxYearEnd: isoLocalDate(yearEnd),
      daysLeft: daysToTaxYearEnd(today),
      tfsaThisTaxYearZar: roundCents(tfsaThisTaxYearZar),
      tfsaRoomZar: roundCents(Math.max(0, TFSA_ANNUAL_LIMIT_ZAR - tfsaThisTaxYearZar)),
      bracketLabel: bracket.label,
      effectiveCgtRate: bracket.effectiveRate,
      realisedGainsZar: shield.realisedGainsZar,
      exclusionRoomZar: shield.exclusionRoomZar,
      unrealisedGainsZar: shield.unrealisedGainsZar,
      harvestableLossesZar: shield.harvestableLossesZar,
      cgtShieldZar: shield.totalCgtShieldZar,
    },
  };
}

export type AuditReport = ReturnType<typeof buildAuditReport>;

/* ------------------- Partner tools: factual triggers, neutral lists (never a pick) ------------------- */

export type PartnerGroupId = 'tfsa-platforms' | 'tax-deductions' | 'offshore-fx';

export interface PartnerLink {
  slug: string; // telemetry id, e.g. 'easyequities'
  name: string;
  url: string;
  official?: boolean; // a government site, not a partner
}

export interface PartnerGroup {
  id: PartnerGroupId;
  title: string;
  fact: string; // why it shows: a fact about the portfolio, never a recommendation
  links: PartnerLink[]; // alphabetical, so the order favours no one
}

export const USD_SHARE_FOR_FX_TOOLS = 0.15;

const byName = (links: PartnerLink[]) => [...links].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));

export const PARTNER_GROUPS: Record<PartnerGroupId, PartnerGroup> = {
  'tfsa-platforms': {
    id: 'tfsa-platforms',
    title: 'SA TFSA platforms',
    fact: `You have no TFSA holdings in EquiLens yet. A TFSA takes up to ${randFigure(TFSA_ANNUAL_LIMIT)} a tax year (${randFigure(TFSA_LIFETIME_LIMIT)} lifetime) with no tax on its growth or dividends. These SA platforms offer one, in alphabetical order:`,
    links: byName([
      { slug: '10x', name: '10X', url: 'https://www.10x.co.za' },
      { slug: 'easyequities', name: 'EasyEquities', url: 'https://www.easyequities.co.za' },
      { slug: 'satrixnow', name: 'SatrixNOW', url: 'https://satrix.co.za/platform' },
      { slug: 'sygnia', name: 'Sygnia', url: 'https://www.sygnia.co.za' },
    ]),
  },
  'tax-deductions': {
    id: 'tax-deductions',
    title: 'SARS eFiling and retirement annuity deductions',
    fact: 'Your marginal rate is 31% or higher. Retirement annuity contributions can reduce taxable income within SARS limits (section 11F), claimed on your return. Tools and providers, in alphabetical order:',
    links: byName([
      { slug: 'sars-efiling', name: 'SARS eFiling', url: 'https://www.sarsefiling.co.za', official: true },
      { slug: 'taxtim', name: 'TaxTim', url: 'https://www.taxtim.com/za' },
      { slug: '10x', name: '10X', url: 'https://www.10x.co.za' },
      { slug: 'sygnia', name: 'Sygnia', url: 'https://www.sygnia.co.za' },
    ]),
  },
  'offshore-fx': {
    id: 'offshore-fx',
    title: 'Offshore FX costs',
    fact: 'More than 15% of your portfolio sits in your USD account. Moving Rands offshore costs a currency spread and fees that differ by provider. To compare, in alphabetical order:',
    links: byName([
      { slug: 'easyequities-fx', name: 'EasyEquities FX', url: 'https://www.easyequities.co.za' },
      { slug: 'shyft', name: 'Shyft', url: 'https://www.shyft.co.za' },
    ]),
  },
};

/** Which neutral partner lists apply: only on facts (an empty TFSA, a 31%+ bracket, over 15% in USD) */
export function partnerGroupsFor(holdings: HoldingItem[], cgtBracket: CgtBracketId): PartnerGroup[] {
  if (holdings.length === 0) return [];
  const total = holdings.reduce((sum, h) => sum + h.valueZar, 0);
  const usd = holdings.filter((h) => h.bucket === 'USD').reduce((sum, h) => sum + h.valueZar, 0);
  const groups: PartnerGroup[] = [];
  if (!holdings.some((h) => h.bucket === 'TFSA')) groups.push(PARTNER_GROUPS['tfsa-platforms']);
  if (CGT_BRACKETS[cgtBracket].marginalRate >= 0.31) groups.push(PARTNER_GROUPS['tax-deductions']);
  if (total > 0 && usd / total > USD_SHARE_FOR_FX_TOOLS) groups.push(PARTNER_GROUPS['offshore-fx']);
  return groups;
}
