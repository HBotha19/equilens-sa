import test from 'node:test';
import assert from 'node:assert/strict';
import { scrubPii } from './pdfParser';
import { certificateYears, parseTaxCertificate, sourceCodeSummary, upsertCertificate, withProvider, TaxCertificate } from './taxCertificateParser';
import { withPerson } from './taxCertificateParser';
import { ABSA_AFRIKAANS_2025_26_IT3S, SYGNIA_2025_26_IT3S, TFSA_2025_26_REAL, TFSA_2026_27_IT3S } from './sampleCertificates';
import { detectProvider, providerName } from './providers';
import {
  TfsaManualEntry,
  buildTfsaLedger,
  checkTfsaDeposit,
  estimateFromLedger,
  projectDebitOrders,
  tfsaCalendarIcs,
  tfsaReminders,
  tfsaGuardSummary,
} from './tfsaGuard';

const read = (text: string): TaxCertificate => parseTaxCertificate(scrubPii(text).text)!;
const manual = (provider: string, taxYear: string, contributions: number, withdrawals = 0): TfsaManualEntry => ({
  id: `${provider}-${taxYear}`,
  provider,
  taxYear,
  contributions,
  withdrawals,
  updatedAt: '2026-11-28',
});

test('Who issued a certificate: the website in the footer first, Satrix fund names never make it Satrix', () => {
  assert.equal(detectProvider(scrubPii(TFSA_2025_26_REAL).text), 'easyequities'); // its schedule lists a Satrix fund
  assert.equal(detectProvider(scrubPii(SYGNIA_2025_26_IT3S).text), 'sygnia');
  assert.equal(detectProvider('Tax Free Investment Certificate - IT3(s)\nContributions 1 000.00'), null);
  assert.equal(providerName('10x'), '10X');
});

test("A second provider's IT3(s) gets its own record, and the year's limit is checked against both", () => {
  const ee = read(TFSA_2025_26_REAL);
  const sygnia = read(SYGNIA_2025_26_IT3S);
  assert.deepEqual([ee.id, ee.provider], ['2025/26:TFSA', 'easyequities']);
  assert.deepEqual([sygnia.id, sygnia.provider, sygnia.it3s!.contributions], ['2025/26:TFSA:sygnia', 'sygnia', 10_000]);
  // Saving both keeps both: different providers never overwrite each other
  const vault = upsertCertificate(upsertCertificate([], ee), sygnia);
  assert.equal(vault.length, 2);
  // SARS adds them: R46 000 against 2025/26's R36 000 limit is R10 000 over, R4 000 at 40%
  const summary = sourceCodeSummary(vault, '2025/26');
  assert.equal(summary.tfsa.certificate!.contributions, 46_000);
  assert.deepEqual([summary.tfsa.excessContribution, summary.tfsa.excessPenalty], [10_000, 4_000]);
  assert.deepEqual(summary.tfsa.providers.sort(), ['EasyEquities', 'Sygnia']);
  // The person can correct the provider before saving
  const corrected = withProvider(sygnia, '10x');
  assert.deepEqual([corrected.id, corrected.provider], ['2025/26:TFSA:10x', '10x']);
});

test("TFSA Guard ledger: each provider's own document wins, and no year is counted twice", () => {
  const ee2526 = read(TFSA_2025_26_REAL); // R36 000 verified
  const rows = buildTfsaLedger({
    certificates: [ee2526],
    current: { provider: 'easyequities', taxYear: '2026/27', contributions: 30_000, fromStatement: true, statementDate: '2026-09-30' },
    manual: [manual('capitec', '2026/27', 8_000), manual('easyequities', '2025/26', 50_000), manual('satrix', '2024/25', 20_000)],
  });
  // The typed EasyEquities 2025/26 figure loses to that year's IT3(s)
  assert.deepEqual(
    rows.map((r) => [r.provider, r.taxYear, r.contributions, r.source, r.verified]),
    [
      ['capitec', '2026/27', 8_000, 'typed', false],
      ['easyequities', '2026/27', 30_000, 'statement', true],
      ['easyequities', '2025/26', 36_000, 'it3s', true],
      ['satrix', '2024/25', 20_000, 'typed', false],
    ]
  );
  assert.equal(rows[1].sourceLabel, 'Statement 30 Sep 2026');

  const summary = tfsaGuardSummary(rows, '2026/27');
  assert.deepEqual(
    [summary.thisYear.total, summary.thisYear.room, summary.thisYear.verifiedTotal, summary.annualLimit],
    [38_000, 8_000, 30_000, 46_000]
  );
  assert.deepEqual([summary.lifetime.total, summary.lifetime.room, summary.unverifiedRows], [94_000, 406_000, 2]);
  assert.deepEqual(summary.providers.sort(), ['capitec', 'easyequities', 'satrix']);

  // The same figures for the Tax Vault, report and Simulator
  const estimate = estimateFromLedger(rows, '2026/27');
  assert.deepEqual(
    [estimate.verified, estimate.currentYearEstimate, estimate.earlierTyped, estimate.estimated, estimate.roomLeft, estimate.hasCurrentYearCertificate],
    [36_000, 38_000, 20_000, 94_000, 406_000, false]
  );

  // Once 2026/27's IT3(s) arrives it replaces the statement figure for EasyEquities only
  const ee2627 = read(TFSA_2026_27_IT3S); // R40 000
  const later = tfsaGuardSummary(
    buildTfsaLedger({
      certificates: [ee2526, ee2627],
      current: { provider: 'easyequities', taxYear: '2026/27', contributions: 30_000, fromStatement: true },
      manual: [manual('capitec', '2026/27', 8_000)],
    }),
    '2026/27'
  );
  assert.deepEqual([later.thisYear.total, later.thisYear.over], [48_000, 2_000]);
});

