import React, { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Circle, Copy, ExternalLink, FileText, Lock, Plus, Trash2, Upload, X } from 'lucide-react';
import { SegmentedControl } from './SegmentedControl';
import { BucketType, CgtBracketId } from '../types/portfolio';
import { MoneyInput } from './MoneyInput';
import { CGT_BRACKETS, formatUsdMinus as formatUsd, formatZarMinus as formatZar, parseTypedNumber } from '../utils/portfolioMath';
import {
  CURRENT_TAX_YEAR,
  TFSA_LIFETIME_LIMIT,
  TFSA_EXCESS_PENALTY_RATE,
  randFigure,
} from '../utils/sarsTaxConfig';
import {
  TFSA_ESTIMATE_NOTE,
  TaxCertificate,
  TfsaLifetimeEstimate,
  certificateYears,
  ownCertificates,
  sourceCodeSummary,
} from '../utils/taxCertificateParser';
import { copyText, efilingAmount } from '../utils/clipboard';
import { providerName } from '../utils/providers';
import { newGuardId, TfsaLedgerRow } from '../utils/tfsaGuard';
import {
  PREFILL_FIELDS,
  PrefillCode,
  SarsPrefill,
  TaxExtraEntry,
  TaxExtraKind,
  applyExtraEntries,
  certificateChecklist,
  compareWithSars,
  interestExemptionStatus,
} from '../utils/taxSeason';
import { logReferralClick } from '../utils/telemetry';

interface TaxVaultSectionProps {
  certificates: TaxCertificate[];
  year: string | null; // the tax year shown; null = the latest uploaded
  onYearChange: (year: string) => void;
  onRemove: (id: string) => void;
  onUpload: () => void; // opens the Sync sheet on IT3 certificates
  onExportTaxPack: (year: string) => void;
  privacyMode: boolean;
  cgtBracket: CgtBracketId;
  age65Plus: boolean;
  onAge65PlusChange: (value: boolean) => void;
  carriedForwardLossZar: number; // the assessed loss already in the live CGT Shield
  tfsaLifetime: TfsaLifetimeEstimate; // uploaded IT3(s) plus this tax year until its own IT3(s) exists
  isDemo: boolean;
  accounts: BucketType[]; // the EasyEquities accounts synced in the app
  tfsaRows: TfsaLedgerRow[]; // the user's TFSA ledger, for the missing-certificate checklist
  extraEntries: TaxExtraEntry[]; // figures typed from other banks and brokers
  onExtraEntriesChange: (next: TaxExtraEntry[]) => void;
  sarsPrefill: SarsPrefill; // figures typed from SARS's pre-filled return, per tax year
  onSarsPrefillChange: (next: SarsPrefill) => void;
}

const STRIP: { bucket: BucketType; label: string }[] = [
  { bucket: 'TFSA', label: 'TFSA IT3(s)' },
  { bucket: 'ZAR', label: 'ZAR IT3(b)/(c)' },
  { bucket: 'USD', label: 'USD IT3(b)/(c)' },
];

