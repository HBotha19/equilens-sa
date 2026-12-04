// Tax season across providers: figures typed from other banks and brokers, a missing-certificate
// checklist, the local interest exemption across every bank, and a side-by-side with the figures on
// SARS's pre-filled return. Pure and Node-safe. Facts only: it says where figures differ, never what to do.
import type { BucketType } from '../types/portfolio';
import type { SourceCodeSummary, TaxCertificate } from './taxCertificateParser';
import { INTEREST_EXEMPTION_65_PLUS, INTEREST_EXEMPTION_UNDER_65 } from './sarsTaxConfig';
import { providerName } from './providers';
import type { TfsaLedgerRow } from './tfsaGuard';

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

/* --------------------------- Figures typed from other institutions --------------------------- */

export type TaxExtraKind = 'interestLocal' | 'interestForeign' | 'capital';

/** One figure the person typed from a bank or broker's own statement: unverified until its certificate is read */
export interface TaxExtraEntry {
  id: string;
  taxYear: string; // "2025/26"
  institution: string; // "FNB", "Standard Bank", a broker's name: free text
  kind: TaxExtraKind;
  amount: number; // interest is never negative; capital is signed (a loss is negative)
  updatedAt: string; // ISO date
}

export const TAX_EXTRA_LABEL: Record<TaxExtraKind, string> = {
  interestLocal: 'Local interest',
  interestForeign: 'Foreign interest',
  capital: 'Capital gain or loss',
};

export interface TaxSummaryWithExtras extends SourceCodeSummary {
  extra: { interestLocal: number; interestForeign: number; capital: number; count: number; institutions: string[] };
}

/**
 * A tax year's source-code summary with the typed figures from other banks and brokers added in: local
 * interest joins 4201 (so the exemption is checked across every bank), foreign interest joins 4218 and
 * capital gains or losses join the net capital result against the year's exclusion.
 */
export function applyExtraEntries(summary: SourceCodeSummary, entries: TaxExtraEntry[]): TaxSummaryWithExtras {
  const mine = entries.filter((e) => e.taxYear === summary.taxYear);
  const total = (kind: TaxExtraKind) => round2(mine.filter((e) => e.kind === kind).reduce((s, e) => s + e.amount, 0));
  const interestLocal = total('interestLocal');
  const interestForeign = total('interestForeign');
  const capital = total('capital');
  const netCapitalGain = round2(summary.netCapitalGain + capital);
  return {
    ...summary,
    localInterest4201: round2(summary.localInterest4201 + interestLocal),
    foreignInterest4218: round2(summary.foreignInterest4218 + interestForeign),
    localCapital: { ...summary.localCapital, profitLoss: round2(summary.localCapital.profitLoss + capital) },
    netCapitalGain,
    taxableCapitalGain: round2(Math.max(0, netCapitalGain - summary.exclusion)),
    assessedLossCarriedForward: round2(netCapitalGain < 0 ? Math.max(0, -(netCapitalGain + summary.exclusion)) : 0),
    extra: {
      interestLocal,
      interestForeign,
      capital,
      count: mine.length,
      institutions: Array.from(new Set(mine.map((e) => e.institution.trim()).filter(Boolean))),
    },
  };
}

/** Local interest against the annual exemption, across every bank and broker */
export function interestExemptionStatus(localInterest: number, age65Plus: boolean) {
  const exemption = age65Plus ? INTEREST_EXEMPTION_65_PLUS : INTEREST_EXEMPTION_UNDER_65;
  const interest = Math.max(0, localInterest);
  return {
    exemption,
    interest: round2(interest),
    used: round2(Math.min(interest, exemption)),
    roomLeft: round2(Math.max(0, exemption - interest)),
    taxable: round2(Math.max(0, interest - exemption)),
    percentUsed: Math.min(100, (interest / exemption) * 100),
  };
}

/* ----------------------------------- Missing certificates ----------------------------------- */

export interface ChecklistItem {
  id: string;
  label: string;
  status: 'have' | 'missing' | 'typed';
  detail: string;
}

/**
 * What a tax year's certificates cover and what is still missing: an IT3(b) and IT3(c) for each synced
 * ZAR or USD account, an IT3(s) for every TFSA provider in the ledger, and a note for each bank or broker
 * the person typed figures from. Only says what is on file, never what to claim.
 */
