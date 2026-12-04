import React, { useState } from 'react';
import { ArrowRight, FileCheck2 } from 'lucide-react';
import { TaxCertificate, certificateCodes } from '../utils/taxCertificateParser';
import { TFSA_PROVIDERS } from '../utils/providers';
import { SELF_PERSON, TfsaPerson } from '../utils/tfsaGuard';
import { USD_EXCHANGE_RATE, formatUsdMinus as formatUsd, formatZarMinus as formatZar } from '../utils/portfolioMath';

interface CertificatePreviewCardProps {
  certificate: TaxCertificate;
  scrubbedText: string; // what the reader saw, personal details already removed
  privacyMode: boolean;
  isGuest: boolean;
  people?: TfsaPerson[]; // family members a TFSA certificate can be saved for
  onSave: (provider?: string, personId?: string) => void; // a TFSA certificate saves under the provider shown (or the one picked), for the user or a family member
}

const TYPE_LABEL = { IT3B: 'IT3(b)', IT3C: 'IT3(c)', IT3S: 'IT3(s)' } as const;

/**
 * What the Sync sheet shows for a SARS tax certificate: no holdings, just its SARS lines, ready for
 * the Tax Vault. The core lines always show (R0,00 too); the rest only when they have an amount.
 * Non-zero lines stand out, and the scrubbed text is one tap away for checking an odd result.
 */
