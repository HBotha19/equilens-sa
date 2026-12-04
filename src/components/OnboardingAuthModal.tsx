import React, { useMemo, useState } from 'react';
import { Eye, EyeOff, Layers, Landmark, Lock, ArrowRight, Sparkles, ShieldCheck, MailCheck } from 'lucide-react';
import { SegmentedControl } from './SegmentedControl';
import { LocalAccount, MIN_PASSWORD_LENGTH, accountNamespace, createAccount, isValidEmail, loadAccounts, signIn } from '../utils/accounts';
import { DEFAULT_GOAL_ZAR, cloudSignIn, cloudSignUp, resendConfirmation, sendPasswordReset, updatePassword } from '../utils/cloudAccount';
import { browserStorage, saveStored, wasSignedInHere } from '../utils/persistence';
import { GoalPicker } from './GoalPicker';
import { TFSA_ANNUAL_LIMIT, TFSA_LIFETIME_LIMIT, randFigure } from '../utils/sarsTaxConfig';
import { PrivacyProofBadge } from './PrivacyProofBadge';

export type AuthMode = 'create' | 'signIn' | 'forgot' | 'newPassword';

interface OnboardingAuthModalProps {
  // true: real accounts (Supabase), working on every device; false: browser-only accounts
  cloud?: boolean;
  initialMode?: AuthMode;
  initialEmail?: string;
  notice?: string; // shown above the form, e.g. why a browser-only account must sign in again
  demoTotalZar: number; // the sample portfolio's value, for the demo button
  onSignedIn?: (account: LocalAccount) => void; // browser-only accounts; real ones sign in through Supabase
  onPasswordUpdated?: () => void;
  onExploreDemo: () => void;
}

// Plain words for first-time investors: what it shows, never what to buy
const FEATURES = [
  {
    icon: Layers,
    tint: 'bg-[#007AFF]/10 text-[#007AFF]',
    title: 'What you really own',
    body: 'Your ETFs unpacked into the companies inside them, across your TFSA, ZAR and USD accounts',
  },
  {
    icon: Landmark,
    tint: 'bg-[#34C759]/10 text-[#248A3D]',
    title: 'TFSA limits and SARS figures',
    body: `How much of the ${randFigure(TFSA_ANNUAL_LIMIT)} a year and ${randFigure(TFSA_LIFETIME_LIMIT)} lifetime you have used (SARS taxes anything over at 40%), and your tax return figures from your IT3 certificates`,
  },
  {
    icon: Lock,
    tint: 'bg-[#FF9500]/10 text-[#C93400]',
    title: 'Private by design',
    body: 'Statements are read on your phone; your ID and account numbers are removed first',
  },
];

const fieldClass =
  'w-full bg-[#767680]/10 rounded-xl px-3.5 py-2.5 text-[15px] text-black placeholder-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF]/40';
const primaryButton =
  'w-full py-3 rounded-full bg-[#007AFF] text-white text-[15px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-50';
const secondaryButton =
  'w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-50';

type Panel = { kind: 'checkEmail'; email: string } | { kind: 'resetSent'; email: string } | null;

/**
 * The first screen without a session: the "Portfolio & Tax Blindness" pitch, then a real account
 * (email and password, confirmed by email, the same on every device) or the sample demo.
 */
