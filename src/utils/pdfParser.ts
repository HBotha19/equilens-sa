import { BucketType, HoldingItem, StatementImport, UnderlyingHolding } from '../types/portfolio';
import { INITIAL_HOLDINGS, USD_EXCHANGE_RATE, JSE_ETF_REGISTRY, convertCurrency, findJseEtf, jseEtfByTicker } from './portfolioMath';

// Pure, browser- and Node-safe statement parsing. Reading the PDF itself lives in pdfText.ts.

/* --------------------------------- PII scrubber --------------------------------- */

export type PiiKind = 'idNumber' | 'email' | 'phone' | 'accountNumber' | 'address' | 'name';

export interface ScrubResult {
  text: string;
  redactions: Record<PiiKind, number>;
}

const PLACEHOLDER: Record<PiiKind, string> = {
  idNumber: '[ID REMOVED]',
  email: '[EMAIL REMOVED]',
  phone: '[PHONE REMOVED]',
  accountNumber: '[ACCOUNT REMOVED]',
  address: '[ADDRESS REMOVED]',
  name: '[NAME REMOVED]',
};

// "Label: value" fields; the label is kept and the value removed
const LABELLED_FIELDS: [RegExp, PiiKind][] = [
  [/^(.*?\b(?:e-?mail(?: address)?))\s*:?\s*\S+.*$/i, 'email'],
  [/^(.*?\b(?:client name|account holder|investor name|investor|full name|name))\s*:\s*.+$/i, 'name'],
  // Afrikaans and bank certificates: "Voorname : Pieter", "Van : Jansen", "Surname: ..."
  [/^(.*?\b(?:voorname|voorletters|first names?|initials|surname))\s*:\s*.+$/i, 'name'],
  [/^(Van)\s*:\s*.+$/, 'name'],
  [/^(.*?\b(?:id number|identity number|id no\.?|passport(?: number| no\.?)?))\s*:?\s*.+$/i, 'idNumber'],
  [/^(.*?\b(?:id nr\.?(?:\s*\/\s*reg\.?\s*nr\.?)?|id-?nommer|identiteitsnommer))\s*:\s*.+$/i, 'idNumber'],
  // A colon is required for these Afrikaans labels so a table header like "Rekeningnommer Kapitaal ..." survives
  [
    /^(.*?\b(?:klientkode|klient ?(?:nommer|nr\.?)|rekeningnommer|rekening ?nr\.?|(?:inkomste)?belastingverwysingsnommer|belastingnommer))\s*:\s*\S+.*$/i,
    'accountNumber',
  ],
  [
    /^(.*?\b(?:account (?:number|no\.?|#)|acc(?:ount)?\.? no\.?|client (?:number|no\.?|code)|customer (?:number|no\.?)|investor (?:number|no\.?)|tax (?:number|reference(?: number)?)))\s*[:#]?\s*\S+.*$/i,
    'accountNumber',
  ],
  [/^(.*?\b(?:cell|mobile|phone|tel(?:ephone)?)(?: no\.?| number)?)\s*:?\s*\+?[\d(][\d ()-]{6,}.*$/i, 'phone'],
  [/^(.*?\b(?:postal|physical|residential|street|home)?\s*address)\s*:?\s*.+$/i, 'address'],
  [/^(.*?\b(?:woon|pos|straat|fisiese)?adres)\s*:\s*.+$/i, 'address'],
];

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SA_ID_RE = /\b\d{6}[ -]?\d{4}[ -]?\d{3}\b/g; // 13 digits, solid or as YYMMDD SSSS CAZ
// 082 555 0147, +27 82 555 0147, 0825550147. Grouped 3-3-4 so a table row of "0 0 0 0 ..." is never a phone number
const PHONE_RE = /(?:\+27[ -]?\d{2}|\b0\d{2})[ -]?\d{3}[ -]?\d{4}\b/g;
const LONG_DIGITS_RE = /\b\d{7,}\b/g; // account and reference numbers; amounts always carry separators
const STREET_RE =
  /\b\d{1,5}[A-Za-z]?\s+(?:[A-Za-z][A-Za-z'-]*\s+){1,4}(?:street|st|road|rd|avenue|ave|drive|dr|lane|ln|crescent|cres|close|way|boulevard|blvd|place|pl|court|ct|highway|hwy|terrace)\b\.?/i;
const PO_BOX_RE = /\bP\.?\s?O\.?\s?Box\s+\d+|\bPosbus\s+\d+/i;
// "93-1449-4431": a bank account number printed with dashes
const DASHED_ACCOUNT_RE = /\b\d{2,3}-\d{3,5}-\d{3,5}\b/g;
// An unlabelled name under an honorific: "MNR D BOTHA", "MEV A SMIT", "Mr J Smith"
const HONORIFIC_NAME_RE = /^(?:mnr|mev|mej|mr|mrs|ms|miss|mx|dr|prof|adv)\.?\s+[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’.-]*(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’.-]*){0,4}$/i;
// A client code that carries a surname ("Klientkode: BOTHAD1796"), repeated elsewhere on the page
const CLIENT_CODE_RE = /\b(?:klientkode|client code)\s*[:#]?\s*([A-Z0-9]{5,})/i;
// Lines after an address that are its suburb, city or postcode ("Rosebank, Johannesburg", "2196")
const ADDRESS_TAIL_RE = /^(?:[A-Za-z][A-Za-z .,'-]*?,?\s*\d{4}|[A-Za-z][A-Za-z .,'-]*|\d{4})$/;
const STATEMENT_WORD_RE =
  /\b(statement|portfolio|holdings?|summary|account|instrument|transactions?|cash|total|value|period|valuation|page|units|quantity|price)\b/i;
// EasyEquities client and account codes: "EE2399918" (no word boundary between the letters and digits)
const EE_CODE_RE = /\bEE\d{5,}\b/gi;

// Cover pages print the investor's name on its own line, unlabelled, under the statement title and
// above the account code: "TAX STATEMENT 2025/2026" / "<name>" / "EE1234567-…"
const COVER_TITLE_RE = /^(?:tax statement\s+20\d{2}\s*\/\s*(?:20)?\d{2}|monthly statement|investor details|tax certificate)\b\s*[:\-–]?\s*(.*)$/i;
const COVER_STOP_RE = /^(?:EE\d|trust account\b|tfsa\b|zar\b|usd\b)/i;
const NAME_WORD = "[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’.-]*";
const NAME_LINE_RE = new RegExp(`^(?:(?:mr|mrs|ms|miss|mx|dr|prof|adv)\\.?\\s+)?${NAME_WORD}(?:\\s+(?:&\\s+)?${NAME_WORD}){0,5}$`, 'i');
const NOT_A_NAME_RE =
  /\b(?:statement|tax|account|portfolio|easy ?equities|tfsa|zar|usd|savings|investments?|certificate|period|page|summary|details|monthly|annual|report|schedule|total|limited|ltd|fund|trust|retirement|wealth|holdings?|dividends?|interest|instrument|exposure|income|expenses|private|confidential|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
const looksLikeName = (line: string) => NAME_LINE_RE.test(line) && !NOT_A_NAME_RE.test(line) && /[a-z]/i.test(line);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds the investor's name on cover pages: the unlabelled line(s) between a statement title ("TAX
 * STATEMENT 2025/2026", "MONTHLY STATEMENT", "Investor Details") and the account code ("EE…", "Trust
 * Account", TFSA, ZAR or USD). Returns the lines to replace and the names found.
 */
function coverNames(lines: string[]): { replace: Map<number, string>; names: string[] } {
  const replace = new Map<number, string>();
  const names: string[] = [];
  lines.forEach((raw, i) => {
    const title = COVER_TITLE_RE.exec(raw.trim());
    if (!title) return;
    const tail = title[1].trim();
    if (tail && looksLikeName(tail)) {
      names.push(tail);
      replace.set(i, raw.replace(tail, PLACEHOLDER.name));
    }
    for (let j = i + 1, seen = 0; j < lines.length && seen < 3; j++) {
      const line = lines[j].trim();
      if (!line) continue;
      seen++;
      if (COVER_STOP_RE.test(line) || !looksLikeName(line)) break;
      names.push(line);
      replace.set(j, PLACEHOLDER.name);
    }
  });
  return { replace, names: names.filter((n) => n.replace(/\s+/g, '').length >= 4 && /\s/.test(n)) };
}

/**
 * Strips SA ID numbers, emails, phone numbers, account numbers, addresses and names (labelled, or the
 * unlabelled name on a statement's cover, wherever else that full name appears), line by line and
 * entirely on the device, before any parsing or upload.
 * Amounts survive because they always carry a decimal or thousands separator.
 */
export function scrubPii(text: string): ScrubResult {
  const redactions: Record<PiiKind, number> = {
    idNumber: 0,
    email: 0,
    phone: 0,
    accountNumber: 0,
    address: 0,
    name: 0,
  };
  let addressLinesLeft = 0;
  const lines = text.split(/\r?\n/);
  const cover = coverNames(lines);
  // The full name found on the cover, anywhere else (a page header): whole name only, never one word,
  // so a share like "Kraft Heinz" keeps its name
  const nameRes = cover.names.map((name) => new RegExp(`\\b${name.trim().split(/\s+/).map(escapeRegExp).join('\\s+')}\\b`, 'gi'));

  const clientCodeRes: RegExp[] = [];
  for (const raw of lines) {
    const code = CLIENT_CODE_RE.exec(raw)?.[1];
    if (code) clientCodeRes.push(new RegExp(`\\b${escapeRegExp(code)}\\b`, 'gi'));
  }

  const scrubbed = lines.map((rawLine, index) => {
    const coverLine = cover.replace.get(index);
    if (coverLine !== undefined) {
      redactions.name++;
      return coverLine;
    }
    let line = rawLine;
    const trimmed = line.trim();
    if (!trimmed) {
      addressLinesLeft = 0;
      return line;
    }
    for (const re of nameRes) {
      line = line.replace(re, () => {
        redactions.name++;
        return PLACEHOLDER.name;
      });
    }

    for (const re of clientCodeRes) {
      line = line.replace(re, () => {
        redactions.accountNumber++;
        return PLACEHOLDER.accountNumber;
      });
    }
    if (HONORIFIC_NAME_RE.test(trimmed) && !NOT_A_NAME_RE.test(trimmed) && /[a-z]/i.test(trimmed)) {
      redactions.name++;
      return PLACEHOLDER.name;
    }

    if (addressLinesLeft > 0) {
      addressLinesLeft--;
      if (ADDRESS_TAIL_RE.test(trimmed) && !STATEMENT_WORD_RE.test(trimmed)) {
        redactions.address++;
        // A bare postcode ends the address: the next line is the document's own text
        if (/^\d{4}$/.test(trimmed)) addressLinesLeft = 0;
        return PLACEHOLDER.address;
      }
      addressLinesLeft = 0;
    }

    for (const [pattern, kind] of LABELLED_FIELDS) {
      const match = line.match(pattern);
      if (match) {
        redactions[kind]++;
        if (kind === 'address') addressLinesLeft = 3;
        return `${match[1].trim()}: ${PLACEHOLDER[kind]}`;
      }
    }

    if (STREET_RE.test(line) || PO_BOX_RE.test(line)) {
      redactions.address++;
      addressLinesLeft = 3;
      return PLACEHOLDER.address;
    }

    line = line.replace(EMAIL_RE, () => {
      redactions.email++;
      return PLACEHOLDER.email;
    });
    line = line.replace(SA_ID_RE, () => {
      redactions.idNumber++;
      return PLACEHOLDER.idNumber;
    });
    line = line.replace(PHONE_RE, () => {
      redactions.phone++;
      return PLACEHOLDER.phone;
    });
    line = line.replace(DASHED_ACCOUNT_RE, () => {
      redactions.accountNumber++;
      return PLACEHOLDER.accountNumber;
    });
    line = line.replace(EE_CODE_RE, () => {
      redactions.accountNumber++;
      return PLACEHOLDER.accountNumber;
    });
    line = line.replace(LONG_DIGITS_RE, (digits, offset: number, whole: string) => {
      // Leave the fraction of an amount alone ("0.12345678")
      if (offset > 0 && /[.,]/.test(whole[offset - 1])) return digits;
      redactions.accountNumber++;
      return PLACEHOLDER.accountNumber;
    });
    return line;
  });

  return { text: scrubbed.join('\n'), redactions };
}

export const countRedactions = (redactions: Record<PiiKind, number>) =>
  Object.values(redactions).reduce((sum, n) => sum + n, 0);

/* ----------------------------------- Amounts ----------------------------------- */

/**
 * Parses "R 1 234,56", "R1,234.56", "$594.55", "-$66.85", "(66.85)", "−R618.83", "404,5219".
 * A lone comma followed by exactly 3 digits is read as a thousands separator.
 */
export function parseAmount(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (/^[-−–]/.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  }
  s = s.replace(/^(?:US\$|USD|ZAR|R|\$)\s*/i, '').replace(/\s*(?:USD|ZAR)$/i, '');
  if (/^[-−–]/.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  }
  s = s.replace(/[\s  ]/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let normalised: string;
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? ',' : '.';
    const [whole, fraction, ...extra] = s.split(decimal);
    if (extra.length > 0) return null;
    normalised = `${whole.replace(/[.,]/g, '')}.${fraction}`;
  } else if (lastComma >= 0 || lastDot >= 0) {
    const separator = lastComma >= 0 ? ',' : '.';
    const parts = s.split(separator);
    if (parts.length === 2 && !(separator === ',' && parts[1].length === 3)) normalised = parts.join('.');
    else if (parts.slice(1).every((p) => p.length === 3)) normalised = parts.join('');
    else return null;
  } else {
    normalised = s;
  }

  const value = Number(normalised);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/* ---------------------------------- Line tokens ---------------------------------- */

interface LineTokens {
  text: string; // everything that is not an amount
  amounts: number[];
  moneyAmounts: number[]; // the amounts written with exactly 2 decimals, the only ones trusted outside the holdings table
  percents: number[];
}

// A bare 2020-2035 is a chart axis or date year, never an amount
const isCalendarYear = (token: string) => /^\d{4}$/.test(token) && Number(token) >= 2020 && Number(token) <= 2035;
const hasTwoDecimals = (token: string) => /\d[.,]\d{2}\)?(?:\s*(?:USD|ZAR))?$/i.test(token.trim());

const isPercentToken = (token: string) => /%\)?$/.test(token) && parseAmount(token.replace(/%/, '')) !== null;
const isAmountToken = (token: string) => !/%/.test(token) && !isCalendarYear(token) && parseAmount(token) !== null;

const CURRENCY_ONLY_RE = /^(?:R|\$|US\$|USD|ZAR|[-−–]R|[-−–]\$)$/i;
const GROUP_HEAD_RE = /^[-−–(]?(?:R|\$|US\$)?[-−–]?\d{1,3}$/;
const GROUP_TAIL_RE = /^\d{3}(?:[.,]\d+)?\)?$/;
const HAS_CURRENCY_RE = /(?:R|\$)/;

/**
 * Single-space layouts: the amounts are the run of numeric tokens after the last word,
 * so a "500" inside "Sygnia Itrix S&P 500 ETF" stays part of the name. Space thousands
 * separators ("1 948.0000") are ambiguous, so every reading is tried and the one where
 * quantity x price = market value wins.
 */
function tokenizeSingleSpaced(line: string): LineTokens {
  const raw = line.trim().split(/\s+/);
  const tokens: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (CURRENCY_ONLY_RE.test(raw[i]) && i + 1 < raw.length) {
      tokens.push(raw[i] + raw[i + 1]);
      i++;
    } else {
      tokens.push(raw[i]);
    }
  }

  let start = tokens.length;
  while (start > 0 && (isAmountToken(tokens[start - 1]) || isPercentToken(tokens[start - 1]))) start--;
  const textTokens = tokens.slice(0, start);
  const run = tokens.slice(start);

  // Junctions where "1 948.00" could be one number; currency-led groups always join
  const junctions: number[] = [];
  const forced = new Set<number>();
  for (let i = 0; i < run.length - 1; i++) {
    if (GROUP_HEAD_RE.test(run[i]) && GROUP_TAIL_RE.test(run[i + 1])) {
      if (HAS_CURRENCY_RE.test(run[i])) forced.add(i);
      else junctions.push(i);
    }
  }

  const build = (joined: Set<number>) => {
    const amounts: number[] = [];
    const moneyAmounts: number[] = [];
    const percents: number[] = [];
    let current = '';
    run.forEach((token, i) => {
      current = current ? `${current} ${token}` : token;
      if (joined.has(i) || forced.has(i)) return;
      if (isPercentToken(current)) percents.push(parseAmount(current.replace(/%/, ''))!);
      else if (isAmountToken(current)) {
        amounts.push(parseAmount(current)!);
        if (hasTwoDecimals(current)) moneyAmounts.push(parseAmount(current)!);
      }
      current = '';
    });
    return { amounts, moneyAmounts, percents };
  };

  let best = build(new Set());
  const options = Math.min(1 << junctions.length, 64);
  for (let mask = 0; mask < options; mask++) {
    const joined = new Set(junctions.filter((_, bit) => mask & (1 << bit)));
    const candidate = build(joined);
    if (findQuantityPriceValue(candidate.amounts)) {
      best = candidate;
      break;
    }
    if (mask === options - 1 && junctions.length > 0) best = build(new Set(junctions)); // default: join groups
  }

  return { text: textTokens.join(' '), ...best };
}

// A decimal or currency amount that ran into a text cell because the columns sat close together
const isGluedAmount = (token: string) =>
  isPercentToken(token) || (isAmountToken(token) && (/[.,]\d/.test(token) || /[R$]/.test(token)));

function tokenizeLine(line: string): LineTokens {
  const cells = line.split(/\t| {2,}/).map((c) => c.trim()).filter(Boolean);
  if (cells.length >= 2) {
    const text: string[] = [];
    const amounts: number[] = [];
    const moneyAmounts: number[] = [];
    const percents: number[] = [];
    const take = (token: string) => {
      if (isPercentToken(token)) percents.push(parseAmount(token.replace(/%/, ''))!);
      else {
        amounts.push(parseAmount(token)!);
        if (hasTwoDecimals(token)) moneyAmounts.push(parseAmount(token)!);
      }
    };
    for (const cell of cells) {
      if (isPercentToken(cell) || isAmountToken(cell)) {
        take(cell);
        continue;
      }
      const words = cell.split(/\s+/);
      let end = words.length;
      while (end > 0 && isGluedAmount(words[end - 1])) end--;
      if (end > 0) text.push(words.slice(0, end).join(' '));
      words.slice(end).forEach(take);
    }
    if (amounts.length > 0) return { text: text.join(' '), amounts, moneyAmounts, percents };
  }
  return tokenizeSingleSpaced(line);
}

/* --------------------------------- Row values --------------------------------- */

const closeEnough = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.015 * Math.abs(b), 0.02);

// Quantity x price only misses the value by the rounding of the price (to the cent) and the quantity
const productError = (quantity: number, price: number, value: number) => Math.abs(quantity * price - value);
const productTolerance = (quantity: number, price: number) => quantity * 0.005 + price * 0.00005 + 0.011;

/** Finds quantity x price = market value among a row's amounts (columns in that order), closest match first */
function findQuantityPriceValue(amounts: number[]): { qi: number; pi: number; vi: number } | null {
  let best: { qi: number; pi: number; vi: number; error: number } | null = null;
  for (let vi = amounts.length - 1; vi >= 0; vi--) {
    const value = amounts[vi];
    if (value <= 0) continue;
    for (let qi = 0; qi < vi; qi++) {
      for (let pi = qi + 1; pi < vi; pi++) {
        const [quantity, price] = [amounts[qi], amounts[pi]];
        if (quantity <= 0 || price <= 0) continue;
        const error = productError(quantity, price, value);
        if (error <= productTolerance(quantity, price) && (!best || error / value < best.error)) {
          best = { qi, pi, vi, error: error / value };
        }
      }
    }
  }
  return best && { qi: best.qi, pi: best.pi, vi: best.vi };
}

/** Finds market value - cost = P&L; cost is taken as the larger of the two, as it sits closer to the value */
function findValueCostPnl(amounts: number[]): { vi: number; ci: number; pi: number } | null {
  let best: { vi: number; ci: number; pi: number } | null = null;
  for (let vi = 0; vi < amounts.length; vi++) {
    for (let ci = 0; ci < amounts.length; ci++) {
      for (let pi = 0; pi < amounts.length; pi++) {
        if (vi === ci || vi === pi || ci === pi || amounts[vi] <= 0 || amounts[ci] <= 0) continue;
        if (!closeEnough(amounts[vi] - amounts[ci], amounts[pi])) continue;
        if (!best || amounts[vi] > amounts[best.vi] || (vi === best.vi && amounts[ci] > amounts[best.ci])) {
          best = { vi, ci, pi };
        }
      }
    }
  }
  return best;
}

type ColumnKind ='name' | 'code' | 'quantity' | 'price' | 'avgPrice' | 'value' | 'cost' | 'pnl' | 'pnlPercent';

const COLUMN_PATTERNS: [ColumnKind, RegExp][] = [
  ['pnlPercent', /(p\s*&\s*l|profit|gain|return|growth|movement)\s*(%|\(%\)|percent)|^%|%\s*(change|return)/i],
  ['avgPrice', /av(?:era)?ge?\.?\s*(?:cost|price)|cost price|purchase price/i],
  ['cost', /purchase (?:value|cost)|book (?:cost|value)|cost (?:basis|value)|total cost|amount invested|invested|^cost$/i],
  ['pnl', /p\s*&\s*l|profit|gain|loss|unreali[sz]ed|return|growth|movement/i],
  ['value', /market value|current value|valuation|closing value|total value|^value$|value$/i],
  ['price', /price|nav|^close$/i],
  ['quantity', /quantity|qty|units|shares|no\.? of|number of/i],
  ['code', /code|ticker|symbol|isin/i],
  ['name', /instrument|security|share name|description|holding|company|stock|fund|name|asset/i],
];

const classifyColumn = (cell: string): ColumnKind | null =>
  COLUMN_PATTERNS.find(([, pattern]) => pattern.test(cell.trim()))?.[0] ?? null;

interface HeaderMapping {
  amountColumns: ColumnKind[]; // numeric columns in order, without P&L %
}

// Splits a header cell holding two column titles that ran together, e.g. "Purchase Value P&L"
function splitHeaderCell(cell: string): string[] {
  const words = cell.split(/\s+/);
  for (let i = 1; i < words.length; i++) {
    const [first, second] = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const [a, b] = [classifyColumn(first), classifyColumn(second)];
    if (a && b && a !== b && first.length >= 2 && second.length >= 2) return [first, second];
  }
  return [cell];
}

function readHeader(line: string): HeaderMapping | null {
  const rawCells = line.split(/\t| {2,}/).map((c) => c.trim()).filter(Boolean);
  if (rawCells.length < 3 || rawCells.some((c) => isAmountToken(c))) return null;
  const cells = rawCells.flatMap(splitHeaderCell);
  const kinds = cells.map(classifyColumn);
  if (kinds.some((k) => k === null)) return null;
  const amountColumns = (kinds as ColumnKind[]).filter((k) => !['name', 'code', 'pnlPercent'].includes(k));
  if (!amountColumns.includes('value') || amountColumns.length < 1) return null;
  return { amountColumns };
}

interface RowValues {
  quantity: number | null;
  price: number | null;
  marketValue: number;
  costBasis: number | null;
  pnl: number | null;
  pnlPercent: number | null;
  confident: boolean;
}

function readRowValues(tokens: LineTokens, header: HeaderMapping | null): RowValues | null {
  const { amounts, percents } = tokens;
  if (amounts.length === 0) return null;
  let quantity: number | null = null;
  let price: number | null = null;
  let marketValue: number | null = null;
  let costBasis: number | null = null;
  let pnl: number | null = null;
  let confident = false;

  if (header && header.amountColumns.length === amounts.length) {
    for (let i = 0; i < amounts.length; i++) {
      const kind = header.amountColumns[i];
      if (kind === 'quantity') quantity = amounts[i];
      else if (kind === 'price') price = amounts[i];
      else if (kind === 'value') marketValue = amounts[i];
      else if (kind === 'cost') costBasis = amounts[i];
      else if (kind === 'pnl') pnl = amounts[i];
    }
    confident = quantity === null || price === null || marketValue === null
      || productError(quantity, price, marketValue) <= productTolerance(quantity, price);
  }

  if (marketValue === null || !confident) {
    // The header did not fit this row, so read the numbers by how they relate instead
    quantity = null;
    price = null;
    costBasis = null;
    pnl = null;
    const triple = findQuantityPriceValue(amounts);
    let rest = amounts;
    if (triple) {
      quantity = amounts[triple.qi];
      price = amounts[triple.pi];
      marketValue = amounts[triple.vi];
      rest = amounts.filter((_, i) => i !== triple.qi && i !== triple.pi && i !== triple.vi);
      confident = true;
    } else {
      const relation = findValueCostPnl(amounts);
      if (relation) {
        marketValue = amounts[relation.vi];
        costBasis = amounts[relation.ci];
        pnl = amounts[relation.pi];
        rest = [];
        confident = true;
      } else {
        const positives = amounts.filter((a) => a > 0);
        if (positives.length === 0) return null;
        marketValue = amounts.length === 1 ? amounts[0] : Math.max(...positives);
        const valueIndex = amounts.indexOf(marketValue);
        rest = amounts.filter((_, i) => i !== valueIndex);
        confident = amounts.length === 1;
      }
    }

    const value = marketValue;
    outer: for (let i = 0; i < rest.length; i++) {
      for (let j = 0; j < rest.length; j++) {
        if (i !== j && rest[i] > 0 && closeEnough(value - rest[i], rest[j])) {
          costBasis = rest[i];
          pnl = rest[j];
          break outer;
        }
      }
    }
    if (costBasis === null && pnl === null && rest.length === 1) {
      if (rest[0] < 0) pnl = rest[0];
      else if (Math.abs(rest[0] - value) / value < 0.6) costBasis = rest[0];
    }
  }

  if (marketValue === null || marketValue <= 0) return null;
  if (costBasis === null && pnl !== null) costBasis = marketValue - pnl;
  if (pnl === null && costBasis !== null) pnl = marketValue - costBasis;
  const pnlPercent = percents.length > 0
    ? percents[0]
    : costBasis !== null && costBasis > 0 && pnl !== null ? Number(((pnl / costBasis) * 100).toFixed(2)) : null;

  return { quantity, price, marketValue, costBasis, pnl, pnlPercent, confident };
}

/* ---------------------------------- Instruments ---------------------------------- */

// Direct shares EasyEquities investors commonly hold, most specific first. JSE ETFs are not here:
// they come from JSE_ETF_REGISTRY (portfolioMath), which knows statement names like "Tech Index STANLIB".
type ShareCountry = 'US' | 'ZA' | 'Global';
const KNOWN_INSTRUMENTS: { ticker: string; name: string; pattern: RegExp }[] = [
  // JSE shares
  { ticker: 'CPI', name: 'Capitec Bank Holdings Ltd', pattern: /capitec/i },
  { ticker: 'SHP', name: 'Shoprite Holdings Ltd', pattern: /shoprite/i },
  { ticker: 'NPN', name: 'Naspers Ltd', pattern: /naspers/i },
  { ticker: 'PRX', name: 'Prosus NV', pattern: /prosus/i },
  { ticker: 'FSR', name: 'FirstRand Ltd', pattern: /firstrand/i },
  { ticker: 'SBK', name: 'Standard Bank Group', pattern: /standard bank/i },
  { ticker: 'ABG', name: 'Absa Group Ltd', pattern: /\babsa\b/i },
  { ticker: 'NED', name: 'Nedbank Group Ltd', pattern: /nedbank/i },
  { ticker: 'SLM', name: 'Sanlam Ltd', pattern: /sanlam/i },
  { ticker: 'DSY', name: 'Discovery Ltd', pattern: /discovery ltd|discovery limited/i },
  { ticker: 'OMU', name: 'Old Mutual Ltd', pattern: /old mutual/i },
  { ticker: 'MTN', name: 'MTN Group Ltd', pattern: /\bmtn group\b/i },
  { ticker: 'VOD', name: 'Vodacom Group Ltd', pattern: /vodacom/i },
  { ticker: 'SOL', name: 'Sasol Ltd', pattern: /\bsasol\b/i },
  { ticker: 'AGL', name: 'Anglo American plc', pattern: /anglo american(?! platinum)/i },
  { ticker: 'ANG', name: 'AngloGold Ashanti', pattern: /anglogold/i },
  { ticker: 'GFI', name: 'Gold Fields Ltd', pattern: /gold fields/i },
  { ticker: 'IMP', name: 'Impala Platinum Holdings', pattern: /impala platinum/i },
  { ticker: 'SSW', name: 'Sibanye Stillwater Ltd', pattern: /sibanye/i },
  { ticker: 'BHG', name: 'BHP Group Ltd', pattern: /\bbhp\b/i },
  { ticker: 'CFR', name: 'Compagnie Financiere Richemont', pattern: /richemont/i },
  { ticker: 'BTI', name: 'British American Tobacco plc', pattern: /british american tobacco/i },
  { ticker: 'BID', name: 'Bid Corporation Ltd', pattern: /bid corporation|bidcorp/i },
  { ticker: 'CLS', name: 'Clicks Group Ltd', pattern: /clicks group/i },
  { ticker: 'MRP', name: 'Mr Price Group Ltd', pattern: /mr ?price/i },
  { ticker: 'WHL', name: 'Woolworths Holdings Ltd', pattern: /woolworths/i },
  { ticker: 'PIK', name: 'Pick n Pay Stores Ltd', pattern: /pick ?n ?pay/i },
  // US shares and ETFs
  { ticker: 'MU', name: 'Micron Technology Inc', pattern: /micron/i },
  { ticker: 'NOK', name: 'Nokia Corp ADR', pattern: /nokia/i },
  { ticker: 'AMZN', name: 'Amazon.com Inc', pattern: /amazon/i },
  { ticker: 'NVDA', name: 'Nvidia Corp', pattern: /nvidia/i },
  { ticker: 'BE', name: 'Bloom Energy Corp', pattern: /bloom energy/i },
  { ticker: 'HOOD', name: 'Robinhood Markets Inc', pattern: /robinhood/i },
  { ticker: 'MSFT', name: 'Microsoft Corp', pattern: /microsoft/i },
  { ticker: 'AAPL', name: 'Apple Inc', pattern: /\bapple\b/i },
  { ticker: 'GOOG', name: 'Alphabet Inc Class C', pattern: /alphabet.*\bclass c\b/i },
  { ticker: 'GOOGL', name: 'Alphabet Inc', pattern: /alphabet/i },
  { ticker: 'META', name: 'Meta Platforms Inc', pattern: /meta platforms/i },
  { ticker: 'TSLA', name: 'Tesla Inc', pattern: /tesla/i },
  { ticker: 'NFLX', name: 'Netflix Inc', pattern: /netflix/i },
  { ticker: 'AMD', name: 'Advanced Micro Devices Inc', pattern: /advanced micro devices/i },
  { ticker: 'INTC', name: 'Intel Corp', pattern: /\bintel corp/i },
  { ticker: 'AVGO', name: 'Broadcom Inc', pattern: /broadcom/i },
  { ticker: 'TSM', name: 'Taiwan Semiconductor Manufacturing ADR', pattern: /taiwan semiconductor/i },
  { ticker: 'ASML', name: 'ASML Holding NV', pattern: /\basml\b/i },
  { ticker: 'PLTR', name: 'Palantir Technologies Inc', pattern: /palantir/i },
  { ticker: 'ORCL', name: 'Oracle Corp', pattern: /\boracle\b/i },
  { ticker: 'CRM', name: 'Salesforce Inc', pattern: /salesforce/i },
  { ticker: 'ADBE', name: 'Adobe Inc', pattern: /\badobe\b/i },
  { ticker: 'QCOM', name: 'Qualcomm Inc', pattern: /qualcomm/i },
  { ticker: 'SMCI', name: 'Super Micro Computer Inc', pattern: /super micro computer/i },
  { ticker: 'UBER', name: 'Uber Technologies Inc', pattern: /\buber technologies/i },
  { ticker: 'SHOP', name: 'Shopify Inc', pattern: /shopify/i },
  { ticker: 'COIN', name: 'Coinbase Global Inc', pattern: /coinbase/i },
  { ticker: 'SOFI', name: 'SoFi Technologies Inc', pattern: /sofi technologies/i },
  { ticker: 'RKLB', name: 'Rocket Lab Corp', pattern: /rocket lab/i },
  { ticker: 'DIS', name: 'Walt Disney Co', pattern: /disney/i },
  { ticker: 'KO', name: 'Coca-Cola Co', pattern: /coca[- ]cola (?:co\b|company)/i },
  { ticker: 'WMT', name: 'Walmart Inc', pattern: /walmart/i },
  { ticker: 'JPM', name: 'JPMorgan Chase & Co', pattern: /jp ?morgan/i },
  { ticker: 'V', name: 'Visa Inc', pattern: /\bvisa inc/i },
  { ticker: 'MA', name: 'Mastercard Inc', pattern: /mastercard/i },
  { ticker: 'BRK.B', name: 'Berkshire Hathaway Inc Class B', pattern: /berkshire hathaway/i },
  { ticker: 'JNJ', name: 'Johnson & Johnson', pattern: /johnson ?& ?johnson/i },
  { ticker: 'PG', name: 'Procter & Gamble Co', pattern: /procter ?& ?gamble/i },
  { ticker: 'XOM', name: 'Exxon Mobil Corp', pattern: /exxon/i },
  { ticker: 'VOO', name: 'Vanguard S&P 500 ETF', pattern: /vanguard s&p ?500/i },
  { ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', pattern: /vanguard total stock market/i },
  { ticker: 'VT', name: 'Vanguard Total World Stock ETF', pattern: /vanguard total world/i },
  { ticker: 'QQQ', name: 'Invesco QQQ Trust', pattern: /invesco qqq/i },
  { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', pattern: /spdr s&p ?500/i },
  { ticker: 'IVV', name: 'iShares Core S&P 500 ETF', pattern: /ishares core s&p ?500/i },
];

// Where each known share's business is, by domicile; every other known share is a US company
const ZA_SHARES = new Set([
  'CPI', 'SHP', 'NPN', 'FSR', 'SBK', 'ABG', 'NED', 'SLM', 'DSY', 'OMU', 'MTN', 'VOD', 'SOL', 'GFI', 'IMP',
  'SSW', 'BID', 'CLS', 'MRP', 'WHL', 'PIK',
]);
const GLOBAL_SHARES = new Set(['PRX', 'AGL', 'ANG', 'BHG', 'CFR', 'BTI', 'NOK', 'TSM', 'ASML', 'SHOP', 'VT']);
const shareCountry = (ticker: string): ShareCountry =>
  ZA_SHARES.has(ticker) ? 'ZA' : GLOBAL_SHARES.has(ticker) ? 'Global' : 'US';

/** A ticker EquiLens knows, ETF or share, with what it holds: the source of truth for geography */
export function instrumentForTicker(
  ticker: string
): { ticker: string; name: string; isEtf: boolean; country: ShareCountry; regionLabel: string } | null {
  const upper = ticker.trim().toUpperCase();
  const etf = jseEtfByTicker(upper);
  if (etf) {
    const country: ShareCountry = etf.region === 'SA' ? 'ZA' : etf.region === 'US' ? 'US' : 'Global';
    return { ticker: etf.ticker, name: etf.name, isEtf: true, country, regionLabel: etf.region === 'SA' ? '100% SA' : `100% Offshore (${etf.region})` };
  }
  const share = KNOWN_INSTRUMENTS.find((k) => k.ticker === upper);
  if (!share) return null;
  const country = shareCountry(share.ticker);
  return { ticker: share.ticker, name: share.name, isEtf: false, country, regionLabel: country === 'ZA' ? 'SA' : 'Offshore' };
}

/** Every ticker the inline ticker picker suggests: the JSE ETF registry, then known shares */
export const TICKER_SUGGESTIONS: { ticker: string; name: string }[] = [
  ...JSE_ETF_REGISTRY.map((etf) => ({ ticker: etf.ticker, name: etf.name })),
  ...KNOWN_INSTRUMENTS.map((k) => ({ ticker: k.ticker, name: k.name })),
];

const TICKER_STOPWORDS = new Set([
  'USD', 'ZAR', 'TFSA', 'ETF', 'INC', 'LTD', 'CORP', 'ADR', 'PLC', 'THE', 'AND', 'US', 'ZA', 'SA', 'R',
  'NA', 'PTY', 'CO', 'ID', 'VAT', 'NV', 'SE', 'AG', 'SPDR', 'MSCI', 'FTSE', 'JSE', 'NYSE', 'BUY', 'SELL',
]);

const EQU_CODE_RE = /\bEQU\.(?:US|ZA)\.([A-Z0-9]{1,10})\b/;
const BRACKET_TICKER_RE = /\(([A-Z][A-Z0-9]{0,7})\)/;
const LEADING_TICKER_RE = /^([A-Z][A-Z0-9]{0,7})\s+(?=[A-Za-z0-9])/;

function resolveInstrument(text: string): { ticker: string | null; name: string } {
  let ticker: string | null = null;
  let name = text;

  const code = text.match(EQU_CODE_RE);
  const bracket = text.match(BRACKET_TICKER_RE);
  const etf = findJseEtf(text);
  const known = KNOWN_INSTRUMENTS.find((k) => k.pattern.test(text));
  const leading = text.match(LEADING_TICKER_RE);

  if (code) {
    ticker = code[1];
    name = name.replace(code[0], ' ');
  } else if (bracket && !TICKER_STOPWORDS.has(bracket[1])) {
    ticker = bracket[1];
    name = name.replace(bracket[0], ' ');
  } else if (etf) {
    ticker = etf.ticker;
  } else if (known) {
    ticker = known.ticker;
  } else if (leading && !TICKER_STOPWORDS.has(leading[1])) {
    ticker = leading[1];
  }
  if (leading && leading[1] === ticker) name = name.slice(leading[0].length);

  name = name.replace(/\s+/g, ' ').trim();
  if (!name || name === ticker) name = etf?.name ?? known?.name ?? ticker ?? '';
  return { ticker, name };
}

/* ------------------------------- Statement parser ------------------------------- */

export type StatementCurrency = 'USD' | 'ZAR';

export interface ParsedStatementHolding {
  ticker: string | null; // null = not recognised, needs review or the AI fallback
  name: string;
  quantity: number | null;
  price: number | null;
  marketValue: number; // in sourceCurrency
  costBasis: number | null;
  pnl: number | null;
  pnlPercent: number | null;
  sourceCurrency: StatementCurrency; // what the statement printed this row in
  confident: boolean;
  source: 'local' | 'ai';
  costPrice?: number | null; // average cost per share (monthly statements print it)
  weightPercent?: number | null; // the statement's own weight of this row in the account
  // For a ticker EquiLens doesn't know, what it invests in, as the user chose in the ticker picker
  region?: ShareCountry;
}

export interface AccountSummary {
  openingValue: number | null;
  contributions: number | null;
  withdrawals: number | null;
  netMovement: number | null;
  closingValue: number | null;
}

/** Page 2 "Cumulative Account Summary": money in and out since the account opened */
export interface CumulativeSummary {
  contributionsIn: number | null;
  withdrawalsOut: number | null; // negative, as printed
  netInvested: number | null; // "Sub Total": contributions less withdrawals
  netProfitLoss: number | null;
  closingValue: number | null;
}

/** Page 2 "Performance Results", in percent */
export interface PerformanceResults {
  lastMonth: number | null;
  last3Months: number | null;
  ytd: number | null;
  sinceInception: number | null;
  annualised: number | null;
}

/** Page 3 "Period Movement Summary (Last 12 Months)", summed over the SARS tax year of the statement */
export interface MovementSummary {
  months: string[]; // 'YYYY-MM' as the table prints them, oldest first
  taxYearEnd: string; // 'YYYY-MM-DD', the last day of February that tax year ends on
  realisedTaxYear: number | null; // realised gains (+) or losses (−) in that tax year
  expensesTaxYear: number | null;
  contributionsTaxYear: number | null; // money paid in from March of that tax year (a TFSA's annual limit counts these)
}

export interface StatementDividend {
  ticker: string | null;
  name: string;
  gross: number;
  withholding: number; // tax withheld, as a positive amount
  net: number;
}

/** Page 6 "Detailed Transactions - Dividends and Withholding Tax" */
export interface DividendSummary {
  rows: StatementDividend[];
  gross: number;
  withholding: number;
  net: number;
}

export interface ParsedStatement {
  // 'accountSummary' = a monthly activity statement with opening value and contributions but no positions
  kind: 'holdings' | 'accountSummary' | 'unknown';
  // 'monthlyStatement' = the 6-page EasyEquities statement with an Instrument Exposure table
  layout: 'monthlyStatement' | 'generic';
  bucket: BucketType;
  currency: StatementCurrency; // the statement's own currency; cash, totals and the summary are in it
  statementDate: string | null; // 'YYYY-MM-DD', the date the holdings are valued at
  holdings: ParsedStatementHolding[];
  summary: AccountSummary;
  availableCash: number | null;
  equitiesTotal: number | null; // the holdings table's own total, used to check the rows
  statementTotal: number | null; // the whole account: equities plus cash on a monthly statement
  costTotal: number | null; // total cost basis of the holdings
  cumulative: CumulativeSummary | null;
  performance: PerformanceResults | null;
  movement: MovementSummary | null;
  dividends: DividendSummary | null;
  holdingsTotal: number; // in the statement currency
  totalMatches: boolean | null; // null when the statement shows no total
  isPartial: boolean;
}

type StatementCore = Omit<ParsedStatement, 'kind' | 'holdingsTotal' | 'totalMatches' | 'isPartial'>;

const NO_EXTRAS = {
  layout: 'generic' as const,
  statementDate: null,
  costTotal: null,
  cumulative: null,
  performance: null,
  movement: null,
  dividends: null,
};

const SECTION_START_RE =
  /^(?:portfolio holdings|holdings(?: summary)?|equity holdings|your holdings|investment holdings|current holdings|positions|portfolio summary|portfolio overview|account valuation)\b/i;
const SECTION_END_RE =
  /^(?:transactions?(?: history)?|transaction history|cash (?:movements|transactions)|account activity|activity|account summary|dividends?(?: received| paid)?|income|fees(?: and charges)?|corporate actions|important (?:information|notes)|disclaimer|notes)\b/i;
const DATE_LEAD_RE = /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/ ](?:\d{1,2}|[A-Za-z]{3,9})[-/ ]\d{2,4})\b/;
const TOTAL_RE = /^(?:sub-?)?total\b|\b(?:total (?:portfolio |market |account |holdings? )?value|portfolio value|account value)\b/i;
const CASH_RE = /\b(?:available (?:cash|balance|to invest)|free cash|uninvested cash|closing cash(?: balance)?|cash (?:balance|available|on hand)|cash)\b/i;
const NOT_CASH_RE = /\b(?:deposit|withdraw|transfer|fee|interest|movement|opening)/i;
const NON_HOLDING_RE = /\b(?:brokerage|vat|deposit|withdrawal|transfer|statement|period)\b/i;

// Lines that are never holdings: website footers, page numbers, chart axes and account summary rows
const URL_RE = /(?:https?:\/\/|www\.)\S+|\beasyequities\.co\.za\b/i;
const PAGE_FOOTER_RE = /\bpage\s+\d+(?:\s*(?:of|\/)\s*\d+)?\b/i;
const MONTH_RE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|tember|ober|ember)?\b/i;
const STATEMENT_PERIOD_RE = /^(?:statement period|account summary)\b/i;
const SUMMARY_ROWS: [keyof AccountSummary, RegExp][] = [
  ['openingValue', /^opening (?:value|balance)\b/i],
  ['closingValue', /^closing (?:value|balance)\b/i],
  ['contributions', /^contributions?\b/i],
  ['withdrawals', /^withdrawals?\b/i],
  ['netMovement', /^net movement\b/i],
];

const rowCurrency = (line: string, fallback: StatementCurrency): StatementCurrency =>
  /\$|\bUSD\b/.test(line) ? 'USD' : /\bR\s?\d|\bZAR\b/.test(line) ? 'ZAR' : fallback;

export function detectAccount(text: string): { bucket: BucketType; currency: 'USD' | 'ZAR' } {
  if (/\b(?:TFSA|tax[- ]free(?: savings)?)\b/i.test(text)) return { bucket: 'TFSA', currency: 'ZAR' };
  const usdMentions = (text.match(/\$|\bUSD\b/g) ?? []).length;
  const zarMentions = (text.match(/\bR\s?\d|\bZAR\b/g) ?? []).length;
  if (/\bEasyEquities USD\b|\bUSD (?:account|wallet|statement)\b|DriveWealth/i.test(text) || usdMentions > zarMentions) {
    return { bucket: 'USD', currency: 'USD' };
  }
  return { bucket: 'ZAR', currency: 'ZAR' };
}

/**
 * Reads EasyEquities USD, ZAR and TFSA statement text (already scrubbed) into holdings.
 * Works with tab-separated columns (with or without a header row) and single-spaced rows,
 * and keeps to the holdings section when the statement has one.
 * Only genuine instrument rows count: a recognised ticker or name, or quantity x price = value.
 * Website footers, page numbers, chart axes (month and year labels), dated transactions and
 * account summary rows never do, and cash, totals and summary figures must have 2 decimals.
 * A monthly statement with only an account summary comes back as kind 'accountSummary'.
 */
export function parseEasyEquitiesStatement(text: string): ParsedStatement {
  // The 6-page monthly statement prints names without tickers in an "Instrument Exposure" table
  if (text.split(/\r?\n/).some((line) => INSTRUMENT_EXPOSURE_RE.test(line.trim()))) return parseMonthlyStatement(text);
  const { bucket, currency } = detectAccount(text);
  const lines = text.split(/\r?\n/);
  const hasSections = lines.some((l) => SECTION_START_RE.test(l.trim()));
  let inHoldings = !hasSections;
  let header: HeaderMapping | null = null;
  let availableCash: number | null = null;
  let cashPriority = -1;
  let statementTotal: number | null = null;
  const summary: AccountSummary = { openingValue: null, contributions: null, withdrawals: null, netMovement: null, closingValue: null };
  const holdings: ParsedStatementHolding[] = [];
  const lastMoney = (tokens: LineTokens) => tokens.moneyAmounts[tokens.moneyAmounts.length - 1] ?? null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || URL_RE.test(line) || PAGE_FOOTER_RE.test(line) || STATEMENT_PERIOD_RE.test(line)) continue;

    const summaryRow = SUMMARY_ROWS.find(([, pattern]) => pattern.test(line));
    if (summaryRow) {
      summary[summaryRow[0]] ??= lastMoney(tokenizeLine(line));
      continue;
    }

    const headerMapping = readHeader(line);
    if (headerMapping) {
      header = headerMapping;
      if (!hasSections) inHoldings = true;
      continue;
    }
    if (SECTION_START_RE.test(line)) {
      inHoldings = true;
      continue;
    }
    if (SECTION_END_RE.test(line)) {
      inHoldings = false;
      header = null;
      continue;
    }
    if (DATE_LEAD_RE.test(line)) continue;

    const tokens = tokenizeLine(line);
    if (TOTAL_RE.test(tokens.text)) {
      statementTotal ??= lastMoney(tokens);
      continue;
    }
    if (CASH_RE.test(tokens.text) && !EQU_CODE_RE.test(line)) {
      const cash = lastMoney(tokens);
      if (cash !== null && !NOT_CASH_RE.test(tokens.text)) {
        const priority = /available|free|closing|uninvested/i.test(tokens.text) ? 2 : /balance/i.test(tokens.text) ? 1 : 0;
        if (priority > cashPriority) {
          cashPriority = priority;
          availableCash = cash;
        }
      }
      continue;
    }

    if (tokens.amounts.length === 0 || !inHoldings || MONTH_RE.test(line)) continue;
    if (NON_HOLDING_RE.test(tokens.text) || !/[A-Za-z]{2,}/.test(tokens.text)) continue;

    const values = readRowValues(tokens, header);
    if (!values) continue;
    const { ticker, name } = resolveInstrument(tokens.text);
    // Without a recognised instrument, only a quantity x price row is a real position
    if (!ticker && (values.quantity === null || values.price === null)) continue;
    const holding: ParsedStatementHolding = {
      ticker,
      name,
      ...values,
      sourceCurrency: rowCurrency(line, currency),
      source: 'local',
    };

    const duplicate = ticker ? holdings.findIndex((h) => h.ticker === ticker) : -1;
    if (duplicate >= 0) {
      if (!holdings[duplicate].confident && holding.confident) holdings[duplicate] = holding;
    } else {
      holdings.push(holding);
    }
  }

  return summarise({
    ...NO_EXTRAS,
    statementDate: findStatementDate(lines), // "as at ...", else the end of the statement period
    bucket,
    currency,
    holdings,
    summary,
    availableCash,
    equitiesTotal: statementTotal,
    statementTotal,
  });
}

const hasSummary = (summary: AccountSummary) => Object.values(summary).some((v) => v !== null);

function summarise(statement: StatementCore): ParsedStatement {
  const holdingsTotal = Math.round(
    statement.holdings.reduce((sum, h) => sum + convertCurrency(h.marketValue, h.sourceCurrency, statement.currency), 0) * 100
  ) / 100;
  const checkTotal = statement.equitiesTotal;
  const totalMatches = checkTotal === null || statement.holdings.length === 0
    ? null
    : Math.abs(holdingsTotal - checkTotal) <= Math.max(0.0005 * checkTotal, 0.1);
  const kind = statement.holdings.length > 0 ? 'holdings' : hasSummary(statement.summary) ? 'accountSummary' : 'unknown';
  const isPartial = statement.holdings.length === 0
    || statement.holdings.some((h) => !h.ticker || !h.confident)
    || totalMatches === false;
  return { ...statement, kind, holdingsTotal, totalMatches, isPartial };
}

/**
 * Validates the /api/parse-statement-text reply and replaces the local holdings with it,
 * keeping the account and cash the local parser found unless the AI found them too.
 */
export function applyAiHoldings(local: ParsedStatement, reply: unknown): ParsedStatement {
  const data = (reply ?? {}) as { holdings?: unknown; availableCash?: unknown };
  const rows = Array.isArray(data.holdings) ? data.holdings : [];
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const holdings: ParsedStatementHolding[] = rows.flatMap((row) => {
    const r = (row ?? {}) as Record<string, unknown>;
    const marketValue = num(r.marketValue);
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if (marketValue === null || marketValue <= 0 || !name) return [];
    const ticker = typeof r.ticker === 'string' && /^[A-Z][A-Z0-9.]{0,9}$/.test(r.ticker.trim().toUpperCase())
      ? r.ticker.trim().toUpperCase()
      : null;
    const costBasis = num(r.costBasis);
    const pnl = num(r.pnl) ?? (costBasis !== null ? marketValue - costBasis : null);
    return [{
      ticker,
      name,
      quantity: num(r.quantity),
      price: num(r.price),
      marketValue,
      costBasis: costBasis ?? (pnl !== null ? marketValue - pnl : null),
      pnl,
      pnlPercent: num(r.pnlPercent) ?? (costBasis && pnl !== null ? Number(((pnl / costBasis) * 100).toFixed(2)) : null),
      sourceCurrency: local.currency, // the AI is asked for plain numbers in the statement currency
      confident: true,
      source: 'ai' as const,
    }];
  });
  if (holdings.length === 0) return local;
  const { kind: _kind, holdingsTotal: _total, totalMatches: _matches, isPartial: _partial, ...core } = local;
  return summarise({ ...core, holdings, availableCash: num(data.availableCash) ?? local.availableCash });
}

/* ----------------------- EasyEquities monthly statement (6 pages) ----------------------- */

/**
 * South African statements group thousands with spaces: "1 018.78", "2 229.42", "1 950.34".
 * No-break and thin spaces always join; a plain space joins only before a decimal part (1-4 digits),
 * and a group never starts with 0, so a "0" column beside "294.88" stays two numbers.
 */
export function normalizeSpacedNumbers(line: string): string {
  return line
    .replace(/(\d)[   ](?=\d{3}(?!\d))/g, '$1')
    .replace(
      /(^|[^\d.,])([-−–]?[1-9]\d{0,2}(?: \d{3})+)(?=[.,]\d{1,4}(?!\d))/g,
      (_match, lead: string, digits: string) => lead + digits.replace(/ /g, '')
    );
}

const INSTRUMENT_EXPOSURE_RE = /^instrument exposure\b/i;

type MonthlySection =
  | 'none'
  | 'summary'
  | 'cumulative'
  | 'performance'
  | 'movement'
  | 'cash'
  | 'exposure'
  | 'dividends'
  | 'otherTransactions'
  | 'other';

// Section titles, tested on the start of a line
const MONTHLY_SECTIONS: [MonthlySection, RegExp][] = [
  ['exposure', INSTRUMENT_EXPOSURE_RE],
  ['cash', /^cash(?: (?:at|as at|balances?|summary)\b|$)/i],
  ['movement', /^period movement summary\b/i],
  ['dividends', /^detailed transactions?\b.*\bdividend/i],
  ['otherTransactions', /^detailed transactions?\b/i],
  ['cumulative', /^cumulative (?:account )?summary\b/i],
  ['performance', /^performance(?: results?| summary)?$|^performance results?\b/i],
  ['summary', /^(?:portfolio summary|account summary|statement summary|portfolio overview)\b/i],
  ['other', /^(?:important (?:information|notes)|disclaimer|notes|fees and charges|glossary|contact (?:us|details))\b/i],
];

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_WORD = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|tember|t|ober|ember)?\\.?(?![a-z])';
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Reads "31 October 2026", "31 Oct 2026", "2026/10/31" or "31/10/2026" as 'YYYY-MM-DD' */
export function parseStatementDate(text: string): string | null {
  const named = text.match(new RegExp(`\\b(\\d{1,2})\\s+${MONTH_WORD}\\s+(20\\d{2})\\b`, 'i'));
  if (named) return `${named[3]}-${pad2(MONTH_NAMES.indexOf(named[2].toLowerCase()) + 1)}-${pad2(Number(named[1]))}`;
  const iso = text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) return `${iso[1]}-${pad2(Number(iso[2]))}-${pad2(Number(iso[3]))}`;
  const dmy = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/);
  if (dmy) return `${dmy[3]}-${pad2(Number(dmy[2]))}-${pad2(Number(dmy[1]))}`;
  return null;
}

