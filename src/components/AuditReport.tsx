import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { AuditReport as Report, formatStatementDate, formatWholeZar, formatZarMinus as formatZar } from '../utils/portfolioMath';
import { SourceCodeSummary, TFSA_ESTIMATE_NOTE, TfsaLifetimeEstimate } from '../utils/taxCertificateParser';
import { CGT_ANNUAL_EXCLUSION, CURRENT_TAX_YEAR, TFSA_ANNUAL_LIMIT, TFSA_LIFETIME_LIMIT, randFigure } from '../utils/sarsTaxConfig';

interface AuditReportProps {
  report: Report;
  taxPack?: SourceCodeSummary | null; // page 2: a tax year's ITR12 source codes from the Tax Vault
  tfsaLifetime?: TfsaLifetimeEstimate | null; // uploaded IT3(s) plus this tax year until its own IT3(s) exists
  clientName: string | null; // the account's first name; null in the demo
  advisorLine: string | null; // "Prepared by Firm · Advisor (FSP 12345)" in Advisor Mode
  privacyMode: boolean;
  onClose: () => void;
}

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="audit-avoid-break space-y-2">
    <h2 className="text-[13px] font-bold uppercase tracking-wide text-[#0040DD] border-b border-[#C6C6C8] pb-1">{title}</h2>
    {children}
  </section>
);

const th = 'text-left font-semibold text-[#8E8E93] py-1 pr-2';
const td = 'py-1 pr-2 tabular-nums align-top';

/**
 * The printable audit: valuation and statement dates, look-through geography and top 10 companies,
 * multi-wallet overlap, fees, and SARS 28 February readiness. "Print / Save PDF" uses the browser's
 * own print sheet (Save as PDF on a phone). Facts and estimates only, never advice.
 */
