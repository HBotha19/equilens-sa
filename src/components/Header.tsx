import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, LogOut, RefreshCw, Settings, Sparkles, UserPen, Users } from 'lucide-react';
import { BucketSyncInfo, BucketType, HoldingItem } from '../types/portfolio';
import { Avatar } from './Avatar';
import type { SyncStatus } from '../utils/portfolioSync';
import { SHOW_PLANS } from './ProBadge';

interface HeaderProps {
  privacyMode: boolean;
  onTogglePrivacy: () => void;
  onOpenSyncModal: () => void;
  onOpenPlans: () => void;
  account: { name: string; email: string; handle: string; avatarUrl: string | null; cloudUserId: string | null } | null; // null = the sample demo
  syncStatus: SyncStatus;
  holdings: HoldingItem[];
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>;
  onEditProfile: (() => void) | null; // real accounts only
  onOpenSettings: () => void;
  onSwitchAccount: () => void;
  onSignOut: () => void;
  onCreateAccount: () => void;
}

const BUCKET_ORDER: BucketType[] = ['TFSA', 'ZAR', 'USD'];

/** "USD: Synced (6 holdings)" or "TFSA: + Upload Statement", for a signed-in account */
export function bucketStatus(bucket: BucketType, holdings: HoldingItem[], syncInfo: Partial<Record<BucketType, BucketSyncInfo>>) {
  const count = holdings.filter((h) => h.bucket === bucket).length;
  const synced = count > 0 || syncInfo[bucket] !== undefined;
  return { synced, count, label: synced ? `Synced (${count} holding${count === 1 ? '' : 's'})` : '+ Upload Statement' };
}