// The valuation date: "Instrument Exposure at ...", "Cash at ...", "as at ...", else the end of the statement period
function findStatementDate(lines: string[]): string | null {
  for (const line of lines) {
    if (/\b(?:exposure|cash|valuation|holdings?)\s+(?:as\s+)?at\b|\bas at\b/i.test(line)) {
      const date = parseStatementDate(line);
      if (date) return date;
    }
  }
  for (const line of lines) {
    if (/\bstatement period\b|\bperiod\s*:/i.test(line)) {
      const dates = line.split(/\s[-–to]+\s/).map(parseStatementDate).filter((d): d is string => d !== null);
      if (dates.length > 0) return dates[dates.length - 1];
    }
  }
  return null;
}

// Last day of February of the SARS tax year (1 March to end February) that a 'YYYY-MM' month falls in
const taxYearEndOf = (year: number, month: number) => {
  const endYear = month >= 3 ? year + 1 : year;
  return `${endYear}-02-${new Date(endYear, 2, 0).getDate()}`;
};

// A table cell number: "-0.01", "1018.78", "(83)", "14.9%", "$290.77", or a lone dash for an empty cell
const CELL_NUMBER_RE = /^[-−–]?\(?[-−–]?(?:US\$|\$|R)?\d[\d,]*(?:\.\d+)?\)?%?$/;
const isCellNumber = (token: string) => CELL_NUMBER_RE.test(token) || /^[-−–]$/.test(token);
const cellValue = (token: string): number => (/^[-−–]$/.test(token) ? 0 : parseAmount(token.replace(/%/, '')) ?? NaN);

