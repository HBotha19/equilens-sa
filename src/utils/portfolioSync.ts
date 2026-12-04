import { KeyValueStorage, browserStorage, onPersist } from './persistence';
import { supabase } from './supabase';

/*
 * Keeps a signed-in account's portfolio the same on every device. Everything the app saves under the
 * account's prefix (holdings, cash, statement details, Privacy Mode, Simulator and CGT inputs) goes
 * into the person's private `portfolios` row; this browser keeps a copy for a fast, offline-safe start.
 * PDFs and their passwords are never saved anywhere: only what the statement reader produced.
 */

export interface PortfolioRow {
  holdings: unknown;
  cash_by_bucket: unknown;
  sync_info: unknown;
  settings: Record<string, unknown>;
  updated_at?: string;
}

export type SyncStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

export interface PortfolioSync {
  flush(): Promise<void>; // upload pending changes now
  stop(): void;
}

/** A cloud account's prefix in this browser (its offline copy) */
export const cloudNamespace = (userId: string) => `equilens_cloud_${userId}:`;

// Saved keys with their own column; every other saved key goes into `settings`
const COLUMNS: Record<string, 'holdings' | 'cash_by_bucket' | 'sync_info'> = {
  holdings: 'holdings',
  cashByBucket: 'cash_by_bucket',
  syncInfo: 'sync_info',
};
const COLUMN_DEFAULTS = { holdings: [], cash_by_bucket: { TFSA: 0, ZAR: 0, USD: 0 }, sync_info: {} };
// Never uploaded: they only make sense in this browser
const DEVICE_ONLY = new Set(['community.authorId']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What an account has saved in this browser (keys without the prefix, values as stored JSON) */
export function readNamespace(prefix: string, storage: KeyValueStorage & { length?: number; key?(i: number): string | null } | null = browserStorage()): Record<string, string> {
  const entries: Record<string, string> = {};
  if (!storage || typeof storage.key !== 'function' || typeof storage.length !== 'number') return entries;
  for (let i = 0; i < storage.length; i++) {
    const fullKey = storage.key(i);
    if (!fullKey || !fullKey.startsWith(prefix)) continue;
    const value = storage.getItem(fullKey);
    if (value !== null) entries[fullKey.slice(prefix.length)] = value;
  }
  return entries;
}

/** Replaces an account's saved values in this browser with `entries` (device-only keys stay) */
export function writeNamespace(
  prefix: string,
  entries: Record<string, string>,
  storage: KeyValueStorage & { length?: number; key?(i: number): string | null } | null = browserStorage()
): void {
  if (!storage) return;
  for (const key of Object.keys(readNamespace(prefix, storage))) {
    if (!DEVICE_ONLY.has(key)) storage.removeItem(prefix + key);
  }
  for (const [key, value] of Object.entries(entries)) storage.setItem(prefix + key, value);
}

/** The row the server keeps, from what this browser has saved */
export function rowFromEntries(entries: Record<string, string>): PortfolioRow {
  const row: PortfolioRow = { ...structuredCloneSafe(COLUMN_DEFAULTS), settings: {} };
  for (const [key, raw] of Object.entries(entries)) {
    if (DEVICE_ONLY.has(key)) continue;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      continue;
    }
    const column = COLUMNS[key];
    if (column) row[column] = value;
    else row.settings[key] = value;
  }
  return row;
}

/** What this browser should save, from the server's row (defaults are left out, as the app does) */
export function entriesFromRow(row: PortfolioRow): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const [key, column] of Object.entries(COLUMNS)) {
    const value = row[column];
    if (value !== undefined && value !== null && JSON.stringify(value) !== JSON.stringify(COLUMN_DEFAULTS[column])) {
      entries[key] = JSON.stringify(value);
    }
  }
  if (isRecord(row.settings)) {
    for (const [key, value] of Object.entries(row.settings)) {
      if (!DEVICE_ONLY.has(key) && value !== undefined) entries[key] = JSON.stringify(value);
    }
  }
  return entries;
}

/** True when the row holds anything beyond an empty, new account */
export function hasPortfolioData(row: PortfolioRow | null): boolean {
  if (!row) return false;
  return Object.keys(entriesFromRow(row)).length > 0;
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/* --------------------------------- Server calls --------------------------------- */

export async function fetchPortfolio(userId: string): Promise<PortfolioRow | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('portfolios')
    .select('holdings, cash_by_bucket, sync_info, settings, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return (data as PortfolioRow | null) ?? null;
}

export async function savePortfolio(userId: string, row: PortfolioRow): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('portfolios').upsert(
    { user_id: userId, holdings: row.holdings, cash_by_bucket: row.cash_by_bucket, sync_info: row.sync_info, settings: row.settings },
    { onConflict: 'user_id' }
  );
  if (error) throw error;
}

/**
 * Runs before the app opens for a signed-in account, so it opens on the right portfolio:
 * - the account already has a portfolio: this browser's copy becomes it;
 * - it doesn't, but this browser has a copy (made offline): that is uploaded;
 * - neither, but this browser has a browser-only EquiLens account for the same email with a
 *   portfolio: that portfolio moves into the account (`migrated`).
 * Offline, the browser's copy is used as it is and uploads once the connection is back.
 */
export async function preparePortfolio(
  userId: string,
  prefix: string,
  legacyPrefix: string | null
): Promise<{ migrated: boolean; offline: boolean }> {
  let row: PortfolioRow | null;
  try {
    row = await fetchPortfolio(userId);
  } catch {
    return { migrated: false, offline: true };
  }
  if (hasPortfolioData(row)) {
    writeNamespace(prefix, entriesFromRow(row!));
    return { migrated: false, offline: false };
  }
  const local = readNamespace(prefix);
  const localRow = rowFromEntries(local);
  if (hasPortfolioData(localRow)) {
    await savePortfolio(userId, localRow).catch(() => undefined);
    return { migrated: false, offline: false };
  }
  if (legacyPrefix) {
    const legacy = readNamespace(legacyPrefix);
    const legacyRow = rowFromEntries(legacy);
    if (hasPortfolioData(legacyRow)) {
      writeNamespace(prefix, entriesFromRow(legacyRow));
      await savePortfolio(userId, legacyRow).catch(() => undefined);
      return { migrated: true, offline: false };
    }
  }
  return { migrated: false, offline: false };
}

/**
 * Uploads the portfolio a moment after anything under the account's prefix changes, one save at a
 * time, and again when the connection comes back or the page is being left with changes unsaved.
 */
export function startPortfolioSync(userId: string, prefix: string, onStatus: (status: SyncStatus) => void): PortfolioSync {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let queue: Promise<void> = Promise.resolve();

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!dirty) return queue;
    dirty = false;
    queue = queue.then(async () => {
      onStatus('saving');
      try {
        await savePortfolio(userId, rowFromEntries(readNamespace(prefix)));
        onStatus(dirty ? 'saving' : 'saved');
      } catch {
        dirty = true;
        onStatus(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error');
      }
    });
    return queue;
  };

  const unsubscribe = onPersist((changedPrefix) => {
    if (changedPrefix !== prefix) return;
    dirty = true;
    onStatus('saving');
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), 1200);
  });
  const onOnline = () => void flush();
  const onHide = () => {
    if (document.visibilityState === 'hidden') void flush();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onHide);

  return {
    flush,
    stop() {
      unsubscribe();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onHide);
      void flush();
    },
  };
}