// iOS frosted-glass navigation bar
export const Header: React.FC<HeaderProps> = ({
  privacyMode,
  onTogglePrivacy,
  onOpenSyncModal,
  onOpenPlans,
  account,
  syncStatus,
  holdings,
  syncInfo,
  onEditProfile,
  onOpenSettings,
  onSwitchAccount,
  onSignOut,
  onCreateAccount,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // How many of the three EasyEquities accounts are synced: a count on the Sync button, not a row of pills
  const syncedCount = account ? BUCKET_ORDER.filter((bucket) => bucketStatus(bucket, holdings, syncInfo).synced).length : 0;
  const syncLabel = account
    ? `Sync statements: ${syncedCount} of ${BUCKET_ORDER.length} accounts synced`
    : 'Sync EasyEquities statement';

  // Tap outside or Escape closes the account menu
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  return (
    <header className="sticky top-[env(safe-area-inset-top,0px)] z-30 bg-[#F2F2F7]/80 backdrop-blur-xl border-b border-black/[0.06] text-black px-4 py-2.5">
      <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[17px] font-semibold tracking-tight">EquiLens</span>
          <span className="text-[10px] font-semibold text-[#8E8E93] bg-[#767680]/12 px-1.5 py-0.5 rounded-full">
            SA
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {SHOW_PLANS && (
            <button
              type="button"
              onClick={onOpenPlans}
              aria-label="EquiLens Pro plans"
              className="flex items-center gap-1 bg-black text-white rounded-full px-2.5 py-1.5 text-xs font-semibold transition-transform cursor-pointer active:scale-95"
            >
              <Sparkles className="w-3 h-3 text-[#FF9500]" />
              <span>Pro</span>
            </button>
          )}

          <button
            type="button"
            onClick={onTogglePrivacy}
            aria-pressed={privacyMode}
            aria-label={privacyMode ? 'Show Rand amounts' : 'Hide Rand amounts'}
            title="Privacy Mode: Hide Rand Amounts (Show % Only)"
            className="flex items-center gap-1.5 bg-[#767680]/12 text-black rounded-full px-2.5 py-1.5 text-xs font-medium transition-transform cursor-pointer active:scale-95"
          >
            {privacyMode ? <EyeOff className="w-3.5 h-3.5 text-[#FF9500]" /> : <Eye className="w-3.5 h-3.5" />}
            {/* Icon-only on narrow phones so the Pro pill fits */}
            <span className="whitespace-nowrap max-[479px]:hidden">{privacyMode ? 'Privacy On' : 'Hide Rands'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSyncModal}
            title={syncLabel}
            aria-label={syncLabel}
            className={`flex items-center gap-1 bg-[#007AFF] text-white rounded-full text-xs font-semibold shadow-2xs transition-transform cursor-pointer active:scale-95 ${
              account ? 'pl-3 pr-1 py-1' : 'px-3 py-1.5'
            }`}
          >
            <RefreshCw className="w-3 h-3" />
            <span className="whitespace-nowrap">Sync</span>
            {account && (
              <span
                className={`min-w-[20px] h-[20px] px-1 rounded-full flex items-center justify-center text-[11px] font-bold tabular-nums ${
                  syncedCount > 0 ? 'bg-white text-[#248A3D]' : 'bg-white/25 text-white'
                }`}
              >
                {syncedCount > 0 && <span className="w-1.5 h-1.5 rounded-full bg-[#34C759] mr-0.5" aria-hidden="true" />}
                {syncedCount}
              </span>
            )}
          </button>

          {account && (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen(!menuOpen)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={`${account.name}: account menu`}
                className="rounded-full cursor-pointer active:scale-95 transition-transform"
              >
                <Avatar name={account.name} url={account.avatarUrl} size={32} />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 bg-white/95 backdrop-blur-xl rounded-[14px] shadow-[0_10px_40px_rgba(0,0,0,0.18)] overflow-hidden text-[15px] animate-fadeIn"
                >
                  <div className="px-4 py-3 border-b border-[#C6C6C8]/50 flex items-start gap-3">
                    <Avatar name={account.name} url={account.avatarUrl} size={40} />
                    <div className="min-w-0">
                    <div className="font-semibold text-black truncate">{account.name}</div>
                    <div className="text-[12px] text-[#8E8E93] truncate">{account.handle}</div>
                    <div className="text-[12px] text-[#8E8E93] truncate">{account.email}</div>
                    <div className={`text-[11px] mt-1 ${syncStatus === 'error' || syncStatus === 'offline' ? 'text-[#C93400]' : 'text-[#8E8E93]'}`}>
                      {!account.cloudUserId
                        ? 'Saved on this device only'
                        : syncStatus === 'saving'
                          ? 'Saving to your account…'
                          : syncStatus === 'offline'
                            ? "Offline: saves when you're back online"
                            : syncStatus === 'error'
                              ? "Couldn't save just now; will retry"
                              : 'Saved to your account'}
                    </div>
                    </div>
                  </div>
                  {onEditProfile && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onEditProfile();
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-black hover:bg-black/[0.04] cursor-pointer"
                    >
                      Edit Profile <UserPen className="w-4 h-4 text-[#8E8E93]" />
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenSettings();
                    }}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-black hover:bg-black/[0.04] cursor-pointer"
                  >
                    Settings <Settings className="w-4 h-4 text-[#8E8E93]" />
                  </button>
                  <div role="separator" className="h-[6px] bg-[#F2F2F7]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSwitchAccount();
                    }}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-black hover:bg-black/[0.04] cursor-pointer"
                  >
                    Switch Account <Users className="w-4 h-4 text-[#8E8E93]" />
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-[#FF3B30] border-t border-[#C6C6C8]/50 hover:bg-black/[0.04] cursor-pointer"
                  >
                    Sign Out <LogOut className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* The demo says so plainly. An account's sync status is the count on the Sync button */}
      {!account && (
        <div className="max-w-4xl mx-auto mt-2">
          <button
            type="button"
            onClick={onCreateAccount}
            className="w-full text-left rounded-xl bg-[#FF9500]/15 px-3 py-1.5 text-[11px] leading-snug text-black cursor-pointer active:scale-[0.99] transition-transform"
          >
            <strong className="font-semibold">Viewing Sample Demo Portfolio</strong>
            {' — '}
            <span className="text-[#0040DD] font-semibold underline underline-offset-2">
              Create Your Account to Upload Your Own Statements
            </span>
          </button>
        </div>
      )}
    </header>
  );
};
