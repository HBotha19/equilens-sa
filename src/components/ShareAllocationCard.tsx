import React, { useMemo, useState } from 'react';
import { Copy, Lock, Share2 } from 'lucide-react';
import { Avatar } from './Avatar';
import { GeographicSplit, HoldingItem, MergedUnderlyingCompany } from '../types/portfolio';
import { allocationSummaryText, shareableAllocation } from '../utils/portfolioMath';
import { renderAllocationCardPng } from '../utils/shareCard';
import { copyText } from '../utils/clipboard';

interface ShareAllocationCardProps {
  holdings: HoldingItem[];
  lookThrough: { geographicSplit: GeographicSplit; mergedCompanies: MergedUnderlyingCompany[] };
  name: string;
  handle: string;
  avatarUrl: string | null;
}

const BAR_COLORS = ['bg-[#007AFF]', 'bg-[#34C759]', 'bg-[#AF52DE]', 'bg-[#FF9500]', 'bg-[#FF3B30]'];

/**
 * Profile's shareable allocation card: percentages only, whatever Privacy Mode says, so it is safe to
 * post on r/PersonalFinanceZA, WhatsApp or X. Share sends a PNG of it (or saves one on a computer);
 * Copy Summary copies the same breakdown as text.
 */
export const ShareAllocationCard: React.FC<ShareAllocationCardProps> = ({ holdings, lookThrough, name, handle, avatarUrl }) => {
  const allocation = useMemo(() => shareableAllocation(holdings, lookThrough), [holdings, lookThrough]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const link = typeof window !== 'undefined' ? window.location.origin : undefined;
  const summary = allocationSummaryText(allocation, handle, link);
  const maxPercent = Math.max(1, ...allocation.topCompanies.map((c) => c.percent));

  const copySummary = async () => {
    const ok = await copyText(summary);
    setNote(ok ? { ok: true, text: 'Summary copied. Paste it into Reddit, WhatsApp or X.' } : { ok: false, text: "Couldn't copy here. Try Share instead." });
  };

  const shareCard = async () => {
    setBusy(true);
    setNote(null);
    try {
      const blob = await renderAllocationCardPng(allocation, { name, handle, avatarUrl });
      const file = new File([blob], 'equilens-allocation.png', { type: 'image/png' });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: summary });
        setNote({ ok: true, text: 'Shared.' });
        return;
      }
      // No share sheet (most computers): save the image and copy the text
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const copied = await copyText(summary);
      setNote({ ok: true, text: copied ? 'Saved the card as an image and copied the summary.' : 'Saved the card as an image.' });
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') return; // closed the share sheet
      setNote({ ok: false, text: "Couldn't make the image. Copy Summary still works." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <section className="ios-card p-5 space-y-4" aria-label="Shareable allocation card">
        <div className="flex items-center gap-3">
          <Avatar name={name} url={avatarUrl} size={44} />
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-semibold text-black truncate">{name}</span>
            <span className="block text-[12px] text-[#8E8E93] truncate">{handle}</span>
          </span>
          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold text-[#248A3D] bg-[#34C759]/12 px-2 py-0.5 rounded-full">
            <Lock className="w-3 h-3" /> % only
          </span>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">True geographic exposure</span>
          <div className="flex items-baseline justify-between gap-2 tabular-nums">
            <span>
              <span className="text-[22px] font-bold text-[#007AFF]">{allocation.offshorePercent}%</span>{' '}
              <span className="text-[12px] text-[#8E8E93]">Offshore</span>
            </span>
            <span>
              <span className="text-[22px] font-bold text-[#248A3D]">{allocation.saPercent}%</span>{' '}
              <span className="text-[12px] text-[#8E8E93]">SA</span>
            </span>
          </div>
          <div className="h-2.5 rounded-full overflow-hidden flex bg-[#34C759]" aria-hidden="true">
            <div className="bg-[#007AFF] h-full" style={{ width: `${allocation.offshorePercent}%` }} />
          </div>
        </div>

        {allocation.topCompanies.length > 0 && (
          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Top look-through holdings</span>
            <ol className="space-y-2.5">
              {allocation.topCompanies.map((company, i) => (
                <li key={company.ticker} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate">
                      <span className="text-[14px] font-semibold text-black">{company.ticker}</span>{' '}
                      <span className="text-[12px] text-[#8E8E93]">{company.name}</span>
                    </span>
                    <span className="text-[14px] font-semibold tabular-nums text-black shrink-0">{company.percent}%</span>
                  </div>
                  <div className="h-1 rounded-full bg-[#E5E5EA] overflow-hidden" aria-hidden="true">
                    <div className={`h-full ${BAR_COLORS[i % BAR_COLORS.length]}`} style={{ width: `${(company.percent / maxPercent) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="flex items-center justify-between bg-[#F2F2F7] rounded-xl px-3.5 py-2.5">
          <span className="text-[13px] font-semibold text-black">Weighted avg TER</span>
          <span className="text-[15px] font-bold tabular-nums text-black">{allocation.avgTerPercent.toFixed(2)}%</span>
        </div>

        <p className="text-center text-[13px] font-bold tracking-wide text-[#C7C7CC] lowercase select-none">equilens</p>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void shareCard()}
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-[#007AFF] text-white text-[14px] font-semibold cursor-pointer active:scale-[0.98] disabled:opacity-50"
        >
          <Share2 className="w-4 h-4" /> {busy ? 'Preparing…' : 'Share % Card'}
        </button>
        <button
          type="button"
          onClick={() => void copySummary()}
          className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[14px] font-semibold cursor-pointer active:scale-[0.98]"
        >
          <Copy className="w-4 h-4" /> Copy Summary
        </button>
      </div>
      {note && (
        <p className={`px-4 text-[12px] ${note.ok ? 'text-[#248A3D]' : 'text-[#D70015]'}`} role="status">
          {note.text}
        </p>
      )}
      <p className="px-4 text-[11px] text-[#8E8E93] leading-snug">
        Percentages only, even with Privacy Mode off: no Rand or dollar amounts are ever on this card. Your full holdings are on the
        X-Ray tab.
      </p>
    </div>
  );
};
