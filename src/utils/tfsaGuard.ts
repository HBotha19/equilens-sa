// TFSA Guard: one tax-free savings ledger across every provider, so a deposit never goes over the
// SARS limits that apply to the person, not the account. Facts only: it says what a deposit would do,
// never what to buy or where. Pure and Node-safe.
import type { TaxCertificate } from './taxCertificateParser';
import { providerName } from './providers';
import { formatStatementDate, formatZar, taxYearEnd } from './portfolioMath';
import { TFSA_EXCESS_PENALTY_RATE, TFSA_LIFETIME_LIMIT, randFigure, taxYearOf, tfsaAnnualLimitFor } from './sarsTaxConfig';

export type TfsaSource = 'it3s' | 'statement' | 'typed';

/** The person using EquiLens; certificates and statements read by the app always belong to them */
export const SELF_PERSON = 'self';

/** A family member with their own SARS limits (R46 000 a year, R500 000 for life), figures typed by the user */
export interface TfsaPerson {
  id: string;
  name: string;
}

/** A provider and tax year the person typed in: a bank tax-free account, unit trusts, an earlier year */
export interface TfsaManualEntry {
  id: string;
  provider: string; // providers.ts id
  taxYear: string; // "2025/26"
  contributions: number;
  withdrawals: number;
  updatedAt: string; // ISO date
  personId?: string; // a family member's id; absent means the user
}

/** A monthly debit order into a TFSA, for projecting when the year's limit is reached */
export interface TfsaDebitOrder {
  id: string;
  provider: string;
  monthlyAmount: number;
  dayOfMonth: number; // 1-31; a short month uses its last day
  active: boolean;
  personId?: string; // a family member's id; absent means the user
}

/** This tax year's EasyEquities figure: read from its TFSA statement, or typed in Deposit Check */
export interface TfsaCurrentFigure {
  provider: string;
  taxYear: string;
  contributions: number;
  fromStatement: boolean;
  statementDate?: string; // ISO
}

