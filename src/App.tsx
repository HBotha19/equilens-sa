import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  STORAGE_PREFIX,
  StorageNamespaceContext,
  isBoolean,
  isCashByBucket,
  isFiniteNumber,
  isHoldingList,
  isNumberInRange,
  isOneOf,
  isAdvisorSettings,
  isCertificateList,
  isTfsaDebitOrderList,
  isTfsaPeopleList,
  isTaxExtraList,
  isSarsPrefill,
  isTfsaManualList,
  isSnapshotList,
  isSyncInfoMap,
  markSignedInHere,
  usePersistentState,
} from './utils/persistence';
import { Session, accountNamespace, handleFromName, loadAccounts, loadSession, normalizeEmail, saveSession } from './utils/accounts';
import { cloudEnabled, supabase } from './utils/supabase';
import { CloudAccount, DEFAULT_GOAL_ZAR, cloudSignOut, loadCloudAccount, updateProfile } from './utils/cloudAccount';
import { PortfolioSync, SyncStatus, cloudNamespace, preparePortfolio, startPortfolioSync, writeNamespace } from './utils/portfolioSync';
import { mergeStatementIntoPortfolio } from './utils/pdfParser';
import { Header } from './components/Header';
import { Navigation, TabId } from './components/Navigation';
import { XRayWheelTab } from './components/XRayWheelTab';
import { LeakageAuditTab } from './components/LeakageAuditTab';
import { TargetSimulatorTab } from './components/TargetSimulatorTab';
import { ProfileTab } from './components/ProfileTab';
import { HoldingDetailModal } from './components/HoldingDetailModal';
import { SyncPortfolioModal } from './components/SyncPortfolioModal';
import { SubscriptionModal } from './components/SubscriptionModal';
import { OnboardingAuthModal, AuthMode } from './components/OnboardingAuthModal';
import { EmptyPortfolioCard } from './components/EmptyPortfolioCard';
import { EditProfileModal } from './components/EditProfileModal';
import { HoldingsDisplay, SettingsModal } from './components/SettingsModal';
import { GoalSheet } from './components/GoalPicker';
import {
  INITIAL_HOLDINGS,
  DEMO_CASH_ZAR,
  calculateBuckets,
  calculateLookThrough,
  statementRealisedGains,
  repairSavedHoldings,
  DEFAULT_CGT_BRACKET,
  cgtBracketFromSaved,
  isSavedCgtBracket,
  tfsaContributedThisTaxYear,
  TFSA_ANNUAL_LIMIT_ZAR,
  TFSA_LIFETIME_CAP_ZAR,
  PortfolioSnapshot,
  snapshotFromPortfolio,
  upsertSnapshot,
  AdvisorSettings,
  DEFAULT_ADVISOR,
  advisorByline,
  buildAuditReport,
} from './utils/portfolioMath';
import { AuditReport } from './components/AuditReport';
import { TaxVaultSection } from './components/TaxVaultSection';
import { TfsaGuardTab } from './components/TfsaGuardTab';
import { SarsPrefill, TaxExtraEntry, applyExtraEntries } from './utils/taxSeason';
import { TfsaDebitOrder, TfsaManualEntry, TfsaPerson, buildTfsaLedger, estimateFromLedger, tfsaGuardSummary } from './utils/tfsaGuard';
import { SegmentedControl } from './components/SegmentedControl';
import {
  TaxCertificate,
  carriedForwardLoss,
  certificateYears,
  estimateTfsaLifetime,
  sourceCodeSummary,
  upsertCertificate,
} from './utils/taxCertificateParser';
import { CURRENT_TAX_YEAR } from './utils/sarsTaxConfig';
import {
  deleteCloudCertificate,
  loadCloudCertificates,
  loadCloudSnapshots,
  mergeById,
  saveCloudCertificate,
  saveCloudSnapshot,
} from './utils/privateTables';
import {
  BucketSyncInfo,
  BucketType,
  CgtBracketId,
  HoldingItem,
  MergedUnderlyingCompany,
  StatementImport,
} from './types/portfolio';

