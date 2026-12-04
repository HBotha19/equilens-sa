import React from 'react';

// While EquiLens is in beta, every Plus and Pro engine is free: badges say BETA instead of a paid tier.
// Turn this off when paid plans start, and the PLUS / PRO capsules come back.
export const BETA_ACCESS = true;

// Plans, the header Pro pill and every Pro / Plus / BETA capsule stay hidden while EquiLens is simply free.
// Turn this on when paid plans (and their legal checks) are ready.
export const SHOW_PLANS = false;

interface ProBadgeProps {
  tier?: 'pro' | 'plus';
  onClick?: () => void;
}

const BADGE_CLASS = 'inline-flex items-center text-[9.5px] font-bold tracking-[0.06em] leading-none px-1.5 py-[3px] rounded-[5px]';
const TIER_STYLE = { pro: 'bg-black text-white', plus: 'bg-[#007AFF] text-white' };
const BETA_STYLE = 'bg-[#FF9500]/15 text-[#C93400]';

// Subtle capsule on a Plus or Pro engine (a quiet BETA pill during the beta); when tappable it opens the plans sheet
export const ProBadge: React.FC<ProBadgeProps> = ({ tier = 'pro', onClick }) => {
  if (!SHOW_PLANS) return null;
  const label = BETA_ACCESS ? 'BETA' : tier === 'pro' ? 'PRO' : 'PLUS';
  const className = `${BADGE_CLASS} ${BETA_ACCESS ? BETA_STYLE : TIER_STYLE[tier]}`;
  const description = BETA_ACCESS
    ? 'Beta feature, free while EquiLens is in beta. See plans'
    : `${tier === 'pro' ? 'Pro' : 'Plus'} feature, see plans`;
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={description} className={`${className} cursor-pointer transition-transform active:scale-95`}>
      {label}
    </button>
  ) : (
    <span className={className} aria-label={description}>
      {label}
    </span>
  );
};
