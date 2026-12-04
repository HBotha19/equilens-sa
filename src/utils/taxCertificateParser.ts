// EasyEquities SARS tax certificates (IT3(b), IT3(c), IT3(s)), read on the device from text that
// scrubPii has already cleaned. Pure and Node-safe: reading the PDF itself lives in pdfText.ts.
import { BucketType } from '../types/portfolio';
import { normalizeSpacedNumbers } from './pdfParser';
import { USD_EXCHANGE_RATE } from './portfolioMath';
import { detectProvider, providerName } from './providers';
// The lifetime estimate counts per provider, so it lives with the TFSA Guard ledger; re-exported here
import { SELF_PERSON } from './tfsaGuard';
export { estimateTfsaLifetime, TFSA_ESTIMATE_NOTE } from './tfsaGuard';
export type { TfsaLifetimeEstimate } from './tfsaGuard';
import {
  TFSA_LIFETIME_LIMIT,
  TFSA_EXCESS_PENALTY_RATE,
  cgtExclusionFor,
  previousTaxYear,
  taxYearLabel,
  tfsaAnnualLimitFor,
} from './sarsTaxConfig';

export type CertType = 'IT3B' | 'IT3C' | 'IT3S';

export interface Triple {
  gross: number;
  withholding: number; // tax withheld, as a positive amount
  net: number;
}

/** One IT3(c) row: Opening, Purchases, Sales and Closing, quantities and cost */
export interface CertDisposalRow {
  name: string;
  openingQty: number;
  openingCost: number;
  purchasesQty: number;
  purchasesCost: number;
  salesQty: number;
  salesCost: number; // base cost of what was sold
  proceeds: number;
  profitLoss: number;
  closingQty: number;
  closingCost: number;
}

/**
 * A TFSA's IT3(s). The fields after closingMarketValue are optional only so certificates saved
 * before they existed still load; the parser always fills them.
 */
export interface TfsaCertificate {
  contributions: number; // 4219
  withdrawals: number; // 4248, as a positive amount
  transfersIn: number; // 4246
  transfersOut: number; // 4247, as a positive amount
  interest: number; // 4241, tax-free
  dividends: number; // 4242, tax-free
  capitalGainsLosses: number; // the schedule's net profit/loss: 4243 when positive, 4244 when negative
  closingMarketValue: number;
  openingMarketValue?: number;
  purchasesCost?: number;
  salesCost?: number; // base cost of what was sold
  salesProceeds?: number;
  capitalGain?: number; // 4243
  capitalLoss?: number; // 4244, as a positive amount
  closingCost?: number;
}

export interface TaxCertificate {
  id: string; // `${taxYear}:${bucket}`: one record per account per tax year
  taxYear: string; // "2025/26"
  bucket: BucketType;
  currency: 'ZAR' | 'USD';
  certTypes: CertType[];
  it3c: { rows: CertDisposalRow[]; proceeds: number; baseCost: number; profitLoss: number } | null;
  dividends: { local: Triple; foreign: Triple; reit: Triple } | null;
  interest: { local: number; foreign: number } | null;
  otherIncome: number | null; // source code 4214
  portfolioExpenses: number | null; // negative, e.g. -4.91
  it3s: TfsaCertificate | null;
  // Who issued a TFSA's IT3(s) (providers.ts id). Certificates saved before providers existed have
  // none and are EasyEquities, the only reader then
  provider?: string;
  // A family member's IT3(s) (a TfsaPerson id) counts for them, never for the user. Absent = the user's own.
  personId?: string;
}

/** Whose a certificate is: a family member's id, or SELF_PERSON for the user's own */
export const certificateOwner = (c: Pick<TaxCertificate, 'personId'>) => c.personId ?? SELF_PERSON;
/** The user's own certificates: every total, the Tax Vault and the Tax Pack use only these */
export const ownCertificates = (list: TaxCertificate[]) => list.filter((c) => !c.personId);

/** One record per TFSA provider per tax year per person: EasyEquities keeps its original id, others get their own */
export const tfsaCertificateId = (taxYear: string, provider: string, personId?: string) =>
  (provider === 'easyequities' ? `${taxYear}:TFSA` : `${taxYear}:TFSA:${provider}`) + (personId ? `:person:${personId}` : '');

/** The same certificate, issued by another provider (the person corrected it before saving) */
export function withProvider(c: TaxCertificate, provider: string): TaxCertificate {
  if (c.bucket !== 'TFSA') return c;
  return { ...c, provider, id: tfsaCertificateId(c.taxYear, provider, c.personId) };
}

/** The same TFSA certificate saved for a family member (a TfsaPerson id), or back to the user with null */
export function withPerson(c: TaxCertificate, personId: string | null): TaxCertificate {
  if (c.bucket !== 'TFSA') return c;
  const { personId: _old, ...rest } = c;
  const next: TaxCertificate = personId && personId !== SELF_PERSON ? { ...rest, personId } : rest;
  return { ...next, id: tfsaCertificateId(c.taxYear, c.provider ?? 'easyequities', next.personId) };
}

/* ------------------------------- Detection ------------------------------- */

const IT3C_RE = /\bIT3\s*\(?\s*c\s*\)?(?![a-z])/i;
const IT3B_RE = /\bIT3\s*\(?\s*b\s*\)?(?![a-z])/i;
// Also "2026_02_IT3S" (an underscore is a word character, so no \b there; no lookbehind for older Safari)
const IT3S_RE = /(?:^|[^a-z0-9])IT3\s*\(?\s*s\s*\)?(?![a-z])|\btax[- ]free investments? certificate\b/i;
// A TFSA's own source codes (4219 contributions, 4241 interest, 4242 dividends, 4243 / 4244 capital,
// 4246 / 4247 transfers, 4248 withdrawals) and its capital-flows table mark an IT3(s) without its title
const TFSA_MARKER_RE = /\bsource codes?\b[^\n]*\b42(?:19|4[1-8])\b|\bportfolio capital flows\b|^total flows\b|^inkomstebronkode\s+42(?:19|4[1-8])\b|^belastingvrye belegging\b/im;
const SOURCE_CODE_RE = /\bsars source code\b|\bsource code\s*:?\s*42(?:01|14|18|38|50|51)\b/i;

/** Which SARS certificates a scrubbed PDF's text is: empty for a monthly statement or anything else */
export function detectCertTypes(text: string): CertType[] {
  const types: CertType[] = [];
  if (IT3B_RE.test(text)) types.push('IT3B');
  if (IT3C_RE.test(text)) types.push('IT3C');
  if (IT3S_RE.test(text) || TFSA_MARKER_RE.test(text)) types.push('IT3S');
  // Source codes without the IT3 title: an income certificate
  if (types.length === 0 && SOURCE_CODE_RE.test(text)) types.push('IT3B');
  return types;
}

export const isTaxCertificate = (text: string) => detectCertTypes(text).length > 0;

/* ------------------------------- Cells ------------------------------- */

