import { createContext, useContext, useEffect, useState } from 'react';
import { BucketSyncInfo, BucketType, DepositTarget, HoldingItem } from '../types/portfolio';
import type { AdvisorSettings, PortfolioSnapshot } from './portfolioMath';

// Saved only in this browser (localStorage). Bump the version if a saved shape ever changes.
export const STORAGE_PREFIX = 'equilens:v1:';

/**
 * The key prefix every saved value uses: the demo keeps the original `equilens:v1:` keys and each
 * signed-in account has its own `equilens_account_<email>:` namespace, so accounts never see each
 * other's portfolio. The app remounts when it changes, so every value reloads from the new namespace.
 */
export const StorageNamespaceContext = createContext<string>(STORAGE_PREFIX);

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type Validator<T> = (value: unknown) => value is T;

// Private windows, blocked site data and previews can make localStorage missing or throwing
export const browserStorage = (): KeyValueStorage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

// Someone has signed in to a real account in this browser before: the start screen opens on Sign In.
// Only a flag, never the email
const SIGNED_IN_HERE_KEY = 'equilens:signedInHere';
export const markSignedInHere = (storage: KeyValueStorage | null = browserStorage()) => {
  try {
    storage?.setItem(SIGNED_IN_HERE_KEY, '1');
  } catch {
    // Private mode or blocked storage: the start screen simply opens on Create Account
  }
};
export const wasSignedInHere = (storage: KeyValueStorage | null = browserStorage()) => {
  try {
    return storage?.getItem(SIGNED_IN_HERE_KEY) === '1';
  } catch {
    return false;
  }
};