const DEMO_TOTAL_ZAR = INITIAL_HOLDINGS.reduce((sum, h) => sum + h.valueZar, 0);
const DEMO_CASH: Record<BucketType, number> = { TFSA: 0, ZAR: DEMO_CASH_ZAR, USD: 0 };
const NO_CASH: Record<BucketType, number> = { TFSA: 0, ZAR: 0, USD: 0 };
const NO_HOLDINGS: HoldingItem[] = [];
const NO_SYNC: Partial<Record<BucketType, BucketSyncInfo>> = {};
const NO_SNAPSHOTS: PortfolioSnapshot[] = [];
const NO_CERTIFICATES: TaxCertificate[] = [];
const NO_TFSA_MANUAL: TfsaManualEntry[] = [];
const NO_TFSA_DEBIT_ORDERS: TfsaDebitOrder[] = [];
const NO_TFSA_PEOPLE: TfsaPerson[] = [];
const NO_TAX_EXTRA: TaxExtraEntry[] = [];
const NO_SARS_PREFILL: SarsPrefill = {};
// The demo's TFSA Guard: a second provider this year, an earlier year, and a debit order (all sample figures)
const DEMO_TFSA_MANUAL: TfsaManualEntry[] = [
  { id: 'demo-satrix', provider: 'satrix', taxYear: CURRENT_TAX_YEAR, contributions: 12_000, withdrawals: 0, updatedAt: '2026-11-01' },
  { id: 'demo-ee-2526', provider: 'easyequities', taxYear: '2025/26', contributions: 36_000, withdrawals: 0, updatedAt: '2026-11-01' },
];
const DEMO_TFSA_DEBIT_ORDERS: TfsaDebitOrder[] = [
  { id: 'demo-debit', provider: 'easyequities', monthlyAmount: 3_000, dayOfMonth: 25, active: true },
];

/** Whoever is using the portfolio app: a real (Supabase) account, or a browser-only one where Supabase isn't set up */
export interface AppAccount {
  name: string; // profiles.display_name for real accounts: the one name shown everywhere
  email: string;
  handle: string; // profiles.handle: the one handle shown everywhere
  avatarUrl: string | null;
  targetGoalZar: number;
  cloudUserId: string | null;
}

export type AccountPatch = Partial<Pick<AppAccount, 'name' | 'handle' | 'avatarUrl' | 'targetGoalZar'>>;

const isHoldingsDisplay = isOneOf<HoldingsDisplay>(['percent', 'zar', 'usd']);
const isGoal = isNumberInRange(10_000, 1e12);

const Splash: React.FC = () => (
  <div className="min-h-screen bg-[#F2F2F7] flex flex-col items-center justify-center gap-3 font-sans text-[#8E8E93]">
    <span className="w-6 h-6 border-2 border-[#007AFF] border-t-transparent rounded-full animate-spin" />
    <span className="text-[13px]">Opening EquiLens…</span>
  </div>
);

/**
 * Without a session the app shows the onboarding and sign-in screen. With the Supabase project in the
 * build, accounts are real (email + password, confirmed by email) and the portfolio syncs to the
 * person's private row, so signing in on any device opens the same portfolio. The sample demo stays a
 * browser-only session. The portfolio app remounts inside each session's storage namespace, so
 * nothing from the demo or another account can carry over.
 */