const CELL_RE = /^[-−–]?\(?[-−–]?(?:US\$|\$|R)?\d[\d,]*(?:\.\d+)?\)?$/;
const DASH_RE = /^[-−–—]$/;

function cellValue(token: string): number {
  if (DASH_RE.test(token)) return 0;
  const negative = /^[-−–]|\(/.test(token);
  const digits = token.replace(/[^\d.]/g, '');
  const value = Number(digits);
  return Number.isFinite(value) ? (negative ? -value : value) : NaN;
}

/**
 * A table row's label and its cells, read from the right. South African spaced thousands join first
 * ("36 000.00" -> 36000, "33 294.54" -> 33294.54), and a lone "-" is an empty cell kept as 0 in its own
 * place, so the columns to its right never shift left: "Total flows 36 000.00 - - -" gives
 * [36000, 0, 0, 0] and "Portfolio total - 12.45" gives [0, 12.45].
 */
export function extractRowCells(raw: string): { label: string; cells: number[] } {
  const line = normalizeSpacedNumbers(raw.replace(/\t+/g, ' ').trim());
  const tokens = line.split(/\s+/).filter(Boolean);
  const cells: number[] = [];
  let i = tokens.length - 1;
  for (; i >= 0; i--) {
    const token = tokens[i];
    if (!(CELL_RE.test(token) || DASH_RE.test(token))) break;
    const value = cellValue(token);
    if (Number.isNaN(value)) break;
    cells.unshift(value);
  }
  return { label: tokens.slice(0, i + 1).join(' '), cells };
}

/**
 * A document that prints amounts with a decimal comma and spaced thousands ("145 406,62", Afrikaans and
 * some banks) rather than a decimal point: every amount is turned into the plain "145406.62" first.
 */
const hasDecimalCommas = (text: string) => /\d,\d{2}(?!\d)/.test(text) && !/\d\.\d{2}(?!\d)/.test(text);
const toDotDecimals = (line: string) =>
  line.replace(/(^|[^\d.,])(\d{1,3}(?: \d{3})+|\d+),(\d{2})(?!\d)/g, (_all, lead: string, whole: string, cents: string) => `${lead}${whole.replace(/ /g, '')}.${cents}`);

// Never -0: a sum that rounds to nothing is plain zero
const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

/** "01 March 2025 to 28 February 2026" -> "2025/26"; "TAX STATEMENT 2025/2026" and "Year of assessment 2026" too */
export function certificateTaxYear(text: string): string | null {
  // "01 March 2025 to 28 February 2026", or Afrikaans "1 Mar 2025 tot 28 Feb 2026" (also Mrt, Februarie)
  const period = new RegExp(`\\b\\d{1,2}\\s+(?:march|mar|mrt|maart)\\w*\\s+(20\\d{2})\\s*(?:to|tot|-|–|until)\\s*\\d{1,2}\\s+(?:february|feb|februarie)\\w*\\s+(20\\d{2})\\b`, 'i').exec(text);
  if (period && Number(period[2]) === Number(period[1]) + 1) return taxYearLabel(Number(period[2]));
  const statement = /\btax statement\s+(20\d{2})\s*\/\s*(20\d{2}|\d{2})\b/i.exec(text);
  if (statement) {
    const start = Number(statement[1]);
    const end = statement[2].length === 2 ? Math.floor(start / 100) * 100 + Number(statement[2]) : Number(statement[2]);
    if (end === start + 1) return taxYearLabel(end);
  }
  const assessment = /\b(?:year of assessment|tax year)\s*:?\s*(20\d{2})\b(?!\s*\/)/i.exec(text);
  if (assessment) return taxYearLabel(Number(assessment[1]));
  const slash = /\btax year\s*:?\s*(20\d{2})\s*\/\s*(\d{2})\b/i.exec(text);
  if (slash) return taxYearLabel(Number(slash[1]) + 1);
  const fileStamp = /\b(20\d{2})_02_IT3S\b/i.exec(text); // "2026_02_IT3S": the tax year ending February 2026
  if (fileStamp) return taxYearLabel(Number(fileStamp[1]));
  return null;
}

// Column sub-header words: a line made only of these (and currency codes) is a header, never data
const HEADER_WORDS = new Set([
  'usd', 'zar', 'qty', 'quantity', 'cost', 'proceeds', 'profit/loss', 'profit', 'loss', 'local', 'foreign', 'gross',
  'withholding', 'tax', 'net', 'taxable', 'reit', 'value', 'values', 'amount', 'opening', 'closing', 'balance',
  'purchases', 'sales', 'instrument', 'market', 'dividends', 'dividend', 'distributions', 'interest', '&', '/',
]);
const headerTokens = (line: string) => line.toLowerCase().replace(/[():,]/g, ' ').split(/\s+/).filter(Boolean);
const isHeaderLine = (line: string) => {
  const tokens = headerTokens(line);
  return tokens.length > 0 && tokens.every((t) => HEADER_WORDS.has(t));
};

const USD_PHRASE_RE = /\bEasyEquities USD\b|\bUSD account\b|\bcurrency\s*:?\s*USD\b|\bUS\$|\btrust account\s*\(?USD\b/i;

/** The account the cover page names: "EasyEquities USD", or the account code line ending in TFSA, ZAR or USD */
function coverBucket(text: string): BucketType | null {
  for (const raw of text.split(/\r?\n/).slice(0, 30)) {
    const line = raw.trim();
    const named = /^(?:easyequities\s+)?(tfsa|zar|usd)(?:\s+account)?$/i.exec(line);
    const coded = /^(?:EE\d+|\[ACCOUNT REMOVED\])\S*\s+(?:.*\s)?(tfsa|zar|usd)$/i.exec(line);
    const bucket = (named ?? coded)?.[1].toUpperCase();
    if (bucket === 'TFSA' || bucket === 'ZAR' || bucket === 'USD') return bucket;
  }
  return null;
}

/**
 * TFSA for an IT3(s); USD when the cover names the USD account, a "Trust Account USD" line appears, or
 * the column sub-headers say USD more often than ZAR (a USD certificate needn't mention the JSE or ZAR
 * at all); otherwise ZAR.
 */
function certificateAccount(text: string, types: CertType[]): { bucket: BucketType; currency: 'ZAR' | 'USD' } {
  const TFSA = { bucket: 'TFSA' as const, currency: 'ZAR' as const };
  const USD = { bucket: 'USD' as const, currency: 'USD' as const };
  if (types.includes('IT3S')) return TFSA;
  const cover = coverBucket(text);
  if (cover === 'TFSA') return TFSA;
  if (cover === 'USD') return USD;
  if (cover === 'ZAR') return { bucket: 'ZAR', currency: 'ZAR' };
  if (/\b(?:TFSA|tax[- ]free savings)\b/i.test(text)) return TFSA;
  if (USD_PHRASE_RE.test(text)) return USD;
  let usd = 0;
  let zar = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!isHeaderLine(line)) continue;
    const tokens = headerTokens(line);
    if (tokens.includes('usd')) usd++;
    if (tokens.includes('zar')) zar++;
  }
  return usd > zar ? USD : { bucket: 'ZAR', currency: 'ZAR' };
}