test('Deposit check across every provider: what fits, and 40% on anything over either limit', () => {
  const rows = buildTfsaLedger({ certificates: [], current: null, manual: [manual('easyequities', '2026/27', 30_000), manual('sygnia', '2026/27', 10_000)] });
  const summary = tfsaGuardSummary(rows, '2026/27');
  assert.deepEqual(checkTfsaDeposit(summary, 5_000), {
    amount: 5_000, withinRoom: 5_000, excess: 0, penalty: 0, limitHit: null, annualRoomAfter: 1_000, lifetimeRoomAfter: 455_000,
  });
  const over = checkTfsaDeposit(summary, 14_000); // R6 000 fits, R8 000 over
  assert.deepEqual([over.withinRoom, over.excess, over.penalty, over.limitHit], [6_000, 8_000, 3_200, 'annual']);

  // Near the R500 000 lifetime limit, the lifetime room is what binds
  const nearLifetime = tfsaGuardSummary(
    buildTfsaLedger({ certificates: [], current: null, manual: [manual('satrix', '2025/26', 495_000), manual('satrix', '2026/27', 1_000)] }),
    '2026/27'
  );
  assert.equal(nearLifetime.thisYear.room, 4_000);
  const lifetimeHit = checkTfsaDeposit(nearLifetime, 10_000);
  assert.deepEqual([lifetimeHit.withinRoom, lifetimeHit.excess, lifetimeHit.limitHit], [4_000, 6_000, 'lifetime']);
});

test('Debit orders: month by month to the end of February, the day the limit is reached and any excess', () => {
  const rows = buildTfsaLedger({ certificates: [], current: null, manual: [manual('easyequities', '2026/27', 30_000)] });
  const summary = tfsaGuardSummary(rows, '2026/27');
  const orders = [
    { id: 'a', provider: 'easyequities', monthlyAmount: 3_000, dayOfMonth: 25, active: true },
    { id: 'b', provider: 'capitec', monthlyAmount: 1_000, dayOfMonth: 31, active: true }, // a short month pays on its last day
    { id: 'c', provider: 'sygnia', monthlyAmount: 9_999, dayOfMonth: 1, active: false }, // paused: ignored
  ];
  const p = projectDebitOrders(summary, orders, new Date(2026, 10, 28)); // 28 Nov 2026
  // 30 Nov (Capitec), Dec 25 + 31, Jan 25 + 31, Feb 25 + 28: R22 000 more
  assert.deepEqual(p.payments.map((x) => [x.date, x.provider]), [
    ['2026-11-30', 'capitec'],
    ['2026-12-25', 'easyequities'],
    ['2026-12-31', 'capitec'],
    ['2027-01-25', 'easyequities'],
    ['2027-01-31', 'capitec'],
    ['2027-02-25', 'easyequities'],
    ['2027-02-28', 'capitec'],
  ]);
  assert.deepEqual([p.addedByYearEnd, p.totalAtYearEnd, p.reachesLimitOn, p.overAtYearEnd, p.yearEnd], [13_000, 43_000, null, 0, '2027-02-28']);
  // R4 000 a month stays under (R42 000); R6 000 a month reaches R46 000 on 25 February and ends R2 000 over
  const big = projectDebitOrders(summary, [{ id: 'a', provider: 'easyequities', monthlyAmount: 4_000, dayOfMonth: 25, active: true }], new Date(2026, 10, 28));
  assert.deepEqual([big.totalAtYearEnd, big.reachesLimitOn, big.overAtYearEnd], [42_000, null, 0]);
  const bigger = projectDebitOrders(summary, [{ id: 'a', provider: 'easyequities', monthlyAmount: 6_000, dayOfMonth: 25, active: true }], new Date(2026, 10, 28));
  assert.deepEqual([bigger.totalAtYearEnd, bigger.reachesLimitOn, bigger.overAtYearEnd], [48_000, '2027-02-25', 2_000]);
  // No debit orders: nothing to project
  assert.deepEqual([projectDebitOrders(summary, [], new Date(2026, 10, 28)).payments.length], [0]);
});

