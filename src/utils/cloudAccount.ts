import { appUrl, supabase } from './supabase';
import { MIN_PASSWORD_LENGTH, firstNameOnly, handleFromName, isValidEmail, nameFromEmail, normalizeEmail } from './accounts';

/*
 * Real EquiLens accounts on Supabase Auth: email and password, a confirmation email before the
 * account works, and a password-reset email. The account's profile (display name and handle) is
 * made by the database when the account is created (supabase/schema.sql).
 */

export interface CloudAccount {
  id: string; // Supabase user id
  email: string;
  name: string; // profiles.display_name: the one name shown everywhere
  handle: string; // profiles.handle, e.g. "@heinz": the one handle shown everywhere
  avatarUrl: string | null; // public profile photo (a small data: URL), or null for the initial
  targetGoalZar: number; // the Profile roadmap's milestone goal
}

export const DEFAULT_GOAL_ZAR = 1_000_000;
export const HANDLE_RE = /^@[a-z0-9_]{2,30}$/;

/** "Heinz_SA" or "@heinz_sa" -> "@heinz_sa" (validate with HANDLE_RE) */
export const normalizeHandle = (input: string) => `@${input.trim().replace(/^@+/, '').toLowerCase()}`;

export type CloudErrorCode =
  | 'invalid'
  | 'exists'
  | 'wrong_password'
  | 'not_confirmed'
  | 'rate_limited'
  | 'network'
  | 'unavailable'
  | 'unknown';

export type CloudResult<T = void> = { ok: true; value: T } | { ok: false; error: string; code: CloudErrorCode };

interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
}

/** Plain-language messages for Supabase Auth errors, by their stable codes first */
export function describeAuthError(error: AuthErrorLike | null | undefined): { error: string; code: CloudErrorCode } {
  const code = error?.code ?? '';
  const message = (error?.message ?? '').toLowerCase();
  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return { error: 'Incorrect email or password — please try again.', code: 'wrong_password' };
  }
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return { error: 'Confirm your email first: tap the link we sent you, then sign in.', code: 'not_confirmed' };
  }
  if (code === 'user_already_exists' || message.includes('already registered')) {
    return { error: 'An account with this email already exists. Sign in instead.', code: 'exists' };
  }
  if (code === 'weak_password' || message.includes('password should be')) {
    return { error: `Use a stronger password of at least ${MIN_PASSWORD_LENGTH} characters.`, code: 'invalid' };
  }
  if (code === 'email_address_invalid' || message.includes('invalid format') || message.includes('email address')) {
    return { error: 'Enter a valid email address.', code: 'invalid' };
  }
  if (code.startsWith('over_') || error?.status === 429 || message.includes('rate limit')) {
    return { error: 'Too many emails or attempts just now. Wait a few minutes and try again.', code: 'rate_limited' };
  }
  if (code === 'same_password') {
    return { error: 'Choose a password different from your old one.', code: 'invalid' };
  }
  if (error?.name === 'AuthRetryableFetchError' || message.includes('fetch') || message.includes('network')) {
    return { error: "EquiLens can't reach the sign-in service. Check your connection and try again.", code: 'network' };
  }
  return { error: error?.message || 'Something went wrong. Try again in a moment.', code: 'unknown' };
}

const unavailable = <T>(): CloudResult<T> => ({ ok: false, error: 'Accounts are not set up in this version of EquiLens.', code: 'unavailable' });

const checkInput = (email: string, password: string): CloudResult<never> | null => {
  if (!isValidEmail(email)) return { ok: false, error: 'Enter a valid email address.', code: 'invalid' };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`, code: 'invalid' };
  }
  return null;
};

/**
 * 'signedIn' when the project doesn't ask for confirmation, else 'checkEmail'. The first name and
 * milestone goal travel with the sign-up, and the database puts them on the new profile.
 */
export async function cloudSignUp(
  email: string,
  password: string,
  extras: { firstName?: string; targetGoalZar?: number } = {}
): Promise<CloudResult<'signedIn' | 'checkEmail'>> {
  if (!supabase) return unavailable();
  const invalid = checkInput(email, password);
  if (invalid) return invalid;
  const firstName = firstNameOnly(extras.firstName ?? '');
  const goal = extras.targetGoalZar && Number.isFinite(extras.targetGoalZar) ? Math.round(extras.targetGoalZar) : DEFAULT_GOAL_ZAR;
  const { data, error } = await supabase.auth.signUp({
    email: normalizeEmail(email),
    password,
    options: { emailRedirectTo: appUrl(), data: { first_name: firstName || null, target_goal_zar: goal } },
  });
  if (error) return { ok: false, ...describeAuthError(error) };
  // With confirmation on, Supabase answers an existing email with a user that has no identities
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return { ok: false, error: 'An account with this email already exists. Sign in instead.', code: 'exists' };
  }
  return { ok: true, value: data.session ? 'signedIn' : 'checkEmail' };
}

export async function cloudSignIn(email: string, password: string): Promise<CloudResult> {
  if (!supabase) return unavailable();
  if (!isValidEmail(email)) return { ok: false, error: 'Enter a valid email address.', code: 'invalid' };
  const { error } = await supabase.auth.signInWithPassword({ email: normalizeEmail(email), password });
  return error ? { ok: false, ...describeAuthError(error) } : { ok: true, value: undefined };
}

export async function resendConfirmation(email: string): Promise<CloudResult> {
  if (!supabase) return unavailable();
  const { error } = await supabase.auth.resend({ type: 'signup', email: normalizeEmail(email), options: { emailRedirectTo: appUrl() } });
  return error ? { ok: false, ...describeAuthError(error) } : { ok: true, value: undefined };
}

export async function sendPasswordReset(email: string): Promise<CloudResult> {
  if (!supabase) return unavailable();
  if (!isValidEmail(email)) return { ok: false, error: 'Enter a valid email address.', code: 'invalid' };
  const { error } = await supabase.auth.resetPasswordForEmail(normalizeEmail(email), { redirectTo: appUrl() });
  return error ? { ok: false, ...describeAuthError(error) } : { ok: true, value: undefined };
}

export async function updatePassword(password: string): Promise<CloudResult> {
  if (!supabase) return unavailable();
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`, code: 'invalid' };
  }
  const { error } = await supabase.auth.updateUser({ password });
  return error ? { ok: false, ...describeAuthError(error) } : { ok: true, value: undefined };
}