/* ------------------------------- Sections ------------------------------- */

type Section = 'none' | 'it3c' | 'dividends' | 'interest' | 'income' | 'expenses' | 'flows' | 'marketValues';

// English and Afrikaans month names (Mrt, Mei, Okt, Des)
const MONTH = '(?:jan|feb|mar|mrt|apr|may|mei|jun|jul|aug|sep|sept|oct|okt|nov|dec|des)[a-z]*';
const DAY_MONTH_YEAR = `\\d{1,2}\\s+${MONTH}\\s+20\\d{2}`;
// "01 March 2025", "28 Feb 2026": dates, never amounts. Stripped from every line before reading numbers
const DATE_G = new RegExp(`\\b${DAY_MONTH_YEAR}\\b`, 'gi');
const DATED_BANNER = (title: string) => new RegExp(`^${title}\\s*[-–]\\s*${DAY_MONTH_YEAR}`, 'i');
const INTEREST_BANNER = DATED_BANNER('interest');
const INCOME_BANNER = DATED_BANNER('portfolio income');
const EXPENSES_BANNER = DATED_BANNER('portfolio expenses');
const DIVIDENDS_BANNER = DATED_BANNER('dividends');
// Dated, or the bare heading: "Portfolio market values - 33 294.54" is the data row, never a banner
const FLOWS_BANNER = new RegExp(`^portfolio capital flows(?:\\s*[-–]\\s*${DAY_MONTH_YEAR}|\\s*$)`, 'i');
const MARKET_VALUES_BANNER = new RegExp(`^portfolio market values?(?:\\s*[-–]\\s*${DAY_MONTH_YEAR}|\\s*$)`, 'i');
const SCHEDULE_BANNER = /^schedule of investments(?: and movements)?\b/i;
// Any other "<Title> - 01 March 2025 to 28 February 2026" line is a sub-banner with no amounts
const PERIOD_LINE_RE = new RegExp(`^[a-z][a-z &()/'-]*?\\s*[-–]\\s*${DAY_MONTH_YEAR}\\s*(?:to|-|–|until)\\s*${DAY_MONTH_YEAR}\\s*$`, 'i');
// Page footers, legal lines and links: never amounts, and they end a one-page section
const FOOTER_RE = /\bpage\s*\d|\bbladsy\s*\d|\bbeperk\b|\(edms\)|gemagtigde|kredietverskaffer|registrasienommer|www\.|\.co\.za|\bfsp\b|\(pty\)|\bltd\b|authori[sz]ed financial|registration (?:no|number)|^easyequities\b(?!\s+(?:zar|usd|tfsa)\b)/i;
const SOURCE_CODE_LINE_RE = /^sars source codes?\b|\bsource codes?\b|^inkomstebronkode\b/i;
const CODE_LEAD_RE = /^(42\d{2})\s+/;
const ONE_PAGE_SECTIONS: Section[] = ['interest', 'income', 'expenses', 'flows', 'marketValues'];

/**
 * EasyEquities' section banners: "Tax Statement - IT3(C)" (capital gains), "Tax Statement - IT3(B)"
 * (dividends), "Interest - <period>", "Portfolio Income - <period>" and "Portfolio Expenses - <period>";
 * on an IT3(s) also "Schedule of Investments and Movements", "Dividends - <period>", "Portfolio Capital
 * Flows - <period>" and "Portfolio Market Values - <period>". Older headings without amounts too.
 */