/** Splits a line into its text and the run of numbers after the last word */
function trailingNumbers(line: string): { text: string; tokens: string[] } {
  const words = line.trim().split(/\s+/).filter(Boolean);
  let start = words.length;
  while (start > 0 && isCellNumber(words[start - 1]) && !isCalendarYear(words[start - 1])) start--;
  return { text: words.slice(0, start).join(' '), tokens: words.slice(start) };
}

// Every number in a stretch of text, reading "2 576" and "2,576.00" as one number
const LOOSE_NUMBER_RE = /[-−–]?\(?(?:US\$|\$|R)?\s?(?:[1-9]\d{0,2}(?:[ , ]\d{3})+|\d+)(?:\.\d+)?\)?(?:\s*%)?/g;
function numbersIn(segment: string): { value: number; percent: boolean }[] {
  const found: { value: number; percent: boolean }[] = [];
  for (const match of segment.matchAll(LOOSE_NUMBER_RE)) {
    const raw = match[0].trim();
    const percent = raw.endsWith('%');
    const bare = raw.replace(/\s*%$/, '');
    const digits = bare.replace(/^[-−–(]*(?:US\$|\$|R)?\s?/, '').replace(/\)$/, '');
    if (!percent && isCalendarYear(digits)) continue; // a bare 2020-2035 is a year, never an amount
    const value = parseAmount(bare);
    if (value !== null) found.push({ value, percent });
  }
  return found;
}

