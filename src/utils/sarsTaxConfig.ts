// The one place SARS figures live. Every tab, the Tax Vault and the printed report read from here,
// so a new tax year is a change to this file only. Source: Budget 2026 (2026/27 tax year).

export const CURRENT_TAX_YEAR = '2026/27';
export const CURRENT_TAX_YEAR_RANGE = '1 March 2026 – 28 February 2027';

// Tax-free savings accounts
export const TFSA_ANNUAL_LIMIT = 46_000; // R36,000 until 2025/26
export const TFSA_LIFETIME_LIMIT = 500_000;
export const TFSA_EXCESS_PENALTY_RATE = 0.4; // SARS taxes contributions over either limit at 40%

// Capital gains tax
export const CGT_ANNUAL_EXCLUSION = 50_000; // R40,000 until 2025/26
export const CGT_INCLUSION_RATE = 0.4; // 40% of an individual's net capital gain is taxable income

// Interest exemption (local interest only; foreign interest has none)
export const INTEREST_EXEMPTION_UNDER_65 = 23_800;
export const INTEREST_EXEMPTION_65_PLUS = 34_500;

// Retirement annuity deduction (section 11F)
export const RA_DEDUCTION_RATE = 0.275;
export const RA_DEDUCTION_CAP = 430_000; // R350,000 until 2025/26

// Offshore: the single discretionary allowance a year
export const OFFSHORE_SDA_LIMIT = 2_000_000; // R1,000,000 until 2025/26

export interface SarsBracket {
  ratePercent: number; // marginal income tax rate
  from: number; // taxable income, Rands
  to: number | null; // null: and above
}

/** 2026/27 income tax brackets (individuals) */
export const SARS_BRACKETS_2026_27: SarsBracket[] = [
  { ratePercent: 18, from: 1, to: 245_100 },
  { ratePercent: 26, from: 245_101, to: 383_100 },
  { ratePercent: 31, from: 383_101, to: 530_200 },
  { ratePercent: 36, from: 530_201, to: 695_800 },
  { ratePercent: 39, from: 695_801, to: 887_000 },
  { ratePercent: 41, from: 887_001, to: 1_878_600 },
  { ratePercent: 45, from: 1_878_601, to: null },
];

/** "R50,000": SARS figures in the comma style the copy uses, the same on every device */
// Grouped with spaces like every other Rand amount ("R46 000 of R46 000", never "R46 000 of R46,000")
export const randFigure = (amount: number) => `R${Math.round(amount).toLocaleString('en-ZA')}`;

/** "R1 – R245,100", "R1,878,601+" */
export const bracketIncomeRange = (bracket: SarsBracket) =>
  bracket.to === null ? `${randFigure(bracket.from)}+` : `${randFigure(bracket.from)} – ${randFigure(bracket.to)}`;

/* ------------------------------- Tax years ------------------------------- */

/** "2026/27" for the tax year that ends in February 2027 */
export const taxYearLabel = (endYear: number) => `${endYear - 1}/${String(endYear).slice(2)}`;

/** The year the tax year ends in: "2025/26" -> 2026. NaN for anything else */
export function taxYearEndYear(label: string): number {
  const match = /^(\d{4})\/(\d{2})$/.exec(label);
  if (!match) return NaN;
  const start = Number(match[1]);
  return (start + 1) % 100 === Number(match[2]) ? start + 1 : NaN;
}

/** The SARS tax year (1 March to the end of February) a date falls in */
export function taxYearOf(date: Date): string {
  return taxYearLabel(date.getMonth() >= 2 ? date.getFullYear() + 1 : date.getFullYear());
}

/** The tax year before: "2026/27" -> "2025/26" */
export const previousTaxYear = (label: string) => taxYearLabel(taxYearEndYear(label) - 1);

/** The TFSA annual limit in a given tax year: R30,000 from 2015/16, R33,000 from 2017/18, R36,000 from 2020/21, R46,000 from 2026/27 */
export function tfsaAnnualLimitFor(label: string): number {
  const end = taxYearEndYear(label);
  if (!Number.isFinite(end)) return TFSA_ANNUAL_LIMIT;
  if (end <= 2017) return 30_000;
  if (end <= 2020) return 33_000;
  if (end <= 2026) return 36_000;
  return 46_000;
}

/** The CGT annual exclusion in a given tax year: R30,000 to 2016/17, R40,000 to 2025/26, R50,000 from 2026/27 */
export function cgtExclusionFor(label: string): number {
  const end = taxYearEndYear(label);
  if (!Number.isFinite(end)) return CGT_ANNUAL_EXCLUSION;
  if (end <= 2017) return 30_000;
  if (end <= 2026) return 40_000;
  return 50_000;
}
