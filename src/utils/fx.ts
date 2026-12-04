// Live USD/ZAR for the X-Ray FX Pulse and the Stress Test's "Today" rate. Portfolio values keep
// converting at USD_EXCHANGE_RATE; this only shows how the Rand has moved since a statement.
// The rate is public market data: no personal data is sent, and it is cached on the device.
import { useEffect, useState } from 'react';
import { USD_EXCHANGE_RATE } from './portfolioMath';

export const FX_CACHE_MS = 6 * 60 * 60 * 1000; // a fresh rate at most every 6 hours
const LATEST_KEY = 'equilens:fx:usdzar';
const historyKey = (date: string) => `equilens:fx:usdzar:${date}`;
const FRANKFURTER = 'https://api.frankfurter.dev/v1';
const ER_API = 'https://open.er-api.com/v6/latest/USD';

export interface FxQuote {
  rate: number; // Rands per dollar
  asOf: string; // 'YYYY-MM-DD' the provider dates it
  fetchedAt: number; // ms
  source: 'frankfurter' | 'er-api' | 'fallback';
}
// live: fetched (or cached) within 6 hours; cached: an older rate, because the providers didn't answer;
// fallback: never fetched, so the app's R16.00 assumption
export type FxStatus = 'loading' | 'live' | 'cached' | 'fallback';

export const isPlausibleUsdZar = (rate: unknown): rate is number =>
  typeof rate === 'number' && Number.isFinite(rate) && rate > 5 && rate < 60;

/** Frankfurter (ECB reference rates): {"date":"2026-11-19","rates":{"ZAR":17.2806}} */
export function parseFrankfurter(json: unknown): { rate: number; asOf: string } | null {
  const body = json as { date?: unknown; rates?: { ZAR?: unknown } } | null;
  const rate = body?.rates?.ZAR;
  return isPlausibleUsdZar(rate) && typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
    ? { rate, asOf: body.date }
    : null;
}

/** open.er-api.com: {"result":"success","time_last_update_unix":...,"rates":{"ZAR":17.41}} */
export function parseErApi(json: unknown): { rate: number; asOf: string } | null {
  const body = json as { result?: unknown; time_last_update_unix?: unknown; rates?: { ZAR?: unknown } } | null;
  const rate = body?.rates?.ZAR;
  if (body?.result !== 'success' || !isPlausibleUsdZar(rate)) return null;
  const when = typeof body.time_last_update_unix === 'number' ? new Date(body.time_last_update_unix * 1000) : new Date();
  return { rate, asOf: when.toISOString().slice(0, 10) };
}

/**
 * The Rand change on offshore exposure from the exchange rate alone, share prices held at the
 * statement's: offshore value x (live rate / statement-date rate − 1)
 */
export function fxImpactZar(offshoreValueZar: number, baselineRate: number, liveRate: number): number {
  if (!(baselineRate > 0) || !(liveRate > 0)) return 0;
  return Math.round(offshoreValueZar * (liveRate / baselineRate - 1) * 100) / 100;
}

const readJson = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};
const writeJson = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the rate still works for this visit
  }
};

async function getJson(url: string, timeoutMs = 6000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

const isQuote = (value: unknown): value is FxQuote => {
  const q = value as FxQuote | null;
  return Boolean(q) && isPlausibleUsdZar(q!.rate) && typeof q!.asOf === 'string' && typeof q!.fetchedAt === 'number';
};

/** Today's rate: a cached one under 6 hours old, else Frankfurter, else open.er-api, else the last known, else R16.00 */
export async function loadLatestUsdZar(now = Date.now()): Promise<{ quote: FxQuote; status: FxStatus }> {
  const cached = readJson<FxQuote>(LATEST_KEY);
  if (isQuote(cached) && now - cached.fetchedAt < FX_CACHE_MS) return { quote: cached, status: 'live' };
  const attempts: [FxQuote['source'], string, (json: unknown) => { rate: number; asOf: string } | null][] = [
    ['frankfurter', `${FRANKFURTER}/latest?from=USD&to=ZAR`, parseFrankfurter],
    ['er-api', ER_API, parseErApi],
  ];
  for (const [source, url, parse] of attempts) {
    try {
      const parsed = parse(await getJson(url));
      if (!parsed) continue;
      const quote: FxQuote = { ...parsed, fetchedAt: now, source };
      writeJson(LATEST_KEY, quote);
      return { quote, status: 'live' };
    } catch {
      // try the next provider
    }
  }
  if (isQuote(cached)) return { quote: cached, status: 'cached' };
  return { quote: { rate: USD_EXCHANGE_RATE, asOf: '', fetchedAt: now, source: 'fallback' }, status: 'fallback' };
}

/** The rate on a past date (a statement's), kept for good once fetched; null if it can't be had */
export async function loadUsdZarOn(date: string): Promise<number | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const cached = readJson<number>(historyKey(date));
  if (isPlausibleUsdZar(cached)) return cached;
  try {
    const parsed = parseFrankfurter(await getJson(`${FRANKFURTER}/${date}?from=USD&to=ZAR`)); // weekends give the Friday's
    if (!parsed) return null;
    writeJson(historyKey(date), parsed.rate);
    return parsed.rate;
  } catch {
    return null;
  }
}

// One request per page load, shared by every component that shows the rate
let latest: Promise<{ quote: FxQuote; status: FxStatus }> | null = null;
let latestAt = 0;
const sharedLatest = () => {
  if (!latest || Date.now() - latestAt > FX_CACHE_MS) {
    latestAt = Date.now();
    latest = loadLatestUsdZar();
  }
  return latest;
};

export interface UsdZarState {
  rate: number;
  asOf: string;
  status: FxStatus;
  baselineRate: number | null; // on the baseline date, when there is one and it could be fetched
}

/** Live USD/ZAR, and the rate on `baselineDate` (the latest statement) to measure the move against */
export function useUsdZar(baselineDate: string | null = null): UsdZarState {
  const [state, setState] = useState<UsdZarState>({ rate: USD_EXCHANGE_RATE, asOf: '', status: 'loading', baselineRate: null });
  useEffect(() => {
    let active = true;
    void sharedLatest().then(({ quote, status }) => {
      if (active) setState((s) => ({ ...s, rate: quote.rate, asOf: quote.asOf, status }));
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, baselineRate: null }));
    if (baselineDate) {
      void loadUsdZarOn(baselineDate).then((rate) => {
        if (active) setState((s) => ({ ...s, baselineRate: rate }));
      });
    }
    return () => {
      active = false;
    };
  }, [baselineDate]);
  return state;
}
