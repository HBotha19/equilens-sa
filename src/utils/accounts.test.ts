import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountNamespace,
  createAccount,
  initialsOf,
  nameFromEmail,
  firstNameOnly,
  handleFromName,
  loadAccounts,
  loadSession,
  saveSession,
  signIn,
} from './accounts';
import { KeyValueStorage, loadStored, saveStored, isHoldingList } from './persistence';
import { INITIAL_HOLDINGS } from './portfolioMath';

const memoryStorage = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
};

test('Accounts are created and signed in on the device, with a salted password hash', async () => {
  const storage = memoryStorage();
  const created = await createAccount({ name: '  Lerato   Mokoena ', email: ' Lerato@Example.com ', password: 'secret12' }, storage);
  assert.ok(created.ok);
  if (!created.ok) return;
  assert.equal(created.account.name, 'Lerato'); // first name only
  assert.equal(created.account.email, 'lerato@example.com');
  assert.match(created.account.passwordHash, /^[0-9a-f]{64}$/);
  assert.ok(![...storage.data.values()].some((v) => v.includes('secret12')), 'the password itself is never stored');

  assert.equal((await signIn({ email: 'LERATO@example.com', password: 'secret12' }, storage)).ok, true);
  const wrong = await signIn({ email: 'lerato@example.com', password: 'Secret12' }, storage);
  assert.deepEqual(wrong, { ok: false, error: 'Incorrect password — please try again.', code: 'wrong_password' });
  // A new phone has no account yet: Sign In says so with a code the screen turns into "Create it on this device"
  const missing = await signIn({ email: 'nobody@example.com', password: 'secret12' }, storage);
  assert.equal(missing.ok === false && missing.code, 'not_found');

  // Same email twice, bad email, short password
  assert.equal((await createAccount({ email: 'lerato@example.com', password: 'secret12' }, storage)).ok, false);
  assert.equal((await createAccount({ email: 'not-an-email', password: 'secret12' }, storage)).ok, false);
  assert.equal((await createAccount({ email: 'l@example.com', password: '12345' }, storage)).ok, false);
  assert.equal(loadAccounts(storage).length, 1);
  assert.equal(initialsOf('Lerato Mokoena'), 'LM');

  // Email and password are enough: the display name comes from the email
  const emailOnly = await createAccount({ email: 'sipho.dlamini42@example.com', password: 'secret12' }, storage);
  assert.equal(emailOnly.ok && emailOnly.account.name, 'Sipho');
  // First name only: never the surname or trailing digits
  assert.equal(nameFromEmail('heinz_botha0@example.com'), 'Heinz');
  assert.equal(nameFromEmail('heinz.botha@example.com'), 'Heinz');
  assert.equal(nameFromEmail('heinzbotha0@example.com'), 'Heinzbotha');
  assert.equal(nameFromEmail('12345@example.com'), 'Investor');
  assert.equal(firstNameOnly('  heinz Botha '), 'Heinz');
  assert.equal(firstNameOnly('Zoë'), 'Zoë');
  assert.equal(handleFromName('Heinz'), '@heinz');
  assert.equal(handleFromName('Zoë'), '@zoe');
  assert.equal(handleFromName(''), '@investor');
});

test('Sessions survive a reload, and an account session needs its account', async () => {
  const storage = memoryStorage();
  assert.equal(loadSession(storage), null);
  saveSession({ kind: 'guest' }, storage);
  assert.deepEqual(loadSession(storage), { kind: 'guest' });

  saveSession({ kind: 'account', email: 'ghost@example.com' }, storage);
  assert.equal(loadSession(storage), null, 'no such account on this device');

  await createAccount({ name: 'Sipho', email: 'sipho@example.com', password: 'secret12' }, storage);
  saveSession({ kind: 'account', email: 'Sipho@example.com' }, storage);
  assert.deepEqual(loadSession(storage), { kind: 'account', email: 'sipho@example.com' });
  saveSession(null, storage);
  assert.equal(loadSession(storage), null);
});

test('Each account has its own storage namespace and starts with an empty portfolio', () => {
  const storage = memoryStorage();
  const a = accountNamespace('Lerato@example.com');
  const b = accountNamespace('sipho@example.com');
  assert.equal(a, 'equilens_account_lerato@example.com:');

  // The demo's saved holdings never leak into an account; a new account reads its empty default
  saveStored('holdings', INITIAL_HOLDINGS.slice(0, 2), [], storage);
  assert.deepEqual(loadStored('holdings', [], isHoldingList, storage, a), []);

  saveStored('holdings', INITIAL_HOLDINGS.slice(0, 1), [], storage, a);
  assert.equal(loadStored('holdings', [], isHoldingList, storage, a).length, 1);
  assert.deepEqual(loadStored('holdings', [], isHoldingList, storage, b), []);
});
