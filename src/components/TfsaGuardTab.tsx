import React, { useMemo, useState } from 'react';
import { AlertTriangle, Bell, CalendarPlus, CheckCircle2, FileText, Plus, ShieldCheck, Trash2, Upload, UserPlus } from 'lucide-react';
import { MoneyInput } from './MoneyInput';
import { formatStatementDate, formatZar } from '../utils/portfolioMath';
import { CURRENT_TAX_YEAR, TFSA_EXCESS_PENALTY_RATE, previousTaxYear, randFigure } from '../utils/sarsTaxConfig';
import { TFSA_PROVIDERS, providerName } from '../utils/providers';
import { TaxCertificate } from '../utils/taxCertificateParser';
import {
  SELF_PERSON,
  TfsaDebitOrder,
  TfsaGuardSummary,
  TfsaLedgerRow,
  TfsaManualEntry,
  TfsaPerson,
  buildTfsaLedger,
  checkTfsaDeposit,
  newGuardId,
  projectDebitOrders,
  tfsaCalendarIcs,
  tfsaGuardSummary,
  tfsaReminders,
} from '../utils/tfsaGuard';

interface TfsaGuardTabProps {
  rows: TfsaLedgerRow[];
  summary: TfsaGuardSummary;
  certificates: TaxCertificate[]; // every saved certificate: a family member's counts for them
  onRemoveCertificate: (id: string) => void;
  manual: TfsaManualEntry[];
  onManualChange: (next: TfsaManualEntry[]) => void;
  debitOrders: TfsaDebitOrder[];
  onDebitOrdersChange: (next: TfsaDebitOrder[]) => void;
  people: TfsaPerson[]; // family members, each with their own limits; the user is SELF_PERSON
  onPeopleChange: (next: TfsaPerson[]) => void;
  easyEquitiesThisYear: number; // from the TFSA statement, or typed (shared with Deposit Check)
  easyEquitiesFromStatement: boolean;
  onEasyEquitiesThisYearChange: (value: number) => void;
  onUploadCertificate: () => void;
  onSyncStatement: () => void;
  privacyMode: boolean;
  isDemo: boolean;
}

const selectClass = 'w-full bg-[#767680]/10 rounded-xl px-3 py-2.5 text-[15px] text-black outline-none focus:ring-2 focus:ring-[#007AFF]/40';
const sectionHeader = 'px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]';
const today = () => new Date();

// Every tax year since TFSAs began (1 March 2015), newest first, up to last year
const earlierYears = (() => {
  const years: string[] = [];
  for (let y = previousTaxYear(CURRENT_TAX_YEAR); y >= '2015/16'; y = previousTaxYear(y)) years.push(y);
  return years;
})();

/** Where a figure came from, so nothing typed passes for a provider's own number */
const SourceBadge: React.FC<{ row: TfsaLedgerRow }> = ({ row }) => (
  <span
    className={`text-[10px] font-semibold px-1.5 py-px rounded-full whitespace-nowrap ${
      row.verified ? 'bg-[#34C759]/12 text-[#248A3D]' : 'bg-[#767680]/12 text-[#8E8E93]'
    }`}
  >
    {row.verified ? `${row.sourceLabel} ✓` : row.sourceLabel}
  </span>
);

const ProviderSelect: React.FC<{ value: string; onChange: (id: string) => void; label: string; exclude?: string[] }> = ({ value, onChange, label, exclude = [] }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={selectClass}>
    {TFSA_PROVIDERS.filter((p) => p.id === value || !exclude.includes(p.id)).map((p) => (
      <option key={p.id} value={p.id}>
        {p.name}
      </option>
    ))}
  </select>
);

/**
 * TFSA Guard: one ledger of tax-free savings across every provider, because SARS's R46 000 a year and
 * R500 000 for life apply to the person, not the account, and no provider sees the others. Every figure
 * shows where it came from. Facts only: what a deposit would do, never where to put money.
 */