/** Reads a saved value, or the fallback when nothing valid is saved */
export function loadStored<T>(
  key: string,
  fallback: T,
  isValid: Validator<T>,
  storage = browserStorage(),
  prefix = STORAGE_PREFIX
): T {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(prefix + key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return isValid(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

type PersistListener = (prefix: string, key: string) => void;
const persistListeners = new Set<PersistListener>();

/** Hear about every saved value that actually changed (the account sync uses it to know when to upload) */
export function onPersist(listener: PersistListener): () => void {
  persistListeners.add(listener);
  return () => {
    persistListeners.delete(listener);
  };
}

/** Saves a value, or forgets it when it equals the default, so a later change to the default still applies */
export function saveStored<T>(key: string, value: T, fallback: T, storage = browserStorage(), prefix = STORAGE_PREFIX): void {
  if (!storage) return;
  try {
    const json = JSON.stringify(value);
    const before = storage.getItem(prefix + key);
    const after = json === JSON.stringify(fallback) ? null : json;
    if (before === after) return;
    if (after === null) storage.removeItem(prefix + key);
    else storage.setItem(prefix + key, after);
    persistListeners.forEach((listener) => listener(prefix, key));
  } catch {
    // Full or blocked storage: keep working in memory
  }
}

/**
 * useState that survives a refresh on this device, in the current account's namespace.
 * `persist: false` keeps it in memory only (the demo portfolio is never saved).
 * `migrate` repairs a saved value as it loads (and the repaired value is saved straight back).
 */
export function usePersistentState<T>(
  key: string,
  fallback: T,
  isValid: Validator<T>,
  options: { persist?: boolean; migrate?: (value: T) => T } = {}
) {
  const prefix = useContext(StorageNamespaceContext);
  const persist = options.persist ?? true;
  const [value, setValue] = useState<T>(() => {
    if (!persist) return fallback;
    const loaded = loadStored(key, fallback, isValid, browserStorage(), prefix);
    return options.migrate ? options.migrate(loaded) : loaded;
  });
  useEffect(() => {
    if (persist) saveStored(key, value, fallback, browserStorage(), prefix);
    // The fallback is a constant per key; leaving it out keeps inline defaults from re-saving every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, value, prefix, persist]);
  return [value, setValue] as const;
}

/* --------------------------------- Validators --------------------------------- */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

export const isNullableNumber = (value: unknown): value is number | null => value === null || isFiniteNumber(value);

export const isNumberInRange = (min: number, max: number) => (value: unknown): value is number =>
  isFiniteNumber(value) && value >= min && value <= max;

export const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 50 && value.every((v) => typeof v === 'string' && v.length <= 40);

export const isOneOf = <T extends string>(options: readonly T[]) => (value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

export const isAmountRecord = <K extends string>(keys: readonly K[]) => (value: unknown): value is Record<K, number> =>
  isRecord(value) && keys.every((key) => isFiniteNumber(value[key]) && (value[key] as number) >= 0);

const BUCKETS: readonly BucketType[] = ['TFSA', 'ZAR', 'USD'];
const isBucket = isOneOf(BUCKETS);
const isCountry = isOneOf(['US', 'ZA', 'Global'] as const);
const isOptionalNumber = (value: unknown) => value === undefined || isFiniteNumber(value);

const isUnderlying = (value: unknown) =>
  isRecord(value) &&
  typeof value.ticker === 'string' &&
  typeof value.name === 'string' &&
  isFiniteNumber(value.percentage) &&
  isCountry(value.country);

const isHolding = (value: unknown) =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  typeof value.ticker === 'string' &&
  typeof value.name === 'string' &&
  isBucket(value.bucket) &&
  isFiniteNumber(value.valueZar) &&
  typeof value.isEtf === 'boolean' &&
  ['valueUsd', 'pnlUsd', 'pnlPercent', 'ter', 'expectedReturnAnnual'].every((field) => isOptionalNumber(value[field])) &&
  Array.isArray(value.underlying) &&
  value.underlying.every(isUnderlying);

export const isHoldingList = (value: unknown): value is HoldingItem[] => Array.isArray(value) && value.every(isHolding);

export const isDepositTarget = (value: unknown): value is DepositTarget =>
  isRecord(value) && isBucket(value.bucket) && (value.holdingId === null || typeof value.holdingId === 'string');

// Cash per account in Rands; a trust account can close a cent overdrawn, so negatives are allowed
export const isCashByBucket = (value: unknown): value is Record<BucketType, number> =>
  isRecord(value) && BUCKETS.every((bucket) => isFiniteNumber(value[bucket]));

const isNullableFinite = (value: unknown) => value === null || isFiniteNumber(value);
const isNullableString = (value: unknown) => value === null || typeof value === 'string';

const isSyncInfo = (value: unknown): value is BucketSyncInfo =>
  isRecord(value) &&
  isNullableString(value.fileName) &&
  isNullableString(value.statementDate) &&
  typeof value.syncedAt === 'string' &&
  (value.currency === 'USD' || value.currency === 'ZAR') &&
  isFiniteNumber(value.holdingsCount) &&
  isFiniteNumber(value.equitiesTotal) &&
  ['cash', 'netInvested', 'sinceInceptionPercent', 'realisedTaxYear', 'netDividends'].every((field) => isNullableFinite(value[field])) &&
  isNullableString(value.taxYearEnd) &&
  (value.contributionsTaxYear === undefined || isNullableFinite(value.contributionsTaxYear));

const isSnapshot = (value: unknown) =>
  isRecord(value) &&
  typeof value.month === 'string' &&
  /^\d{4}-\d{2}$/.test(value.month) &&
  isFiniteNumber(value.totalZar) &&
  isFiniteNumber(value.offshorePct) &&
  isFiniteNumber(value.weightedTer);

const isShortText = (value: unknown, max: number) => typeof value === 'string' && value.length <= max;

/** Advisor Mode: who prepared the audit report (private settings, never on the public profile) */
export const isAdvisorSettings = (value: unknown): value is AdvisorSettings =>
  isRecord(value) &&
  typeof value.enabled === 'boolean' &&
  isShortText(value.firmName, 80) &&
  isShortText(value.advisorName, 80) &&
  isShortText(value.fspNumber, 12);

/** TFSA Guard: providers and tax years the person typed in (bank tax-free accounts, earlier years) */
export const isTfsaManualList = (value: unknown): value is import('./tfsaGuard').TfsaManualEntry[] =>
  Array.isArray(value) &&
  value.length <= 200 &&
  value.every(
    (e) =>
      isRecord(e) &&
      isShortText(e.id, 64) &&
      isShortText(e.provider, 40) &&
      typeof e.taxYear === 'string' &&
      /^\d{4}\/\d{2}$/.test(e.taxYear) &&
      isFiniteNumber(e.contributions) &&
      e.contributions >= 0 &&
      e.contributions <= 1_000_000 &&
      isFiniteNumber(e.withdrawals) &&
      e.withdrawals >= 0 &&
      isShortText(e.updatedAt, 40) &&
      (e.personId === undefined || isShortText(e.personId, 64))
  );

/** TFSA Guard: family members, each with their own limits (figures typed by the user) */
export const isTfsaPeopleList = (value: unknown): value is import('./tfsaGuard').TfsaPerson[] =>
  Array.isArray(value) &&
  value.length <= 8 &&
  value.every((p) => isRecord(p) && isShortText(p.id, 64) && typeof p.name === 'string' && p.name.trim().length > 0 && p.name.length <= 40);

/** TFSA Guard: monthly debit orders into a TFSA, for projecting the year's total */
export const isTfsaDebitOrderList = (value: unknown): value is import('./tfsaGuard').TfsaDebitOrder[] =>
  Array.isArray(value) &&
  value.length <= 20 &&
  value.every(
    (o) =>
      isRecord(o) &&
      isShortText(o.id, 64) &&
      isShortText(o.provider, 40) &&
      isFiniteNumber(o.monthlyAmount) &&
      o.monthlyAmount >= 0 &&
      o.monthlyAmount <= 100_000 &&
      isFiniteNumber(o.dayOfMonth) &&
      o.dayOfMonth >= 1 &&
      o.dayOfMonth <= 31 &&
      typeof o.active === 'boolean' &&
      (o.personId === undefined || isShortText(o.personId, 64))
  );

/** SARS Tax Vault certificates: one record per account per tax year, parsed from scrubbed text */
export const isCertificateList = (value: unknown): value is import('./taxCertificateParser').TaxCertificate[] =>
  Array.isArray(value) &&
  value.length <= 60 &&
  value.every(
    (c) =>
      isRecord(c) &&
      typeof c.id === 'string' &&
      typeof c.taxYear === 'string' &&
      /^\d{4}\/\d{2}$/.test(c.taxYear) &&
      isBucket(c.bucket) &&
      (c.currency === 'ZAR' || c.currency === 'USD') &&
      Array.isArray(c.certTypes) &&
      (c.personId === undefined || isShortText(c.personId, 64))
  );

/** Monthly statement snapshots for the Profile Roadmap trend */
export const isSnapshotList = (value: unknown): value is PortfolioSnapshot[] =>
  Array.isArray(value) && value.length <= 60 && value.every(isSnapshot);

/** Per account: what its last applied statement said; an account never synced has no entry */
export const isSyncInfoMap = (value: unknown): value is Partial<Record<BucketType, BucketSyncInfo>> =>
  isRecord(value) && Object.entries(value).every(([bucket, info]) => isBucket(bucket) && isSyncInfo(info));

/** Figures typed from other banks and brokers for the Tax Vault (interest, capital gains or losses) */
export const isTaxExtraList = (value: unknown): value is import('./taxSeason').TaxExtraEntry[] =>
  Array.isArray(value) &&
  value.length <= 100 &&
  value.every(
    (e) =>
      isRecord(e) &&
      isShortText(e.id, 64) &&
      typeof e.taxYear === 'string' &&
      /^\d{4}\/\d{2}$/.test(e.taxYear) &&
      typeof e.institution === 'string' &&
      e.institution.trim().length > 0 &&
      e.institution.length <= 60 &&
      (e.kind === 'interestLocal' || e.kind === 'interestForeign' || e.kind === 'capital') &&
      isFiniteNumber(e.amount) &&
      Math.abs(e.amount) <= 1_000_000_000 &&
      (e.kind === 'capital' || e.amount >= 0) &&
      isShortText(e.updatedAt, 40)
  );

/** Figures typed from SARS's pre-filled return, per tax year */
export const isSarsPrefill = (value: unknown): value is import('./taxSeason').SarsPrefill =>
  isRecord(value) &&
  Object.keys(value).length <= 20 &&
  Object.entries(value).every(
    ([year, codes]) =>
      /^\d{4}\/\d{2}$/.test(year) &&
      isRecord(codes) &&
      Object.entries(codes).every(
        ([code, amount]) => ['4201', '4218', '4238', '4214', 'capital', '4219'].includes(code) && isFiniteNumber(amount) && Math.abs(amount) <= 1_000_000_000
      )
  );
