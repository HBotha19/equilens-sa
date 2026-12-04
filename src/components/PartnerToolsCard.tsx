import React from 'react';
import { ExternalLink, Handshake } from 'lucide-react';
import { PartnerGroup } from '../utils/portfolioMath';
import { logReferralClick } from '../utils/telemetry';

interface PartnerToolsCardProps {
  groups: PartnerGroup[]; // from partnerGroupsFor: only lists a fact about the portfolio triggered
  placement: string; // where it shows, for the anonymous click count ('leakage')
}

/**
 * Neutral utility links, shown only when a fact about the portfolio makes them relevant. Never a
 * stock, ETF or account recommendation: each list is alphabetical and says why it is there.
 */
export const PartnerToolsCard: React.FC<PartnerToolsCardProps> = ({ groups, placement }) => {
  if (groups.length === 0) return null;
  return (
    <section className="ios-card p-4 space-y-3" aria-label="Partner tools">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-black">
          <Handshake className="w-4 h-4 text-[#8E8E93]" /> Useful tools
        </span>
        <span className="text-[10px] font-semibold text-[#8E8E93] bg-[#767680]/12 px-2 py-0.5 rounded-full">Partner</span>
      </div>
      {groups.map((group) => (
        <div key={group.id} className="space-y-1.5">
          <h4 className="text-[12px] font-semibold text-black">{group.title}</h4>
          <p className="text-[11px] text-[#8E8E93] leading-snug">{group.fact}</p>
          <div className="flex flex-wrap gap-1.5">
            {group.links.map((link) => (
              <a
                key={link.slug}
                href={link.url}
                target="_blank"
                rel={link.official ? 'noopener noreferrer' : 'noopener noreferrer sponsored'}
                onClick={() => logReferralClick(link.slug, `${placement}-${group.id}`)}
                className="inline-flex items-center gap-1 text-[12px] font-semibold px-3 py-1.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] active:scale-95"
              >
                {link.name}
                {link.official && <span className="text-[10px] font-normal text-[#8E8E93]">(official)</span>}
                <ExternalLink className="w-3 h-3" />
              </a>
            ))}
          </div>
        </div>
      ))}
      <p className="text-[10.5px] text-[#8E8E93] leading-snug border-t border-[#C6C6C8]/40 pt-2">
        Partner · EquiLens may earn a referral fee · Not financial advice. Lists are alphabetical and shown only because of the fact
        above; compare costs and terms yourself.
      </p>
    </section>
  );
};