export default function App() {
  const [localSession, setLocalSession] = useState<Session | null>(() => loadSession());
  const [authIntent, setAuthIntent] = useState<{ mode: AuthMode; email?: string } | null>(null);
  const [cloud, setCloud] = useState<{ status: 'loading' | 'signedOut' | 'ready'; account: CloudAccount | null; migrated: boolean }>({
    status: cloudEnabled ? 'loading' : 'signedOut',
    account: null,
    migrated: false,
  });
  const [recovering, setRecovering] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const currentUser = useRef<string | null>(null);
  const sync = useRef<PortfolioSync | null>(null);

  // Supabase session: restored on load, then sign-in, sign-out and password-reset links
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const apply = async (user: User | null) => {
      if (!user) {
        currentUser.current = null;
        if (active) setCloud({ status: 'signedOut', account: null, migrated: false });
        return;
      }
      if (currentUser.current === user.id) return;
      currentUser.current = user.id;
      setCloud((c) => ({ ...c, status: 'loading' }));
      const account = await loadCloudAccount(user);
      const legacy = loadAccounts().find((a) => a.email === normalizeEmail(account.email));
      const prepared = await preparePortfolio(account.id, cloudNamespace(account.id), legacy ? accountNamespace(legacy.email) : null);
      if (!active || currentUser.current !== user.id) return;
      saveSession(null); // a real account replaces a demo or browser-only session
      setLocalSession(null);
      setCloud({ status: 'ready', account, migrated: prepared.migrated });
      markSignedInHere(); // next time, the start screen opens on Sign In
      window.scrollTo({ top: 0 });
    };
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        // Supabase calls must not run inside this callback, so the work starts right after it
        setTimeout(() => void apply(session?.user ?? null), 0);
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // Upload the portfolio whenever it changes, while a real account is signed in
  const cloudUserId = cloud.status === 'ready' ? cloud.account?.id ?? null : null;
  useEffect(() => {
    if (!cloudUserId) return;
    const running = startPortfolioSync(cloudUserId, cloudNamespace(cloudUserId), setSyncStatus);
    sync.current = running;
    return () => {
      running.stop();
      sync.current = null;
    };
  }, [cloudUserId]);

  const startSession = (next: Session) => {
    saveSession(next);
    setLocalSession(next);
    window.scrollTo({ top: 0 });
  };
  const endSession = (mode: AuthMode) => {
    saveSession(null);
    setAuthIntent({ mode });
    setLocalSession(null);
    window.scrollTo({ top: 0 });
  };
  const signOutCloud = async (mode: AuthMode) => {
    const account = cloud.account;
    await sync.current?.flush(); // last changes first, while still signed in
    await cloudSignOut();
    // The account's copy leaves this browser with it: it is safe in the account
    if (account) writeNamespace(cloudNamespace(account.id), {});
    setAuthIntent({ mode });
  };

  if (cloud.status === 'loading') return <Splash />;

  if (recovering) {
    return (
      <OnboardingAuthModal
        cloud
        initialMode="newPassword"
        demoTotalZar={DEMO_TOTAL_ZAR}
        onPasswordUpdated={() => setRecovering(false)}
        onExploreDemo={() => setRecovering(false)}
      />
    );
  }

  if (cloud.account) {
    const namespace = cloudNamespace(cloud.account.id);
    return (
      <StorageNamespaceContext.Provider value={namespace}>
        <PortfolioApp
          key={namespace}
          account={{
            name: cloud.account.name,
            email: cloud.account.email,
            handle: cloud.account.handle,
            avatarUrl: cloud.account.avatarUrl,
            targetGoalZar: cloud.account.targetGoalZar,
            cloudUserId: cloud.account.id,
          }}
          migrated={cloud.migrated}
          syncStatus={syncStatus}
          onAccountChange={(patch) =>
            setCloud((c) => (c.account ? { ...c, account: { ...c.account, ...patch } } : c))
          }
          onSwitchAccount={() => void signOutCloud('signIn')}
          onSignOut={() => void signOutCloud('signIn')}
          onCreateAccount={() => void signOutCloud('create')}
        />
      </StorageNamespaceContext.Provider>
    );
  }

  const localAccount = localSession?.kind === 'account' ? loadAccounts().find((a) => a.email === localSession.email) ?? null : null;
  const useLocal = localSession?.kind === 'guest' || (!cloudEnabled && localAccount !== null);
  if (!useLocal) {
    // A browser-only account from before real accounts signs in again; its portfolio moves into the account
    const carriedEmail = cloudEnabled && localSession?.kind === 'account' ? localSession.email : undefined;
    return (
      <OnboardingAuthModal
        key={`${authIntent?.mode ?? 'start'}-${carriedEmail ?? ''}`}
        cloud={cloudEnabled}
        initialMode={carriedEmail ? 'signIn' : authIntent?.mode}
        initialEmail={carriedEmail ?? authIntent?.email}
        notice={
          carriedEmail
            ? 'EquiLens accounts now work on every device. Sign in with this email, or create your account with it, and the portfolio saved in this browser moves into it.'
            : undefined
        }
        demoTotalZar={DEMO_TOTAL_ZAR}
        onSignedIn={(signedIn) => startSession({ kind: 'account', email: signedIn.email })}
        onExploreDemo={() => startSession({ kind: 'guest' })}
      />
    );
  }

  const namespace = localAccount ? accountNamespace(localAccount.email) : STORAGE_PREFIX;
  return (
    <StorageNamespaceContext.Provider value={namespace}>
      <PortfolioApp
        key={namespace}
        account={
          localAccount
            ? {
                name: localAccount.name,
                email: localAccount.email,
                handle: handleFromName(localAccount.name),
                avatarUrl: null,
                targetGoalZar: DEFAULT_GOAL_ZAR,
                cloudUserId: null,
              }
            : null
        }
        migrated={false}
        syncStatus="idle"
        onAccountChange={() => undefined}
        onSwitchAccount={() => endSession('signIn')}
        onSignOut={() => endSession('signIn')}
        onCreateAccount={() => endSession('create')}
      />
    </StorageNamespaceContext.Provider>
  );
}

interface PortfolioAppProps {
  account: AppAccount | null; // null = the sample demo
  migrated: boolean; // a browser-only portfolio was just moved into this account
  syncStatus: SyncStatus;
  onAccountChange: (patch: AccountPatch) => void; // a saved profile edit (real accounts)
  onSwitchAccount: () => void;
  onSignOut: () => void;
  onCreateAccount: () => void;
}