test('Calendar reminders: the tax year-end, the new year on 1 March, and the day the limit is reached', () => {
  const ics = tfsaCalendarIcs({ today: new Date(2026, 10, 28), reachesLimitOn: '2027-02-25' });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 3);
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270228'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270301'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270225'));
  assert.ok(/SUMMARY:New tax year: R46\s000 of TFSA room/.test(ics));
  assert.ok(!ics.split('\r\n').some((line) => line.startsWith('DESCRIPTION:') && /buy|sell|should/i.test(line)), 'facts only');
  assert.equal((tfsaCalendarIcs({ today: new Date(2026, 10, 28), reachesLimitOn: null }).match(/BEGIN:VEVENT/g) ?? []).length, 2);
});

test("Family members have their own limits: their typed figures never touch yours, and your documents never count for them", () => {
  const ee = read(TFSA_2025_26_REAL); // R36 000 verified, the user's
  const entries: TfsaManualEntry[] = [
    manual('capitec', '2026/27', 5_000), // the user's
    { ...manual('satrix', '2026/27', 46_000), id: 'thando', personId: 'p-thando' },
    { ...manual('satrix', '2025/26', 30_000), id: 'thando-old', personId: 'p-thando' },
  ];
  const mine = buildTfsaLedger({ certificates: [ee], current: null, manual: entries });
  assert.deepEqual(mine.map((r) => [r.provider, r.taxYear, r.contributions]), [['capitec', '2026/27', 5_000], ['easyequities', '2025/26', 36_000]]);
  const hers = buildTfsaLedger({
    certificates: [ee],
    current: { provider: 'easyequities', taxYear: '2026/27', contributions: 9_000, fromStatement: true },
    manual: entries,
    personId: 'p-thando',
  });
  assert.deepEqual(hers.map((r) => [r.provider, r.taxYear, r.contributions, r.verified]), [['satrix', '2026/27', 46_000, false], ['satrix', '2025/26', 30_000, false]]);
  // Her R46 000 fills her year without using up your room
  const herSummary = tfsaGuardSummary(hers, '2026/27');
  assert.deepEqual([herSummary.thisYear.room, herSummary.lifetime.total], [0, 76_000]);
  assert.equal(tfsaGuardSummary(mine, '2026/27').thisYear.room, 41_000);
  assert.equal(estimateFromLedger(mine, '2026/27').estimated, 41_000);
});

test('Reminders: year-end, the new year, the limit date and the next debit order, only when they are close', () => {
  const rows = buildTfsaLedger({ certificates: [], current: null, manual: [manual('easyequities', '2026/27', 40_000)] });
  const summary = tfsaGuardSummary(rows, '2026/27');
  const orders = [{ id: 'a', provider: 'easyequities', monthlyAmount: 4_000, dayOfMonth: 25, active: true }];
  const today = new Date(2027, 1, 24); // 24 February 2027
  const r = tfsaReminders({ today, summary, projection: projectDebitOrders(summary, orders, today) });
  assert.deepEqual(r.map((x) => [x.id.split('-')[0], x.daysAway]), [['debit', 1], ['year', 4], ['new', 5]]);
  // R44 000 of R46 000 after the 25 February payment: the limit is never reached, so no limit reminder
  assert.ok(!r.some((x) => x.id === 'limit-date'));
  // R40 000 + R4 000 on 25 Feb = R44 000 of R46 000: under the limit, so no warning
  assert.ok(r.every((x) => x.tone === 'info'));
  assert.ok(r.find((x) => x.id === 'year-end')!.detail.replace(/\s/g, ' ').includes('R6 000,00'));
  // Far from any date: nothing to say
  const june = new Date(2026, 5, 10);
  assert.equal(tfsaReminders({ today: june, summary, projection: projectDebitOrders(summary, [], june) }).length, 0);
  // Over the limit at year end: a warning
  const over = tfsaGuardSummary(buildTfsaLedger({ certificates: [], current: null, manual: [manual('easyequities', '2026/27', 48_000)] }), '2026/27');
  const warn = tfsaReminders({ today: new Date(2027, 1, 10), summary: over, projection: projectDebitOrders(over, [], new Date(2027, 1, 10)) });
  assert.equal(warn[0].tone, 'warn');
  assert.ok(!warn.some((x) => /buy|sell|should/i.test(`${x.title} ${x.detail}`)), 'facts only');
});