/* Labelled figures on pages 2 and 3; a line can hold two tables side by side */
const SUMMARY_LABELS: [keyof AccountSummary, RegExp][] = [
  ['openingValue', /\bopening (?:value|balance)\b/gi],
  ['closingValue', /\bclosing (?:value|balance)\b/gi],
  ['contributions', /\bcontributions?\b/gi],
  ['withdrawals', /\bwithdrawals?\b/gi],
  ['netMovement', /\bnet movement\b/gi],
];
const CUMULATIVE_ONLY_LABELS: [keyof CumulativeSummary, RegExp][] = [
  ['netInvested', /\b(?:sub[ -]?total|net (?:capital )?invested(?: capital)?|net contributions?)\b/gi],
  ['netProfitLoss', /\bnet (?:profit|gain|return)s?(?:\s*(?:\/|and|&)\s*\(?loss(?:es)?\)?)?|\bnet p\s*[/&]\s*l\b/gi],
];
const PERFORMANCE_LABELS: [keyof PerformanceResults, RegExp][] = [
  ['last3Months', /\blast\s*(?:3|three)\s*months?\b/gi],
  ['lastMonth', /\blast\s*(?:1\s*)?month\b/gi],
  ['ytd', /\bytd\b|\byear[ -]to[ -]date\b/gi],
  ['sinceInception', /\bsince\s*inception\b/gi],
  ['annualised', /\bannuali[sz]ed\b/gi],
];
const PERFORMANCE_ORDER: (keyof PerformanceResults)[] = ['lastMonth', 'last3Months', 'ytd', 'sinceInception', 'annualised'];