export const AuditReport: React.FC<AuditReportProps> = ({
  report,
  taxPack = null,
  tfsaLifetime = null,
  clientName,
  advisorLine,
  privacyMode,
  onClose,
}) => {
  const zar = (amount: number) => formatWholeZar(amount, privacyMode);
  const cents = (amount: number) => formatZar(amount, privacyMode); // source codes keep their cents
  const r = report;
  // Lifetime TFSA: verified IT3(s) for closed years, plus this tax year's estimate until its IT3(s) exists
  const tfsaLifetimeLines = (verifiedLabel: boolean) =>
    tfsaLifetime && (tfsaLifetime.verified > 0 || tfsaLifetime.currentYearEstimate > 0 || tfsaLifetime.earlierTyped > 0) ? (
      <>
        {verifiedLabel && tfsaLifetime.verified > 0 && (
          <li>
            Verified lifetime contributions (IT3(s)): {cents(tfsaLifetime.verified)} ({tfsaLifetime.verifiedYears.join(', ')}).
          </li>
        )}
        {tfsaLifetime.currentYearEstimate > 0 && (
          <li>
            Current tax year ({CURRENT_TAX_YEAR} est.): +{cents(tfsaLifetime.currentYearEstimate)} (every provider: synced statements and
            typed figures).
          </li>
        )}
        {tfsaLifetime.earlierTyped > 0 && <li>Earlier years typed by you: +{cents(tfsaLifetime.earlierTyped)} (no IT3(s) uploaded for them).</li>}
        {(tfsaLifetime.currentYearEstimate > 0 || tfsaLifetime.earlierTyped > 0) && (
          <>
            <li>
              Estimated lifetime to date: {cents(tfsaLifetime.estimated)} of {randFigure(TFSA_LIFETIME_LIMIT)} · est. room left{' '}
              {cents(tfsaLifetime.roomLeft)}.
            </li>
          </>
        )}
        <li className="text-[#8E8E93]">{TFSA_ESTIMATE_NOTE}</li>
      </>
    ) : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="audit-report-overlay fixed inset-0 z-[70] overflow-y-auto bg-[#F2F2F7] text-black" role="dialog" aria-modal="true" aria-label="Portfolio audit report">
      <div className="no-print sticky top-0 z-10 bg-[#F2F2F7]/90 backdrop-blur-xl border-b border-black/[0.06] pt-[env(safe-area-inset-top)]">
        <div className="max-w-3xl mx-auto px-3 flex items-center justify-between gap-2">
          <button type="button" onClick={onClose} className="h-11 px-2 flex items-center gap-1 text-[17px] text-[#007AFF] cursor-pointer">
            <X className="w-4 h-4" /> Close
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="my-1.5 px-4 py-2 rounded-full bg-[#007AFF] text-white text-[14px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" /> Print / Save PDF
          </button>
        </div>
      </div>

      <article className="audit-report-page max-w-3xl mx-auto bg-white my-4 sm:my-6 rounded-[20px] shadow-[0_4px_24px_rgba(0,0,0,0.06)] p-5 sm:p-8 space-y-6 text-[12px] leading-snug">
        <header className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <h1 className="text-[20px] font-bold tracking-tight">Portfolio Audit Report</h1>
            <span className="text-[11px] text-[#8E8E93]">Generated {formatStatementDate(r.generatedOn)}</span>
          </div>
          {advisorLine && <p className="text-[13px] font-semibold">{advisorLine}</p>}
          <p className="text-[#8E8E93]">
            {clientName ? `Client: ${clientName} · ` : 'Sample demo portfolio · '}EasyEquities accounts, ETFs unpacked into the companies they hold.
          </p>
          {privacyMode && (
            <p className="no-print text-[11px] text-[#C93400] bg-[#FF9500]/10 rounded-lg px-2.5 py-1.5">
              Privacy Mode is on, so Rand amounts are hidden. Turn it off to include them.
            </p>
          )}
        </header>

        <Section title="1. Portfolio valuation and statement dates">
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Account</th>
                <th className={th}>Holdings</th>
                <th className={`${th} text-right`}>Value</th>
                <th className={`${th} text-right`}>Cash</th>
                <th className={th}>Statement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C6C6C8]/40">
              {r.accounts.map((a) => (
                <tr key={a.bucket}>
                  <td className={`${td} font-semibold`}>{a.bucket}</td>
                  <td className={td}>{a.holdingsCount}</td>
                  <td className={`${td} text-right`}>{zar(a.valueZar)}</td>
                  <td className={`${td} text-right`}>{zar(a.cashZar)}</td>
                  <td className={td}>
                    {a.statementDate ? formatStatementDate(a.statementDate) : a.holdingsCount > 0 ? 'Sample data' : 'Not synced'}
                    {a.stale && '*'}
                  </td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className={td}>Total</td>
                <td className={td}>{r.accounts.reduce((s, a) => s + a.holdingsCount, 0)}</td>
                <td className={`${td} text-right`}>{zar(r.holdingsTotalZar)}</td>
                <td className={`${td} text-right`}>{zar(r.cashTotalZar)}</td>
                <td className={td}>{zar(r.totalZar)} with cash</td>
              </tr>
            </tbody>
          </table>
          {r.accounts.some((a) => a.stale) && (
            <p className="text-[#8E8E93]">* A newer monthly statement may be available for this account.</p>
          )}
        </Section>

        <Section title="2. True look-through geography and top 10 companies">
          <p>
            <strong className="text-[#0040DD]">{r.geography.offshorePct}% offshore</strong> ({zar(r.geography.offshoreZar)}) ·{' '}
            <strong className="text-[#248A3D]">{r.geography.saPct}% South Africa</strong> ({zar(r.geography.saZar)}), from what each
            instrument holds, not where it is listed.
          </p>
          <div className="audit-print-color h-2.5 rounded-full overflow-hidden flex bg-[#34C759]" aria-hidden="true">
            <div className="bg-[#007AFF]" style={{ width: `${r.geography.offshorePct}%` }} />
          </div>
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>#</th>
                <th className={th}>Company</th>
                <th className={`${th} text-right`}>Weight</th>
                <th className={`${th} text-right`}>Value</th>
                <th className={th}>Accounts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C6C6C8]/40">
              {r.topCompanies.map((c) => (
                <tr key={c.ticker}>
                  <td className={td}>{c.rank}</td>
                  <td className={td}>
                    <strong>{c.ticker}</strong> <span className="text-[#8E8E93]">{c.name}</span>
                  </td>
                  <td className={`${td} text-right`}>{c.percent}%</td>
                  <td className={`${td} text-right`}>{zar(c.valueZar)}</td>
                  <td className={td}>{c.accounts.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title="3. Multi-wallet overlap">
          {r.overlaps.length === 0 ? (
            <p className="text-[#8E8E93]">No company is reached through more than one holding.</p>
          ) : (
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Company</th>
                  <th className={th}>Held through</th>
                  <th className={th}>Accounts</th>
                  <th className={`${th} text-right`}>Weight</th>
                  <th className={`${th} text-right`}>Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#C6C6C8]/40">
                {r.overlaps.map((o) => (
                  <tr key={o.ticker}>
                    <td className={td}>
                      <strong>{o.ticker}</strong> <span className="text-[#8E8E93]">{o.name}</span>
                    </td>
                    <td className={td}>{o.through.join(', ')}</td>
                    <td className={td}>{o.accounts.join(', ')}</td>
                    <td className={`${td} text-right`}>{o.percent}%</td>
                    <td className={`${td} text-right`}>{zar(o.valueZar)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="4. Weighted TER and fee audit">
          <p>
            Weighted TER across the whole portfolio: <strong>{r.fees.portfolioTerPercent.toFixed(2)}%</strong> (direct shares at 0%).
            ETFs only: <strong>{r.fees.etfTerPercent.toFixed(2)}%</strong>, against a 0.20% broad JSE feeder benchmark.
          </p>
          {r.fees.lines.length > 0 && (
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>ETF</th>
                  <th className={`${th} text-right`}>TER</th>
                  <th className={`${th} text-right`}>Value</th>
                  <th className={`${th} text-right`}>Above benchmark / yr</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#C6C6C8]/40">
                {r.fees.lines.map((l) => (
                  <tr key={l.ticker}>
                    <td className={td}>
                      <strong>{l.ticker}</strong>
                      {l.sectorEtf && <span className="text-[#8E8E93]"> (sector ETF: no cheaper JSE equivalent)</span>}
                    </td>
                    <td className={`${td} text-right`}>{l.terPercent.toFixed(2)}%</td>
                    <td className={`${td} text-right`}>{zar(l.valueZar)}</td>
                    <td className={`${td} text-right`}>{zar(l.dragZar)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <ul className="space-y-0.5">
            <li>ETF fee drag above the benchmark: {zar(r.fees.etfFeeDragZar)}/yr</li>
            {r.fees.usdCustodyZar > 0 && <li>USD account custody: about {zar(r.fees.usdCustodyZar)}/yr</li>}
            <li>20% SARS dividends tax in the ZAR account: about {zar(r.fees.dividendTaxZar)}/yr</li>
            <li>
              <strong>Estimated annual leakage: {zar(r.fees.totalLeakageZar)}/yr</strong>. Illustrative CGT on turnover (about{' '}
              {zar(r.fees.illustrativeCgtZar)}/yr) is not included: it only applies to gains realised above the {randFigure(CGT_ANNUAL_EXCLUSION)} exclusion.
            </li>
          </ul>
        </Section>

        <Section title="5. SARS 28 February readiness">
          <p>
            The tax year ends on <strong>{formatStatementDate(r.sars.taxYearEnd)}</strong> ({r.sars.daysLeft} days left).
          </p>
          <ul className="space-y-0.5">
            <li>
              TFSA contributed this tax year: {zar(r.sars.tfsaThisTaxYearZar)} of {randFigure(TFSA_ANNUAL_LIMIT)} · room left {zar(r.sars.tfsaRoomZar)}.
              Contributions over the limit are taxed at 40%.
            </li>
            {tfsaLifetimeLines(true)}
            <li>
              Marginal rate {r.sars.bracketLabel}: effective CGT {Number((r.sars.effectiveCgtRate * 100).toFixed(1))}% (40% of a gain is
              taxed at the marginal rate).
            </li>
            <li>
              {r.sars.realisedGainsZar < 0 ? 'Net realised loss this tax year' : 'Realised gains this tax year'}: {zar(r.sars.realisedGainsZar)} ·
              tax-free gain room left: {zar(r.sars.exclusionRoomZar)}.
            </li>
            <li>
              Unrealised gains in taxable accounts: {zar(r.sars.unrealisedGainsZar)} · harvestable losses:{' '}
              {zar(r.sars.harvestableLossesZar)} · estimated CGT shield after trading costs: {zar(r.sars.cgtShieldZar)}.
            </li>
          </ul>
        </Section>

        {taxPack && (
          <section className="audit-page-break space-y-4 pt-2">
            <header className="space-y-1 border-t-2 border-[#0040DD] pt-4">
              <h1 className="text-[18px] font-bold tracking-tight">SARS Tax Pack · {taxPack.taxYear}</h1>
              {advisorLine && <p className="text-[12px] font-semibold">{advisorLine}</p>}
              <p className="text-[#8E8E93]">
                Page 2: consolidated ITR12 source codes from the EasyEquities IT3 certificates in the SARS Tax Vault, ZAR and USD
                accounts together{taxPack.hasUsd ? ` (dollars at R${taxPack.usdRate.toFixed(2)}/$)` : ''}.
              </p>
            </header>

            <Section title="ITR12 source-code summary">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={th}>Code</th>
                    <th className={th}>Item</th>
                    <th className={`${th} text-right`}>Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#C6C6C8]/40">
                  {(
                    [
                      ['4201', 'Local interest', taxPack.localInterest4201],
                      ['4218', 'Foreign interest (no exemption)', taxPack.foreignInterest4218],
                      ['4238', 'REIT taxable distributions', taxPack.reit4238.gross],
                      ['4214', 'Other portfolio income', taxPack.otherIncome4214],
                      ['—', 'Portfolio expenses', taxPack.portfolioExpenses],
                      [
                        taxPack.localCapital.profitLoss < 0 ? '4251' : '4250',
                        `Local capital ${taxPack.localCapital.profitLoss < 0 ? 'loss' : 'gain'} (proceeds ${cents(taxPack.localCapital.proceeds)}, base cost ${cents(taxPack.localCapital.baseCost)})`,
                        taxPack.localCapital.profitLoss,
                      ],
                      ...(taxPack.foreignCapital.profitLoss !== 0 || taxPack.foreignCapital.proceeds !== 0
                        ? [['IT3(c)', 'Foreign capital gain or loss (USD account)', taxPack.foreignCapital.profitLoss] as const]
                        : []),
                    ] as const
                  ).map(([code, item, amount]) => (
                    <tr key={`${code}-${item}`}>
                      <td className={`${td} font-semibold`}>{code}</td>
                      <td className={td}>{item}</td>
                      <td className={`${td} text-right`}>{cents(amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[#8E8E93]">
                Net capital result {cents(taxPack.netCapitalGain)} against {taxPack.taxYear}'s {zar(taxPack.exclusion)} annual exclusion
                {taxPack.taxableCapitalGain > 0 ? `: ${cents(taxPack.taxableCapitalGain)} above it.` : '.'}
                {taxPack.assessedLossCarriedForward > 0 &&
                  ` Assessed capital loss carried forward: ${cents(taxPack.assessedLossCarriedForward)} (verify on your SARS ITA34).`}
              </p>
            </Section>

            <Section title="Dividends (Note 1) for reconciliation">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={th} />
                    <th className={`${th} text-right`}>Gross</th>
                    <th className={`${th} text-right`}>Tax withheld</th>
                    <th className={`${th} text-right`}>Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#C6C6C8]/40">
                  {(
                    [
                      ['Local dividends', taxPack.localDividends],
                      ['Foreign dividends', taxPack.foreignDividends],
                      ['REIT distributions', taxPack.reit4238],
                    ] as const
                  ).map(([label, t]) => (
                    <tr key={label}>
                      <td className={`${td} font-semibold`}>{label}</td>
                      <td className={`${td} text-right`}>{cents(t.gross)}</td>
                      <td className={`${td} text-right`}>{cents(t.withholding)}</td>
                      <td className={`${td} text-right`}>{cents(t.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>

            <Section title="TFSA IT3(s) reconciliation">
              {taxPack.tfsa.certificate ? (
                <ul className="space-y-0.5">
                  <li>
                    Contributions in {taxPack.taxYear}: {cents(taxPack.tfsa.certificate.contributions)} of that year's{' '}
                    {randFigure(taxPack.tfsa.annualLimit)} limit
                    {taxPack.tfsa.excessContribution > 0 &&
                      ` · ${cents(taxPack.tfsa.excessContribution)} over, taxed at 40% (about ${cents(taxPack.tfsa.excessPenalty)})`}
                    .
                  </li>
                  <li>
                    Verified lifetime contributions (IT3(s)): {cents(taxPack.tfsa.lifetimeVerified)} of {randFigure(TFSA_LIFETIME_LIMIT)} (from{' '}
                    {taxPack.tfsa.yearsVerified.join(', ')}) · room left {cents(taxPack.tfsa.lifetimeRoom)}.
                  </li>
                  {tfsaLifetime && Math.abs(taxPack.tfsa.lifetimeVerified - tfsaLifetime.verified) < 0.01 && tfsaLifetimeLines(false)}
                  {taxPack.tfsa.withdrawalsToDate > 0 && (
                    <li>Withdrawals to date: {cents(taxPack.tfsa.withdrawalsToDate)}; they do not restore lifetime room.</li>
                  )}
                  <li>
                    Tax-free income that year: interest {cents(taxPack.tfsa.certificate.interest)}, dividends{' '}
                    {cents(taxPack.tfsa.certificate.dividends)}, capital {cents(taxPack.tfsa.certificate.capitalGainsLosses)} · closing value{' '}
                    {cents(taxPack.tfsa.certificate.closingMarketValue)}.
                  </li>
                </ul>
              ) : (
                <p className="text-[#8E8E93]">No TFSA IT3(s) uploaded for {taxPack.taxYear}.</p>
              )}
            </Section>
          </section>
        )}

        <footer className="pt-3 border-t border-[#C6C6C8] text-[10.5px] text-[#8E8E93] space-y-1">
          <p className="font-semibold text-black">Analytics report — not financial advice.</p>
          <p>
            Figures come from synced EasyEquities statements and EquiLens look-through data, with estimated yields, fees and tax
            rates. They describe the portfolio; they do not recommend buying or selling any investment.
          </p>
          <p>equilens</p>
        </footer>
      </article>
    </div>,
    document.body
  );
};