export const OnboardingAuthModal: React.FC<OnboardingAuthModalProps> = ({
  cloud = false,
  initialMode,
  initialEmail = '',
  notice,
  demoTotalZar,
  onSignedIn,
  onPasswordUpdated,
  onExploreDemo,
}) => {
  const savedAccounts = useMemo(() => (cloud ? [] : loadAccounts()), [cloud]);
  // Someone who has signed in here before gets Sign In first, above the pitch
  const returning = useMemo(() => cloud && wasSignedInHere(), [cloud]);
  const [mode, setMode] = useState<AuthMode>(initialMode ?? (savedAccounts.length > 0 || returning ? 'signIn' : 'create'));
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  // Create Account is two quick steps: name, email and password, then the milestone goal
  const [createStep, setCreateStep] = useState<'details' | 'goal'>('details');
  const [goal, setGoal] = useState(DEFAULT_GOAL_ZAR);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<{ message: string; code: string | null } | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);

  const demoLabel = `Explore R${Math.floor(demoTotalZar / 1000)}k Interactive Demo`;

  const guarded = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await work();
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : String(err), code: null });
    } finally {
      setBusy(false);
    }
  };

  const submitCloud = () =>
    guarded(async () => {
      if (mode === 'create') {
        const result = await cloudSignUp(email, password, { firstName, targetGoalZar: goal });
        if (!result.ok) setError({ message: result.error, code: result.code });
        else if (result.value === 'checkEmail') setPanel({ kind: 'checkEmail', email: email.trim() });
        // 'signedIn': the app opens by itself as Supabase reports the session
      } else if (mode === 'signIn') {
        const result = await cloudSignIn(email, password);
        if (!result.ok) setError({ message: result.error, code: result.code });
      } else if (mode === 'forgot') {
        const result = await sendPasswordReset(email);
        if (!result.ok) setError({ message: result.error, code: result.code });
        else setPanel({ kind: 'resetSent', email: email.trim() });
      } else {
        const result = await updatePassword(password);
        if (!result.ok) setError({ message: result.error, code: result.code });
        else onPasswordUpdated?.();
      }
    });

  // Browser-only accounts (builds without the Supabase project); `asCreate` sets one up here
  const submitLocal = (asCreate: boolean) =>
    guarded(async () => {
      const result = asCreate ? await createAccount({ name: firstName, email, password }) : await signIn({ email, password });
      if (result.ok && asCreate) {
        saveStored('profile.targetGoalZar', goal, DEFAULT_GOAL_ZAR, browserStorage(), accountNamespace(result.account.email));
      }
      if (result.ok) onSignedIn?.(result.account);
      else setError({ message: result.error, code: result.code });
    });

  const resend = (address: string) =>
    guarded(async () => {
      const result = await resendConfirmation(address);
      if (result.ok) setInfo(`Sent again to ${address}. Check your spam folder too.`);
      else setError({ message: result.error, code: result.code });
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'create' && createStep === 'details') {
      // Check the details here, then ask for the goal before the account is created
      if (!isValidEmail(email)) return setError({ message: 'Enter a valid email address.', code: 'invalid' });
      if (password.length < MIN_PASSWORD_LENGTH) {
        return setError({ message: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`, code: 'invalid' });
      }
      setError(null);
      setCreateStep('goal');
      return;
    }
    if (cloud) void submitCloud();
    else void submitLocal(mode === 'create');
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setCreateStep('details');
    setError(null);
    setInfo(null);
    setPanel(null);
  };

  const showPasswordField = mode !== 'forgot';
  const title = mode === 'forgot' ? 'Reset your password' : mode === 'newPassword' ? 'Choose a new password' : null;

  return (
    <div className="min-h-screen bg-[#F2F2F7] text-black font-sans px-4 pt-[max(env(safe-area-inset-top),2rem)] pb-10">
      <main className="max-w-md mx-auto flex flex-col gap-5 animate-fadeIn">
        {/* Hero */}
        <section className="flex flex-col gap-3 pt-2">
          <span className="self-start inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0040DD] bg-[#007AFF]/10 px-2.5 py-1 rounded-full">
            <Sparkles className="w-3 h-3" />
            EquiLens SA • For EasyEquities investors
          </span>
          <h1 className="text-[32px] leading-[1.08] font-bold tracking-tight">See what you really own, and where you stand with SARS.</h1>
          <p className="text-[15px] leading-snug text-[#3C3C43]/75">
            Upload your EasyEquities statements and tax certificates. EquiLens shows the companies inside your ETFs, how much of
            your tax-free savings limits you have used, and the figures your tax return asks for. Facts only, never tips.{' '}
            {cloud
              ? 'Your statements unlock on your device; your portfolio is saved privately to your account.'
              : 'All of it on your device.'}
          </p>
        </section>

        {/* Three compact feature cards */}
        <ul className="grid gap-2 sm:grid-cols-3" aria-label="What EquiLens does">
          {FEATURES.map(({ icon: Icon, tint, title: featureTitle, body }) => (
            <li key={featureTitle} className="ios-card p-3 flex sm:flex-col items-start gap-3">
              <span className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 ${tint}`}>
                <Icon className="w-[18px] h-[18px]" />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold leading-tight">{featureTitle}</span>
                <span className="block text-[12px] text-[#8E8E93] leading-snug mt-0.5">{body}</span>
              </span>
            </li>
          ))}
        </ul>
        <PrivacyProofBadge tone="card" />

        {/* Account */}
        <section
          className={`ios-card p-4 space-y-3 ${returning ? 'order-first' : ''}`}
          aria-label={title ?? (mode === 'create' ? 'Create account' : 'Sign in')}
        >
          {returning && mode === 'signIn' && !panel && <h1 className="text-[22px] font-bold tracking-tight">Welcome back</h1>}
          {notice && <p className="text-[12px] text-black bg-[#007AFF]/10 rounded-xl px-3 py-2 leading-snug">{notice}</p>}

          {panel ? (
            <div className="space-y-3 text-center py-2" role="status">
              <span className="w-12 h-12 rounded-full bg-[#34C759]/12 text-[#248A3D] mx-auto flex items-center justify-center">
                <MailCheck className="w-6 h-6" />
              </span>
              <h2 className="text-[17px] font-semibold">Check your email</h2>
              <p className="text-[13px] text-[#3C3C43]/80 leading-snug">
                {panel.kind === 'checkEmail'
                  ? `We sent a confirmation link to ${panel.email}. Tap it to finish creating your account: EquiLens opens signed in.`
                  : `We sent a password reset link to ${panel.email}. Tap it to choose a new password.`}
              </p>
              {info && <p className="text-[12px] text-[#248A3D]">{info}</p>}
              {error && <p className="text-[12px] text-[#D70015]">{error.message}</p>}
              {panel.kind === 'checkEmail' && (
                <button type="button" onClick={() => void resend(panel.email)} disabled={busy} className={secondaryButton}>
                  Resend the email
                </button>
              )}
              <button type="button" onClick={() => switchMode('signIn')} className="text-[13px] font-semibold text-[#007AFF] cursor-pointer">
                Back to Sign In
              </button>
            </div>
          ) : (
            <>
              {title ? (
                <h2 className="text-[17px] font-semibold">{title}</h2>
              ) : (
                <SegmentedControl
                  ariaLabel="Account"
                  options={[
                    { value: 'create', label: 'Create Account' },
                    { value: 'signIn', label: 'Sign In' },
                  ]}
                  value={mode as 'create' | 'signIn'}
                  onChange={switchMode}
                />
              )}

              {mode === 'signIn' && savedAccounts.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">On this device</span>
                  <div className="flex flex-wrap gap-1.5">
                    {savedAccounts.map((account) => (
                      <button
                        key={account.email}
                        type="button"
                        onClick={() => {
                          setEmail(account.email);
                          setError(null);
                        }}
                        className={`px-3 py-1.5 rounded-full text-[12px] font-semibold cursor-pointer transition-colors ${
                          email.trim().toLowerCase() === account.email ? 'bg-[#007AFF] text-white' : 'bg-[#767680]/12 text-black'
                        }`}
                      >
                        {account.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <form className="space-y-2.5" onSubmit={submit} noValidate>
                {mode === 'create' && createStep === 'goal' ? (
                  <div className="space-y-2.5">
                    <div>
                      <h2 className="text-[17px] font-semibold">What is your portfolio milestone goal?</h2>
                      <p className="text-[12px] text-[#8E8E93]">Your Profile roadmap tracks it. Change it any time in Settings.</p>
                    </div>
                    <GoalPicker value={goal} onChange={setGoal} disabled={busy} />
                  </div>
                ) : (
                  <>
                {mode === 'create' && (
                  <input
                    type="text"
                    aria-label="First name"
                    placeholder="First name, e.g. Thando"
                    autoComplete="given-name"
                    autoCapitalize="words"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className={fieldClass}
                  />
                )}
                {mode !== 'newPassword' && (
                  <input
                    type="email"
                    aria-label="Email"
                    placeholder="Email"
                    name="email"
                    id="auth-email"
                    autoComplete={mode === 'signIn' ? 'username' : 'email'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    inputMode="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={fieldClass}
                  />
                )}
                {showPasswordField && (
                  <div className="flex items-center bg-[#767680]/10 rounded-xl pr-2 focus-within:ring-2 focus-within:ring-[#007AFF]/40">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      aria-label={mode === 'newPassword' ? 'New password' : 'Password'}
                      placeholder={mode === 'signIn' ? 'Password' : `${mode === 'newPassword' ? 'New password' : 'Password'} (${MIN_PASSWORD_LENGTH}+ characters)`}
                      name="password"
                      id="auth-password"
                      autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="flex-1 min-w-0 bg-transparent px-3.5 py-2.5 text-[15px] text-black placeholder-[#8E8E93] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="p-1.5 text-[#8E8E93] hover:text-black cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                )}
                  </>
                )}

                {error && (
                  <div role="alert" className="space-y-2">
                    <p className="text-[12px] text-[#D70015]">{error.message}</p>
                    {!cloud && error.code === 'not_found' && (
                      <button type="button" onClick={() => void submitLocal(true)} disabled={busy} className={secondaryButton}>
                        Create it on this device
                      </button>
                    )}
                    {error.code === 'not_confirmed' && (
                      <button type="button" onClick={() => void resend(email.trim())} disabled={busy} className={secondaryButton}>
                        Resend the confirmation email
                      </button>
                    )}
                    {error.code === 'exists' && (
                      <button type="button" onClick={() => switchMode('signIn')} disabled={busy} className={secondaryButton}>
                        Sign in instead
                      </button>
                    )}
                  </div>
                )}
                {info && <p className="text-[12px] text-[#248A3D]">{info}</p>}

                <button type="submit" disabled={busy} className={primaryButton}>
                  {busy ? (
                    <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      {mode === 'create'
                        ? createStep === 'details'
                          ? 'Continue'
                          : 'Create Account'
                        : mode === 'signIn'
                          ? 'Sign In'
                          : mode === 'forgot'
                            ? 'Send Reset Link'
                            : 'Save New Password'}
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              {mode === 'create' && createStep === 'goal' && (
                <button type="button" onClick={() => setCreateStep('details')} className="text-[13px] text-[#007AFF] font-medium cursor-pointer">
                  Back
                </button>
              )}
              {cloud && mode === 'signIn' && (
                <button type="button" onClick={() => switchMode('forgot')} className="text-[13px] text-[#007AFF] font-medium cursor-pointer">
                  Forgot your password?
                </button>
              )}
              {cloud && mode === 'forgot' && (
                <button type="button" onClick={() => switchMode('signIn')} className="text-[13px] text-[#007AFF] font-medium cursor-pointer">
                  Back to Sign In
                </button>
              )}

              {mode === 'create' && (
                <p className="text-[11px] text-[#8E8E93] leading-snug">
                  EquiLens is in beta: facts only, not financial or tax advice. By creating an account you agree to the{' '}
                  <a href="/terms.html" target="_blank" rel="noopener noreferrer" className="text-[#007AFF] font-medium">
                    Terms
                  </a>{' '}
                  and the{' '}
                  <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="text-[#007AFF] font-medium">
                    Privacy notice
                  </a>
                  .
                </p>
              )}

              <p className="flex items-start gap-1.5 text-[11px] text-[#8E8E93] leading-snug">
                <ShieldCheck className="w-3.5 h-3.5 text-[#34C759] shrink-0 mt-px" />
                <span>
                  {cloud
                    ? mode === 'create'
                      ? 'Just your email and a password; we email you a link to confirm it. Your account works on every device. Your email and portfolio are stored privately in your account, only you can read them, and you can ask for them to be deleted at any time. PDFs and their passwords never leave your device.'
                      : 'Your account works on any phone or computer: sign in with the same email and password.'
                    : mode === 'create'
                      ? 'Just your email and a password. Your account starts empty and is kept in this browser: your statements and holdings never leave it.'
                      : 'Accounts are kept in the browser they were created in. New phone or browser? Sign in and tap "Create it on this device".'}
                </span>
              </p>
            </>
          )}
        </section>

        {/* Guest demo */}
        {mode !== 'newPassword' && (
          <div className="space-y-2">
            <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              <span className="h-px flex-1 bg-[#C6C6C8]/60" />
              or
              <span className="h-px flex-1 bg-[#C6C6C8]/60" />
            </div>
            <button type="button" onClick={onExploreDemo} className={secondaryButton.replace('py-2.5', 'py-3').replace('text-[14px]', 'text-[15px]')}>
              {demoLabel}
            </button>
            <p className="text-center text-[11px] text-[#8E8E93]">A sample portfolio, clearly labelled. Nothing you upload is needed.</p>
          </div>
        )}
      </main>
    </div>
  );
};