type LabelHit = { group: 'summary' | 'cumulative' | 'performance'; key: string; start: number; end: number };

function findLabels(flat: string): LabelHit[] {
  const hits: LabelHit[] = [];
  const scan = (group: LabelHit['group'], labels: [string, RegExp][]) => {
    for (const [key, pattern] of labels) {
      for (const match of flat.matchAll(pattern)) {
        hits.push({ group, key, start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
      }
    }
  };
  scan('summary', SUMMARY_LABELS);
  scan('cumulative', CUMULATIVE_ONLY_LABELS);
  scan('performance', PERFORMANCE_LABELS);
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  return hits.filter((hit, i) => !hits.slice(0, i).some((prev) => hit.start < prev.end && prev.start < hit.end));
}

/* Instrument Exposure rows */
const EXPOSURE_HEADER_RE =
  /\b(?:quantity|qty|cost|proceeds|price|value|weight|opening|closing|purchases|sales|balance|instrument|curr(?:ent)?|units|p\s*\/\s*l)\b/i;

interface ExposureRow {
  nameText: string;
  quantity: number;
  costBasis: number;
  costPrice: number;
  price: number;
  marketValue: number;
  weightPercent: number | null;
  confident: boolean;
}

/**
 * An Instrument Exposure row is a name followed by 13 numbers: opening qty and cost, purchases qty
 * and cost, sales qty, proceeds and P/L, closing qty and cost, cost price, current price, current
 * value and weight %. The closing block is found from the right by how its numbers relate
 * (quantity x price = value, quantity x cost price = cost), so empty cells never shift it.
 */
function readExposureRow(line: string): ExposureRow | null {
  const { text, tokens } = trailingNumbers(line);
  if (tokens.length < 5) return null;
  const values = tokens.map(cellValue);
  if (values.some((v) => Number.isNaN(v))) return null;
  const isPercent = tokens.map((t) => t.endsWith('%'));
  const n = values.length;

  const fits = (s: number) => {
    if (s < 0 || s + 4 >= n || isPercent.slice(s, s + 5).some(Boolean)) return false;
    const [quantity, cost, costPrice, price, value] = values.slice(s, s + 5);
    if (quantity <= 0 || price <= 0 || value <= 0 || cost <= 0 || costPrice <= 0) return false;
    return productError(quantity, price, value) <= productTolerance(quantity, price)
      && productError(quantity, costPrice, cost) <= productTolerance(quantity, costPrice);
  };
  const order = [n - 6, n - 5, ...Array.from({ length: Math.max(0, n - 6) }, (_, i) => n - 7 - i)];
  let start = order.find(fits) ?? -1;
  let confident = true;
  if (start < 0) {
    // Nothing relates: read the closing block by position when the row ends in a weight %
    if (n < 6 || !isPercent[n - 1] || values[n - 2] <= 0) return null;
    start = n - 6;
    confident = false;
  }

  const after = tokens.slice(start + 5);
  const weightPercent = after.length === 1 ? values[start + 5] : null;
  // Numbers before the 7 opening, purchase and sale columns belong to the name ("Satrix Top 40")
  const extra = Math.max(0, start - 7);
  const nameText = [text, ...tokens.slice(0, extra)].join(' ').trim();
  const [quantity, costBasis, costPrice, price, marketValue] = values.slice(start, start + 5);
  return { nameText, quantity, costBasis, costPrice, price, marketValue, weightPercent, confident };
}

// A name EquiLens can't map to a real ticker gets none: never a ticker made up from the name.
// The Sync sheet then asks the user to pick the exact JSE or US ticker before applying.
function resolveMonthlyInstrument(text: string): { ticker: string | null; name: string } {
  const resolved = resolveInstrument(text);
  return { ticker: resolved.ticker, name: resolved.name || text.replace(/\s+/g, ' ').trim() };
}

/* Period Movement Summary */
const MOVEMENT_MONTH_RE = new RegExp(`\\b${MONTH_WORD}[\\s\\-'/]*(\\d{4}|\\d{2})?(?![\\d.,])`, 'gi');
const MOVEMENT_ROWS: ['realised' | 'expenses' | 'contributions', RegExp][] = [
  ['realised', /^reali[sz]ed\b/i],
  ['expenses', /^(?:expenses?|fees?|costs?|charges)\b/i],
  ['contributions', /^contributions?\b/i],
];

function readMonthHeader(flat: string, statementDate: string | null): string[] | null {
  const months: { month: number; year: number | null }[] = [];
  for (const match of flat.matchAll(MOVEMENT_MONTH_RE)) {
    const year = match[2] ? Number(match[2].length === 2 ? `20${match[2]}` : match[2]) : null;
    months.push({ month: MONTH_NAMES.indexOf(match[1].toLowerCase()) + 1, year });
  }
  if (months.length < 3) return null;
  // Months without a year count back from the statement month
  if (months.some((m) => m.year === null)) {
    const end = statementDate ? new Date(`${statementDate}T00:00:00`) : null;
    if (!end) return null;
    let year = months[months.length - 1].month <= end.getMonth() + 1 ? end.getFullYear() : end.getFullYear() - 1;
    for (let i = months.length - 1; i >= 0; i--) {
      if (i < months.length - 1 && months[i].month > months[i + 1].month) year--;
      months[i].year ??= year;
    }
  }
  // Consecutive months only, so a chart axis ("Apr 2024 Oct 2024 ...") is never the table header
  for (let i = 1; i < months.length; i++) {
    const prev = months[i - 1].year! * 12 + months[i - 1].month;
    if (months[i].year! * 12 + months[i].month !== prev + 1) return null;
  }
  return months.map((m) => `${m.year}-${pad2(m.month)}`);
}

// A row's cells, joining "1 234" back into one number when that makes the count fit the months
function fitMonthCells(tokens: string[], monthCount: number): number[] | null {
  const junctions = tokens
    .map((t, i) => (i < tokens.length - 1 && /^[-−–(]?[1-9]\d{0,2}$/.test(t) && /^\d{3}(?:\.\d+)?\)?$/.test(tokens[i + 1]) ? i : -1))
    .filter((i) => i >= 0);
  const readings: { cells: number[]; joins: number }[] = [];
  const limit = Math.min(1 << junctions.length, 256);
  for (let mask = 0; mask < limit; mask++) {
    const joined = new Set(junctions.filter((_, bit) => mask & (1 << bit)));
    const cells: string[] = [];
    tokens.forEach((t, i) => {
      if (i > 0 && joined.has(i - 1)) cells[cells.length - 1] += t;
      else cells.push(t);
    });
    readings.push({ cells: cells.map(cellValue), joins: joined.size });
  }
  const pick = (count: number) =>
    readings.filter((r) => r.cells.length === count && r.cells.every((v) => !Number.isNaN(v))).sort((a, b) => a.joins - b.joins)[0];
  const exact = pick(monthCount) ?? pick(monthCount + 1); // a trailing Total column is dropped below
  if (exact) return exact.cells.slice(0, monthCount);
  const plain = tokens.map(cellValue);
  if (plain.length > 0 && plain.length < monthCount && plain.every((v) => !Number.isNaN(v))) {
    // Fewer cells than months: the empty months are the oldest ones, before the account opened
    return [...Array(monthCount - plain.length).fill(0), ...plain];
  }
  return null;
}

/* Dividends and withholding tax */
const DIVIDEND_DATE_LEAD_RE = new RegExp(
  `^(?:\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]\\d{2,4}|\\d{1,2}\\s+${MONTH_WORD}\\s+\\d{4})\\s*`,
  'i'
);
const WITHHOLDING_RE = /\b(?:withholding|wht|tax)\b/i;

function readDividends(lines: string[]): DividendSummary | null {
  const byName = new Map<string, StatementDividend>();
  let total: [number, number, number] | null = null;
  for (const line of lines) {
    const flat = normalizeSpacedNumbers(line.replace(/\t+/g, ' ').trim()).replace(DIVIDEND_DATE_LEAD_RE, '');
    const { text, tokens } = trailingNumbers(flat);
    const values = tokens.map(cellValue);
    if (values.length === 0 || values.some((v) => Number.isNaN(v))) continue;
    if (/^total\b/i.test(text)) {
      if (values.length >= 3) total = [values[values.length - 3], Math.abs(values[values.length - 2]), values[values.length - 1]];
      continue;
    }
    if (!/[A-Za-z]{2,}/.test(text)) continue;
    const label = text.replace(/\b(?:dividends?|withholding tax|wht|cash dividend|ordinary dividend|foreign dividend)\b/gi, ' ').trim();
    const instrument = resolveMonthlyInstrument(label || text);
    const key = instrument.ticker ?? instrument.name;
    const row = byName.get(key) ?? { ticker: instrument.ticker, name: instrument.name, gross: 0, withholding: 0, net: 0 };
    if (values.length >= 3) {
      const [gross, withheld, net] = values.slice(-3);
      if (Math.abs(gross - Math.abs(withheld) - net) > 0.025) continue; // not gross, tax and net
      row.gross += gross;
      row.withholding += Math.abs(withheld);
      row.net += net;
    } else if (values.length === 1) {
      // One line for the dividend and another for the tax withheld on it
      if (WITHHOLDING_RE.test(text)) row.withholding += Math.abs(values[0]);
      else row.gross += values[0];
      row.net = row.gross - row.withholding;
    } else {
      continue;
    }
    byName.set(key, row);
  }
  const rows = [...byName.values()].map((r) => ({
    ...r,
    gross: roundTo2(r.gross),
    withholding: roundTo2(r.withholding),
    net: roundTo2(r.net),
  }));
  if (rows.length === 0 && !total) return null;
  const sum = (pick: (r: StatementDividend) => number) => roundTo2(rows.reduce((s, r) => s + pick(r), 0));
  return {
    rows,
    gross: total ? total[0] : sum((r) => r.gross),
    withholding: total ? total[1] : sum((r) => r.withholding),
    net: total ? total[2] : sum((r) => r.net),
  };
}

const roundTo2 = (n: number) => Math.round(n * 100) / 100;
const emptyRecord = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, null])) as Record<K, number | null>;
const anyValue = (record: Record<string, number | null>) => Object.values(record).some((v) => v !== null);