/** One source-code row with a Copy button that puts the plain number on the clipboard for eFiling */
const CodeRow: React.FC<{ code: string; title: string; amount: number; privacyMode: boolean; children?: React.ReactNode }> = ({
  code,
  title,
  amount,
  privacyMode,
  children,
}) => {
  const [copied, setCopied] = useState(false);
  return (
    <li className="py-3 space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="text-[11px] font-bold tabular-nums text-[#0040DD] bg-[#007AFF]/10 px-1.5 py-px rounded-md mr-1.5">{code}</span>
          <span className="text-[14px] font-semibold text-black">{title}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span className="text-[15px] font-semibold tabular-nums text-black">{formatZar(amount, privacyMode)}</span>
          <button
            type="button"
            onClick={async () => {
              if (await copyText(efilingAmount(amount))) {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }
            }}
            aria-label={`Copy ${code} amount`}
            className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${copied ? 'bg-[#34C759]/15 text-[#248A3D]' : 'bg-[#007AFF]/10 text-[#007AFF]'}`}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </span>
      </div>
      {children}
    </li>
  );
};

const KIND_OPTIONS: { value: 'interestLocal' | 'interestForeign' | 'capitalGain' | 'capitalLoss'; label: string }[] = [
  { value: 'interestLocal', label: 'Local interest' },
  { value: 'interestForeign', label: 'Foreign interest' },
  { value: 'capitalGain', label: 'Capital gain' },
  { value: 'capitalLoss', label: 'Capital loss' },
];
const inputClass = 'w-full bg-[#767680]/10 rounded-xl px-3 py-2.5 text-[15px] text-black outline-none focus:ring-2 focus:ring-[#007AFF]/40';

/** Interest and capital gains from banks and brokers EquiLens cannot read yet, typed from their statements (unverified) */
const OtherInstitutionsCard: React.FC<{
  taxYear: string;
  entries: TaxExtraEntry[];
  onChange: (next: TaxExtraEntry[]) => void;
  privacyMode: boolean;
}> = ({ taxYear, entries, onChange, privacyMode }) => {
  const [institution, setInstitution] = useState('');
  const [kind, setKind] = useState<(typeof KIND_OPTIONS)[number]['value']>('interestLocal');
  const [amount, setAmount] = useState(0);
  const mine = entries.filter((e) => e.taxYear === taxYear);
  const label = (e: TaxExtraEntry): string =>
    e.kind === 'capital' ? (e.amount < 0 ? 'Capital loss' : 'Capital gain') : e.kind === 'interestLocal' ? 'Local interest' : 'Foreign interest';
  const add = () => {
    const name = institution.trim().slice(0, 60);
    if (!name || amount <= 0) return;
    const stored: { kind: TaxExtraKind; amount: number } =
      kind === 'capitalGain' ? { kind: 'capital', amount } : kind === 'capitalLoss' ? { kind: 'capital', amount: -amount } : { kind, amount };
    onChange([...entries, { id: newGuardId(), taxYear, institution: name, ...stored, updatedAt: new Date().toISOString().slice(0, 10) }]);
    setAmount(0);
  };
  return (
    <section className="space-y-2" aria-label="Other banks and brokers">
      <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Other banks and brokers · typed by you · {taxYear}</h3>
      <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
        {mine.map((e) => (
          <li key={e.id} className="py-3 flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold text-black">{e.institution}</span>
              <span className="block text-[11px] text-[#8E8E93]">{label(e)} · unverified</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              <span className="text-[15px] font-semibold tabular-nums text-black">{formatZar(e.amount, privacyMode)}</span>
              <button
                type="button"
                onClick={() => onChange(entries.filter((x) => x.id !== e.id))}
                aria-label={`Remove ${e.institution} ${label(e)}`}
                className="w-8 h-8 rounded-full bg-[#767680]/12 text-[#D70015] flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </span>
          </li>
        ))}
        <li className="py-3 space-y-2">
          <span className="block text-[13px] font-semibold text-black">Add a figure from another institution</span>
          <input
            value={institution}
            onChange={(e) => setInstitution(e.target.value)}
            maxLength={60}
            placeholder="Bank or broker, e.g. FNB"
            aria-label="Bank or broker"
            className={inputClass}
          />
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="What the figure is" className={inputClass}>
            {KIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <MoneyInput label="Amount for the tax year" value={amount} onChange={setAmount} privacyMode={privacyMode} />
          <button
            type="button"
            onClick={add}
            disabled={!institution.trim() || amount <= 0}
            className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Plus className="w-4 h-4" /> Add to {taxYear}
          </button>
        </li>
      </ul>
      <p className="px-4 text-[11px] text-[#8E8E93] leading-snug">
        Local interest from every bank counts towards one interest exemption; capital gains and losses from every broker count towards one
        annual exclusion. EquiLens cannot read these institutions' certificates yet, so typed figures are labelled unverified.
      </p>
    </section>
  );
};

/** EquiLens's figure beside the one on SARS's pre-filled return or auto-assessment, code by code */
const SarsCompareCard: React.FC<{
  taxYear: string;
  rows: ReturnType<typeof compareWithSars>;
  values: Partial<Record<PrefillCode, number>>;
  onChange: (codes: Partial<Record<PrefillCode, number>>) => void;
  privacyMode: boolean;
}> = ({ taxYear, rows, values, onChange, privacyMode }) => {
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(PREFILL_FIELDS.map((f) => [f.code, typeof values[f.code] === 'number' ? String(values[f.code]) : '']))
  );
  const edit = (code: PrefillCode, value: string) => {
    setText((t) => ({ ...t, [code]: value }));
    const next = { ...values };
    const parsed = value.trim() === '' ? null : parseTypedNumber(value);
    if (parsed === null) delete next[code];
    else next[code] = parsed;
    onChange(next);
  };
  const anyEntered = rows.some((r) => r.sars !== null);
  return (
    <section className="space-y-2" aria-label="Compare with SARS">
      <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Compare with SARS's pre-filled return · {taxYear}</h3>
      <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
        {rows.map((r) => (
          <li key={r.code} className="py-3 space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 text-[13px] font-semibold text-black">
                {r.code !== 'capital' && <span className="text-[10px] font-bold tabular-nums text-[#0040DD] bg-[#007AFF]/10 px-1.5 py-px rounded-md mr-1.5">{r.code}</span>}
                {r.label}
              </span>
              <span className="text-[13px] tabular-nums text-black shrink-0">
                EquiLens {r.ours === null ? '—' : formatZar(r.ours, privacyMode)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={privacyMode ? '' : text[r.code] ?? ''}
                onChange={(e) => edit(r.code, e.target.value)}
                disabled={privacyMode}
                placeholder={privacyMode ? '••••••' : "Figure on SARS's return"}
                aria-label={`${r.label} on SARS's return`}
                className="flex-1 min-w-0 bg-[#767680]/10 rounded-xl px-3 py-2 text-[14px] tabular-nums text-black outline-none focus:ring-2 focus:ring-[#007AFF]/40"
              />
              {r.status === 'match' && <span className="text-[11px] font-semibold text-[#248A3D] bg-[#34C759]/12 px-2 py-0.5 rounded-full">Matches</span>}
              {r.status === 'differs' && (
                <span className="text-[11px] font-semibold text-[#C93400] bg-[#FF9500]/12 px-2 py-0.5 rounded-full tabular-nums">
                  {r.diff! > 0 ? 'EquiLens higher by ' : 'EquiLens lower by '}
                  {formatZar(Math.abs(r.diff!), privacyMode)}
                </span>
              )}
              {r.status === 'noOurs' && <span className="text-[11px] text-[#8E8E93]">No certificate</span>}
            </div>
          </li>
        ))}
      </ul>
      <p className="px-4 text-[11px] text-[#8E8E93] leading-snug">
        {anyEntered
          ? 'A difference only says the two figures disagree. Common causes: a certificate not yet submitted to SARS, a bank or broker EquiLens does not have, a typed figure, or a different tax year or rate.'
          : "Type the figures from your SARS pre-filled return or auto-assessment (eFiling or MobiApp) to see where they differ from your certificates. They stay private to your account."}
      </p>
    </section>
  );
};

