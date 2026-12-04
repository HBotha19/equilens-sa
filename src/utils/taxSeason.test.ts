import test from 'node:test';
import assert from 'node:assert/strict';
import { scrubPii } from './pdfParser';
import { parseTaxCertificate, sourceCodeSummary, TaxCertificate } from './taxCertificateParser';
import { SYGNIA_2025_26_IT3S, TFSA_2025_26_REAL, ZAR_2025_26_REAL } from './sampleCertificates';
import { buildTfsaLedger } from './tfsaGuard';
import { TaxExtraEntry, applyExtraEntries, certificateChecklist, compareWithSars, interestExemptionStatus } from './taxSeason';
import { isSarsPrefill, isTaxExtraList } from './persistence';
import { INTEREST_EXEMPTION_65_PLUS, INTEREST_EXEMPTION_UNDER_65 } from './sarsTaxConfig';

const read = (text: string): TaxCertificate => parseTaxCertificate(scrubPii(text).text)!;
const extra = (institution: string, kind: TaxExtraEntry['kind'], amount: number, taxYear = '2025/26'): TaxExtraEntry => ({
  id: `${institution}-${kind}`,
  taxYear,
  institution,
  kind,
  amount,
  updatedAt: '2026-12-02',
});

test('Typed figures from other banks and brokers join the year: interest across every bank, gains across every broker', () => {
  const zar = read(ZAR_2025_26_REAL); // 4201 R18.48, no capital result
  const base = sourceCodeSummary([zar], '2025/26');
  assert.equal(base.localInterest4201, 18.48);
  const withBank = applyExtraEntries(base, [
    extra('FNB', 'interestLocal', 21_000),
    extra('Capitec', 'interestLocal', 5_000),
    extra('Revolut', 'interestForeign', 700),
    extra('Other broker', 'capital', 62_000),
    extra('FNB', 'interestLocal', 99_999, '2024/25'), // another year: ignored
  ]);
  assert.equal(withBank.localInterest4201, 26_018.48);
  assert.equal(withBank.foreignInterest4218, 700);
  // R62 000 against 2025/26's R40 000 exclusion
  assert.deepEqual([withBank.netCapitalGain, withBank.taxableCapitalGain, withBank.assessedLossCarriedForward], [62_000, 22_000, 0]);
  assert.deepEqual(withBank.extra.institutions.sort(), ['Capitec', 'FNB', 'Other broker', 'Revolut']);
  // The certificates alone are untouched
  assert.equal(base.netCapitalGain, 0);
  // A typed loss beyond the exclusion carries forward
  const loss = applyExtraEntries(base, [extra('Broker', 'capital', -55_000)]);
  assert.deepEqual([loss.netCapitalGain, loss.assessedLossCarriedForward], [-55_000, 15_000]);
});

test('Interest exemption: R23 800 under 65, R34 500 from 65, only the part above it is taxable', () => {
  const young = interestExemptionStatus(26_018.48, false);
  assert.deepEqual([young.exemption, young.taxable, young.roomLeft, Math.round(young.percentUsed)], [INTEREST_EXEMPTION_UNDER_65, 2_218.48, 0, 100]);
  const older = interestExemptionStatus(26_018.48, true);
  assert.deepEqual([older.exemption, older.taxable, older.roomLeft], [INTEREST_EXEMPTION_65_PLUS, 0, 8_481.52]);
  assert.deepEqual([interestExemptionStatus(0, false).taxable, interestExemptionStatus(-5, false).interest], [0, 0]);
});

test('Missing-certificate checklist: what is on file, what is not, and what is only typed', () => {
  const zar = read(ZAR_2025_26_REAL);
  const ee = read(TFSA_2025_26_REAL);
  const sygnia = read(SYGNIA_2025_26_IT3S);
  const certificates = [zar, ee];
  const tfsaRows = buildTfsaLedger({
    certificates,
    current: null,
    manual: [{ id: 'm', provider: 'sygnia', taxYear: '2025/26', contributions: 10_000, withdrawals: 0, updatedAt: '2026-12-02' }],
  });
  const items = certificateChecklist({
    taxYear: '2025/26',
    certificates,
    accounts: ['TFSA', 'ZAR', 'USD'],
    tfsaRows,
    extra: [extra('FNB', 'interestLocal', 1_000)],
  });
  const byId = Object.fromEntries(items.map((i) => [i.id, i.status]));
  assert.deepEqual(byId, { 'cert-ZAR': 'have', 'cert-USD': 'missing', 'tfsa-easyequities': 'have', 'tfsa-sygnia': 'missing', 'typed-fnb': 'typed' });
  assert.ok(items.find((i) => i.id === 'tfsa-sygnia')!.detail.includes('typed by you'));
  // Uploading Sygnia's IT3(s) clears it
  const after = certificateChecklist({
    taxYear: '2025/26',
    certificates: [...certificates, sygnia],
    accounts: ['TFSA', 'ZAR'],
    tfsaRows: buildTfsaLedger({ certificates: [...certificates, sygnia], current: null, manual: [] }),
    extra: [],
  });
  assert.deepEqual(after.map((i) => i.status), ['have', 'have', 'have']);
  // A synced TFSA with no certificate or figure for the year is missing
  assert.equal(certificateChecklist({ taxYear: '2024/25', certificates, accounts: ['TFSA'], tfsaRows, extra: [] })[0].status, 'missing');
});

test("Side by side with SARS's pre-filled return: match within R1, differences with the direction, blanks left blank", () => {
  const summary = applyExtraEntries(sourceCodeSummary([read(ZAR_2025_26_REAL), read(TFSA_2025_26_REAL)], '2025/26'), [extra('FNB', 'interestLocal', 1_000)]);
  const rows = compareWithSars(summary, { '4201': 1_018.48, '4218': 5, '4219': 30_000 });
  const by = Object.fromEntries(rows.map((r) => [r.code, r]));
  assert.deepEqual([by['4201'].status, by['4201'].diff], ['match', 0]);
  assert.deepEqual([by['4218'].status, by['4218'].diff], ['differs', -5]);
  assert.deepEqual([by['4219'].ours, by['4219'].status, by['4219'].diff], [36_000, 'differs', 6_000]);
  assert.equal(by['4238'].status, 'notEntered');
  // No TFSA certificate: nothing of ours to compare
  const noTfsa = compareWithSars(sourceCodeSummary([read(ZAR_2025_26_REAL)], '2025/26'), { '4219': 1 });
  assert.equal(noTfsa.find((r) => r.code === '4219')!.status, 'noOurs');
});

test('Saved tax figures are validated before use', () => {
  assert.ok(isTaxExtraList([extra('FNB', 'interestLocal', 100), extra('Broker', 'capital', -50)]));
  assert.ok(!isTaxExtraList([extra('FNB', 'interestLocal', -1)]));
  assert.ok(!isTaxExtraList([{ ...extra('FNB', 'capital', 1), institution: '  ' }]));
  assert.ok(isSarsPrefill({ '2025/26': { '4201': 10, capital: -5 } }));
  assert.ok(!isSarsPrefill({ '2025/26': { '9999': 1 } }) && !isSarsPrefill({ later: {} }));
});