/**
 * Reads the 6-page EasyEquities monthly statement: Portfolio Summary (cumulative account summary
 * and performance results), Period Movement Summary, Cash, Instrument Exposure and the detailed
 * dividend and withholding tax transactions. The statement prints company names without tickers;
 * known names map to their ticker and anything else gets a clean ticker made from its name.
 * The account total is the equities total plus the cash in the trust account.
 */
function parseMonthlyStatement(text: string): ParsedStatement {
  const { bucket, currency } = detectAccount(text);
  const lines = text.split(/\r?\n/);
  const statementDate = findStatementDate(lines);

  const summary = emptyRecord<keyof AccountSummary>(['openingValue', 'contributions', 'withdrawals', 'netMovement', 'closingValue']);
  const cumulative = emptyRecord<keyof CumulativeSummary>(['contributionsIn', 'withdrawalsOut', 'netInvested', 'netProfitLoss', 'closingValue']);
  const performance = emptyRecord<keyof PerformanceResults>(PERFORMANCE_ORDER);
  let performanceColumns: (keyof PerformanceResults)[] | null = null;

  let section: MonthlySection = 'none';
  const holdings: ParsedStatementHolding[] = [];
  let pendingName = '';
  let equitiesTotal: number | null = null;
  let trustCash: number | null = null;
  let cashTotal: number | null = null;
  let monthColumns: string[] | null = null;
  const movement: Record<'realised' | 'expenses' | 'contributions', number[] | null> = { realised: null, expenses: null, contributions: null };
  const dividendLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || URL_RE.test(line) || PAGE_FOOTER_RE.test(line)) continue;
    const flat = line.replace(/\t+/g, ' ');
    const heading = MONTHLY_SECTIONS.find(([, pattern]) => pattern.test(flat));
    if (heading) {
      section = heading[0];
      pendingName = '';
      continue;
    }
    const normalised = normalizeSpacedNumbers(flat);

    if (section === 'exposure') {
      if (/^total\b/i.test(flat)) {
        const { tokens } = trailingNumbers(normalised);
        const values = tokens.map(cellValue);
        const valueAt = tokens.length > 0 && tokens[tokens.length - 1].endsWith('%') ? values.length - 2 : values.length - 1;
        if (valueAt >= 0 && values[valueAt] > 0) equitiesTotal ??= values[valueAt];
        continue;
      }
      const row = readExposureRow(normalised);
      if (!row) {
        if (!/\d/.test(flat) && !EXPOSURE_HEADER_RE.test(flat)) pendingName = `${pendingName} ${flat}`.trim();
        continue;
      }
      // A name wrapped onto the line above joins this row's name
      let nameText = row.nameText;
      if (pendingName && (!nameText || !(findJseEtf(nameText) || KNOWN_INSTRUMENTS.some((k) => k.pattern.test(nameText))))) {
        nameText = `${pendingName} ${nameText}`.trim();
      }
      pendingName = '';
      // At least two letters ("10X S&P 500" has no two in a row), and never the Total row
      if ((nameText.match(/[A-Za-z]/g) ?? []).length < 2 || TOTAL_RE.test(nameText)) continue;
      const instrument = resolveMonthlyInstrument(nameText);
      const pnl = roundTo2(row.marketValue - row.costBasis);
      holdings.push({
        ticker: instrument.ticker,
        name: instrument.name,
        quantity: row.quantity,
        price: row.price,
        marketValue: row.marketValue,
        costBasis: row.costBasis,
        pnl,
        pnlPercent: row.costBasis > 0 ? roundTo2((pnl / row.costBasis) * 100) : null,
        sourceCurrency: currency,
        confident: row.confident,
        source: 'local',
        costPrice: row.costPrice,
        weightPercent: row.weightPercent,
      });
      continue;
    }

    if (section === 'cash') {
      const { tokens } = trailingNumbers(normalised);
      const closing = tokens.length > 0 ? cellValue(tokens[tokens.length - 1]) : NaN;
      if (Number.isNaN(closing)) continue;
      if (/\b(?:trust account|cash account|available cash|free cash|cash balance)\b/i.test(flat)) {
        trustCash = roundTo2((trustCash ?? 0) + closing);
      } else if (/^total\b/i.test(flat)) {
        cashTotal ??= closing;
      }
      continue;
    }

    if (section === 'movement') {
      const header = readMonthHeader(flat, statementDate);
      if (header && !monthColumns) {
        monthColumns = header;
        continue;
      }
      const kind = MOVEMENT_ROWS.find(([, pattern]) => pattern.test(flat))?.[0];
      if (kind && monthColumns && !movement[kind]) {
        movement[kind] = fitMonthCells(trailingNumbers(flat).tokens, monthColumns.length);
      }
      continue;
    }

    if (section === 'dividends') {
      dividendLines.push(line);
      continue;
    }
    if (section === 'otherTransactions' || section === 'other') continue;

    // Pages 1 and 2: labelled figures, possibly two tables side by side on one line
    const hits = findLabels(flat);
    if (hits.length >= 3 && hits.every((h) => h.group === 'performance') && numbersIn(flat).every((n) => !n.percent)) {
      performanceColumns = hits.map((h) => h.key as keyof PerformanceResults); // a column header row
      continue;
    }
    if (hits.length === 0) {
      const percents = numbersIn(flat).filter((n) => n.percent).map((n) => n.value);
      // Five bare percentages only count under the Performance Results title, so a chart axis never does
      const columns = performanceColumns
        ?? (section === 'performance' && percents.length === PERFORMANCE_ORDER.length ? PERFORMANCE_ORDER : null);
      if (columns && percents.length === columns.length && !anyValue(performance)) {
        columns.forEach((key, i) => (performance[key] = percents[i]));
      }
      continue;
    }
    const seen = new Set<string>();
    hits.forEach((hit, i) => {
      const segment = flat.slice(hit.end, hits[i + 1]?.start ?? flat.length);
      const numbers = numbersIn(segment);
      if (hit.group === 'performance') {
        const pct = numbers.find((n) => n.percent);
        if (pct) performance[hit.key as keyof PerformanceResults] ??= pct.value;
        return;
      }
      const amount = numbers.filter((n) => !n.percent).pop()?.value;
      if (amount === undefined) return;
      const repeat = seen.has(hit.key);
      seen.add(hit.key);
      if (hit.group === 'cumulative') {
        cumulative[hit.key as keyof CumulativeSummary] ??= amount;
        return;
      }
      const cumulativeKey = ({ contributions: 'contributionsIn', withdrawals: 'withdrawalsOut', closingValue: 'closingValue' } as const)[
        hit.key as 'contributions' | 'withdrawals' | 'closingValue'
      ];
      if ((section === 'cumulative' || repeat) && cumulativeKey) cumulative[cumulativeKey] ??= amount;
      else summary[hit.key as keyof AccountSummary] ??= amount;
    });
  }

  if (cumulative.netInvested === null && cumulative.contributionsIn !== null && cumulative.withdrawalsOut !== null) {
    cumulative.netInvested = roundTo2(cumulative.contributionsIn - Math.abs(cumulative.withdrawalsOut));
  }

  const availableCash = trustCash ?? cashTotal;
  const holdingsSum = roundTo2(holdings.reduce((sum, h) => sum + h.marketValue, 0));
  const equities = equitiesTotal ?? (holdings.length > 0 ? holdingsSum : null);
  const costTotal = holdings.length > 0 && holdings.every((h) => h.costBasis !== null)
    ? roundTo2(holdings.reduce((sum, h) => sum + (h.costBasis ?? 0), 0))
    : null;

  let movementSummary: MovementSummary | null = null;
  const lastMonth = monthColumns?.[monthColumns.length - 1];
  const anchor = statementDate ?? (lastMonth ? `${lastMonth}-01` : null);
  if (monthColumns && anchor && (movement.realised || movement.expenses || movement.contributions)) {
    const taxYearEnd = taxYearEndOf(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)));
    const inTaxYear = (month: string) => taxYearEndOf(Number(month.slice(0, 4)), Number(month.slice(5, 7))) === taxYearEnd;
    const sumTaxYear = (cells: number[] | null) =>
      cells ? roundTo2(cells.reduce((sum, v, i) => sum + (inTaxYear(monthColumns![i]) ? v : 0), 0)) : null;
    movementSummary = {
      months: monthColumns,
      taxYearEnd,
      realisedTaxYear: sumTaxYear(movement.realised),
      expensesTaxYear: sumTaxYear(movement.expenses),
      contributionsTaxYear: sumTaxYear(movement.contributions),
    };
  }

  return summarise({
    layout: 'monthlyStatement',
    bucket,
    currency,
    statementDate,
    holdings,
    summary,
    availableCash,
    equitiesTotal: equities,
    statementTotal: equities !== null ? roundTo2(equities + (availableCash ?? 0)) : availableCash,
    costTotal,
    cumulative: anyValue(cumulative) ? cumulative : null,
    performance: anyValue(performance) ? performance : null,
    movement: movementSummary,
    dividends: readDividends(dividendLines),
  });
}

