import test from 'node:test';
import assert from 'node:assert/strict';
import { entriesFromRow, hasPortfolioData, readNamespace, rowFromEntries, writeNamespace, cloudNamespace } from './portfolioSync';
import { describeAuthError, normalizeHandle, validateProfilePatch } from './cloudAccount';
import { clampView, cropRect, zoomView } from './avatar';
import { INITIAL_HOLDINGS } from './portfolioMath';

// A Storage-like map with key()/length, as localStorage has
const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

test('Portfolio sync: what a browser saved becomes the private row, and back, defaults left out', () => {
  const prefix = cloudNamespace('user-1');
  assert.equal(prefix, 'equilens_cloud_user-1:');
  const storage = memoryStorage();
  storage.setItem(prefix + 'holdings', JSON.stringify(INITIAL_HOLDINGS.slice(0, 1)));
  storage.setItem(prefix + 'cashByBucket', JSON.stringify({ TFSA: 0, ZAR: 0, USD: 5.92 }));
  storage.setItem(prefix + 'privacyMode', 'true');
  storage.setItem(prefix + 'sim.horizonYears', '25');
  storage.setItem(prefix + 'community.authorId', '"browser-only"');
  storage.setItem('equilens_cloud_someone-else:holdings', '[]');

  const row = rowFromEntries(readNamespace(prefix, storage));
  assert.equal((row.holdings as unknown[]).length, 1);
  assert.deepEqual(row.cash_by_bucket, { TFSA: 0, ZAR: 0, USD: 5.92 });
  assert.deepEqual(row.sync_info, {});
  assert.deepEqual(row.settings, { privacyMode: true, 'sim.horizonYears': 25 }); // never the browser-only id
  assert.equal(hasPortfolioData(row), true);

  // Another device: the row replaces whatever was there, keeping its own device-only keys
  const phone = memoryStorage();
  phone.setItem(prefix + 'sim.view', '"stress"');
  phone.setItem(prefix + 'community.authorId', '"phone-id"');
  writeNamespace(prefix, entriesFromRow(row), phone);
  assert.deepEqual(Object.keys(readNamespace(prefix, phone)).sort(), ['cashByBucket', 'community.authorId', 'holdings', 'privacyMode', 'sim.horizonYears']);
  assert.equal(phone.getItem(prefix + 'community.authorId'), '"phone-id"');

  // A brand-new account's row holds nothing worth restoring
  const empty = { holdings: [], cash_by_bucket: { TFSA: 0, ZAR: 0, USD: 0 }, sync_info: {}, settings: {} };
  assert.equal(hasPortfolioData(empty), false);
  assert.deepEqual(entriesFromRow(empty), {});
  assert.equal(hasPortfolioData(null), false);
});

test('Sign-in errors read as plain language', () => {
  assert.equal(describeAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' }).code, 'wrong_password');
  assert.equal(describeAuthError({ code: 'email_not_confirmed' }).code, 'not_confirmed');
  assert.equal(describeAuthError({ message: 'User already registered' }).code, 'exists');
  assert.equal(describeAuthError({ code: 'over_email_send_rate_limit', status: 429 }).code, 'rate_limited');
  assert.equal(describeAuthError({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' }).code, 'network');
  assert.equal(describeAuthError({ message: 'Something odd' }).error, 'Something odd');
});

test('Profile edits: handles are normalised and checked, names and goals stay in range', () => {
  assert.equal(normalizeHandle('  @@Heinz_SA '), '@heinz_sa');
  assert.equal(validateProfilePatch({ displayName: 'Heinz', handle: 'heinz', targetGoalZar: 2_500_000 }), null);
  assert.match(validateProfilePatch({ handle: 'h' }) ?? '', /2 to 30/);
  assert.match(validateProfilePatch({ handle: 'heinz botha' }) ?? '', /2 to 30/);
  assert.match(validateProfilePatch({ displayName: '   ' }) ?? '', /1 to 60/);
  assert.match(validateProfilePatch({ targetGoalZar: 500 }) ?? '', /R10 000/);
  assert.match(validateProfilePatch({ avatarUrl: `data:image/webp;base64,${'A'.repeat(150_001)}` }) ?? '', /too large/);
  assert.equal(validateProfilePatch({ avatarUrl: null }), null); // removing the photo
});

test('Photo crop: the photo always covers the circle, and the crop follows drag and zoom', () => {
  // A 1000 x 2000 portrait in a 300 px viewport: it covers the width, with 300 px of height to spare
  assert.deepEqual(cropRect(1000, 2000, 300, { zoom: 1, offsetX: 0, offsetY: 0 }), { sx: 0, sy: 500, side: 1000 });
  // Dragging down shows the top (where the hair is); it stops where the top edge reaches the circle's square
  assert.deepEqual(clampView(1000, 2000, 300, { zoom: 1, offsetX: 50, offsetY: 9999 }), { zoom: 1, offsetX: 0, offsetY: 150 });
  assert.deepEqual(cropRect(1000, 2000, 300, { zoom: 1, offsetX: 0, offsetY: 150 }), { sx: 0, sy: 0, side: 1000 });
  // Zooming in 2x shows half as much, still centred
  assert.deepEqual(cropRect(1000, 2000, 300, { zoom: 2, offsetX: 0, offsetY: 0 }), { sx: 250, sy: 750, side: 500 });
  // Zooming in keeps the middle of the circle in the middle: the head the user dragged into view stays there
  const zoomed = clampView(1000, 2000, 300, zoomView({ zoom: 1, offsetX: 0, offsetY: 150 }, 2));
  assert.deepEqual(zoomed, { zoom: 2, offsetX: 0, offsetY: 300 });
  assert.deepEqual(cropRect(1000, 2000, 300, zoomed), { sx: 250, sy: 250, side: 500 }); // centre still y = 500
  // Zoom stays between 1x and 4x
  assert.equal(zoomView({ zoom: 1, offsetX: 0, offsetY: 0 }, 9).zoom, 4);
  assert.equal(clampView(1000, 1000, 300, { zoom: 9, offsetX: 0, offsetY: 0 }).zoom, 4);
  assert.equal(clampView(1000, 1000, 300, { zoom: 0.2, offsetX: 0, offsetY: 0 }).zoom, 1);
});