test("A bank's Afrikaans IT3(s) (Absa layout): scrubbed of every personal detail, then read with decimal commas", () => {
  const scrubbed = scrubPii(ABSA_AFRIKAANS_2025_26_IT3S);
  for (const secret of ['JANSEN', 'Pieter', '9001015800087', '12-3456-7890', 'Voorbeeld', 'DORP', '11111', 'JANSENP0001']) {
    assert.ok(!scrubbed.text.includes(secret), `${secret} must not survive the scrubber`);
  }
  // The table header keeps its words, so the columns can still be read
  assert.ok(scrubbed.text.includes('Rekeningnommer Kapitaal bydraes Oordrag in Oordrag uit verdien'));
  assert.equal(detectProvider(scrubbed.text), 'absa');
  const cert = parseTaxCertificate(scrubbed.text)!;
  assert.deepEqual([cert.id, cert.taxYear, cert.bucket, cert.provider, cert.certTypes], ['2025/26:TFSA:absa', '2025/26', 'TFSA', 'absa', ['IT3S']]);
  // Capital (closing balance) 60 250,00 · contributions 12 000,00 · transfers 0 · interest 4 100,50 (source code 4241)
  assert.deepEqual(
    [cert.it3s!.contributions, cert.it3s!.transfersIn, cert.it3s!.transfersOut, cert.it3s!.interest, cert.it3s!.closingMarketValue],
    [12_000, 0, 0, 4_100.5, 60_250]
  );
  // The period line, the R36 000 and R500 000 in the legal note and the VAT number are never read as amounts
  assert.deepEqual([cert.it3s!.dividends, cert.it3s!.withdrawals, cert.it3s!.openingMarketValue], [0, 0, 0]);
  // It goes into the ledger as Absa's own document
  const rows = buildTfsaLedger({ certificates: [cert], current: null, manual: [] });
  assert.deepEqual(rows.map((r) => [r.provider, r.source, r.verified, r.contributions]), [['absa', 'it3s', true, 12_000]]);
  // Two accounts at the bank are added together
  const twoAccounts = scrubbed.text.replace('[ACCOUNT REMOVED] 60 250,00 12 000,00 0,00 0,00 4 100,50', '[ACCOUNT REMOVED] 60 250,00 12 000,00 0,00 0,00 4 100,50\n[ACCOUNT REMOVED] 5 000,00 1 000,00 0,00 0,00 250,00');
  const both = parseTaxCertificate(twoAccounts)!;
  assert.deepEqual([both.it3s!.contributions, both.it3s!.closingMarketValue], [13_000, 65_250]);
  // English certificates with decimal points are untouched by the decimal-comma reader
  assert.equal(read(TFSA_2025_26_REAL).it3s!.contributions, 36_000);
});

test("A family member's certificate counts for them only: not your ledger, totals, Tax Vault years or lifetime estimate", () => {
  const mine = read(TFSA_2025_26_REAL); // R36 000, the user's
  const absa = parseTaxCertificate(scrubPii(ABSA_AFRIKAANS_2025_26_IT3S).text)!; // R12 000 at Absa
  const hers = withPerson(absa, 'p-friend');
  assert.deepEqual([absa.id, hers.id, hers.personId], ['2025/26:TFSA:absa', '2025/26:TFSA:absa:person:p-friend', 'p-friend']);
  // Saving it for them never overwrites the same certificate saved for the user
  const vault = upsertCertificate(upsertCertificate(upsertCertificate([], mine), absa), hers);
  assert.equal(vault.length, 3);
  // The user's ledger and every total ignore it
  const userRows = buildTfsaLedger({ certificates: vault, current: null, manual: [] });
  assert.deepEqual(userRows.map((r) => [r.provider, r.contributions]), [['absa', 12_000], ['easyequities', 36_000]]);
  const onlyMine = buildTfsaLedger({ certificates: [mine, hers], current: null, manual: [] });
  assert.deepEqual(onlyMine.map((r) => [r.provider, r.contributions]), [['easyequities', 36_000]]);
  assert.equal(sourceCodeSummary([mine, hers], '2025/26').tfsa.certificate!.contributions, 36_000);
  assert.deepEqual(certificateYears([hers]), []);
  // Their own ledger has it, verified
  const herRows = buildTfsaLedger({ certificates: [mine, hers], current: null, manual: [], personId: 'p-friend' });
  assert.deepEqual(herRows.map((r) => [r.provider, r.contributions, r.verified]), [['absa', 12_000, true]]);
  // Moving it back to the user restores the original id
  assert.equal(withPerson(hers, null).id, '2025/26:TFSA:absa');
});