/* ------------------------------- Into the portfolio ------------------------------- */

const TEMPLATES = new Map(INITIAL_HOLDINGS.map((h) => [h.ticker, h]));
const ETF_NAME_RE = /\b(?:ETF|ETN|feeder|index|fund|satrix|sygnia|1nvest|coreshares|etfsa)\b/i;

/** A row the Sync sheet must still resolve: no ticker, or a ticker EquiLens doesn't know with no exposure chosen */
export const rowNeedsTicker = (row: ParsedStatementHolding) =>
  !row.ticker || (!instrumentForTicker(row.ticker) && !TEMPLATES.has(row.ticker) && !row.region);

/**
 * Turns parsed rows into portfolio holdings in the chosen bucket. JSE ETFs take the registry's name,
 * TER and look-through; known shares are one company in their own country; a ticker the user typed
 * takes the exposure they chose. Geography never follows the account or the listing. Rows still
 * without a ticker are left out (the Sync sheet asks for one first).
 * Each row converts from the currency it was printed in: dollar rows x the exchange rate give
 * Rands, and a USD bucket keeps (or works out) the dollar value and dollar P&L.
 */
export function toHoldingItems(
  statement: ParsedStatement,
  usdRate = USD_EXCHANGE_RATE
): HoldingItem[] {
  const { bucket } = statement;
  const isUsdBucket = bucket === 'USD';
  return statement.holdings.flatMap((row, index) => {
    if (!row.ticker) return [];
    const ticker = row.ticker;
    const etf = jseEtfByTicker(ticker);
    const template = TEMPLATES.get(ticker);
    const known = instrumentForTicker(ticker);
    const name = etf?.name ?? template?.name ?? known?.name ?? row.name;
    const toZar = (amount: number) => convertCurrency(amount, row.sourceCurrency, 'ZAR', usdRate);
    const toUsd = (amount: number) => convertCurrency(amount, row.sourceCurrency, 'USD', usdRate);
    const underlying: UnderlyingHolding[] = etf?.underlying ?? template?.underlying ?? [
      {
        ticker,
        name,
        percentage: 100,
        country: known?.country ?? row.region ?? 'Global',
        sector: 'Unclassified',
      },
    ];
    const round = (n: number) => Math.round(n * 100) / 100;
    return [{
      id: `stmt-${bucket.toLowerCase()}-${ticker.toLowerCase()}-${index}`,
      ticker,
      name,
      bucket,
      valueZar: round(toZar(row.marketValue)),
      valueUsd: isUsdBucket ? round(toUsd(row.marketValue)) : undefined,
      pnlUsd: isUsdBucket && row.pnl !== null ? round(toUsd(row.pnl)) : undefined,
      pnlPercent: row.pnlPercent ?? undefined,
      ter: etf?.ter ?? template?.ter,
      isEtf: etf ? true : template?.isEtf ?? known?.isEtf ?? ETF_NAME_RE.test(name),
      expectedReturnAnnual: etf?.expectedReturnAnnual ?? template?.expectedReturnAnnual,
      underlying,
    }];
  });
}

