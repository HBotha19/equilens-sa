import { KeyValueStorage, browserStorage } from './persistence';

/*
 * On-device accounts. There is no server: an account, its password hash and its portfolio live in
 * this browser's storage only, so they don't follow the user to another device. The password keeps
 * other people using this browser out of the account's view; it does not encrypt the saved data.
 */

export interface LocalAccount {
  name: string;
  email: string; // normalised: trimmed and lower case
  salt: string; // hex
  passwordHash: string; // hex PBKDF2-SHA256
  createdAt: string;
}

export type Session = { kind: 'guest' } | { kind: 'account'; email: string };

export type AccountErrorCode = 'invalid' | 'exists' | 'not_found' | 'wrong_password' | 'unavailable';
export type AccountResult = { ok: true; account: LocalAccount } | { ok: false; error: string; code: AccountErrorCode };

const capitalise = (word: string) => (word ? word[0].toUpperCase() + word.slice(1) : word);

/** A first name from the email when none is given: "lerato.mokoena42@..." -> "Lerato", "heinz_botha0@..." -> "Heinz" */
export function nameFromEmail(email: string): string {
  const first = normalizeEmail(email).split('@')[0].split(/[._+\-\d]+/).find(Boolean) ?? '';
  return capitalise(first) || 'Investor';
}

/** Only the first word of a typed name: "Heinz Botha" -> "Heinz"; empty when nothing usable was typed */
export const firstNameOnly = (name: string) => capitalise(name.trim().split(/\s+/)[0]?.replace(/[^\p{L}\p{M}'-]/gu, '') ?? '');

/** The default handle for a name: "Heinz" -> "@heinz" (a digit suffix is added only to resolve a duplicate) */
export const handleFromName = (name: string) =>
  `@${(name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9_]/g, '') || 'investor').slice(0, 24).padEnd(2, '_')}`;

const ACCOUNTS_KEY = 'equilens:accounts';
const SESSION_KEY = 'equilens:session';
const PBKDF2_ITERATIONS = 150_000;
export const MIN_PASSWORD_LENGTH = 6;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(email));

/** Every saved value of an account lives under this prefix, so accounts never see each other's data */
export const accountNamespace = (email: string) => `equilens_account_${normalizeEmail(email)}:`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isAccount = (value: unknown): value is LocalAccount =>
  isRecord(value) &&
  ['name', 'email', 'salt', 'passwordHash', 'createdAt'].every((field) => typeof value[field] === 'string');

export function loadAccounts(storage: KeyValueStorage | null = browserStorage()): LocalAccount[] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(ACCOUNTS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isAccount) : [];
  } catch {
    return [];
  }
}

function saveAccounts(accounts: LocalAccount[], storage: KeyValueStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
    return true;
  } catch {
    return false;
  }
}

/** The saved session, or null (show the sign-in screen). An account session needs its account to still exist */
export function loadSession(storage: KeyValueStorage | null = browserStorage()): Session | null {
  if (!storage) return null;
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SESSION_KEY) ?? 'null');
    if (!isRecord(parsed)) return null;
    if (parsed.kind === 'guest') return { kind: 'guest' };
    if (parsed.kind === 'account' && typeof parsed.email === 'string') {
      const email = normalizeEmail(parsed.email);
      return loadAccounts(storage).some((a) => a.email === email) ? { kind: 'account', email } : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null, storage: KeyValueStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    if (session) storage.setItem(SESSION_KEY, JSON.stringify(session));
    else storage.removeItem(SESSION_KEY);
  } catch {
    // Blocked storage: the session lasts until the page closes
  }
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16)));

const subtleCrypto = () => (typeof crypto !== 'undefined' && crypto.subtle ? crypto.subtle : null);
const NO_CRYPTO = "This browser can't protect a password on this page (it needs a secure https address).";

export async function hashPassword(password: string, saltHex: string): Promise<string> {
  const subtle = subtleCrypto();
  if (!subtle) throw new Error(NO_CRYPTO);
  const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: PBKDF2_ITERATIONS },
    key,
    256
  );
  return toHex(new Uint8Array(bits));
}

export async function createAccount(
  input: { name?: string; email: string; password: string },
  storage: KeyValueStorage | null = browserStorage(),
  now = new Date()
): Promise<AccountResult> {
  // Email and password are all an account needs; the display name comes from the email unless one is given
  const name = firstNameOnly(input.name ?? '') || nameFromEmail(input.email);
  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) return { ok: false, error: 'Enter a valid email address.', code: 'invalid' };
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`, code: 'invalid' };
  }
  const accounts = loadAccounts(storage);
  if (accounts.some((a) => a.email === email)) {
    return { ok: false, error: 'An account with this email already exists on this device. Sign in instead.', code: 'exists' };
  }
  if (!subtleCrypto()) return { ok: false, error: NO_CRYPTO, code: 'unavailable' };
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const account: LocalAccount = { name, email, salt, passwordHash: await hashPassword(input.password, salt), createdAt: now.toISOString() };
  if (!saveAccounts([...accounts, account], storage)) {
    return { ok: false, error: "This browser isn't letting EquiLens save anything (private browsing or blocked site data).", code: 'unavailable' };
  }
  return { ok: true, account };
}

export async function signIn(
  input: { email: string; password: string },
  storage: KeyValueStorage | null = browserStorage()
): Promise<AccountResult> {
  const email = normalizeEmail(input.email);
  const account = loadAccounts(storage).find((a) => a.email === email);
  if (!account) {
    return {
      ok: false,
      error: 'No EquiLens account with this email in this browser yet. Accounts are kept in the browser they were created in, so set it up here with the same email and password.',
      code: 'not_found',
    };
  }
  if (!subtleCrypto()) return { ok: false, error: NO_CRYPTO, code: 'unavailable' };
  const hash = await hashPassword(input.password, account.salt);
  if (hash !== account.passwordHash) return { ok: false, error: 'Incorrect password — please try again.', code: 'wrong_password' };
  return { ok: true, account };
}

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';