export async function cloudSignOut(): Promise<void> {
  await supabase?.auth.signOut().catch(() => undefined);
}

interface ProfileRow {
  display_name?: string;
  handle?: string;
  avatar_url?: string | null;
  target_goal_zar?: number | string | null;
}

/** The signed-in person's account: their profile row, or a name made from the email while offline */
export async function loadCloudAccount(user: { id: string; email?: string | null }): Promise<CloudAccount> {
  const email = user.email ?? '';
  const fallbackName = nameFromEmail(email);
  const fallback: CloudAccount = {
    id: user.id,
    email,
    name: fallbackName,
    handle: handleFromName(fallbackName),
    avatarUrl: null,
    targetGoalZar: DEFAULT_GOAL_ZAR,
  };
  if (!supabase) return fallback;
  let { data, error } = await supabase
    .from('profiles')
    .select('display_name, handle, avatar_url, target_goal_zar')
    .eq('id', user.id)
    .maybeSingle();
  if (error) {
    // The photo and goal columns arrive with supabase/schema.sql; until it runs, read the rest
    ({ data, error } = await supabase.from('profiles').select('display_name, handle').eq('id', user.id).maybeSingle());
  }
  const row = data as ProfileRow | null;
  if (!row?.display_name || !row.handle) return fallback;
  const goal = Number(row.target_goal_zar);
  return {
    ...fallback,
    name: row.display_name,
    handle: row.handle,
    avatarUrl: typeof row.avatar_url === 'string' && row.avatar_url ? row.avatar_url : null,
    targetGoalZar: Number.isFinite(goal) && goal > 0 ? goal : DEFAULT_GOAL_ZAR,
  };
}

export interface ProfilePatch {
  displayName?: string;
  handle?: string;
  avatarUrl?: string | null;
  targetGoalZar?: number;
}

/** Checks a profile change before it is saved: name 1-60 characters, handle @a-z0-9_ (2-30), goal R10k-R1tn */
export function validateProfilePatch(patch: ProfilePatch): string | null {
  if (patch.displayName !== undefined) {
    const name = patch.displayName.trim();
    if (!name || name.length > 60) return 'Enter a name of 1 to 60 characters.';
  }
  if (patch.handle !== undefined && !HANDLE_RE.test(normalizeHandle(patch.handle))) {
    return 'Handles use 2 to 30 lowercase letters, numbers or underscores, like @thando.';
  }
  if (patch.targetGoalZar !== undefined && !(patch.targetGoalZar >= 10_000 && patch.targetGoalZar <= 1e12)) {
    return 'Choose a goal between R10 000 and R1 trillion.';
  }
  if (patch.avatarUrl && patch.avatarUrl.length > 150_000) return 'That photo is too large. Try another one.';
  return null;
}

/** Saves the signed-in person's public profile: name, handle (must be free), photo or goal */
export async function updateProfile(userId: string, patch: ProfilePatch): Promise<CloudResult> {
  if (!supabase) return unavailable();
  const problem = validateProfilePatch(patch);
  if (problem) return { ok: false, error: problem, code: 'invalid' };
  const row: Record<string, unknown> = {};
  if (patch.displayName !== undefined) row.display_name = patch.displayName.trim();
  if (patch.handle !== undefined) {
    row.handle = normalizeHandle(patch.handle);
    // Profiles are private, so the database answers "taken or not" (handle_taken) and nothing more.
    // Before that function exists, the older lookup still works; the unique index is the last word either way
    const check = await supabase.rpc('handle_taken', { wanted: row.handle });
    let taken = check.error ? false : check.data === true;
    if (check.error) {
      const { data } = await supabase.from('profiles').select('id').eq('handle', row.handle).neq('id', userId).limit(1);
      taken = !!data && data.length > 0;
    }
    if (taken) return { ok: false, error: `${row.handle} is taken. Try another handle.`, code: 'exists' };
  }
  if (patch.avatarUrl !== undefined) row.avatar_url = patch.avatarUrl;
  if (patch.targetGoalZar !== undefined) row.target_goal_zar = Math.round(patch.targetGoalZar);
  const { error } = await supabase.from('profiles').update(row).eq('id', userId);
  if (!error) return { ok: true, value: undefined };
  if (error.code === '23505') return { ok: false, error: `${row.handle ?? 'That handle'} is taken. Try another handle.`, code: 'exists' };
  if (error.code === '42703' || error.code === 'PGRST204') {
    return { ok: false, error: 'Profile photos and goals need the latest database update (supabase/schema.sql).', code: 'unavailable' };
  }
  return { ok: false, ...describeAuthError(error) };
}