const BUCKET_ORDER: BucketType[] = ['TFSA', 'ZAR', 'USD'];

/** A statement covers one account, so it replaces that bucket and leaves the other two alone */
export function mergeStatementIntoPortfolio(
  current: HoldingItem[],
  statementHoldings: HoldingItem[],
  bucket: BucketType
): HoldingItem[] {
  return [...current.filter((h) => h.bucket !== bucket), ...statementHoldings].sort(
    (a, b) => BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket)
  );
}

/**
 * Everything applying a statement changes for its account: the holdings, the cash (in Rands) and
 * what the statement said, kept so the account can show when it was synced and feed the CGT shield.
 */
export function toStatementImport(
  statement: ParsedStatement,
  fileName: string | null,
  syncedAt = new Date().toISOString()
): StatementImport {
  const cash = statement.availableCash;
  return {
    bucket: statement.bucket,
    holdings: toHoldingItems(statement),
    cashZar: cash !== null ? Math.round(convertCurrency(cash, statement.currency, 'ZAR') * 100) / 100 : 0,
    info: {
      fileName,
      statementDate: statement.statementDate,
      syncedAt,
      currency: statement.currency,
      holdingsCount: statement.holdings.length,
      equitiesTotal: statement.holdingsTotal,
      cash,
      netInvested: statement.cumulative?.netInvested ?? null,
      sinceInceptionPercent: statement.performance?.sinceInception ?? null,
      realisedTaxYear: statement.movement?.realisedTaxYear ?? null,
      taxYearEnd: statement.movement?.taxYearEnd ?? null,
      contributionsTaxYear: statement.movement?.contributionsTaxYear ?? null,
      netDividends: statement.dividends?.net ?? null,
    },
  };
}

/* ------------------------------- Broker adapters ------------------------------- */

export type BrokerId = 'easyequities' | 'sygnia' | 'allangray' | 'satrixnow' | '10x';

/**
 * One reader per broker. EasyEquities is live; the others are listed so the Sync sheet can show them
 * as coming soon and count who asks for them. A new broker adds an adapter here: its own `parse`
 * returning the same ParsedStatement, so everything after reading stays the same.
 */
export interface BrokerAdapter {
  id: BrokerId;
  name: string;
  status: 'live' | 'comingSoon';
  parse?: (scrubbedText: string) => ParsedStatement;
}

export const EasyEquitiesAdapter: BrokerAdapter = {
  id: 'easyequities',
  name: 'EasyEquities',
  status: 'live',
  parse: parseEasyEquitiesStatement,
};

export const BROKER_ADAPTERS: BrokerAdapter[] = [
  EasyEquitiesAdapter,
  { id: 'sygnia', name: 'Sygnia', status: 'comingSoon' },
  { id: 'allangray', name: 'Allan Gray', status: 'comingSoon' },
  { id: 'satrixnow', name: 'SatrixNOW', status: 'comingSoon' },
  { id: '10x', name: '10X', status: 'comingSoon' },
];

export const liveBrokers = () => BROKER_ADAPTERS.filter((b) => b.status === 'live');
export const comingSoonBrokers = () => BROKER_ADAPTERS.filter((b) => b.status === 'comingSoon');

/** Reads already-scrubbed statement text with a live broker's adapter (EasyEquities for now) */
export function parseBrokerStatement(scrubbedText: string, brokerId: BrokerId = 'easyequities'): ParsedStatement {
  const adapter = BROKER_ADAPTERS.find((b) => b.id === brokerId && b.status === 'live' && b.parse) ?? EasyEquitiesAdapter;
  return adapter.parse!(scrubbedText);
}
