import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_HOLDINGS } from './portfolioMath';
import {
  KeyValueStorage,
  STORAGE_PREFIX,
  isAmountRecord,
  isBoolean,
  isDepositTarget,
  isFiniteNumber,
  isHoldingList,
  isNumberInRange,
  isOneOf,
  loadStored,
  saveStored,
} from './persistence';

const memoryStorage = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
};

test('Persistence: saves a changed value, reads it back, and forgets it once it equals the default again', () => {
  const storage = memoryStorage();
  const uploaded = INITIAL_HOLDINGS.filter((h) => h.bucket === 'TFSA');

  saveStored('holdings', uploaded, INITIAL_HOLDINGS, storage);
  assert.ok(storage.data.has(`${STORAGE_PREFIX}holdings`));
  assert.deepEqual(loadStored('holdings', INITIAL_HOLDINGS, isHoldingList, storage), uploaded);

  // Reset to Demo Portfolio: the default is never stored, so a later change to it still applies
  saveStored('holdings', INITIAL_HOLDINGS, INITIAL_HOLDINGS, storage);
  assert.equal(storage.data.size, 0);
  assert.equal(loadStored('holdings', INITIAL_HOLDINGS, isHoldingList, storage), INITIAL_HOLDINGS);
});

test('Persistence: corrupt, wrongly shaped or unavailable storage falls back to the default', () => {
  const storage = memoryStorage();
  storage.setItem(`${STORAGE_PREFIX}holdings`, '{not json');
  assert.equal(loadStored('holdings', INITIAL_HOLDINGS, isHoldingList, storage), INITIAL_HOLDINGS);

  storage.setItem(`${STORAGE_PREFIX}holdings`, JSON.stringify([{ ticker: 'STX40', valueZar: 'lots' }]));
  assert.equal(loadStored('holdings', INITIAL_HOLDINGS, isHoldingList, storage), INITIAL_HOLDINGS);

  storage.setItem(`${STORAGE_PREFIX}horizon`, JSON.stringify(400));
  assert.equal(loadStored('horizon', 17, isNumberInRange(1, 50), storage), 17);

  const throwing: KeyValueStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('SecurityError');
    },
  };
  assert.equal(loadStored('privacyMode', false, isBoolean, throwing), false);
  assert.doesNotThrow(() => saveStored('privacyMode', true, false, throwing));
  assert.equal(loadStored('privacyMode', false, isBoolean, null), false);
});

test('Persistence validators accept the app shapes and reject anything else', () => {
  assert.ok(isHoldingList(INITIAL_HOLDINGS));
  assert.ok(isHoldingList(JSON.parse(JSON.stringify(INITIAL_HOLDINGS))));
  assert.ok(!isHoldingList([{ ...INITIAL_HOLDINGS[0], bucket: 'CRYPTO' }]));
  assert.ok(!isHoldingList([{ ...INITIAL_HOLDINGS[0], underlying: [{ ticker: 'X', name: 'X', percentage: 1, country: 'Mars' }] }]));
  assert.ok(!isHoldingList({ holdings: [] }));

  assert.ok(isDepositTarget({ bucket: 'TFSA', holdingId: null }));
  assert.ok(isDepositTarget({ bucket: 'ZAR', holdingId: 'h-cpi' }));
  assert.ok(!isDepositTarget({ bucket: 'TFSA' }));

  assert.ok(isAmountRecord(['monthly', 'annual'] as const)({ monthly: 3833.33, annual: 46_000 }));
  assert.ok(!isAmountRecord(['monthly', 'annual'] as const)({ monthly: -1, annual: 46_000 }));
  assert.ok(isOneOf(['compounder', 'deposit', 'stress'] as const)('deposit'));
  assert.ok(!isOneOf(['compounder', 'deposit', 'stress'] as const)('router'));
  assert.ok(!isFiniteNumber(Number.NaN));
});