export const CertificatePreviewCard: React.FC<CertificatePreviewCardProps> = ({ certificate: c, scrubbedText, privacyMode, isGuest, people = [], onSave }) => {
  const [provider, setProvider] = useState(c.provider ?? 'easyequities');
  const [owner, setOwner] = useState(SELF_PERSON);
  const ownerName = owner === SELF_PERSON ? null : people.find((p) => p.id === owner)?.name ?? null;
  const usd = c.currency === 'USD';
  const money = (amount: number) => (usd ? formatUsd(amount, privacyMode) : formatZar(amount, privacyMode));
  const codes = certificateCodes(c);
  const hasIncomeCert = !c.it3s && (c.certTypes.includes('IT3B') || c.certTypes.includes('IT3C'));
  // [label, amount, always shown, text instead of the amount]
  const lines: [string, number, boolean, string?][] = [];
  if (hasIncomeCert) {
    if (c.currency === 'USD') lines.push(['Interest (foreign, 4218)', codes.foreignInterest, true]);
    else {
      lines.push(['Local interest (4201)', codes.localInterest, true]);
      lines.push(['Foreign interest (4218)', codes.foreignInterest, false]);
    }
    lines.push(['REIT taxable dividends (4238)', codes.reitDividends, false]);
    lines.push(['Local dividends (Note 1)', codes.localDividends, false]);
    lines.push(['Foreign dividends (Note 1)', codes.foreignDividends, false]);
    lines.push(['Other income (4214)', codes.otherIncome, false]);
    lines.push([
      codes.capitalLoss > 0 ? 'Capital loss (4251)' : 'Capital gain / loss (4250 / 4251)',
      c.it3c?.profitLoss ?? 0,
      true,
    ]);
    lines.push(['Portfolio expenses', codes.portfolioExpenses, true]);
  }
  if (c.it3s) {
    const s = c.it3s;
    const transfersIn = s.transfersIn ?? 0;
    const transfersOut = s.transfersOut ?? 0;
    const profitLoss = s.capitalGainsLosses ?? 0;
    lines.push(['TFSA contributions (4219)', s.contributions, true]);
    lines.push(['TFSA withdrawals (4248)', s.withdrawals, true]);
    lines.push(['Transfers in / out (4246 / 4247)', transfersIn + transfersOut, false, `${money(transfersIn)} / ${money(transfersOut)}`]);
    lines.push(['Tax-free interest (4241)', s.interest, true]);
    lines.push(['Tax-free dividends (4242)', s.dividends, false]);
    lines.push([profitLoss < 0 ? 'Tax-free capital loss (4244)' : 'Tax-free capital gain / loss (4243 / 4244)', profitLoss, true]);
    lines.push(['Portfolio expenses', c.portfolioExpenses ?? 0, true]);
    lines.push(['Closing market value', s.closingMarketValue, true]);
  }
  const shown = lines.filter(([, amount, always]) => always || Math.abs(amount) > 0.004);

  return (
    <div className="space-y-3" role="status">
      <div className="bg-[#34C759]/10 rounded-2xl p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <FileCheck2 className="w-5 h-5 text-[#248A3D] shrink-0" />
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-black">SARS Tax Certificate Detected</p>
            <p className="text-[12px] text-[#248A3D] font-semibold">
              {c.certTypes.map((t) => TYPE_LABEL[t]).join(' · ')} · {c.bucket} account · {c.taxYear} tax year
            </p>
            <p className="text-[11px] text-[#8E8E93] mt-0.5">
              Read on your device; your name, ID, tax and account numbers were removed first. Certificates go to the SARS Tax Vault,
              not your holdings.
            </p>
          </div>
        </div>
        {c.bucket === 'TFSA' && (
          <label className="flex items-center justify-between gap-3 bg-white rounded-xl px-3 py-2 text-[12px]">
            <span className="text-black font-semibold">Issued by</span>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              aria-label="TFSA provider on this certificate"
              className="bg-[#767680]/10 rounded-lg px-2 py-1 text-[12px] font-semibold text-black outline-none"
            >
              {TFSA_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {c.bucket === 'TFSA' && (
          <label className="flex items-center justify-between gap-3 bg-white rounded-xl px-3 py-2 text-[12px]">
            <span className="text-black font-semibold">Whose certificate</span>
            <select
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              aria-label="Whose TFSA certificate this is"
              className="bg-[#767680]/10 rounded-lg px-2 py-1 text-[12px] font-semibold text-black outline-none"
            >
              <option value={SELF_PERSON}>Mine</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {c.bucket === 'TFSA' && (
          <p className="text-[11px] text-[#8E8E93] leading-snug">
            {ownerName
              ? `Counts for ${ownerName}'s own limits only, never yours.`
              : people.length === 0
                ? "Counts towards your limits. For someone else's certificate, add them in the TFSA tab first."
                : 'Counts towards your own limits.'}
          </p>
        )}
        {c.bucket === 'TFSA' && provider === 'other' && (
          <p className="text-[11px] text-[#C93400]">We couldn't tell who issued this certificate. Pick the provider so it is counted under the right one.</p>
        )}
        {shown.length > 0 ? (
          <ul className="bg-white rounded-xl divide-y divide-[#C6C6C8]/40 px-3">
            {shown.map(([label, amount, , text]) => {
              const nonZero = Math.abs(amount) > 0.004;
              return (
                <li key={label} className="py-2 flex items-center justify-between gap-3 text-[12px]">
                  <span className={nonZero ? 'text-black font-semibold' : 'text-[#8E8E93]'}>{label}</span>
                  <span className={`text-right tabular-nums ${nonZero ? 'font-bold text-black' : 'text-[#8E8E93]'}`}>
                    {text ?? money(amount)}
                    {usd && nonZero && !text && (
                      <span className="block text-[10px] font-normal text-[#8E8E93]">≈ {formatZar(amount * USD_EXCHANGE_RATE, privacyMode)}</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[12px] text-black">No amounts on this certificate: every line is blank or R0.</p>
        )}
        {usd && (
          <p className="text-[11px] text-[#8E8E93]">
            Dollars as printed; the Rand figure uses R{USD_EXCHANGE_RATE.toFixed(2)}/$, the rate the Tax Vault adds them to your source codes at.
          </p>
        )}
        <details className="text-[11px] text-[#8E8E93]">
          <summary className="cursor-pointer select-none">View scrubbed text</summary>
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words bg-white rounded-xl p-3 text-[10px] leading-snug text-black">
            {privacyMode ? 'Hidden while Privacy Mode is on.' : scrubbedText}
          </pre>
        </details>
      </div>
      <button
        type="button"
        onClick={() => onSave(c.bucket === 'TFSA' ? provider : undefined, c.bucket === 'TFSA' ? owner : undefined)}
        className="w-full py-2.5 bg-[#007AFF] text-white font-semibold rounded-xl text-[13px] flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
      >
        <span>{ownerName ? `Save for ${ownerName}` : 'Save to SARS Tax Vault'}</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </button>
      {isGuest && <p className="text-[11px] text-[#8E8E93] text-center">Sample demo: saved until you reload.</p>}
    </div>
  );
};