/**
 * SARS Tax Vault: the account's EasyEquities IT3 certificates, read on the device, summed into the
 * ITR12 source codes eFiling asks for. Figures as the certificates print them, never advice.
 */
export const TaxVaultSection: React.FC<TaxVaultSectionProps> = ({
  certificates,
  year,
  onYearChange,
  onRemove,
  onUpload,
  onExportTaxPack,
  privacyMode,
  cgtBracket,
  age65Plus,
  onAge65PlusChange,
  carriedForwardLossZar,
  tfsaLifetime,
  isDemo,
  accounts,
  tfsaRows: ledgerRows,
  extraEntries,
  onExtraEntriesChange,
  sarsPrefill,
  onSarsPrefillChange,
}) => {
  const years = certificateYears(certificates);
  const shown = year && years.includes(year) ? year : years[0] ?? null;
  const zar = (amount: number) => formatZar(amount, privacyMode);
  const dollars = (amount: number) => formatUsd(amount, privacyMode);
  const bracket = CGT_BRACKETS[cgtBracket];

  const header = (
    <section className="ios-card p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-black">SARS Tax Vault</h3>
          <p className="text-[12px] text-[#8E8E93] leading-snug">
            Your EasyEquities IT3(b), IT3(c) and IT3(s) certificates, read on this device and summed into the source codes your ITR12
            asks for.
          </p>
        </div>
        <button
          type="button"
          onClick={onUpload}
          className="shrink-0 self-start inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#007AFF] text-white text-[12px] font-semibold cursor-pointer active:scale-95"
        >
          <Upload className="w-3.5 h-3.5" /> Upload IT3 Certificate
        </button>
      </div>
      <p className="flex items-start gap-1.5 text-[11px] text-[#8E8E93]">
        <Lock className="w-3.5 h-3.5 text-[#34C759] shrink-0 mt-px" />
        The PDF and its password never leave your device; your name, ID, tax and account numbers are removed before anything is
        read or saved.
      </p>
    </section>
  );

  if (!shown) {
    return (
      <div className="space-y-4 pb-28">
        {header}
        <section className="ios-card p-5 text-center space-y-2">
          <FileText className="w-8 h-8 text-[#007AFF] mx-auto" />
          <h4 className="text-[15px] font-semibold text-black">No certificates yet</h4>
          <p className="text-[12px] text-[#8E8E93] leading-snug max-w-sm mx-auto">
            Download your tax certificates from EasyEquities (Profile → Tax Certificates) and upload each one. EquiLens adds up
            interest, dividends, REIT income and capital gains across your accounts into one eFiling cheat sheet.
            {isDemo && ' In the demo, pick a sample IT3 in the upload sheet.'}
          </p>
        </section>
      </div>
    );
  }

  const summary = applyExtraEntries(sourceCodeSummary(certificates, shown), extraEntries);
  const inYear = ownCertificates(certificates).filter((c) => c.taxYear === shown);
  const interestStatus = interestExemptionStatus(summary.localInterest4201, age65Plus);
  const exemption = interestStatus.exemption;
  const exemptionUsed = interestStatus.percentUsed;
  const checklist = certificateChecklist({ taxYear: shown, certificates, accounts, tfsaRows: ledgerRows, extra: extraEntries });
  const comparison = compareWithSars(summary, sarsPrefill[shown] ?? {});
  const reitTax = summary.reit4238.gross * bracket.marginalRate;
  const capital = summary.netCapitalGain;
  const nextYear = `${Number(shown.slice(0, 4)) + 1}/${String(Number(shown.slice(0, 4)) + 2).slice(2)}`;
  const tfsa = summary.tfsa;
  // This tax year's estimate, on the card whose verified total is every IT3(s) uploaded (the latest year's)
  const showEstimate =
    (tfsaLifetime.currentYearEstimate > 0 || tfsaLifetime.earlierTyped > 0) && Math.abs(tfsa.lifetimeVerified - tfsaLifetime.verified) < 0.01;
  const zeroCodes = (
    [
      ['4218 foreign interest', summary.foreignInterest4218],
      ['4238 REIT distributions', summary.reit4238.gross],
      ['4214 other portfolio income', summary.otherIncome4214],
      ['portfolio expenses', summary.portfolioExpenses],
    ] as const
  )
    .filter(([, amount]) => amount === 0)
    .map(([label]) => label);
  const usdAccount = summary.usdAccount;
  const atRate = `at R${summary.usdRate.toFixed(2)}/$`;
  const tfsaRows: [string, string, number][] = tfsa.certificate
    ? [
        ['4219', 'Contributions', tfsa.certificate.contributions],
        ['4248', 'Withdrawals', tfsa.certificate.withdrawals],
        ['4246', 'Transfers in', tfsa.certificate.transfersIn],
        ['4247', 'Transfers out', tfsa.certificate.transfersOut],
        ['4241', 'Interest (tax-free)', tfsa.certificate.interest],
        ['4242', 'Dividends (tax-free)', tfsa.certificate.dividends],
        [
          tfsa.certificate.capitalGainsLosses < 0 ? '4244' : '4243',
          tfsa.certificate.capitalGainsLosses < 0 ? 'Capital loss (tax-free)' : 'Capital gain (tax-free)',
          tfsa.certificate.capitalGainsLosses,
        ],
        ['', 'Opening market value', tfsa.certificate.openingMarketValue ?? 0],
        ['', 'Closing market value', tfsa.certificate.closingMarketValue],
      ]
    : [];

  return (
    <div className="space-y-4 pb-28">
      {header}

      {/* Tax year pills */}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Tax year">
        {years.map((y) => (
          <button
            key={y}
            type="button"
            role="radio"
            aria-checked={y === shown}
            onClick={() => onYearChange(y)}
            className={`px-3 py-1.5 rounded-full text-[13px] font-semibold tabular-nums cursor-pointer ${
              y === shown ? 'bg-[#007AFF] text-white' : 'bg-[#767680]/12 text-black'
            }`}
          >
            {y}
            {y === CURRENT_TAX_YEAR && ' · current'}
          </button>
        ))}
      </div>

      {/* Which certificates this year has */}
      <div className="flex flex-wrap gap-1.5" aria-label="Uploaded certificates">
        {STRIP.map(({ bucket, label }) => {
          // A TFSA can have one IT3(s) per provider: each shows (and is removed) on its own
          const certs = inYear.filter((c) => c.bucket === bucket);
          return certs.length > 0 ? (
            <React.Fragment key={bucket}>
              {certs.map((cert) => {
                const chipLabel = bucket === 'TFSA' ? `${label} · ${providerName(cert.provider ?? 'easyequities')}` : label;
                return (
                  <span key={cert.id} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-[#34C759]/12 text-[#248A3D] text-[11px] font-semibold">
                    {chipLabel} ✓
                    <button
                      type="button"
                      onClick={() => onRemove(cert.id)}
                      aria-label={`Remove the ${shown} ${chipLabel} certificate`}
                      className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}
              {bucket === 'TFSA' && (
                <button
                  type="button"
                  onClick={onUpload}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#007AFF]/10 text-[#0040DD] text-[11px] font-semibold cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Another provider's IT3(s)
                </button>
              )}
            </React.Fragment>
          ) : (
            <button
              key={bucket}
              type="button"
              onClick={onUpload}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#007AFF]/10 text-[#0040DD] text-[11px] font-semibold cursor-pointer"
            >
              <Plus className="w-3 h-3" /> {label}
            </button>
          );
        })}
      </div>

      {/* What is on file and what is missing */}
      <section className="space-y-2" aria-label="Certificate checklist">
        <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Certificate checklist · {shown}</h3>
        <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
          {checklist.length === 0 && (
            <li className="py-3 text-[12px] text-[#8E8E93]">Sync an account or add a provider in the TFSA tab to see which certificates to collect.</li>
          )}
          {checklist.map((item) => (
            <li key={item.id} className="py-3 flex items-start gap-2.5">
              {item.status === 'have' ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#248A3D]" />
              ) : (
                <Circle className={`w-4 h-4 mt-0.5 shrink-0 ${item.status === 'missing' ? 'text-[#C93400]' : 'text-[#8E8E93]'}`} />
              )}
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-black">
                  {item.label}
                  <span
                    className={`ml-1.5 text-[10px] font-semibold px-1.5 py-px rounded-full ${
                      item.status === 'have' ? 'bg-[#34C759]/12 text-[#248A3D]' : item.status === 'missing' ? 'bg-[#FF9500]/12 text-[#C93400]' : 'bg-[#767680]/12 text-[#8E8E93]'
                    }`}
                  >
                    {item.status === 'have' ? 'On file' : item.status === 'missing' ? 'Missing' : 'Typed'}
                  </span>
                </span>
                <span className="block text-[11px] text-[#8E8E93] leading-snug">{item.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        {checklist.some((i) => i.status === 'missing') && (
          <button
            type="button"
            onClick={onUpload}
            className="mx-4 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[12px] font-semibold cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Upload a certificate
          </button>
        )}
      </section>

      {/* The ITR12 cheat sheet */}
      <section className="space-y-2">
        <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          ITR12 source codes · {shown} · ZAR and USD accounts
        </h3>
        <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
          <CodeRow code="4201" title="Local interest" amount={summary.localInterest4201} privacyMode={privacyMode}>
            <div className="flex items-center gap-2">
              <div className="flex-1 h-1.5 rounded-full bg-[#E5E5EA] overflow-hidden" aria-hidden="true">
                <div className="h-full bg-[#34C759]" style={{ width: `${exemptionUsed}%` }} />
              </div>
              <SegmentedControl
                size="sm"
                ariaLabel="Age for the interest exemption"
                className="w-[104px] shrink-0"
                options={[
                  { value: 'under', label: '<65' },
                  { value: 'over', label: '65+' },
                ]}
                value={age65Plus ? 'over' : 'under'}
                onChange={(v) => onAge65PlusChange(v === 'over')}
              />
            </div>
            <p className="text-[11px] text-[#8E8E93]">
              {exemptionUsed.toFixed(exemptionUsed < 1 && exemptionUsed > 0 ? 2 : 0)}% of the {randFigure(exemption)} interest exemption (
              {age65Plus ? '65 and older' : 'under 65'}), across all your local interest, not only EasyEquities.
              {interestStatus.taxable > 0
                ? ` ${zar(interestStatus.taxable)} is above it and is taxed at your marginal rate.`
                : interestStatus.interest > 0
                  ? ` ${zar(interestStatus.roomLeft)} of it is still unused.`
                  : ''}
            </p>
            {summary.extra.interestLocal > 0 && (
              <p className="text-[11px] text-[#C93400]">
                Includes {zar(summary.extra.interestLocal)} typed by you from {summary.extra.institutions.join(', ')} (unverified).
              </p>
            )}
          </CodeRow>

          {summary.foreignInterest4218 !== 0 && (
            <CodeRow code="4218" title="Foreign interest" amount={summary.foreignInterest4218} privacyMode={privacyMode}>
              <span className="inline-block text-[10px] font-semibold text-[#C93400] bg-[#FF9500]/12 px-2 py-0.5 rounded-full">
                R0 exemption — fully taxable
              </span>
              {usdAccount && usdAccount.interest !== 0 && (
                <p className="text-[11px] text-[#8E8E93]">
                  Includes {dollars(usdAccount.interest)} from the USD account ({zar(usdAccount.interest * summary.usdRate)} {atRate}).
                </p>
              )}
            </CodeRow>
          )}

          {summary.reit4238.gross !== 0 && (
            <CodeRow code="4238" title="REIT taxable distributions" amount={summary.reit4238.gross} privacyMode={privacyMode}>
              {summary.reit4238.gross > 0 && (
                <p className="flex items-start gap-1.5 text-[11px] leading-snug text-[#C93400] bg-[#FF9500]/10 rounded-lg px-2.5 py-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                  <span>
                    SA REIT distributions have no 20% dividends tax withheld; they are taxed at your marginal income tax rate
                    (estimated {zar(reitTax)} at your {bracket.label} bracket).
                  </span>
                </p>
              )}
            </CodeRow>
          )}

          {summary.otherIncome4214 !== 0 && (
            <CodeRow code="4214" title="Other portfolio income" amount={summary.otherIncome4214} privacyMode={privacyMode} />
          )}
          {summary.portfolioExpenses !== 0 && (
            <CodeRow code="Exp." title="Portfolio expenses" amount={summary.portfolioExpenses} privacyMode={privacyMode}>
              <p className="text-[11px] text-[#8E8E93]">As printed on the certificate, for your records.</p>
            </CodeRow>
          )}
          {/* Codes with nothing on them fold into one line instead of a row and Copy button each */}
          {zeroCodes.length > 0 && (
            <li className="py-3 text-[12px] text-[#8E8E93] leading-snug">
              Also on your certificates, at {zar(0)}: {zeroCodes.join(', ')}.
            </li>
          )}

          <CodeRow
            code={capital < 0 ? '4251' : '4250'}
            title={capital < 0 ? 'Capital loss (IT3(c))' : 'Capital gain (IT3(c))'}
            amount={capital}
            privacyMode={privacyMode}
          >
            <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] tabular-nums">
              <span className="bg-[#F2F2F7] rounded-lg py-1">
                <span className="block text-[#8E8E93]">Proceeds</span>
                {zar(summary.localCapital.proceeds + summary.foreignCapital.proceeds)}
              </span>
              <span className="bg-[#F2F2F7] rounded-lg py-1">
                <span className="block text-[#8E8E93]">Base cost</span>
                {zar(summary.localCapital.baseCost + summary.foreignCapital.baseCost)}
              </span>
              <span className="bg-[#F2F2F7] rounded-lg py-1">
                <span className="block text-[#8E8E93]">Net</span>
                {zar(capital)}
              </span>
            </div>
            {summary.extra.capital !== 0 && (
              <p className="text-[11px] text-[#C93400]">
                Includes {zar(summary.extra.capital)} typed by you from another broker (unverified).
              </p>
            )}
            {summary.foreignCapital.profitLoss !== 0 && (
              <p className="text-[11px] text-[#8E8E93]">
                Includes {zar(summary.foreignCapital.profitLoss)} from the USD account
                {usdAccount ? ` (${dollars(usdAccount.capital.profitLoss)} ${atRate})` : ''} (foreign capital gains fields on your return).
              </p>
            )}
            <p className="text-[11px] text-[#8E8E93]">
              {shown}'s annual exclusion is {randFigure(summary.exclusion)}.{' '}
              {capital > 0
                ? summary.taxableCapitalGain > 0
                  ? `${zar(summary.taxableCapitalGain)} is above it: 40% of that is added to taxable income (other disposals that year count too).`
                  : 'The net gain fits inside it, if these were your only disposals that year.'
                : capital < 0
                  ? summary.assessedLossCarriedForward > 0
                    ? `The exclusion shrinks the loss to a ${zar(summary.assessedLossCarriedForward)} assessed capital loss carried forward.`
                    : 'The exclusion absorbs the whole loss, so nothing carries forward.'
                  : 'No disposals were reported.'}
            </p>
            {summary.assessedLossCarriedForward > 0 && nextYear === CURRENT_TAX_YEAR && (
              <p className="text-[11px] text-black bg-[#007AFF]/10 rounded-lg px-2.5 py-1.5">
                Carried into {CURRENT_TAX_YEAR}: {zar(carriedForwardLossZar)} is included in your Live CGT Shield. Verify carried-forward
                assessed capital loss on your SARS ITA34.
              </p>
            )}
          </CodeRow>
        </ul>
      </section>

      <OtherInstitutionsCard taxYear={shown} entries={extraEntries} onChange={onExtraEntriesChange} privacyMode={privacyMode} />

      <SarsCompareCard
        key={shown}
        taxYear={shown}
        rows={comparison}
        values={sarsPrefill[shown] ?? {}}
        onChange={(codes) => onSarsPrefillChange({ ...sarsPrefill, [shown]: codes })}
        privacyMode={privacyMode}
      />

      {/* Dividends, for reconciliation */}
      <section className="space-y-2">
        <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Dividends · Note 1</h3>
        <div className="ios-card p-4 space-y-2 text-[12px]">
          <div className="grid grid-cols-4 gap-1 text-[11px] font-semibold text-[#8E8E93]">
            <span />
            <span className="text-right">Gross</span>
            <span className="text-right">Tax withheld</span>
            <span className="text-right">Net</span>
          </div>
          {(
            [
              ['Local', summary.localDividends],
              ['Foreign', summary.foreignDividends],
            ] as const
          ).map(([label, t]) => (
            <div key={label} className="grid grid-cols-4 gap-1 tabular-nums">
              <span className="font-semibold text-black">{label}</span>
              <span className="text-right">{zar(t.gross)}</span>
              <span className="text-right">{zar(t.withholding)}</span>
              <span className="text-right">{zar(t.net)}</span>
            </div>
          ))}
          {usdAccount && usdAccount.dividends.gross !== 0 && (
            <p className="text-[11px] text-[#8E8E93] tabular-nums">
              USD account: {dollars(usdAccount.dividends.gross)} gross, {dollars(usdAccount.dividends.withholding)} withheld,{' '}
              {dollars(usdAccount.dividends.net)} net, {atRate}.
            </p>
          )}
          <p className="text-[11px] text-[#8E8E93] leading-snug">
            Local dividends are exempt from income tax; the 20% dividends tax was already withheld. Foreign tax withheld on foreign
            dividends is listed for your return's foreign tax credit (section 6quat) section.
          </p>
        </div>
      </section>

      {/* TFSA IT3(s) */}
      <section className="space-y-2">
        <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">TFSA · IT3(s) official summary</h3>
        <div className="ios-card p-4 space-y-2 text-[12px]">
          {tfsa.certificate ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <span className="text-black">
                  Contributions in {shown}
                  {tfsa.providers.length > 1 && <span className="block text-[11px] text-[#8E8E93]">{tfsa.providers.join(' + ')}, added together</span>}
                </span>
                <span className="font-semibold tabular-nums">
                  {zar(tfsa.certificate.contributions)} <span className="text-[#8E8E93] font-normal">of {randFigure(tfsa.annualLimit)}</span>
                </span>
              </div>
              {tfsa.excessContribution > 0 && (
                <p className="text-[11px] text-[#D70015] bg-[#FF3B30]/10 rounded-lg px-2.5 py-1.5">
                  {zar(tfsa.excessContribution)} over that year's {randFigure(tfsa.annualLimit)} limit: SARS taxes excess contributions at{' '}
                  {Math.round(TFSA_EXCESS_PENALTY_RATE * 100)}% (about {zar(tfsa.excessPenalty)}).
                </p>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="text-black">Verified lifetime contributions (IT3(s))</span>
                <span className="font-semibold tabular-nums">
                  {zar(tfsa.lifetimeVerified)} <span className="text-[#8E8E93] font-normal">of {randFigure(TFSA_LIFETIME_LIMIT)}</span>
                </span>
              </div>
              <p className="text-[11px] text-[#8E8E93]">
                From uploaded IT3(s) for {tfsa.yearsVerified.join(', ')} (closed tax years), every provider added together. Upload each
                provider's IT3(s) for every year for a full lifetime total; the TFSA tab and the Simulator use the same figures.
              </p>
              {showEstimate && (
                <div className="rounded-lg bg-[#007AFF]/[0.06] px-2.5 py-2 space-y-1">
                  {tfsaLifetime.currentYearEstimate > 0 && (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-black">Current tax year ({CURRENT_TAX_YEAR} est.)</span>
                        <span className="font-semibold tabular-nums">+{zar(tfsaLifetime.currentYearEstimate)}</span>
                      </div>
                      <p className="text-[11px] text-[#8E8E93]">
                        Every provider in the TFSA tab (statements and typed figures), until each one's {CURRENT_TAX_YEAR} IT3(s) is out.
                      </p>
                    </>
                  )}
                  {tfsaLifetime.earlierTyped > 0 && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-black">Earlier years typed in the TFSA tab</span>
                      <span className="font-semibold tabular-nums">+{zar(tfsaLifetime.earlierTyped)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-black font-semibold">Estimated lifetime to date</span>
                    <span className="font-semibold tabular-nums">
                      {zar(tfsaLifetime.estimated)} <span className="text-[#8E8E93] font-normal">of {randFigure(TFSA_LIFETIME_LIMIT)}</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8E8E93] tabular-nums">Est. room left {zar(tfsaLifetime.roomLeft)}</p>
                  <p className="text-[10.5px] text-[#8E8E93]">{TFSA_ESTIMATE_NOTE}</p>
                </div>
              )}
              {tfsa.withdrawalsToDate > 0 && (
                <p className="text-[11px] text-[#C93400] bg-[#FF9500]/10 rounded-lg px-2.5 py-1.5">
                  {zar(tfsa.withdrawalsToDate)} withdrawn: withdrawals never give back lifetime room, so that part of the{' '}
                  {randFigure(TFSA_LIFETIME_LIMIT)} allowance stays used.
                </p>
              )}
              <ul className="divide-y divide-[#C6C6C8]/40 border-t border-[#C6C6C8]/40">
                {tfsaRows.map(([code, label, amount]) => (
                  <li key={label} className="py-1.5 flex items-center justify-between gap-3 text-[12px]">
                    <span className="text-black">
                      {code && (
                        <span className="text-[10px] font-bold tabular-nums text-[#0040DD] bg-[#007AFF]/10 px-1.5 py-px rounded-md mr-1.5">{code}</span>
                      )}
                      {label}
                    </span>
                    <span className={`tabular-nums ${amount !== 0 ? 'font-semibold text-black' : 'text-[#8E8E93]'}`}>{zar(amount)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-[#8E8E93]">These IT3(s) codes belong in the tax-free investments section of your ITR12; none of them is taxable income.</p>
            </>
          ) : (
            <p className="text-[12px] text-[#8E8E93]">No TFSA IT3(s) uploaded for {shown}.</p>
          )}
        </div>
      </section>

      {summary.hasUsd && (
        <p className="px-4 text-[11px] text-[#8E8E93]">
          USD amounts are converted at R{summary.usdRate.toFixed(2)}/$ for this summary. SARS lets you use the tax year's average
          exchange rate: check the Rand figures before filing.
        </p>
      )}

      {/* Filing tools: neutral, with the disclosure */}
      <section className="ios-card p-4 space-y-2.5">
        <p className="text-[13px] font-semibold text-black">
          Ready to file your ITR12? Use your consolidated SARS source codes on SARS eFiling or TaxTim.
        </p>
        <div className="flex flex-wrap gap-1.5">
          <a
            href="https://www.sarsefiling.co.za"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => logReferralClick('sars-efiling', 'tax_vault')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[12px] font-semibold"
          >
            Open SARS eFiling <span className="text-[10px] font-normal text-[#8E8E93]">(official)</span> <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="https://www.taxtim.com/za"
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={() => logReferralClick('taxtim', 'tax_vault')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[12px] font-semibold"
          >
            File with TaxTim <ExternalLink className="w-3 h-3" />
          </a>
        </div>
        <p className="text-[10.5px] text-[#8E8E93]">Partner · EquiLens may earn a referral fee · Not tax or financial advice</p>
      </section>

      <button
        type="button"
        onClick={() => onExportTaxPack(shown)}
        className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
      >
        <FileText className="w-4 h-4" /> Export SARS Tax Pack (PDF)
      </button>
      <p className="px-4 text-[11px] text-[#8E8E93] leading-snug">
        Figures as printed on your certificates, added up across accounts. Not tax advice: compare with your SARS auto-assessment
        before you submit.
      </p>
    </div>
  );
};