function bannerOf(line: string): Section | null {
  if (/tax statement\s*[-–]\s*it3\s*\(?\s*c\s*\)?/i.test(line)) return 'it3c';
  if (/tax statement\s*[-–]\s*it3\s*\(?\s*b\s*\)?/i.test(line)) return 'dividends';
  if (SCHEDULE_BANNER.test(line)) return 'it3c';
  if (INTEREST_BANNER.test(line)) return 'interest';
  if (INCOME_BANNER.test(line)) return 'income';
  if (EXPENSES_BANNER.test(line)) return 'expenses';
  if (DIVIDENDS_BANNER.test(line)) return 'dividends';
  if (FLOWS_BANNER.test(line)) return 'flows';
  if (MARKET_VALUES_BANNER.test(line)) return 'marketValues';
  // A heading carries no amounts
  if (/\d[\d,]*\.\d{2}\b|\s[-–]\s*$/.test(line.replace(/\bit3\s*\(?[bcs]\)?/gi, ''))) return null;
  const heading = line.replace(/^section\s+\d+\s*[:\-–]?\s*/i, '');
  if (/^capital gains? (?:and|&) losses/i.test(heading)) return 'it3c';
  if (/^dividends?\b(?! \d)/i.test(heading) && !/^dividends?\s+[-–\d]/i.test(heading)) return 'dividends';
  if (/^interest$|^interest\s*\(/i.test(heading)) return 'interest';
  if (/^portfolio income\b(?! and)/i.test(heading)) return 'income';
  if (/^portfolio expenses$|^portfolio expenses\s*\(/i.test(heading)) return 'expenses';
  return null;
}

const emptyTriple = (): Triple => ({ gross: 0, withholding: 0, net: 0 });

function addTriple(target: Triple, values: number[]) {
  if (values.length >= 3) {
    const [gross, withheld, net] = values.slice(-3);
    target.gross += gross;
    target.withholding += Math.abs(withheld);
    target.net += net;
  } else if (values.length === 1) {
    target.gross += values[0];
    target.net += values[0];
  }
}

const TOTAL_RE = /^(?:portfolio\s+)?total\b/i;

/** The order a header row names its columns in, e.g. "Contributions Withdrawals Transfers In Transfers Out" */
function columnOrder<K extends string>(header: string, columns: [K, RegExp][]): K[] | null {
  const found = columns
    .map(([key, re]) => ({ key, at: header.search(re) }))
    .filter((f) => f.at >= 0)
    .sort((a, b) => a.at - b.at);
  return found.length >= 2 ? found.map((f) => f.key) : null;
}

type FlowKey = 'contributions' | 'withdrawals' | 'transfersIn' | 'transfersOut';
const FLOW_COLUMNS: [FlowKey, RegExp][] = [
  ['contributions', /contributions?/i],
  ['withdrawals', /withdrawals?/i],
  ['transfersIn', /transfers?\s+in\b/i],
  ['transfersOut', /transfers?\s+out\b/i],
];
// A bank's TFSA table (Absa, in Afrikaans or English): one row per account with the capital balance,
// the year's contributions, transfers in and out and the interest earned
type BankKey = 'balance' | 'contributions' | 'transfersIn' | 'transfersOut' | 'interest';
const BANK_COLUMNS: [BankKey, RegExp][] = [
  ['balance', /\bkapitaal\b|\bcapital\b/],
  ['contributions', /bydrae|contribution/],
  ['transfersIn', /oordrag in|transfers? in/],
  ['transfersOut', /oordrag uit|transfers? out/],
  ['interest', /verdien|earned|\binterest\b|\brente\b/],
];
const BANK_DEFAULT_ORDER: BankKey[] = ['balance', 'contributions', 'transfersIn', 'transfersOut', 'interest'];

type MarketKey = 'openingMarketValue' | 'closingMarketValue';
const MARKET_COLUMNS: [MarketKey, RegExp][] = [
  ['openingMarketValue', /opening/i],
  ['closingMarketValue', /closing/i],
];
type InterestKey = 'local' | 'foreign';
const INTEREST_COLUMNS: [InterestKey, RegExp][] = [
  ['local', /\blocal\b/i],
  ['foreign', /\bforeign\b/i],
];
type DividendGroup = 'local' | 'foreign' | 'reit';

/** The groups a dividends header names, in order ("Local Foreign REIT"), or null for any other line */
function dividendGroups(line: string): DividendGroup[] | null {
  if (!isHeaderLine(line)) return null;
  const groups = columnOrder<DividendGroup>(line, [
    ['local', /\blocal\b/i],
    ['foreign', /\bforeign\b/i],
    ['reit', /\breit\b/i],
  ]);
  if (groups) return groups;
  const single = /\blocal\b/i.test(line) ? 'local' : /\bforeign\b/i.test(line) ? 'foreign' : /\breit\b/i.test(line) ? 'reit' : null;
  return single ? [single] : null;
}

/**
 * Spreads a dividends row across its column groups, every "-" kept in place: Local (gross, withholding,
 * net), Foreign (the same three) and REIT (three, or one taxable column). A USD certificate's foreign
 * dividends never slide into Local.
 */
function dividendColumns(values: number[], groups: DividendGroup[] | null, usd: boolean): Record<DividendGroup, Triple> | null {
  const g = groups ?? ['local', 'foreign', 'reit'];
  const n = values.length;
  const widths = (reitWidth: number): [DividendGroup, number][] => g.map((k) => [k, k === 'reit' ? reitWidth : 3]);
  const width = (layout: [DividendGroup, number][]) => layout.reduce((s, [, w]) => s + w, 0);
  let layout: [DividendGroup, number][] | null = null;
  if (width(widths(3)) === n) layout = widths(3);
  else if (g.includes('reit') && width(widths(1)) === n) layout = widths(1);
  else if (n === 9) layout = [['local', 3], ['foreign', 3], ['reit', 3]];
  else if (n === 7) layout = [['local', 3], ['foreign', 3], ['reit', 1]];
  else if (n === 6) layout = [['local', 3], ['foreign', 3]];
  else if (n === 3) layout = [[usd ? 'foreign' : 'local', 3]];
  else if (n === 1) layout = [[usd ? 'foreign' : 'local', 1]];
  if (!layout) return null;
  const out = { local: emptyTriple(), foreign: emptyTriple(), reit: emptyTriple() };
  let i = 0;
  for (const [group, w] of layout) {
    addTriple(out[group], values.slice(i, i + w));
    i += w;
  }
  return out;
}

interface ScheduleTotal {
  openingCost: number;
  purchasesCost: number;
  salesCost: number;
  proceeds: number;
  profitLoss: number;
  closingCost: number;
}

/**
 * A schedule of investments' Portfolio total: the cost columns only (opening, purchases, sales cost,
 * proceeds, profit/loss, closing) or all ten with quantities. Sales cost, proceeds and profit/loss are
 * found by their own arithmetic (proceeds − cost = profit/loss), so a "-" or blank Opening or Purchases
 * column never moves them; a row of dashes is all zeros.
 */
function scheduleTotal(v: number[]): ScheduleTotal | null {
  const n = v.length;
  if (n < 3) return null;
  const full = n >= 10;
  const standard = full ? n - 5 : n - 4;
  const fits = (k: number) =>
    k >= 0 && k + 2 < n && Math.abs(v[k + 1] - v[k] - v[k + 2]) <= Math.max(0.06, Math.abs(v[k + 1]) * 0.0002);
  let k = fits(standard) ? standard : -1;
  for (let i = n - 3; k < 0 && i >= 0; i--) if (fits(i) && (v[i] || v[i + 1] || v[i + 2])) k = i;
  if (k < 0) k = Math.max(0, standard);
  const at = (i: number) => (i >= 0 && i < n ? v[i] : 0);
  return {
    openingCost: at(full ? k - 4 : k - 2),
    purchasesCost: at(full ? k - 2 : k - 1),
    salesCost: at(k),
    proceeds: at(k + 1),
    profitLoss: at(k + 2),
    closingCost: k + 3 < n ? v[n - 1] : 0,
  };
}

/** A tax-free income table's amount: one column, or Local + Foreign */
const incomeAmount = (values: number[]) => (values.length === 2 ? values[0] + values[1] : values[0] ?? 0);

/* ------------------------------- Parsing ------------------------------- */

/**
 * Reads an EasyEquities tax certificate, section by section, every cell positional ("-" is 0 in place):
 * - Tax Statement - IT3(C): the schedule of investments and movements, its rows and Portfolio total
 *   (proceeds, base cost, profit/loss) for 4250 / 4251.
 * - Tax Statement - IT3(B): local, foreign and REIT (4238) dividends: gross, withholding, net.
 * - Interest - <period>: Local (4201) and Foreign (4218) columns, from the Portfolio total row, else
 *   the sum of the Trust Account and instrument rows.
 * - Portfolio Income - <period>: other income (4214), its Total row, else its rows.
 * - Portfolio Expenses - <period>: its Total row only (else its one row), stored as a negative amount.
 * - IT3(s): Schedule of Investments and Movements (4243 / 4244), Dividends (4242), Interest (4241),
 *   Portfolio Expenses, Portfolio Capital Flows' "Total flows" row (4219, 4248, 4246, 4247) and
 *   Portfolio Market Values' opening and closing values.
 * Banner and date lines never give amounts; nor do "SARS source code" lines or page footers.
 * Returns null for anything that isn't a certificate, or has no tax year.
 */
export function parseTaxCertificate(text: string): TaxCertificate | null {
  const detected = detectCertTypes(text);
  if (detected.length === 0) return null;
  const taxYear = certificateTaxYear(text);
  if (!taxYear) return null;
  const { bucket, currency } = certificateAccount(text, detected);
  const tfsaMode = bucket === 'TFSA';
  const provider = tfsaMode ? detectProvider(text) ?? 'other' : null;
  // A TFSA's whole certificate is its IT3(s): none of it is IT3(b) or IT3(c) income
  const certTypes: CertType[] = tfsaMode ? ['IT3S'] : detected;
  const usd = currency === 'USD';
  const decimalComma = hasDecimalCommas(text);
  let bankOrder: BankKey[] = BANK_DEFAULT_ORDER;
  let sawBankTable = false;
  let bankRowCount = 0;
  const bankRows: Record<BankKey, number> = { balance: 0, contributions: 0, transfersIn: 0, transfersOut: 0, interest: 0 };

  let section: Section = 'none';
  const rows: CertDisposalRow[] = [];
  let portfolioTotal = null as { proceeds: number; baseCost: number; profitLoss: number } | null;
  let sawIt3cTable = false;
  const dividends = { local: emptyTriple(), foreign: emptyTriple(), reit: emptyTriple() };
  let sawDividends = false;
  let sawDividendLabelRows = false;
  let dividendHeader = null as DividendGroup[] | null;
  let dividendTotal = null as number[] | null;
  let dividendRowSums = null as number[] | null;
  let interestOrder: InterestKey[] = ['local', 'foreign'];
  let interestTotal = null as { local: number; foreign: number } | null;
  const interestRows = { local: 0, foreign: 0 };
  let sawInterest = false;
  let incomeTotal = null as number | null;
  let incomeRows = null as number | null;
  let expensesTotal = null as number | null;
  const expensesRows: number[] = [];

  // IT3(s)
  const tfsa: Required<TfsaCertificate> = {
    contributions: 0, withdrawals: 0, transfersIn: 0, transfersOut: 0, interest: 0, dividends: 0,
    capitalGainsLosses: 0, closingMarketValue: 0, openingMarketValue: 0, purchasesCost: 0, salesCost: 0,
    salesProceeds: 0, capitalGain: 0, capitalLoss: 0, closingCost: 0,
  };
  let tfsaSchedule = null as ScheduleTotal | null;
  let tfsaScheduleRows = null as ScheduleTotal | null;
  let tfsaInterestTotal = null as number | null;
  let tfsaInterestRows = null as number | null;
  let tfsaDividendsTotal = null as number | null;
  let tfsaDividendsRows = null as number | null;
  let flowOrder: FlowKey[] = ['contributions', 'withdrawals', 'transfersIn', 'transfersOut'];
  let marketOrder: MarketKey[] = ['openingMarketValue', 'closingMarketValue'];
  const setFlow = (key: FlowKey, amount: number) => {
    tfsa[key] = round2(key === 'withdrawals' || key === 'transfersOut' ? Math.abs(amount) : amount);
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\t+/g, ' ').trim();
    if (!line) continue;

    // 1. Banners switch the section and are never read for amounts ("... to 28 February 2026" is a year, not R2,026)
    const banner = bannerOf(line);
    if (banner) {
      section = banner;
      if (banner === 'dividends') dividendHeader = null;
      continue;
    }
    if (PERIOD_LINE_RE.test(line)) continue;
    // 2. Footers end a one-page section; footers, links and source-code legends never hold amounts
    if (FOOTER_RE.test(line)) {
      if (ONE_PAGE_SECTIONS.includes(section)) section = 'none';
      continue;
    }
    if (SOURCE_CODE_LINE_RE.test(line) && !CODE_LEAD_RE.test(line)) continue;

    // 3. Dates come out before any number is read, so a period line has no amounts left
    const undated = (decimalComma ? toDotDecimals(line) : line).replace(DATE_G, ' ').replace(/\b(?:to|tot)\s+(?=\s|$)/gi, ' ');
    const code = CODE_LEAD_RE.exec(undated)?.[1] ?? null;
    const { label, cells: values } = extractRowCells(code ? undated.replace(CODE_LEAD_RE, '') : undated);
    if (values.length === 0 && !label) continue;
    const lower = label.toLowerCase();
    const labelled = /[a-z]{2,}/i.test(label);

    // A source code at the start of a line says what the amount is, wherever it sits
    if (code && values.length > 0) {
      const amount = values[values.length - 1];
      if (tfsaMode) {
        const field = ({
          '4219': 'contributions', '4248': 'withdrawals', '4246': 'transfersIn', '4247': 'transfersOut',
        } as Record<string, FlowKey>)[code];
        if (field) { setFlow(field, amount); continue; }
        if (code === '4241') { tfsaInterestTotal = amount; continue; }
        if (code === '4242') { tfsaDividendsTotal = amount; continue; }
        if (code === '4243' || code === '4244') {
          tfsa.capitalGainsLosses = round2(code === '4244' ? -Math.abs(amount) : amount);
          continue;
        }
      } else {
        if (code === '4201') { interestRows.local += amount; sawInterest = true; continue; }
        if (code === '4218') { interestRows.foreign += amount; sawInterest = true; continue; }
        if (code === '4238') { addTriple(dividends.reit, values); sawDividends = true; sawDividendLabelRows = true; continue; }
        if (code === '4214') { incomeRows = (incomeRows ?? 0) + amount; continue; }
        if (code === '4250' || code === '4251') {
          portfolioTotal = { proceeds: portfolioTotal?.proceeds ?? 0, baseCost: portfolioTotal?.baseCost ?? 0, profitLoss: code === '4251' ? -Math.abs(amount) : amount };
          sawIt3cTable = true;
          continue;
        }
      }
    }

    // Expenses read the same on every certificate: the Total row, else its rows
    if (section === 'expenses') {
      if (values.length === 0) continue;
      if (TOTAL_RE.test(lower)) expensesTotal = values[0];
      else if (labelled) expensesRows.push(values[0]);
      continue;
    }

    if (tfsaMode) {
      // A bank's table: its header names the columns, then one row per account
      if (section === 'none' && values.length === 0 && /\b(?:bydraes?|contributions?)\b/.test(lower) && /\b(?:oordrag|transfers?)\b/.test(lower)) {
        bankOrder = columnOrder(label.toLowerCase(), BANK_COLUMNS) ?? BANK_DEFAULT_ORDER;
        sawBankTable = true;
        continue;
      }
      if (section === 'none' && sawBankTable && labelled && values.length >= 3) {
        const mapped = values.slice(-bankOrder.length);
        bankOrder.slice(bankOrder.length - mapped.length).forEach((key, i) => (bankRows[key] += mapped[i]));
        bankRowCount++;
        continue;
      }
      if (/^totale? rente\b|^total interest\b/.test(lower) && values.length > 0) {
        tfsaInterestTotal = values[values.length - 1];
        continue;
      }
      if (section === 'it3c') {
        if (values.length === 0) continue;
        if (TOTAL_RE.test(lower)) tfsaSchedule = scheduleTotal(values) ?? tfsaSchedule;
        else if (labelled && values.length >= 10) {
          const row = scheduleTotal(values.slice(-10));
          if (row) {
            const sum = tfsaScheduleRows ?? { openingCost: 0, purchasesCost: 0, salesCost: 0, proceeds: 0, profitLoss: 0, closingCost: 0 };
            (Object.keys(sum) as (keyof ScheduleTotal)[]).forEach((key) => (sum[key] += row[key]));
            tfsaScheduleRows = sum;
          }
        }
        continue;
      }
      if (section === 'dividends' || section === 'interest') {
        if (values.length === 0) continue;
        const amount = incomeAmount(values);
        if (section === 'dividends') {
          if (TOTAL_RE.test(lower)) tfsaDividendsTotal = amount;
          else if (labelled) tfsaDividendsRows = (tfsaDividendsRows ?? 0) + amount;
        } else if (TOTAL_RE.test(lower)) tfsaInterestTotal = amount;
        else if (labelled) tfsaInterestRows = (tfsaInterestRows ?? 0) + amount;
        continue;
      }
      if (section === 'flows') {
        if (values.length === 0) {
          flowOrder = columnOrder(label, FLOW_COLUMNS) ?? flowOrder;
          continue;
        }
        if (/^total flows\b|^total\b|^(?:capital )?flows\b/.test(lower)) {
          flowOrder.forEach((key, i) => {
            if (i < values.length) setFlow(key, values[i]);
          });
          continue;
        }
      }
      if (section === 'marketValues') {
        if (values.length === 0) {
          marketOrder = columnOrder(label, MARKET_COLUMNS) ?? marketOrder;
          continue;
        }
        if (/^(?:portfolio )?market values?\b|^total\b/.test(lower)) {
          if (values.length === 1) tfsa.closingMarketValue = round2(values[0]); // only the closing value printed
          else marketOrder.forEach((key, i) => (tfsa[key] = round2(values[i] ?? 0)));
          continue;
        }
      }
      // A plain "Label  amount" IT3(s), as some years print it
      if (values.length === 0) continue;
      const amount = values[values.length - 1];
      const field: keyof TfsaCertificate | null =
        /^contributions?\b/.test(lower) ? 'contributions'
          : /^withdrawals?\b/.test(lower) ? 'withdrawals'
            : /^transfers? in\b/.test(lower) ? 'transfersIn'
              : /^transfers? out\b/.test(lower) ? 'transfersOut'
                : /^interest\b/.test(lower) ? 'interest'
                  : /^dividends?\b/.test(lower) ? 'dividends'
                    : /^capital gains?\b|^capital (?:gains? ?\/ ?)?loss/.test(lower) ? 'capitalGainsLosses'
                      : /^closing (?:market )?value\b|^market value\b/.test(lower) ? 'closingMarketValue'
                        : /^opening (?:market )?value\b/.test(lower) ? 'openingMarketValue'
                          : null;
      if (field) tfsa[field] = round2(field === 'withdrawals' || field === 'transfersOut' ? Math.abs(amount) : amount);
      continue;
    }

    if (section === 'it3c') {
      if (values.length === 0) {
        if (/\bqty\b|\bquantity\b|\bopening\b.*\bclosing\b/i.test(lower)) sawIt3cTable = true; // the column header
        continue;
      }
      if (TOTAL_RE.test(lower)) {
        sawIt3cTable = true;
        const total = scheduleTotal(values);
        // "Portfolio total" with blank cells: no disposals
        portfolioTotal = total ? { baseCost: total.salesCost, proceeds: total.proceeds, profitLoss: total.profitLoss } : { baseCost: 0, proceeds: 0, profitLoss: 0 };
        continue;
      }
      if (values.length >= 10 && labelled) {
        const v = values.slice(-10);
        rows.push({
          name: label,
          openingQty: v[0], openingCost: v[1], purchasesQty: v[2], purchasesCost: v[3],
          salesQty: v[4], salesCost: v[5], proceeds: v[6], profitLoss: v[7], closingQty: v[8], closingCost: v[9],
        });
        sawIt3cTable = true;
      }
      continue;
    }

    if (section === 'dividends') {
      if (values.length === 0) {
        dividendHeader = dividendGroups(label) ?? dividendHeader;
        continue;
      }
      // "Local Dividends  52.10  -10.42  41.68": one labelled row per kind
      if (/^local\b/.test(lower)) { addTriple(dividends.local, values); sawDividends = true; sawDividendLabelRows = true; }
      else if (/^foreign\b/.test(lower)) { addTriple(dividends.foreign, values); sawDividends = true; sawDividendLabelRows = true; }
      else if (/\breit\b/.test(lower) && values.length <= 3) { addTriple(dividends.reit, values); sawDividends = true; sawDividendLabelRows = true; }
      // Or a column table: instrument rows and a Portfolio total across every group
      else if (TOTAL_RE.test(lower)) dividendTotal = values;
      else if (labelled && values.length >= 3) {
        dividendRowSums = (dividendRowSums ?? values.map(() => 0)).map((sum, i) => sum + (values[i] ?? 0));
      }
      continue;
    }

    if (section === 'interest') {
      if (values.length === 0) {
        if (/\blocal\b|\bforeign\b/.test(lower)) {
          sawInterest = true; // the "Local  Foreign" column header
          interestOrder = columnOrder(label, INTEREST_COLUMNS) ?? interestOrder;
        }
        continue;
      }
      // Columns: Local (4201), then Foreign (4218), every "-" kept in place
      const byColumn = { local: 0, foreign: 0 };
      interestOrder.forEach((key, i) => (byColumn[key] = values[i] ?? 0));
      if (TOTAL_RE.test(lower)) {
        interestTotal = byColumn;
      } else if (labelled) {
        interestRows.local += byColumn.local;
        interestRows.foreign += byColumn.foreign;
      }
      sawInterest = true;
      continue;
    }

    if (section === 'income') {
      if (values.length === 0) continue;
      if (/^(?:portfolio )?expenses?\b/.test(lower)) {
        expensesRows.push(values[0]); // an older single-table layout
        continue;
      }
      if (TOTAL_RE.test(lower)) incomeTotal = values[0];
      else if (labelled) incomeRows = (incomeRows ?? 0) + values[0];
      continue;
    }

    // No section yet: only clearly labelled lines count
    if (values.length > 0 && /^other income\b/.test(lower)) incomeRows = (incomeRows ?? 0) + values[0];
  }

  // A dividends column table (no labelled rows): its Portfolio total, else its instrument rows
  if (!sawDividendLabelRows && (dividendTotal || dividendRowSums)) {
    const spread = dividendColumns((dividendTotal ?? dividendRowSums)!, dividendHeader, usd);
    if (spread) {
      (['local', 'foreign', 'reit'] as const).forEach((group) => {
        dividends[group].gross += spread[group].gross;
        dividends[group].withholding += spread[group].withholding;
        dividends[group].net += spread[group].net;
      });
      sawDividends = true;
    }
  }

  const it3cTotals = portfolioTotal ?? {
    proceeds: rows.reduce((s, r) => s + r.proceeds, 0),
    baseCost: rows.reduce((s, r) => s + r.salesCost, 0),
    profitLoss: rows.reduce((s, r) => s + r.profitLoss, 0),
  };
  const interest = interestTotal ?? interestRows;
  const otherIncome = incomeTotal ?? incomeRows;
  // Expenses: the Total row, else its rows; never both. Always a cost, so always negative
  const expenses = expensesTotal ?? (expensesRows.length > 0 ? expensesRows.reduce((sum, v) => sum + v, 0) : null);
  const roundTriple = (t: Triple): Triple => ({ gross: round2(t.gross), withholding: round2(t.withholding), net: round2(t.net) });

  let it3s: TfsaCertificate | null = null;
  if (tfsaMode) {
    if (sawBankTable && bankRowCount > 0) {
      setFlow('contributions', bankRows.contributions);
      setFlow('transfersIn', bankRows.transfersIn);
      setFlow('transfersOut', bankRows.transfersOut);
      tfsa.closingMarketValue = round2(bankRows.balance);
      tfsaInterestRows = bankRows.interest;
    }
    const schedule = tfsaSchedule ?? tfsaScheduleRows;
    if (schedule) {
      tfsa.purchasesCost = round2(schedule.purchasesCost);
      tfsa.salesCost = round2(schedule.salesCost);
      tfsa.salesProceeds = round2(schedule.proceeds);
      tfsa.closingCost = round2(schedule.closingCost);
      tfsa.capitalGainsLosses = round2(schedule.profitLoss);
    }
    tfsa.capitalGain = round2(Math.max(0, tfsa.capitalGainsLosses));
    tfsa.capitalLoss = round2(Math.max(0, -tfsa.capitalGainsLosses));
    const interestAmount = tfsaInterestTotal ?? tfsaInterestRows;
    if (interestAmount !== null) tfsa.interest = round2(interestAmount);
    const dividendAmount = tfsaDividendsTotal ?? tfsaDividendsRows;
    if (dividendAmount !== null) tfsa.dividends = round2(dividendAmount);
    it3s = tfsa;
  }

  return {
    id: tfsaMode ? tfsaCertificateId(taxYear, provider ?? 'other') : `${taxYear}:${bucket}`,
    taxYear,
    bucket,
    currency,
    certTypes,
    it3c: !tfsaMode && (certTypes.includes('IT3C') || sawIt3cTable)
      ? { rows, proceeds: round2(it3cTotals.proceeds), baseCost: round2(it3cTotals.baseCost), profitLoss: round2(it3cTotals.profitLoss) }
      : null,
    dividends: !tfsaMode && sawDividends ? { local: roundTriple(dividends.local), foreign: roundTriple(dividends.foreign), reit: roundTriple(dividends.reit) } : null,
    interest: !tfsaMode && (sawInterest || interestTotal) ? { local: round2(interest.local), foreign: round2(interest.foreign) } : null,
    otherIncome: tfsaMode || otherIncome === null ? null : round2(otherIncome),
    portfolioExpenses: expenses === null ? null : round2(-Math.abs(expenses)),
    it3s,
    ...(provider ? { provider } : {}),
  };
}

/** The headline SARS figures of one certificate (a USD account's interest is foreign, 4218) */
export function certificateCodes(c: TaxCertificate) {
  const usd = c.currency === 'USD';
  const local = c.interest?.local ?? 0;
  const foreign = c.interest?.foreign ?? 0;
  const profitLoss = c.it3c?.profitLoss ?? 0;
  return {
    localInterest: usd ? 0 : local, // 4201
    foreignInterest: usd ? round2(local + foreign) : foreign, // 4218
    reitDividends: c.dividends?.reit.gross ?? 0, // 4238
    localDividends: c.dividends?.local.gross ?? 0,
    foreignDividends: c.dividends?.foreign.gross ?? 0,
    capitalGain: profitLoss > 0 ? profitLoss : 0, // 4250
    capitalLoss: profitLoss < 0 ? round2(-profitLoss) : 0, // 4251, as a positive amount
    otherIncome: c.otherIncome ?? 0, // 4214
    portfolioExpenses: c.portfolioExpenses ?? 0, // negative
  };
}

/* ------------------------- The vault: one record per account per year ------------------------- */

/**
 * One record per account per tax year. A separate IT3(b) and IT3(c) for the same account merge:
 * each section comes from the newer upload when it has it, else stays as it was.
 */
export function mergeCertificates(older: TaxCertificate, newer: TaxCertificate): TaxCertificate {
  return {
    ...newer,
    certTypes: (['IT3B', 'IT3C', 'IT3S'] as CertType[]).filter((t) => older.certTypes.includes(t) || newer.certTypes.includes(t)),
    it3c: newer.it3c ?? older.it3c,
    dividends: newer.dividends ?? older.dividends,
    interest: newer.interest ?? older.interest,
    otherIncome: newer.otherIncome ?? older.otherIncome,
    portfolioExpenses: newer.portfolioExpenses ?? older.portfolioExpenses,
    it3s: newer.it3s ?? older.it3s,
  };
}

/** Saving a certificate updates the same account's record for that tax year; newest year first */
export function upsertCertificate(list: TaxCertificate[], incoming: TaxCertificate): TaxCertificate[] {
  const existing = list.find((c) => c.id === incoming.id);
  const next = existing ? mergeCertificates(existing, incoming) : incoming;
  return [...list.filter((c) => c.id !== next.id), next].sort(
    (a, b) => b.taxYear.localeCompare(a.taxYear) || a.bucket.localeCompare(b.bucket)
  );
}

export const certificateYears = (list: TaxCertificate[]) => Array.from(new Set(ownCertificates(list).map((c) => c.taxYear))).sort().reverse();

export interface SourceCodeSummary {
  taxYear: string;
  usdRate: number; // dollars converted at this rate for the summary
  hasUsd: boolean;
  // The USD account's own figures, in dollars, before conversion (null without a USD certificate)
  usdAccount: { interest: number; dividends: Triple; capital: { proceeds: number; baseCost: number; profitLoss: number } } | null;
  localInterest4201: number;
  foreignInterest4218: number;
  reit4238: Triple;
  otherIncome4214: number;
  portfolioExpenses: number;
  localDividends: Triple;
  foreignDividends: Triple;
  localCapital: { proceeds: number; baseCost: number; profitLoss: number }; // 4250 (profit) / 4251 (loss)
  foreignCapital: { proceeds: number; baseCost: number; profitLoss: number }; // the USD account, in Rands
  netCapitalGain: number;
  exclusion: number; // that tax year's annual exclusion
  taxableCapitalGain: number; // above the exclusion
  assessedLossCarriedForward: number; // a net loss beyond the exclusion, as a positive amount
  tfsa: {
    certificate: TfsaCertificate | null; // every provider's IT3(s) for the year, added together
    providers: string[]; // provider names on those certificates
    annualLimit: number;
    excessContribution: number;
    excessPenalty: number;
    lifetimeVerified: number; // contributions on every uploaded IT3(s) up to this year
    lifetimeRoom: number;
    withdrawalsToDate: number; // withdrawals never give lifetime room back
    yearsVerified: string[];
  };
}

/**
 * Sums a tax year's certificates into ITR12 source codes. Taxable accounts (ZAR and USD) only: a
 * TFSA's income is tax-free, so it only feeds the IT3(s) summary. Dollars are converted at `usdRate`.
 */
export function sourceCodeSummary(allCertificates: TaxCertificate[], taxYear: string, usdRate = USD_EXCHANGE_RATE): SourceCodeSummary {
  const list = ownCertificates(allCertificates); // a family member's certificate never counts for the user
  const year = list.filter((c) => c.taxYear === taxYear);
  const taxable = year.filter((c) => c.bucket !== 'TFSA');
  const zar = (c: TaxCertificate, amount: number) => (c.currency === 'USD' ? amount * usdRate : amount);
  const sum = (pick: (c: TaxCertificate) => number) => round2(taxable.reduce((s, c) => s + zar(c, pick(c)), 0));
  const sumTriple = (pick: (c: TaxCertificate) => Triple | undefined): Triple => ({
    gross: sum((c) => pick(c)?.gross ?? 0),
    withholding: sum((c) => pick(c)?.withholding ?? 0),
    net: sum((c) => pick(c)?.net ?? 0),
  });
  // A USD account's interest is foreign interest, whatever its sub-heading says
  const localInterest = sum((c) => (c.currency === 'USD' ? 0 : c.interest?.local ?? 0));
  const foreignInterest = sum((c) => (c.currency === 'USD' ? (c.interest?.local ?? 0) + (c.interest?.foreign ?? 0) : c.interest?.foreign ?? 0));
  const capital = (local: boolean) => {
    const accounts = taxable.filter((c) => (c.currency === 'USD') !== local && c.it3c);
    return {
      proceeds: round2(accounts.reduce((s, c) => s + zar(c, c.it3c!.proceeds), 0)),
      baseCost: round2(accounts.reduce((s, c) => s + zar(c, c.it3c!.baseCost), 0)),
      profitLoss: round2(accounts.reduce((s, c) => s + zar(c, c.it3c!.profitLoss), 0)),
    };
  };
  const localCapital = capital(true);
  const foreignCapital = capital(false);
  const netCapitalGain = round2(localCapital.profitLoss + foreignCapital.profitLoss);
  const exclusion = cgtExclusionFor(taxYear);
  // The exclusion shrinks a loss as well as a gain; what's left of a loss carries forward
  const assessedLoss = netCapitalGain < 0 ? Math.max(0, -(netCapitalGain + exclusion)) : 0;

  const usdCerts = taxable.filter((c) => c.currency === 'USD');
  const dollars = (pick: (c: TaxCertificate) => number) => round2(usdCerts.reduce((s, c) => s + pick(c), 0));
  const usdAccount = usdCerts.length
    ? {
        interest: dollars((c) => (c.interest?.local ?? 0) + (c.interest?.foreign ?? 0)),
        dividends: {
          gross: dollars((c) => c.dividends?.foreign.gross ?? 0),
          withholding: dollars((c) => c.dividends?.foreign.withholding ?? 0),
          net: dollars((c) => c.dividends?.foreign.net ?? 0),
        },
        capital: {
          proceeds: dollars((c) => c.it3c?.proceeds ?? 0),
          baseCost: dollars((c) => c.it3c?.baseCost ?? 0),
          profitLoss: dollars((c) => c.it3c?.profitLoss ?? 0),
        },
      }
    : null;

  // SARS adds every provider's TFSA together, so the year's limit is checked against the sum
  const tfsaYear = year.filter((c) => c.bucket === 'TFSA' && c.it3s);
  const tfsaCert = tfsaYear.length > 0 ? sumTfsaCertificates(tfsaYear.map((c) => c.it3s!)) : null;
  const tfsaUpToYear = list.filter((c) => c.bucket === 'TFSA' && c.it3s && c.taxYear <= taxYear);
  const lifetimeVerified = round2(tfsaUpToYear.reduce((s, c) => s + c.it3s!.contributions, 0));
  const annualLimit = tfsaAnnualLimitFor(taxYear);
  const excess = tfsaCert ? Math.max(0, tfsaCert.contributions - annualLimit) : 0;

  return {
    taxYear,
    usdRate,
    hasUsd: usdCerts.length > 0,
    usdAccount,
    localInterest4201: localInterest,
    foreignInterest4218: foreignInterest,
    reit4238: sumTriple((c) => c.dividends?.reit),
    otherIncome4214: sum((c) => c.otherIncome ?? 0),
    portfolioExpenses: sum((c) => c.portfolioExpenses ?? 0),
    localDividends: sumTriple((c) => c.dividends?.local),
    foreignDividends: sumTriple((c) => c.dividends?.foreign),
    localCapital,
    foreignCapital,
    netCapitalGain,
    exclusion,
    taxableCapitalGain: round2(Math.max(0, netCapitalGain - exclusion)),
    assessedLossCarriedForward: round2(assessedLoss),
    tfsa: {
      certificate: tfsaCert,
      providers: tfsaYear.map((c) => providerName(c.provider ?? 'easyequities')),
      annualLimit,
      excessContribution: round2(excess),
      excessPenalty: round2(excess * TFSA_EXCESS_PENALTY_RATE),
      lifetimeVerified,
      lifetimeRoom: round2(Math.max(0, TFSA_LIFETIME_LIMIT - lifetimeVerified)),
      withdrawalsToDate: round2(tfsaUpToYear.reduce((s, c) => s + c.it3s!.withdrawals, 0)),
      yearsVerified: Array.from(new Set(tfsaUpToYear.map((c) => c.taxYear))).sort(),
    },
  };
}

/** Several providers' IT3(s) for one tax year, field by field */
function sumTfsaCertificates(list: TfsaCertificate[]): TfsaCertificate {
  const total = (pick: (t: TfsaCertificate) => number | undefined) => round2(list.reduce((s, t) => s + (pick(t) ?? 0), 0));
  return {
    contributions: total((t) => t.contributions),
    withdrawals: total((t) => t.withdrawals),
    transfersIn: total((t) => t.transfersIn),
    transfersOut: total((t) => t.transfersOut),
    interest: total((t) => t.interest),
    dividends: total((t) => t.dividends),
    capitalGainsLosses: total((t) => t.capitalGainsLosses),
    closingMarketValue: total((t) => t.closingMarketValue),
    openingMarketValue: total((t) => t.openingMarketValue),
    purchasesCost: total((t) => t.purchasesCost),
    salesCost: total((t) => t.salesCost),
    salesProceeds: total((t) => t.salesProceeds),
    capitalGain: total((t) => t.capitalGain),
    capitalLoss: total((t) => t.capitalLoss),
    closingCost: total((t) => t.closingCost),
  };
}

/** The assessed capital loss the year before `currentTaxYear` carries into it (0 if none or not uploaded) */
export function carriedForwardLoss(list: TaxCertificate[], currentTaxYear: string, usdRate = USD_EXCHANGE_RATE): number {
  const prior = previousTaxYear(currentTaxYear);
  if (!list.some((c) => c.taxYear === prior && c.bucket !== 'TFSA' && c.it3c)) return 0;
  return sourceCodeSummary(list, prior, usdRate).assessedLossCarriedForward;
}

/** Every IT3(s) contribution uploaded: the verified lifetime TFSA contributions so far */
export function verifiedTfsaLifetime(list: TaxCertificate[]): { total: number; years: string[]; withdrawals: number } {
  const tfsa = ownCertificates(list).filter((c) => c.bucket === 'TFSA' && c.it3s);
  return {
    total: round2(tfsa.reduce((s, c) => s + c.it3s!.contributions, 0)),
    years: Array.from(new Set(tfsa.map((c) => c.taxYear))).sort(),
    withdrawals: round2(tfsa.reduce((s, c) => s + c.it3s!.withdrawals, 0)),
  };
}
