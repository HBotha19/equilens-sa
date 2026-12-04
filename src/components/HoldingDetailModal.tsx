import React from 'react';
import { X, Layers, AlertCircle } from 'lucide-react';
import { MergedUnderlyingCompany } from '../types/portfolio';
import { formatZar } from '../utils/portfolioMath';

interface HoldingDetailModalProps {
  company: MergedUnderlyingCompany | null;
  onClose: () => void;
  privacyMode: boolean;
}

export const HoldingDetailModal: React.FC<HoldingDetailModalProps> = ({
  company,
  onClose,
  privacyMode,
}) => {
  if (!company) return null;

  const isTripleOverlap = company.sources.length >= 3;
  const flag = company.country === 'ZA' ? '🇿🇦' : company.country === 'US' ? '🇺🇸' : '🌐';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs animate-fadeIn">
      <div className="relative w-full max-w-md bg-white rounded-[20px] shadow-xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#C6C6C8]/40">
          <div className="flex items-center gap-3">
            <span className="text-2xl" role="img" aria-label={company.country}>
              {flag}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-black">{company.name}</h3>
                <span className="tabular-nums text-xs px-2 py-0.5 rounded bg-[#767680]/12 text-black font-semibold">
                  {company.ticker}
                </span>
              </div>
              <span className="text-xs text-[#8E8E93]">
                {company.sector || 'Equities'} · {company.country === 'ZA' ? 'South Africa (JSE)' : 'Offshore'}
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1.5 text-[#8E8E93] hover:text-black rounded-lg hover:bg-[#767680]/12 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {/* Top KPI Box */}
          <div className="grid grid-cols-2 gap-3 p-3.5 bg-[#F2F2F7] rounded-xl">
            <div>
              <span className="text-xs text-[#8E8E93] block">Total Portfolio Share</span>
              <span className="text-2xl font-bold tabular-nums text-[#34C759]">
                {company.percentageOfPortfolio.toFixed(1)}%
              </span>
            </div>
            <div>
              <span className="text-xs text-[#8E8E93] block">Consolidated Stake</span>
              <span className="text-xl font-bold tabular-nums text-black">
                {formatZar(company.totalValueZar, privacyMode)}
              </span>
            </div>
          </div>

          {/* Overlap Status Callout */}
          {isTripleOverlap && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FF9500]/10 text-[#C93400] text-xs">
              <AlertCircle className="w-4 h-4 text-[#FF9500] shrink-0 mt-0.5" />
              <div>
                <span className="font-bold block text-[#C93400]">
                  Triple-Overlap Detected!
                </span>
                You own {company.name} across {company.sources.length} separate instruments and EasyEquities wallets.
              </div>
            </div>
          )}

          {/* Look-Through Breakdown */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[#8E8E93] font-semibold px-1">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#007AFF]" /> Look-Through Channels ({company.sources.length})
              </span>
              <span>Effective Value</span>
            </div>

            <div className="space-y-1.5">
              {company.sources.map((src, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between p-3 bg-[#F2F2F7] rounded-xl text-xs transition-colors"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-black">{src.holdingTicker}</span>
                      <span className="text-[10px] px-1.5 py-0.2 bg-white rounded border border-[#C6C6C8]/60 font-medium text-[#8E8E93]">
                        {src.bucket}
                      </span>
                      <span className="text-[11px] text-[#8E8E93]">
                        ({src.shareOfHolding}% of holding)
                      </span>
                    </div>
                    <span className="text-[11px] text-[#8E8E93] block truncate max-w-[200px]">
                      {src.holdingName}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="tabular-nums font-semibold text-black block">
                      {formatZar(src.contributionZar, privacyMode)}
                    </span>
                    <span className="text-[10px] text-[#248A3D] tabular-nums">
                      {((src.contributionZar / company.totalValueZar) * 100).toFixed(0)}% of this stock
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Insight Card */}
          <div className="p-3 bg-[#F2F2F7] rounded-xl text-xs text-[#8E8E93] space-y-1">
            <span className="font-bold text-black block">Look-Through Insight</span>
            <p className="leading-relaxed text-[11px]">
              EasyEquities displays each feeder ETF and USD share as separate rows in your account.
              EquiLens combined these {company.sources.length} sources to reveal your real aggregate stake.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