export const TfsaGuardTab: React.FC<TfsaGuardTabProps> = ({
  rows: selfRows,
  summary: selfSummary,
  certificates,
  onRemoveCertificate,
  manual,
  onManualChange,
  debitOrders,
  onDebitOrdersChange,
  people,
  onPeopleChange,
  easyEquitiesThisYear,
  easyEquitiesFromStatement,
  onEasyEquitiesThisYearChange,
  onUploadCertificate,
  onSyncStatement,
  privacyMode,
  isDemo,
}) => {
  const zar = (amount: number) => formatZar(amount, privacyMode);
  const [deposit, setDeposit] = useState(0);
  const [newProvider, setNewProvider] = useState('satrix');
  const [newAmount, setNewAmount] = useState(0);
  const [earlierYear, setEarlierYear] = useState(earlierYears[0]);
  const [earlierProvider, setEarlierProvider] = useState('easyequities');
  const [earlierAmount, setEarlierAmount] = useState(0);
  const [earlierWithdrawn, setEarlierWithdrawn] = useState(0);
  const [orderProvider, setOrderProvider] = useState('easyequities');
  const [orderAmount, setOrderAmount] = useState(0);
  const [orderDay, setOrderDay] = useState(25);
  const [addError, setAddError] = useState<string | null>(null);
  const [personId, setPersonId] = useState(SELF_PERSON);
  const [newPersonName, setNewPersonName] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Whose ledger is on screen. Uploaded documents and the EasyEquities statement are always the user's;
  // a family member's figures are typed, labelled unverified, and checked against their own limits.
  const activePersonId = personId === SELF_PERSON || people.some((p) => p.id === personId) ? personId : SELF_PERSON;
  const isSelf = activePersonId === SELF_PERSON;
  const activePerson = people.find((p) => p.id === activePersonId);
  const rows = useMemo(
    () => (isSelf ? selfRows : buildTfsaLedger({ certificates, current: null, manual, personId: activePersonId })),
    [isSelf, selfRows, certificates, manual, activePersonId]
  );
  const summary = useMemo(() => (isSelf ? selfSummary : tfsaGuardSummary(rows, CURRENT_TAX_YEAR)), [isSelf, selfSummary, rows, ]);
  const personOrders = useMemo(() => debitOrders.filter((o) => (o.personId ?? SELF_PERSON) === activePersonId), [debitOrders, activePersonId]);
  const whose = isSelf ? 'You' : activePerson?.name ?? 'You';

  const addPerson = () => {
    const name = newPersonName.trim().slice(0, 40);
    if (!name || people.length >= 8) return;
    const person = { id: newGuardId(), name };
    onPeopleChange([...people, person]);
    setPersonId(person.id);
    setNewPersonName('');
    setConfirmRemove(false);
  };
  const removePerson = () => {
    if (isSelf) return;
    certificates.filter((c) => c.personId === activePersonId).forEach((c) => onRemoveCertificate(c.id));
    onManualChange(manual.filter((e) => e.personId !== activePersonId));
    onDebitOrdersChange(debitOrders.filter((o) => o.personId !== activePersonId));
    onPeopleChange(people.filter((p) => p.id !== activePersonId));
    setPersonId(SELF_PERSON);
    setConfirmRemove(false);
  };

  const { thisYear, lifetime, annualLimit, lifetimeLimit } = summary;
  const check = checkTfsaDeposit(summary, deposit);
  const projection = useMemo(() => projectDebitOrders(summary, personOrders, today()), [summary, personOrders]);
  const reminders = useMemo(() => tfsaReminders({ today: today(), summary, projection }), [summary, projection]);
  const activeOrders = personOrders.filter((o) => o.active && o.monthlyAmount > 0);
  const usedPercent = Math.min(100, (thisYear.total / annualLimit) * 100);
  const lifetimePercent = Math.min(100, (lifetime.total / lifetimeLimit) * 100);
  const barColour = thisYear.over > 0 ? 'bg-[#FF3B30]' : usedPercent >= 90 ? 'bg-[#FF9500]' : 'bg-[#34C759]';
  const earlierRows = rows.filter((r) => r.taxYear !== CURRENT_TAX_YEAR);
  const yearsShown = Array.from(new Set(earlierRows.map((r) => r.taxYear))).sort().reverse();
  const providersThisYear = thisYear.rows.map((r) => r.provider);
  // "Add a provider" offers one not listed yet this year (a listed one is edited in its own row)
  const addProvider = providersThisYear.includes(newProvider)
    ? TFSA_PROVIDERS.find((p) => !providersThisYear.includes(p.id))?.id ?? 'other'
    : newProvider;

  const upsertManual = (entry: Omit<TfsaManualEntry, 'id' | 'updatedAt'>) => {
    const existing = manual.find(
      (e) => e.provider === entry.provider && e.taxYear === entry.taxYear && (e.personId ?? SELF_PERSON) === activePersonId
    );
    const stamped = {
      ...entry,
      ...(isSelf ? {} : { personId: activePersonId }),
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    onManualChange(
      existing ? manual.map((e) => (e.id === existing.id ? { ...existing, ...stamped } : e)) : [...manual, { id: newGuardId(), ...stamped }]
    );
  };
  const removeManual = (id: string) => onManualChange(manual.filter((e) => e.id !== id));

  const addThisYear = () => {
    setAddError(null);
    if (!(newAmount >= 0)) return;
    if (isSelf && addProvider === 'easyequities') {
      if (easyEquitiesFromStatement) {
        setAddError('EasyEquities this year comes from your TFSA statement. Sync a newer statement to update it.');
        return;
      }
      onEasyEquitiesThisYearChange(newAmount);
    } else {
      upsertManual({ provider: addProvider, taxYear: CURRENT_TAX_YEAR, contributions: newAmount, withdrawals: 0 });
    }
    setNewAmount(0);
  };

  const addEarlier = () => {
    upsertManual({ provider: earlierProvider, taxYear: earlierYear, contributions: earlierAmount, withdrawals: earlierWithdrawn });
    setEarlierAmount(0);
    setEarlierWithdrawn(0);
  };

  const addOrder = () => {
    if (!(orderAmount > 0)) return;
    onDebitOrdersChange([
      ...debitOrders,
      {
        id: newGuardId(),
        provider: orderProvider,
        monthlyAmount: orderAmount,
        dayOfMonth: Math.min(31, Math.max(1, Math.round(orderDay))),
        active: true,
        ...(isSelf ? {} : { personId: activePersonId }),
      },
    ]);
    setOrderAmount(0);
  };

  const downloadCalendar = () => {
    const ics = tfsaCalendarIcs({ today: today(), reachesLimitOn: projection.reachesLimitOn });
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = isSelf ? 'equilens-tfsa-dates.ics' : `equilens-tfsa-dates-${whose.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // A typed figure can be corrected in place; a provider's own figure cannot
  const editableAmount = (row: TfsaLedgerRow) => {
    if (row.verified) return null;
    if (row.entryId) {
      const entry = manual.find((e) => e.id === row.entryId);
      return entry ? (value: number) => upsertManual({ ...entry, contributions: value }) : null;
    }
    return isSelf && row.provider === 'easyequities' && row.taxYear === CURRENT_TAX_YEAR ? onEasyEquitiesThisYearChange : null;
  };

  const ledgerRow = (row: TfsaLedgerRow) => {
    const edit = editableAmount(row);
    return (
      <li key={`${row.provider}-${row.taxYear}`} className="py-3 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-black">{providerName(row.provider)}</span>
            <SourceBadge row={row} />
            {row.withdrawals > 0 && <span className="block text-[11px] text-[#8E8E93] mt-0.5">Withdrawn {zar(row.withdrawals)}</span>}
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            {!edit && <span className="text-[15px] font-semibold tabular-nums text-black">{zar(row.contributions)}</span>}
            {!isSelf && row.certificateId && (
              <button
                type="button"
                onClick={() => onRemoveCertificate(row.certificateId!)}
                aria-label={`Remove ${providerName(row.provider)} ${row.taxYear} certificate`}
                className="w-8 h-8 rounded-full bg-[#767680]/12 text-[#D70015] flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            {row.entryId && (
              <button
                type="button"
                onClick={() => removeManual(row.entryId!)}
                aria-label={`Remove ${providerName(row.provider)} ${row.taxYear}`}
                className="w-8 h-8 rounded-full bg-[#767680]/12 text-[#D70015] flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </span>
        </div>
        {edit && <MoneyInput label={`${providerName(row.provider)} contributions ${row.taxYear}`} value={row.contributions} onChange={edit} privacyMode={privacyMode} />}
      </li>
    );
  };

  return (
    <div className="space-y-5 pb-28 animate-fadeIn">
      {/* Whose limits: you, or a family member (each person has their own R46 000 a year and R500 000 for life) */}
      <section className="space-y-2" aria-label="Whose TFSA">
        <div className="flex flex-wrap gap-2 px-1">
          {[{ id: SELF_PERSON, name: 'You' }, ...people].map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === activePersonId}
              onClick={() => {
                setPersonId(p.id);
                setConfirmRemove(false);
              }}
              className={`px-3.5 py-1.5 rounded-full text-[13px] font-semibold cursor-pointer ${
                p.id === activePersonId ? 'bg-[#007AFF] text-white' : 'bg-[#007AFF]/10 text-[#007AFF]'
              }`}
            >
              {p.name}
            </button>
          ))}
        </div>
        {!isSelf && (
          <p className="px-4 text-[11px] text-[#8E8E93] leading-snug">
            {whose} has their own {randFigure(summary.annualLimit)} a year and {randFigure(summary.lifetimeLimit)} for life. Their figures are typed by you
            (unverified) unless you save their IT3(s) for them in the Sync sheet; the EasyEquities statement counts for you only.{' '}
            {confirmRemove ? (
              <span className="text-[#D70015] font-semibold">
                Remove {whose} and their figures?{' '}
                <button type="button" onClick={removePerson} className="underline cursor-pointer">
                  Yes, remove
                </button>{' '}
                ·{' '}
                <button type="button" onClick={() => setConfirmRemove(false)} className="underline cursor-pointer">
                  Keep
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmRemove(true)} className="text-[#D70015] underline cursor-pointer">
                Remove {whose}
              </button>
            )}
          </p>
        )}
        {people.length < 8 && (
          <div className="flex gap-2 px-1">
            <input
              value={newPersonName}
              onChange={(e) => setNewPersonName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addPerson()}
              maxLength={40}
              placeholder="Add a family member's first name"
              aria-label="Family member's name"
              className="flex-1 min-w-0 bg-[#767680]/10 rounded-xl px-3 py-2 text-[14px] text-black outline-none focus:ring-2 focus:ring-[#007AFF]/40"
            />
            <button
              type="button"
              onClick={addPerson}
              disabled={!newPersonName.trim()}
              aria-label="Add family member"
              className="px-3 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[13px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <UserPlus className="w-4 h-4" /> Add
            </button>
          </div>
        )}
      </section>

      {/* 1. Where you stand, every provider together */}
      <section className="bg-[#1C1C1E] text-white rounded-[22px] p-5 space-y-3" aria-label="TFSA limits used">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[#C7C7CC]">
            <ShieldCheck className="w-4 h-4 text-[#30D158]" /> TFSA Guard · {CURRENT_TAX_YEAR} · {isSelf ? 'every provider' : `${whose}, every provider`}
          </span>
          {isDemo && <span className="text-[10px] font-semibold text-[#FF9500] bg-[#FF9500]/15 px-1.5 py-0.5 rounded-full">Sample</span>}
        </div>
        <div>
          <span className="text-[30px] font-bold tracking-tight tabular-nums">{zar(thisYear.total)}</span>
          <span className="text-[15px] text-[#8E8E93] font-semibold"> of {randFigure(annualLimit)} this tax year</span>
        </div>
        <div className="h-2 rounded-full bg-white/15 overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={annualLimit} aria-valuenow={thisYear.total} aria-label="This tax year's limit used">
          <div className={`h-full ${barColour}`} style={{ width: `${usedPercent}%` }} />
        </div>
        {thisYear.over > 0 ? (
          <p className="text-[13px] font-semibold text-[#FF6961]">
            {zar(thisYear.over)} over this year's limit: SARS adds {Math.round(TFSA_EXCESS_PENALTY_RATE * 100)}% on the excess, about{' '}
            {zar(thisYear.over * TFSA_EXCESS_PENALTY_RATE)}.
          </p>
        ) : (
          <p className="text-[13px] text-[#C7C7CC]">
            <span className="font-semibold text-white">{zar(thisYear.room)}</span> room left until 28 February
          </p>
        )}
        <div className="pt-2 border-t border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-[12px] text-[#C7C7CC]">
            <span>Lifetime</span>
            <span className="tabular-nums">
              {zar(lifetime.total)} of {randFigure(lifetimeLimit)} · {zar(lifetime.room)} left
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-white/15 overflow-hidden" aria-hidden="true">
            <div className="h-full bg-[#0A84FF]" style={{ width: `${lifetimePercent}%` }} />
          </div>
        </div>
        <p className={`text-[11px] ${summary.unverifiedRows === 0 && rows.length > 0 ? 'text-[#30D158]' : 'text-[#8E8E93]'}`}>
          {rows.length === 0
            ? 'Add each provider below, or upload their IT3(s) certificates.'
            : summary.unverifiedRows === 0
              ? "✓ Every figure comes from your providers' own documents."
              : `${summary.unverifiedRows} figure${summary.unverifiedRows === 1 ? ' is' : 's are'} typed by you: upload IT3(s) certificates or statements to verify ${summary.unverifiedRows === 1 ? 'it' : 'them'}.`}
        </p>
      </section>

      {reminders.length > 0 && (
        <section className="space-y-2" aria-label="Coming up">
          <h3 className={sectionHeader}>Coming up</h3>
          <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
            {reminders.map((r) => (
              <li key={r.id} className="py-3 flex items-start gap-2.5">
                {r.tone === 'warn' ? (
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-[#C93400]" />
                ) : (
                  <Bell className="w-4 h-4 mt-0.5 shrink-0 text-[#007AFF]" />
                )}
                <span className="min-w-0">
                  <span className={`block text-[14px] font-semibold ${r.tone === 'warn' ? 'text-[#C93400]' : 'text-black'}`}>
                    {r.title} · {formatStatementDate(r.date)}
                  </span>
                  <span className="block text-[12px] text-[#8E8E93] leading-snug">{r.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 2. Before you deposit */}
      <section className="space-y-2">
        <h3 className={sectionHeader}>Before you deposit</h3>
        <div className="ios-card p-4 space-y-3">
          <MoneyInput label="Planned TFSA deposit" value={deposit} onChange={setDeposit} privacyMode={privacyMode} />
          {deposit > 0 &&
            (check.excess > 0 ? (
              <p className="text-[13px] leading-snug text-[#D70015] bg-[#FF3B30]/10 rounded-xl px-3 py-2.5">
                {check.withinRoom > 0 ? `${zar(check.withinRoom)} fits; ` : 'None of it fits; '}
                {zar(check.excess)} would be over your {check.limitHit === 'lifetime' ? `${randFigure(lifetimeLimit)} lifetime` : `${randFigure(annualLimit)} yearly`} limit,
                counting every provider. SARS would add about {zar(check.penalty)} ({Math.round(TFSA_EXCESS_PENALTY_RATE * 100)}%).
              </p>
            ) : (
              <p className="text-[13px] leading-snug text-[#248A3D] bg-[#34C759]/10 rounded-xl px-3 py-2.5 flex items-start gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
                <span>
                  {zar(check.amount)} fits. {zar(check.annualRoomAfter)} of this year's room would be left after it.
                </span>
              </p>
            ))}
          <p className="text-[11px] text-[#8E8E93] leading-snug">
            The limit is yours, not the account's: it counts every provider. Moving a TFSA to another provider should be a formal
            transfer; a withdrawal and a new deposit count again.
          </p>
        </div>
      </section>

      {/* 3. This tax year, by provider */}
      <section className="space-y-2">
        <h3 className={sectionHeader}>{CURRENT_TAX_YEAR} by provider</h3>
        <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
          {thisYear.rows.length === 0 && <li className="py-3 text-[13px] text-[#8E8E93]">No TFSA contributions added for this tax year yet.</li>}
          {thisYear.rows.map(ledgerRow)}
          <li className="py-3 space-y-2">
            <span className="block text-[13px] font-semibold text-black">Add a provider</span>
            <ProviderSelect value={addProvider} onChange={setNewProvider} label="Provider" exclude={providersThisYear} />
            <MoneyInput label="Contributed this tax year" value={newAmount} onChange={setNewAmount} privacyMode={privacyMode} />
            {addError && <p className="text-[11px] text-[#C93400]">{addError}</p>}
            <button
              type="button"
              onClick={addThisYear}
              className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add {providerName(addProvider)}
            </button>
          </li>
        </ul>
        {isSelf && <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onSyncStatement}
            className="py-2.5 rounded-full bg-[#007AFF] text-white text-[13px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> EasyEquities statement
          </button>
          <button
            type="button"
            onClick={onUploadCertificate}
            className="py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[13px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" /> Upload any IT3(s)
          </button>
        </div>}
        <p className="px-4 text-[11px] text-[#8E8E93]">
          {isSelf
            ? `EasyEquities this year: ${easyEquitiesFromStatement ? 'from your TFSA statement' : `${zar(easyEquitiesThisYear)} typed (also in Deposit Check)`}. An IT3(s) from any provider replaces what was typed for that provider and year.`
            : `Figures typed by you are unverified; ${whose}'s IT3(s), saved for them in the Sync sheet, is verified. Everything above counts ${whose} only, never you.`}
        </p>
      </section>

      {/* 4. Earlier tax years: the lifetime total */}
      <section className="space-y-2">
        <h3 className={sectionHeader}>Earlier tax years · lifetime</h3>
        <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
          {yearsShown.length === 0 && (
            <li className="py-3 text-[13px] text-[#8E8E93]">
              Nothing from earlier years yet. Each year you leave out is missing from your {randFigure(lifetimeLimit)} lifetime total.
            </li>
          )}
          {yearsShown.map((year) => {
            const inYear = earlierRows.filter((r) => r.taxYear === year);
            return (
              <React.Fragment key={year}>
                <li className="pt-3 pb-1 flex items-center justify-between text-[12px] font-semibold text-[#8E8E93] uppercase tracking-wide">
                  <span>{year}</span>
                  <span className="tabular-nums">{zar(inYear.reduce((s, r) => s + r.contributions, 0))}</span>
                </li>
                {inYear.map(ledgerRow)}
              </React.Fragment>
            );
          })}
          <li className="py-3 space-y-2">
            <span className="block text-[13px] font-semibold text-black">Add an earlier year</span>
            <div className="grid grid-cols-2 gap-2">
              <select value={earlierYear} onChange={(e) => setEarlierYear(e.target.value)} aria-label="Tax year" className={selectClass}>
                {earlierYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <ProviderSelect value={earlierProvider} onChange={setEarlierProvider} label="Provider for the earlier year" />
            </div>
            <MoneyInput label="Contributed that year" value={earlierAmount} onChange={setEarlierAmount} privacyMode={privacyMode} />
            <MoneyInput label="Withdrawn that year" value={earlierWithdrawn} onChange={setEarlierWithdrawn} privacyMode={privacyMode} />
            <p className="text-[11px] text-[#8E8E93]">First line: contributed. Second: withdrawn (it never gives room back).</p>
            <button
              type="button"
              onClick={addEarlier}
              className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add {earlierYear}
            </button>
          </li>
        </ul>
        {lifetime.withdrawals > 0 && (
          <p className="px-4 text-[11px] text-[#C93400]">
            {zar(lifetime.withdrawals)} withdrawn so far: withdrawals never give back lifetime room.
          </p>
        )}
      </section>

      {/* 5. Debit orders: when the year's limit is reached */}
      <section className="space-y-2">
        <h3 className={sectionHeader}>Debit orders</h3>
        <ul className="ios-card divide-y divide-[#C6C6C8]/40 px-4">
          {personOrders.map((o) => (
            <li key={o.id} className="py-3 flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-black">{providerName(o.provider)}</span>
                <span className="block text-[12px] text-[#8E8E93] tabular-nums">
                  {zar(o.monthlyAmount)} a month, on day {o.dayOfMonth}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={o.active}
                  aria-label={`${providerName(o.provider)} debit order ${o.active ? 'on' : 'paused'}`}
                  onClick={() => onDebitOrdersChange(debitOrders.map((x) => (x.id === o.id ? { ...x, active: !x.active } : x)))}
                  className={`relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full transition-colors cursor-pointer ${o.active ? 'bg-[#34C759]' : 'bg-[#E9E9EB]'}`}
                >
                  <span className={`inline-block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform ${o.active ? 'translate-x-[22px]' : 'translate-x-[2px]'}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onDebitOrdersChange(debitOrders.filter((x) => x.id !== o.id))}
                  aria-label={`Remove ${providerName(o.provider)} debit order`}
                  className="w-8 h-8 rounded-full bg-[#767680]/12 text-[#D70015] flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </span>
            </li>
          ))}
          <li className="py-3 space-y-2">
            <span className="block text-[13px] font-semibold text-black">Add a debit order</span>
            <ProviderSelect value={orderProvider} onChange={setOrderProvider} label="Debit order provider" />
            <div className="grid grid-cols-[1fr_96px] gap-2">
              <MoneyInput label="Monthly debit order" value={orderAmount} onChange={setOrderAmount} privacyMode={privacyMode} />
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                aria-label="Day of the month"
                value={orderDay}
                onChange={(e) => setOrderDay(Number(e.target.value) || 1)}
                className="bg-[#767680]/10 rounded-xl px-3 py-2.5 text-[15px] font-semibold tabular-nums text-black outline-none"
              />
            </div>
            <p className="text-[11px] text-[#8E8E93]">Amount a month, and the day it goes off.</p>
            <button
              type="button"
              onClick={addOrder}
              className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add debit order
            </button>
          </li>
        </ul>
        {activeOrders.length > 0 && (
          <p
            className={`mx-4 text-[13px] leading-snug rounded-xl px-3 py-2.5 ${
              projection.overAtYearEnd > 0 ? 'text-[#D70015] bg-[#FF3B30]/10' : 'text-black bg-[#007AFF]/[0.06]'
            }`}
          >
            {projection.overAtYearEnd > 0
              ? `At these debit orders your total reaches ${randFigure(annualLimit)} on ${formatStatementDate(projection.reachesLimitOn!)}. By ${formatStatementDate(projection.yearEnd)} it would be ${zar(projection.totalAtYearEnd)}: ${zar(projection.overAtYearEnd)} over, about ${zar(projection.overAtYearEnd * TFSA_EXCESS_PENALTY_RATE)} at ${Math.round(TFSA_EXCESS_PENALTY_RATE * 100)}%.`
              : `They add ${zar(projection.addedByYearEnd)} by ${formatStatementDate(projection.yearEnd)}: ${zar(projection.totalAtYearEnd)} in total, ${zar(Math.max(0, annualLimit - projection.totalAtYearEnd))} of this year's room left.`}
          </p>
        )}
        <p className="px-4 text-[11px] text-[#8E8E93]">Projected from tomorrow. Payments already made count once your statement or figures above include them.</p>
      </section>

      {/* 6. Reminders */}
      <section className="ios-card p-4 space-y-2">
        <button
          type="button"
          onClick={downloadCalendar}
          className="w-full py-2.5 rounded-full bg-[#007AFF] text-white text-[14px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
        >
          <CalendarPlus className="w-4 h-4" /> Add TFSA dates to my calendar
        </button>
        <p className="text-[11px] text-[#8E8E93] leading-snug text-center">
          The last day of the tax year, 1 March (a new year's room)
          {projection.reachesLimitOn ? ', and the day your debit orders reach the limit' : ''}. Works with iPhone, Android and desktop
          calendars.
        </p>
      </section>

      <p className="px-4 text-[11px] text-[#8E8E93] leading-snug">
        SARS adds every tax-free account you hold (bank, unit trust or ETF) against one {randFigure(annualLimit)} a year and{' '}
        {randFigure(lifetimeLimit)} for life, and taxes anything over at {Math.round(TFSA_EXCESS_PENALTY_RATE * 100)}%. Facts from your
        documents and figures, not financial advice.
      </p>
    </div>
  );
};