export interface TfsaLedgerRow {
  provider: string;
  taxYear: string;
  contributions: number;
  withdrawals: number;
  source: TfsaSource;
  verified: boolean; // read from the provider's own document
  sourceLabel: string; // "IT3(s) 2025/26", "Statement 30 Sep 2026", "Typed by you"
  certificateId?: string;
  entryId?: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;
const RANK: Record<TfsaSource, number> = { it3s: 3, statement: 2, typed: 1 };

/** Certificates saved before providers existed came from EasyEquities, the only reader then */
export const certificateProvider = (c: TaxCertificate) => c.provider ?? 'easyequities';

/**
 * One row per provider per tax year. The provider's own documents win: an IT3(s) for that year,
 * then a statement, then what the person typed. A year's IT3(s) therefore replaces the estimate
 * for that provider instead of being added to it.
 */
export function buildTfsaLedger(input: {
  certificates: TaxCertificate[];
  current: TfsaCurrentFigure | null;
  manual: TfsaManualEntry[];
  personId?: string; // whose ledger; the user's by default. A certificate counts for the person it was saved for.
}): TfsaLedgerRow[] {
  const personId = input.personId ?? SELF_PERSON;
  const isSelf = personId === SELF_PERSON;
  const candidates: TfsaLedgerRow[] = [];
  for (const c of input.certificates) {
    if (c.bucket !== 'TFSA' || !c.it3s || (c.personId ?? SELF_PERSON) !== personId) continue;
    candidates.push({
      provider: certificateProvider(c),
      taxYear: c.taxYear,
      contributions: round2(c.it3s.contributions),
      withdrawals: round2(c.it3s.withdrawals),
      source: 'it3s',
      verified: true,
      sourceLabel: `IT3(s) ${c.taxYear}`,
      certificateId: c.id,
    });
  }
  const cur = isSelf ? input.current : null;
  if (cur && (cur.fromStatement || cur.contributions > 0)) {
    candidates.push({
      provider: cur.provider,
      taxYear: cur.taxYear,
      contributions: round2(Math.max(0, cur.contributions)),
      withdrawals: 0,
      source: cur.fromStatement ? 'statement' : 'typed',
      verified: cur.fromStatement,
      sourceLabel: cur.fromStatement
        ? cur.statementDate ? `Statement ${formatStatementDate(cur.statementDate)}` : 'Statement'
        : 'Typed in Deposit Check',
    });
  }
  for (const e of input.manual) {
    if ((e.personId ?? SELF_PERSON) !== personId) continue;
    candidates.push({
      provider: e.provider,
      taxYear: e.taxYear,
      contributions: round2(Math.max(0, e.contributions)),
      withdrawals: round2(Math.max(0, e.withdrawals)),
      source: 'typed',
      verified: false,
      sourceLabel: 'Typed by you',
      entryId: e.id,
    });
  }
  const best = new Map<string, TfsaLedgerRow>();
  for (const row of candidates) {
    const key = `${row.provider}|${row.taxYear}`;
    const held = best.get(key);
    if (!held || RANK[row.source] > RANK[held.source]) best.set(key, row);
  }
  return Array.from(best.values()).sort(
    (a, b) => b.taxYear.localeCompare(a.taxYear) || providerName(a.provider).localeCompare(providerName(b.provider))
  );
}

export interface TfsaGuardSummary {
  currentTaxYear: string;
  annualLimit: number;
  lifetimeLimit: number;
  thisYear: { total: number; withdrawals: number; room: number; over: number; verifiedTotal: number; rows: TfsaLedgerRow[] };
  lifetime: { total: number; room: number; over: number; withdrawals: number; verifiedTotal: number; years: string[] };
  providers: string[];
  unverifiedRows: number;
}

/** This tax year and lifetime totals across every provider, against the limits that apply to the person */
export function tfsaGuardSummary(rows: TfsaLedgerRow[], currentTaxYear: string): TfsaGuardSummary {
  const annualLimit = tfsaAnnualLimitFor(currentTaxYear);
  const thisYearRows = rows.filter((r) => r.taxYear === currentTaxYear);
  const sum = (list: TfsaLedgerRow[], pick: (r: TfsaLedgerRow) => number) => round2(list.reduce((s, r) => s + pick(r), 0));
  const thisYearTotal = sum(thisYearRows, (r) => r.contributions);
  const lifetimeTotal = sum(rows, (r) => r.contributions);
  return {
    currentTaxYear,
    annualLimit,
    lifetimeLimit: TFSA_LIFETIME_LIMIT,
    thisYear: {
      total: thisYearTotal,
      withdrawals: sum(thisYearRows, (r) => r.withdrawals),
      room: round2(Math.max(0, Math.min(annualLimit - thisYearTotal, TFSA_LIFETIME_LIMIT - lifetimeTotal))),
      over: round2(Math.max(0, thisYearTotal - annualLimit)),
      verifiedTotal: sum(thisYearRows.filter((r) => r.verified), (r) => r.contributions),
      rows: thisYearRows,
    },
    lifetime: {
      total: lifetimeTotal,
      room: round2(Math.max(0, TFSA_LIFETIME_LIMIT - lifetimeTotal)),
      over: round2(Math.max(0, lifetimeTotal - TFSA_LIFETIME_LIMIT)),
      withdrawals: sum(rows, (r) => r.withdrawals),
      verifiedTotal: sum(rows.filter((r) => r.verified), (r) => r.contributions),
      years: Array.from(new Set(rows.map((r) => r.taxYear))).sort(),
    },
    providers: Array.from(new Set(rows.map((r) => r.provider))),
    unverifiedRows: rows.filter((r) => !r.verified).length,
  };
}

export interface TfsaDepositCheck {
  amount: number;
  withinRoom: number;
  excess: number;
  penalty: number; // SARS's 40% on the excess
  limitHit: 'annual' | 'lifetime' | null;
  annualRoomAfter: number;
  lifetimeRoomAfter: number;
}

/** What a deposit would do, across every provider: how much fits, and the 40% on anything over */
export function checkTfsaDeposit(summary: TfsaGuardSummary, amount: number): TfsaDepositCheck {
  const deposit = round2(Math.max(0, amount));
  const annualRoom = Math.max(0, summary.annualLimit - summary.thisYear.total);
  const lifetimeRoom = Math.max(0, summary.lifetimeLimit - summary.lifetime.total);
  const withinRoom = round2(Math.min(deposit, annualRoom, lifetimeRoom));
  const excess = round2(deposit - withinRoom);
  return {
    amount: deposit,
    withinRoom,
    excess,
    penalty: round2(excess * TFSA_EXCESS_PENALTY_RATE),
    limitHit: excess > 0 ? (lifetimeRoom < annualRoom ? 'lifetime' : 'annual') : null,
    annualRoomAfter: round2(Math.max(0, annualRoom - deposit)),
    lifetimeRoomAfter: round2(Math.max(0, lifetimeRoom - deposit)),
  };
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface DebitOrderProjection {
  payments: { date: string; provider: string; amount: number; runningTotal: number }[];
  addedByYearEnd: number;
  totalAtYearEnd: number;
  reachesLimitOn: string | null; // ISO date the running total first reaches the annual limit (or the lifetime room)
  overAtYearEnd: number; // beyond the annual limit or the lifetime room by the end of February
  yearEnd: string; // ISO
}

/**
 * The active debit orders from tomorrow to the end of the tax year, month by month: when the year's
 * total reaches the limit, and by how much it would go over by the end of February if nothing changes.
 */
export function projectDebitOrders(summary: TfsaGuardSummary, orders: TfsaDebitOrder[], today: Date): DebitOrderProjection {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = taxYearEnd(today);
  const cap = Math.min(summary.annualLimit, summary.thisYear.total + Math.max(0, summary.lifetimeLimit - summary.lifetime.total));
  const payments: DebitOrderProjection['payments'] = [];
  for (let y = start.getFullYear(), m = start.getMonth(); new Date(y, m, 1) <= end; m === 11 ? ((m = 0), y++) : m++) {
    const lastDay = new Date(y, m + 1, 0).getDate();
    for (const o of orders) {
      if (!o.active || !(o.monthlyAmount > 0)) continue;
      const date = new Date(y, m, Math.min(Math.max(1, Math.round(o.dayOfMonth)), lastDay));
      if (date > start && date <= end) payments.push({ date: iso(date), provider: o.provider, amount: round2(o.monthlyAmount), runningTotal: 0 });
    }
  }
  payments.sort((a, b) => a.date.localeCompare(b.date) || a.provider.localeCompare(b.provider));
  let running = summary.thisYear.total;
  let reachesLimitOn: string | null = running >= cap && payments.length > 0 ? iso(start) : null;
  for (const p of payments) {
    running = round2(running + p.amount);
    p.runningTotal = running;
    if (!reachesLimitOn && running >= cap) reachesLimitOn = p.date;
  }
  return {
    payments,
    addedByYearEnd: round2(running - summary.thisYear.total),
    totalAtYearEnd: running,
    reachesLimitOn: payments.length > 0 ? reachesLimitOn : null,
    overAtYearEnd: round2(Math.max(0, running - cap)),
    yearEnd: iso(end),
  };
}

/* ------------------------------ Reminders shown in the app ------------------------------ */

export interface TfsaReminder {
  id: string;
  date: string; // ISO
  daysAway: number;
  tone: 'info' | 'warn';
  title: string;
  detail: string;
}

const daysBetween = (fromDate: Date, isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  const from = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  return Math.round((new Date(y, m - 1, d).getTime() - from.getTime()) / 86_400_000);
};
const inDays = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

/**
 * What is coming up in the next month, from the same figures the tab shows: the tax year ending, the new
 * year's room on 1 March, the day the debit orders reach the limit and the next debit order. Facts only.
 */
export function tfsaReminders(input: { today: Date; summary: TfsaGuardSummary; projection: DebitOrderProjection }): TfsaReminder[] {
  const { today, summary, projection } = input;
  const out: TfsaReminder[] = [];
  const add = (r: Omit<TfsaReminder, 'daysAway'>) => out.push({ ...r, daysAway: daysBetween(today, r.date) });
  const end = taxYearEnd(today);
  const endIso = iso(end);
  const nextStart = iso(new Date(end.getFullYear(), 2, 1));
  const nextYear = taxYearOf(new Date(end.getFullYear(), 2, 1));
  const toEnd = daysBetween(today, endIso);
  if (toEnd >= 0 && toEnd <= 31) {
    add({
      id: 'year-end',
      date: endIso,
      tone: summary.thisYear.over > 0 ? 'warn' : 'info',
      title: `Tax year ends ${inDays(toEnd)}`,
      detail:
        summary.thisYear.over > 0
          ? `${formatZar(summary.thisYear.over)} is already over this year's ${randFigure(summary.annualLimit)} limit. SARS adds 40% on the excess.`
          : `${formatZar(summary.thisYear.room)} of this year's ${randFigure(summary.annualLimit)} room is unused. It does not carry over.`,
    });
  }
  const toNext = daysBetween(today, nextStart);
  if (toNext >= 0 && toNext <= 14) {
    add({
      id: 'new-year',
      date: nextStart,
      tone: 'info',
      title: `New tax year ${inDays(toNext)}`,
      detail: `${nextYear} brings ${randFigure(tfsaAnnualLimitFor(nextYear))} of room. The ${randFigure(summary.lifetimeLimit)} lifetime limit does not reset.`,
    });
  }
  if (projection.reachesLimitOn) {
    const n = daysBetween(today, projection.reachesLimitOn);
    if (n >= 0 && n <= 31) {
      add({
        id: 'limit-date',
        date: projection.reachesLimitOn,
        tone: projection.overAtYearEnd > 0 ? 'warn' : 'info',
        title: `Debit orders reach the limit ${inDays(n)}`,
        detail:
          projection.overAtYearEnd > 0
            ? `By the end of February they would be ${formatZar(projection.overAtYearEnd)} over, taxed at 40%.`
            : `The year's ${randFigure(summary.annualLimit)} is reached exactly; later payments would be over.`,
      });
    }
  }
  const next = projection.payments.find((p) => {
    const n = daysBetween(today, p.date);
    return n >= 0 && n <= 3;
  });
  if (next) {
    add({
      id: `debit-${next.date}-${next.provider}`,
      date: next.date,
      tone: 'info',
      title: `${providerName(next.provider)} debit order ${inDays(daysBetween(today, next.date))}`,
      detail: `${formatZar(next.amount)} takes this year's total to ${formatZar(next.runningTotal)} of ${randFigure(summary.annualLimit)}.`,
    });
  }
  return out.sort((a, b) => a.daysAway - b.daysAway);
}

/* ------------------------- Lifetime estimate (Tax Vault, report, Simulator) ------------------------- */

export const TFSA_ESTIMATE_NOTE = 'Excludes earlier years or TFSAs at other providers until you upload their IT3(s) or add them in TFSA Guard.';

export interface TfsaLifetimeEstimate {
  verified: number; // contributions on every uploaded IT3(s), all providers
  verifiedYears: string[];
  withdrawals: number; // on those IT3(s); withdrawals never give lifetime room back
  currentTaxYear: string;
  hasCurrentYearCertificate: boolean; // every provider's figure for this year comes from its IT3(s)
  currentYearEstimate: number; // this tax year's contributions not yet covered by an IT3(s), all providers
  earlierTyped: number; // earlier years typed in TFSA Guard (no IT3(s) uploaded for them)
  estimated: number; // all of it, at most the lifetime limit
  roomLeft: number;
}

/** The ledger summed the way the Tax Vault, the report and the Simulator show it */
export function estimateFromLedger(rows: TfsaLedgerRow[], currentTaxYear: string): TfsaLifetimeEstimate {
  const certified = rows.filter((r) => r.source === 'it3s');
  const thisYear = rows.filter((r) => r.taxYear === currentTaxYear);
  const sum = (list: TfsaLedgerRow[], pick: (r: TfsaLedgerRow) => number) => round2(list.reduce((s, r) => s + pick(r), 0));
  const total = sum(rows, (r) => r.contributions);
  const estimated = round2(Math.min(TFSA_LIFETIME_LIMIT, total));
  return {
    verified: sum(certified, (r) => r.contributions),
    verifiedYears: Array.from(new Set(certified.map((r) => r.taxYear))).sort(),
    withdrawals: sum(certified, (r) => r.withdrawals),
    currentTaxYear,
    hasCurrentYearCertificate: thisYear.length > 0 && thisYear.every((r) => r.source === 'it3s'),
    currentYearEstimate: sum(thisYear.filter((r) => r.source !== 'it3s'), (r) => r.contributions),
    earlierTyped: sum(rows.filter((r) => r.taxYear !== currentTaxYear && r.source !== 'it3s'), (r) => r.contributions),
    estimated,
    roomLeft: round2(Math.max(0, TFSA_LIFETIME_LIMIT - total)),
  };
}

/**
 * Lifetime TFSA contributions to date: every uploaded IT3(s), plus this tax year's EasyEquities figure
 * (a synced statement, or Deposit Check) until that provider's own IT3(s) for the year is uploaded, so
 * no year is counted twice; plus anything typed in TFSA Guard.
 */
export function estimateTfsaLifetime(
  list: TaxCertificate[],
  currentTaxYear: string,
  thisYearContributed: number,
  extra: { fromStatement?: boolean; statementDate?: string; manual?: TfsaManualEntry[] } = {}
): TfsaLifetimeEstimate {
  const rows = buildTfsaLedger({
    certificates: list,
    current: {
      provider: 'easyequities',
      taxYear: currentTaxYear,
      contributions: thisYearContributed,
      fromStatement: extra.fromStatement ?? false,
      statementDate: extra.statementDate,
    },
    manual: extra.manual ?? [],
  });
  return estimateFromLedger(rows, currentTaxYear);
}

/* ------------------------------ Calendar reminders (.ics) ------------------------------ */

const icsDate = (isoDate: string) => isoDate.replace(/-/g, '');
const icsText = (text: string) => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const nextDay = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  return iso(new Date(y, m - 1, d + 1));
};

/**
 * A calendar file with the TFSA dates that matter: the day before the tax year ends, the new tax
 * year's fresh limit on 1 March, and the day the debit orders reach the limit. Facts only.
 */
export function tfsaCalendarIcs(input: { today: Date; reachesLimitOn: string | null }): string {
  const end = taxYearEnd(input.today);
  const endIso = iso(end);
  const nextStart = iso(new Date(end.getFullYear(), 2, 1));
  const nextYear = taxYearOf(new Date(end.getFullYear(), 2, 1));
  const stamp = `${icsDate(iso(input.today))}T000000Z`;
  const events: { uid: string; date: string; summary: string; description: string }[] = [
    {
      uid: `tfsa-year-end-${endIso}@equilens`,
      date: endIso,
      summary: 'Tax year ends: TFSA deposits from tomorrow count towards the new year',
      description: `Contributions up to today count towards ${taxYearOf(end)}'s ${randFigure(tfsaAnnualLimitFor(taxYearOf(end)))} TFSA limit, across all your providers.`,
    },
    {
      uid: `tfsa-new-year-${nextStart}@equilens`,
      date: nextStart,
      summary: `New tax year: ${randFigure(tfsaAnnualLimitFor(nextYear))} of TFSA room`,
      description: `${nextYear} starts today. The ${randFigure(TFSA_LIFETIME_LIMIT)} lifetime limit does not reset, and withdrawals never give room back.`,
    },
  ];
  if (input.reachesLimitOn) {
    events.push({
      uid: `tfsa-limit-${input.reachesLimitOn}@equilens`,
      date: input.reachesLimitOn,
      summary: "Your TFSA debit orders reach this year's limit",
      description: 'SARS taxes anything over the limit at 40%, counting every provider together. Check your debit orders in EquiLens.',
    });
  }
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//EquiLens SA//TFSA Guard//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events.flatMap((e) => [
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(e.date)}`,
      `DTEND;VALUE=DATE:${icsDate(nextDay(e.date))}`,
      `SUMMARY:${icsText(e.summary)}`,
      `DESCRIPTION:${icsText(e.description)}`,
      'BEGIN:VALARM',
      'TRIGGER:-PT15H',
      'ACTION:DISPLAY',
      `DESCRIPTION:${icsText(e.summary)}`,
      'END:VALARM',
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ];
  return lines.join('\r\n') + '\r\n';
}

/** A new random id for a ledger entry or debit order */
export const newGuardId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