function PortfolioApp({ account, migrated, syncStatus, onAccountChange, onSwitchAccount, onSignOut, onCreateAccount }: PortfolioAppProps) {
  const isGuest = account === null;
  // An account saves everything on this device and starts with no holdings and no cash.
  // The demo is never saved, so a reload always brings back the same sample portfolio.
  const [holdings, setHoldings] = usePersistentState<HoldingItem[]>(
    'holdings',
    isGuest ? INITIAL_HOLDINGS : NO_HOLDINGS,
    isHoldingList,
    // Holdings saved under a made-up ticker (e.g. "TECIS" for "Tech Index STANLIB") become the real ETF on load
    { persist: !isGuest, migrate: repairSavedHoldings }
  );
  const [cashZar, setCashZar] = usePersistentState<Record<BucketType, number>>(
    'cashByBucket',
    isGuest ? DEMO_CASH : NO_CASH,
    isCashByBucket,
    { persist: !isGuest }
  );
  const [syncInfo, setSyncInfo] = usePersistentState('syncInfo', NO_SYNC, isSyncInfoMap, { persist: !isGuest });
  // Saved with the account's private settings (so in Supabase too); the demo keeps none
  const [snapshots, setSnapshots] = usePersistentState<PortfolioSnapshot[]>('portfolio.snapshots', NO_SNAPSHOTS, isSnapshotList, {
    persist: !isGuest,
  });
  const [privacyMode, setPrivacyMode] = usePersistentState<boolean>('privacyMode', false, isBoolean);
  // Settings, saved with the account (privately, so they follow it to every device)
  const [privacyOnLaunch, setPrivacyOnLaunch] = usePersistentState<boolean>('settings.privacyOnLaunch', false, isBoolean);
  const [holdingsDisplay, setHoldingsDisplay] = usePersistentState<HoldingsDisplay>('settings.holdingsDisplay', 'percent', isHoldingsDisplay);
  useEffect(() => {
    if (privacyOnLaunch) setPrivacyMode(true); // "Hide Rands on launch"
    // Only when the app opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [activeTab, setActiveTab] = useState<TabId>('xray');

  // Modals state
  const [selectedCompany, setSelectedCompany] = useState<MergedUnderlyingCompany | null>(null);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState<boolean>(false);
  const [syncBucket, setSyncBucket] = useState<BucketType | null>(null);
  const [isPlansOpen, setIsPlansOpen] = useState<boolean>(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isGoalSheetOpen, setIsGoalSheetOpen] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);
  // Advisor Mode: the firm, advisor and FSP number on the audit report; saved privately with the account
  const [advisor, setAdvisor] = usePersistentState<AdvisorSettings>('settings.advisor', DEFAULT_ADVISOR, isAdvisorSettings);

  // Milestone goal: on the profile for real accounts, saved in the browser for browser-only ones
  const cloudUserId = account?.cloudUserId ?? null;
  const [storedGoal, setStoredGoal] = usePersistentState<number>('profile.targetGoalZar', DEFAULT_GOAL_ZAR, isGoal, {
    persist: !isGuest && !cloudUserId,
  });
  const [cloudGoal, setCloudGoal] = useState(account?.targetGoalZar ?? DEFAULT_GOAL_ZAR);
  const [goalNote, setGoalNote] = useState<string | null>(null);
  const goalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goal = cloudUserId ? cloudGoal : storedGoal;
  const changeGoal = (next: number) => {
    if (!cloudUserId) {
      setStoredGoal(next);
      return;
    }
    setCloudGoal(next);
    setGoalNote('Saving…');
    if (goalTimer.current) clearTimeout(goalTimer.current);
    // One save once typing pauses
    goalTimer.current = setTimeout(async () => {
      const result = await updateProfile(cloudUserId, { targetGoalZar: next });
      if (result.ok) {
        setGoalNote('Saved to your profile.');
        onAccountChange({ targetGoalZar: next });
      } else {
        setGoalNote(result.error);
      }
    }, 700);
  };

  // Gains realised this tax year: what the user typed in, plus what synced statements reported
  const [otherRealisedZar, setOtherRealisedZar] = usePersistentState<number>('cgt.otherRealisedZar', 0, isFiniteNumber);
  // One SARS marginal rate for the whole app (Settings, Leakage, Simulator); old four-band picks open on their lowest rate
  const [savedCgtBracket, setCgtBracket] = usePersistentState<CgtBracketId>('cgt.bracket', DEFAULT_CGT_BRACKET, isSavedCgtBracket, {
    migrate: cgtBracketFromSaved,
  });
  const cgtBracket = cgtBracketFromSaved(savedCgtBracket); // always one of the seven rates, whatever was stored
  const statementRealised = useMemo(() => statementRealisedGains(syncInfo, new Date()), [syncInfo]);
  // This tax year's TFSA contributions (Deposit Check): typed in, or read from a TFSA statement's page 3. Never assumed full
  const [tfsaThisTaxYear, setTfsaThisTaxYear] = usePersistentState('deposit.tfsaThisTaxYear', 0, isNumberInRange(0, TFSA_ANNUAL_LIMIT_ZAR));
  // SARS Tax Vault: IT3 certificates (saved with the account, private; the demo keeps them until a reload)
  const [certificates, setCertificates] = usePersistentState<TaxCertificate[]>('tax.certificates', NO_CERTIFICATES, isCertificateList, {
    persist: !isGuest,
  });
  const [age65Plus, setAge65Plus] = usePersistentState<boolean>('tax.age65Plus', false, isBoolean);
  // Interest and capital gains typed from banks and brokers EquiLens cannot read yet, and the figures from SARS's pre-filled return
  const [taxExtra, setTaxExtra] = usePersistentState<TaxExtraEntry[]>('tax.extraEntries', NO_TAX_EXTRA, isTaxExtraList, { persist: !isGuest });
  const [sarsPrefill, setSarsPrefill] = usePersistentState<SarsPrefill>('tax.sarsPrefill', NO_SARS_PREFILL, isSarsPrefill, { persist: !isGuest });
  const [leakageView, setLeakageView] = useState<'audit' | 'vault'>('audit');
  const [vaultYear, setVaultYear] = useState<string | null>(null);
  // An assessed capital loss on last year's IT3(c) carries into this year's CGT Shield
  const carriedLossZar = useMemo(() => carriedForwardLoss(certificates, CURRENT_TAX_YEAR), [certificates]);
  // Lifetime TFSA contributions to date: uploaded IT3(s) plus this tax year until its own IT3(s) exists
  // TFSA Guard: every provider's TFSA in one ledger (saved privately with the account; the demo shows a sample)
  const [tfsaManual, setTfsaManual] = usePersistentState<TfsaManualEntry[]>(
    'tfsa.manual',
    isGuest ? DEMO_TFSA_MANUAL : NO_TFSA_MANUAL,
    isTfsaManualList,
    { persist: !isGuest }
  );
  const [tfsaDebitOrders, setTfsaDebitOrders] = usePersistentState<TfsaDebitOrder[]>(
    'tfsa.debitOrders',
    isGuest ? DEMO_TFSA_DEBIT_ORDERS : NO_TFSA_DEBIT_ORDERS,
    isTfsaDebitOrderList,
    { persist: !isGuest }
  );
  const [tfsaPeople, setTfsaPeople] = usePersistentState<TfsaPerson[]>('tfsa.people', NO_TFSA_PEOPLE, isTfsaPeopleList, { persist: !isGuest });
  const tfsaFromStatement = tfsaContributedThisTaxYear(syncInfo.TFSA) !== null;
  const tfsaLedger = useMemo(
    () =>
      buildTfsaLedger({
        certificates,
        current: {
          provider: 'easyequities',
          taxYear: CURRENT_TAX_YEAR,
          contributions: tfsaThisTaxYear,
          fromStatement: tfsaFromStatement,
          statementDate: syncInfo.TFSA?.statementDate ?? undefined,
        },
        manual: tfsaManual,
      }),
    [certificates, tfsaThisTaxYear, tfsaFromStatement, syncInfo.TFSA?.statementDate, tfsaManual]
  );
  const tfsaGuard = useMemo(() => tfsaGuardSummary(tfsaLedger, CURRENT_TAX_YEAR), [tfsaLedger]);
  // Lifetime TFSA contributions to date, the same figures in the Tax Vault, the report and the Simulator
  const tfsaLifetime = useMemo(() => estimateFromLedger(tfsaLedger, CURRENT_TAX_YEAR), [tfsaLedger]);
  const otherProvidersThisYear = tfsaGuard.thisYear.rows
    .filter((r) => r.provider !== 'easyequities')
    .reduce((sum, r) => sum + r.contributions, 0);
  const realisedGainsZar = otherRealisedZar + statementRealised.totalZar - carriedLossZar;
  // Lifetime TFSA contributions (Compounder and Deposit Check), filled from IT3(s) certificates when uploaded
  const [pastContributed, setPastContributed] = usePersistentState(
    'sim.pastContributed',
    isGuest ? 90_000 : 0,
    isNumberInRange(0, TFSA_LIFETIME_CAP_ZAR)
  );

  // Calculate live bucket and look-through breakdowns
  const buckets = useMemo(() => calculateBuckets(holdings), [holdings]);
  const lookThrough = useMemo(() => calculateLookThrough(holdings), [holdings]);
  const isEmpty = holdings.length === 0;

  const [showMigrated, setShowMigrated] = useState(migrated);

  const [syncMethod, setSyncMethod] = useState<'pdf' | 'certificate'>('pdf');
  const openSync = (bucket: BucketType | null = null) => {
    setSyncBucket(bucket);
    setSyncMethod('pdf');
    setIsSyncModalOpen(true);
  };
  const openCertificateUpload = () => {
    setSyncBucket(null);
    setSyncMethod('certificate');
    setIsSyncModalOpen(true);
  };

  // A certificate saved from the Sync sheet: into the vault, and an IT3(s) verifies the TFSA figures
  const handleSaveCertificate = (cert: TaxCertificate) => {
    const next = upsertCertificate(certificates, cert);
    setCertificates(next);
    // The private table keeps one row per tax year and account, so a family member's certificate stays in the portfolio row only
    if (cloudUserId && !cert.personId) saveCloudCertificate(cloudUserId, cert);
    if (cert.personId) {
      // A family member's IT3(s): their own ledger, never the user's totals, Simulator or Tax Vault
      setActiveTab('tfsa');
      return;
    }
    if (cert.it3s) {
      const thisYear = cert.taxYear === CURRENT_TAX_YEAR ? Math.min(TFSA_ANNUAL_LIMIT_ZAR, cert.it3s.contributions) : tfsaThisTaxYear;
      if (cert.taxYear === CURRENT_TAX_YEAR) setTfsaThisTaxYear(thisYear);
      // The Simulator's lifetime figure follows the estimate, unless the user entered more (another provider's TFSA)
      const estimated = estimateTfsaLifetime(next, CURRENT_TAX_YEAR, thisYear, { fromStatement: tfsaFromStatement, manual: tfsaManual }).estimated;
      setPastContributed((prev) => Math.max(prev, estimated));
    }
    setVaultYear(cert.taxYear);
    setLeakageView('vault');
    setActiveTab('leakage');
  };
  const handleRemoveCertificate = (id: string) => {
    const removed = certificates.find((c) => c.id === id);
    setCertificates((prev) => prev.filter((c) => c.id !== id));
    if (cloudUserId && removed && !removed.personId) deleteCloudCertificate(cloudUserId, removed);
  };
  const [reportTaxYear, setReportTaxYear] = useState<string | null>(null);
  useEffect(() => {
    if (!cloudUserId) return;
    let active = true;
    void loadCloudCertificates(cloudUserId).then((rows) => {
      if (active && rows && rows.length > 0) {
        setCertificates((prev) => mergeById(prev, rows, (c) => c.id).reduce(upsertCertificate, [] as TaxCertificate[]));
      }
    });
    void loadCloudSnapshots(cloudUserId).then((rows) => {
      if (active && rows && rows.length > 0) {
        setSnapshots((prev) => mergeById(prev, rows, (x) => x.month).reduce(upsertSnapshot, [] as PortfolioSnapshot[]));
      }
    });
    return () => {
      active = false;
    };
    // Once per signed-in account
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUserId]);

  // A statement covers one account: it replaces that account's holdings, cash and sync details only
  const handleApplyStatement = (statement: StatementImport) => {
    const nextHoldings = mergeStatementIntoPortfolio(holdings, statement.holdings, statement.bucket);
    const nextCash = { ...cashZar, [statement.bucket]: statement.cashZar };
    setHoldings(nextHoldings);
    setCashZar(nextCash);
    setSyncInfo((prev) => ({ ...prev, [statement.bucket]: statement.info }));
    // One snapshot per statement month, for the Roadmap's monthly wealth trend
    const snapshot = statement.info.statementDate ? snapshotFromPortfolio(nextHoldings, nextCash, statement.info.statementDate) : null;
    if (snapshot) {
      setSnapshots((prev) => upsertSnapshot(prev, snapshot));
      if (cloudUserId) saveCloudSnapshot(cloudUserId, snapshot);
    }
    if (statement.bucket === 'TFSA') {
      const contributed = tfsaContributedThisTaxYear(statement.info, new Date());
      if (contributed !== null) {
        setTfsaThisTaxYear(contributed);
        const estimated = estimateTfsaLifetime(certificates, CURRENT_TAX_YEAR, contributed, { fromStatement: true, manual: tfsaManual }).estimated;
        setPastContributed((prev) => Math.max(prev, estimated));
      }
    }
  };

  const handleClearBucket = (bucket: BucketType) => {
    setHoldings((prev) => prev.filter((h) => h.bucket !== bucket));
    setCashZar((prev) => ({ ...prev, [bucket]: 0 }));
    setSyncInfo((prev) => {
      const next = { ...prev };
      delete next[bucket];
      return next;
    });
  };

  const isDemoPortfolio = useMemo(
    () => isGuest && JSON.stringify(holdings) === JSON.stringify(INITIAL_HOLDINGS) && JSON.stringify(cashZar) === JSON.stringify(DEMO_CASH),
    [isGuest, holdings, cashZar]
  );

  const handleResetToDemo = () => {
    setHoldings(INITIAL_HOLDINGS);
    setCashZar(DEMO_CASH);
    setSyncInfo(NO_SYNC);
  };

  const handleSelectTab = (tab: TabId) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const emptyCard = <EmptyPortfolioCard onUpload={openSync} />;

  return (
    <div className="min-h-screen bg-[#F2F2F7] text-black flex flex-col font-sans selection:bg-[#007AFF]/20 selection:text-black">
      {/* Frosted iOS navigation bar: demo banner for guests; for accounts, the Sync button counts synced accounts */}
      <Header
        privacyMode={privacyMode}
        onTogglePrivacy={() => setPrivacyMode(!privacyMode)}
        onOpenSyncModal={() => openSync(null)}
        onOpenPlans={() => setIsPlansOpen(true)}
        account={account}
        syncStatus={syncStatus}
        holdings={holdings}
        syncInfo={syncInfo}
        onEditProfile={cloudUserId ? () => setIsEditProfileOpen(true) : null}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onSwitchAccount={onSwitchAccount}
        onSignOut={onSignOut}
        onCreateAccount={onCreateAccount}
      />

      {/* Main Content Area - Note: R1 Million Accelerator hero is EXCLUSIVELY in Tab 3 (Simulator) */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 pt-4 pb-[calc(7rem+env(safe-area-inset-bottom))]">
        {showMigrated && (
          <div className="ios-card mb-4 px-4 py-3 flex items-start justify-between gap-3 text-[13px]" role="status">
            <span className="text-black">Moved the portfolio saved in this browser into your account. It now opens on any device you sign in on.</span>
            <button type="button" onClick={() => setShowMigrated(false)} className="text-[#007AFF] font-semibold shrink-0 cursor-pointer">
              OK
            </button>
          </div>
        )}
        {activeTab === 'xray' && (
          <XRayWheelTab
            holdings={holdings}
            buckets={buckets}
            lookThrough={lookThrough}
            privacyMode={privacyMode}
            onOpenSyncModal={() => openSync(null)}
            onSelectCompany={(company) => setSelectedCompany(company)}
            onOpenPlans={() => setIsPlansOpen(true)}
            accountName={account?.name ?? null}
            syncInfo={syncInfo}
            onUploadBucket={openSync}
            holdingsDisplay={holdingsDisplay}
            onHoldingsDisplay={setHoldingsDisplay}
          />
        )}

        {activeTab === 'tfsa' && (
          <TfsaGuardTab
            rows={tfsaLedger}
            certificates={certificates}
            onRemoveCertificate={handleRemoveCertificate}
            summary={tfsaGuard}
            manual={tfsaManual}
            onManualChange={setTfsaManual}
            debitOrders={tfsaDebitOrders}
            onDebitOrdersChange={setTfsaDebitOrders}
            people={tfsaPeople}
            onPeopleChange={setTfsaPeople}
            easyEquitiesThisYear={tfsaThisTaxYear}
            easyEquitiesFromStatement={tfsaFromStatement}
            onEasyEquitiesThisYearChange={setTfsaThisTaxYear}
            onUploadCertificate={openCertificateUpload}
            onSyncStatement={() => openSync('TFSA')}
            privacyMode={privacyMode}
            isDemo={isGuest}
          />
        )}

        {activeTab === 'leakage' && (
          <div className="mb-4">
            <SegmentedControl
              ariaLabel="Leakage view"
              options={[
                { value: 'audit', label: 'Live Audit' },
                { value: 'vault', label: 'SARS Tax Vault' },
              ]}
              value={leakageView}
              onChange={setLeakageView}
            />
          </div>
        )}

        {activeTab === 'leakage' && leakageView === 'vault' && (
          <TaxVaultSection
            certificates={certificates}
            year={vaultYear}
            onYearChange={setVaultYear}
            onRemove={handleRemoveCertificate}
            onUpload={openCertificateUpload}
            onExportTaxPack={(year) => {
              setReportTaxYear(year);
              setIsReportOpen(true);
            }}
            privacyMode={privacyMode}
            cgtBracket={cgtBracket}
            age65Plus={age65Plus}
            onAge65PlusChange={setAge65Plus}
            carriedForwardLossZar={carriedLossZar}
            tfsaLifetime={tfsaLifetime}
            isDemo={isGuest}
            accounts={(Object.keys(syncInfo) as BucketType[]).filter((b) => b === 'TFSA' || b === 'ZAR' || b === 'USD')}
            tfsaRows={tfsaLedger}
            extraEntries={taxExtra}
            onExtraEntriesChange={setTaxExtra}
            sarsPrefill={sarsPrefill}
            onSarsPrefillChange={setSarsPrefill}
          />
        )}

        {activeTab === 'leakage' && leakageView === 'audit' &&
          (isEmpty ? (
            emptyCard
          ) : (
            <LeakageAuditTab
              holdings={holdings}
              lookThrough={lookThrough}
              privacyMode={privacyMode}
              realisedGainsZar={otherRealisedZar}
              onRealisedGainsChange={setOtherRealisedZar}
              statementRealised={statementRealised}
              carriedForwardLossZar={carriedLossZar}
              cgtBracket={cgtBracket}
              goal={goal}
              onCgtBracketChange={setCgtBracket}
              onExportReport={() => {
                setReportTaxYear(null);
                setIsReportOpen(true);
              }}
              onNavigateToSimulator={() => handleSelectTab('simulator')}
              onOpenPlans={() => setIsPlansOpen(true)}
            />
          ))}

        {activeTab === 'simulator' && (
          <TargetSimulatorTab
            holdings={holdings}
            privacyMode={privacyMode}
            cgtBracket={cgtBracket}
            pastContributed={pastContributed}
            onPastContributedChange={setPastContributed}
            tfsaLifetime={tfsaLifetime}
            tfsaThisTaxYear={tfsaThisTaxYear}
            onTfsaThisTaxYearChange={setTfsaThisTaxYear}
            tfsaFromStatement={tfsaFromStatement}
            otherProvidersThisYear={otherProvidersThisYear}
            isDemo={isGuest}
            onOpenPlans={() => setIsPlansOpen(true)}
          />
        )}

        {activeTab === 'profile' &&
          (isEmpty ? (
            emptyCard
          ) : (
            <ProfileTab
              holdings={holdings}
              lookThrough={lookThrough}
              privacyMode={privacyMode}
              displayName={account?.name}
              handle={account?.handle}
              avatarUrl={account?.avatarUrl ?? null}
              goal={goal}
              onEditGoal={() => setIsGoalSheetOpen(true)}
              snapshots={snapshots}
              onExportReport={() => {
                setReportTaxYear(null);
                setIsReportOpen(true);
              }}
              tfsaThisTaxYear={tfsaThisTaxYear}
            />
          ))}
      </main>

      {/* Frosted iOS tab bar (5 tabs) */}
      <Navigation activeTab={activeTab} onSelectTab={handleSelectTab} />

      {/* Detail Modal */}
      <HoldingDetailModal
        company={selectedCompany}
        onClose={() => setSelectedCompany(null)}
        privacyMode={privacyMode}
      />

      {/* On-device statement reader */}
      <SyncPortfolioModal
        key={`${syncBucket ?? 'any'}-${syncMethod}-${isSyncModalOpen}`}
        isOpen={isSyncModalOpen}
        onClose={() => setIsSyncModalOpen(false)}
        privacyMode={privacyMode}
        mode={isGuest ? 'guest' : 'account'}
        accountName={account?.name}
        preferredBucket={syncBucket}
        holdings={holdings}
        syncInfo={syncInfo}
        cashZar={cashZar}
        onClearBucket={handleClearBucket}
        onApplyStatement={handleApplyStatement}
        onSaveCertificate={handleSaveCertificate}
        people={tfsaPeople}
        initialMethod={syncMethod}
        onApplyHoldings={setHoldings}
        isDemoPortfolio={isDemoPortfolio}
        onResetToDemo={handleResetToDemo}
        onCreateAccount={() => {
          setIsSyncModalOpen(false);
          onCreateAccount();
        }}
      />

      {isEditProfileOpen && account && cloudUserId && (
        <EditProfileModal
          userId={cloudUserId}
          name={account.name}
          handle={account.handle}
          avatarUrl={account.avatarUrl}
          onSaved={({ displayName, handle, avatarUrl }) => {
            onAccountChange({ name: displayName, handle, avatarUrl });
          }}
          onClose={() => setIsEditProfileOpen(false)}
        />
      )}

      {isSettingsOpen && (
        <SettingsModal
          privacyOnLaunch={privacyOnLaunch}
          onPrivacyOnLaunch={setPrivacyOnLaunch}
          goal={goal}
          goalNote={goalNote}
          onGoalChange={changeGoal}
          holdingsDisplay={holdingsDisplay}
          onHoldingsDisplay={setHoldingsDisplay}
          cgtBracket={cgtBracket}
          onCgtBracket={setCgtBracket}
          advisor={advisor}
          onAdvisorChange={setAdvisor}
          holdings={holdings}
          syncInfo={syncInfo}
          onResync={(bucket) => {
            setIsSettingsOpen(false);
            openSync(bucket);
          }}
          onClear={handleClearBucket}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}

      {isReportOpen && (
        <AuditReport
          report={buildAuditReport({
            holdings,
            cashZar,
            syncInfo,
            tfsaThisTaxYearZar: tfsaThisTaxYear,
            cgtBracket,
            realisedGainsZar,
          })}
          taxPack={(() => {
            // Page 2: the chosen tax year's ITR12 source codes (from the Tax Vault), else the latest uploaded
            const year = reportTaxYear ?? certificateYears(certificates)[0] ?? null;
            return year ? applyExtraEntries(sourceCodeSummary(certificates, year), taxExtra) : null;
          })()}
          tfsaLifetime={tfsaLifetime}
          clientName={account?.name ?? null}
          advisorLine={advisorByline(advisor)}
          privacyMode={privacyMode}
          onClose={() => setIsReportOpen(false)}
        />
      )}

      {isGoalSheetOpen && (
        <GoalSheet goal={goal} note={goalNote} onChange={changeGoal} onClose={() => setIsGoalSheetOpen(false)} />
      )}

      {/* App Store-style plans sheet */}
      <SubscriptionModal
        isOpen={isPlansOpen}
        onClose={() => setIsPlansOpen(false)}
        holdings={holdings}
        realisedGainsZar={realisedGainsZar}
        cgtBracket={cgtBracket}
        privacyMode={privacyMode}
      />
    </div>
  );
}