export function certificateChecklist(input: {
  taxYear: string;
  certificates: TaxCertificate[];
  accounts: BucketType[]; // the EasyEquities accounts synced in the app
  tfsaRows: TfsaLedgerRow[]; // the user's own TFSA ledger (every provider, every year)
  extra: TaxExtraEntry[];
}): ChecklistItem[] {
  const { taxYear } = input;
  const items: ChecklistItem[] = [];
  for (const bucket of ['ZAR', 'USD'] as const) {
    if (!input.accounts.includes(bucket)) continue;
    const cert = input.certificates.find((c) => c.taxYear === taxYear && c.bucket === bucket);
    const need = ['IT3B', 'IT3C'] as const;
    const missingTypes = need.filter((t) => !cert?.certTypes.includes(t));
    const label = `EasyEquities ${bucket} account: IT3(b) and IT3(c)`;
    if (cert && missingTypes.length === 0) items.push({ id: `cert-${bucket}`, label, status: 'have', detail: 'Both read from your uploaded certificate.' });
    else if (cert) items.push({ id: `cert-${bucket}`, label, status: 'missing', detail: `The uploaded file has no ${missingTypes.map((t) => (t === 'IT3B' ? 'IT3(b)' : 'IT3(c)')).join(' or ')}.` });
    else items.push({ id: `cert-${bucket}`, label, status: 'missing', detail: `No ${taxYear} certificate uploaded for this account.` });
  }
  const providers = new Set(input.tfsaRows.filter((r) => r.taxYear === taxYear).map((r) => r.provider));
  if (input.accounts.includes('TFSA')) providers.add('easyequities');
  for (const provider of Array.from(providers).sort((a, b) => providerName(a).localeCompare(providerName(b)))) {
    const row = input.tfsaRows.find((r) => r.taxYear === taxYear && r.provider === provider);
    const label = `${providerName(provider)} TFSA: IT3(s)`;
    if (row?.source === 'it3s') items.push({ id: `tfsa-${provider}`, label, status: 'have', detail: 'Read from the provider\'s own certificate.' });
    else
      items.push({
        id: `tfsa-${provider}`,
        label,
        status: 'missing',
        detail: row
          ? row.source === 'statement'
            ? `Figure comes from a statement; ${taxYear}'s IT3(s) is not uploaded.`
            : `Figure is typed by you (unverified); ${taxYear}'s IT3(s) is not uploaded.`
          : `No ${taxYear} IT3(s) uploaded and no figure for this provider.`,
      });
  }
  const institutions = Array.from(new Set(input.extra.filter((e) => e.taxYear === taxYear).map((e) => e.institution.trim()).filter(Boolean))).sort();
  for (const name of institutions) {
    items.push({
      id: `typed-${name.toLowerCase()}`,
      label: `${name}: figures typed by you`,
      status: 'typed',
      detail: 'Unverified. EquiLens cannot read this institution\'s certificate yet; compare with its own IT3(b) or IT3(c).',
    });
  }
  return items;
}

/* ------------------------------- SARS pre-filled return side-by-side ------------------------------- */

export type PrefillCode = '4201' | '4218' | '4238' | '4214' | 'capital' | '4219';

export const PREFILL_FIELDS: { code: PrefillCode; label: string }[] = [
  { code: '4201', label: 'Local interest' },
  { code: '4218', label: 'Foreign interest' },
  { code: '4238', label: 'REIT taxable distributions' },
  { code: '4214', label: 'Other portfolio income' },
  { code: 'capital', label: 'Net capital gain or loss (4250 / 4251)' },
  { code: '4219', label: 'TFSA contributions' },
];

/** The figures typed from SARS's pre-filled return or auto-assessment, per tax year */
export type SarsPrefill = Record<string, Partial<Record<PrefillCode, number>>>;

export interface PrefillRow {
  code: PrefillCode;
  label: string;
  ours: number | null; // null: no certificate to take it from
  sars: number | null; // null: not typed in yet
  diff: number | null; // ours minus SARS's
  status: 'match' | 'differs' | 'notEntered' | 'noOurs';
}

/** EquiLens's figure beside the one on SARS's return, code by code; within R1 counts as a match */
export function compareWithSars(summary: SourceCodeSummary, prefill: Partial<Record<PrefillCode, number>>): PrefillRow[] {
  const ours: Record<PrefillCode, number | null> = {
    '4201': summary.localInterest4201,
    '4218': summary.foreignInterest4218,
    '4238': summary.reit4238.gross,
    '4214': summary.otherIncome4214,
    capital: summary.netCapitalGain,
    '4219': summary.tfsa.certificate ? summary.tfsa.certificate.contributions : null,
  };
  return PREFILL_FIELDS.map(({ code, label }) => {
    const sars = typeof prefill[code] === 'number' ? (prefill[code] as number) : null;
    const mine = ours[code];
    const diff = mine !== null && sars !== null ? round2(mine - sars) : null;
    return {
      code,
      label,
      ours: mine,
      sars,
      diff,
      status: sars === null ? 'notEntered' : mine === null ? 'noOurs' : Math.abs(diff!) < 1 ? 'match' : 'differs',
    };
  });
}
