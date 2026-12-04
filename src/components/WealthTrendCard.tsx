import React, { useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { PortfolioSnapshot, formatCompactZar, nextStatementMonthName, snapshotMonthLabel } from '../utils/portfolioMath';

interface WealthTrendCardProps {
  snapshots: PortfolioSnapshot[]; // oldest first, one per statement month
  privacyMode: boolean;
}

const W = 320;
const H = 132;
const PAD = { top: 14, right: 12, bottom: 22, left: 12 };
const LINE = '#007AFF';

const signedPercent = (value: number) => `${value > 0.05 ? '+' : value < -0.05 ? '−' : ''}${Math.abs(value).toFixed(1)}%`;

/**
 * Profile Roadmap: the portfolio's total after each synced statement month. Two or more months draw
 * a line; one month asks for the next statement. Privacy Mode keeps the shape and percentages only.
 */
export const WealthTrendCard: React.FC<WealthTrendCardProps> = ({ snapshots, privacyMode }) => {
  const [active, setActive] = useState<number | null>(null);

  if (snapshots.length < 2) {
    return (
      <div className="ios-card p-4 flex items-start gap-3">
        <span className="w-8 h-8 rounded-[9px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center shrink-0">
          <TrendingUp className="w-4 h-4" />
        </span>
        <p className="text-[13px] text-[#8E8E93] leading-snug">
          {snapshots.length === 1
            ? `Upload your ${nextStatementMonthName(snapshots)} statement when ready to start your monthly wealth trend.`
            : 'Sync a monthly statement to start your wealth trend: each new month adds a point.'}
        </p>
      </div>
    );
  }

  const values = snapshots.map((s) => s.totalZar);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const plotH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (i / (snapshots.length - 1)) * (W - PAD.left - PAD.right);
  // A flat line sits mid-height
  const y = (v: number) => (max === min ? PAD.top + plotH / 2 : PAD.top + (1 - (v - min) / (max - min)) * plotH);
  const points = snapshots.map((s, i) => [x(i), y(s.totalZar)] as const);
  const line = points.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const baseline = H - PAD.bottom;
  const area = `${line} L${points[points.length - 1][0].toFixed(1)},${baseline} L${points[0][0].toFixed(1)},${baseline} Z`;

  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  const change = last.totalZar - first.totalZar;
  const changePct = first.totalZar > 0 ? (change / first.totalZar) * 100 : 0;
  const shown = active !== null ? snapshots[active] : last;
  const shownIndex = active ?? snapshots.length - 1;
  const shownPct = first.totalZar > 0 ? ((shown.totalZar - first.totalZar) / first.totalZar) * 100 : 0;
  const valueText = (s: PortfolioSnapshot) => (privacyMode ? 'R••••' : formatCompactZar(s.totalZar, false));
  // Month labels: first, last, and the middle when there's room
  const labelled = new Set([0, snapshots.length - 1, ...(snapshots.length >= 5 ? [Math.round((snapshots.length - 1) / 2)] : [])]);

  // Nearest month to the pointer, for hover on a computer and tap or drag on a phone
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach(([pointX], i) => {
      if (Math.abs(pointX - px) < Math.abs(points[best][0] - px)) best = i;
    });
    setActive(best);
  };

  return (
    <div className="ios-card p-4 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93] block">Monthly wealth trend</span>
          <span className="text-[17px] font-bold text-black tabular-nums">{valueText(shown)}</span>
          <span className="text-[12px] text-[#8E8E93] block">
            {snapshotMonthLabel(shown.month)}
            {shownIndex > 0 && ` · ${signedPercent(shownPct)} since ${snapshotMonthLabel(first.month)}`}
          </span>
        </div>
        <span
          className={`shrink-0 text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full ${
            change >= 0 ? 'bg-[#34C759]/12 text-[#248A3D]' : 'bg-[#FF3B30]/10 text-[#D70015]'
          }`}
        >
          {signedPercent(changePct)} over {snapshots.length} months
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto touch-none select-none"
        role="img"
        aria-label={`Portfolio total by statement month, ${snapshotMonthLabel(first.month)} to ${snapshotMonthLabel(last.month)}: ${signedPercent(changePct)}`}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setActive(null)}
      >
        <line x1={PAD.left} x2={W - PAD.right} y1={baseline} y2={baseline} stroke="#C6C6C8" strokeOpacity={0.6} strokeWidth={1} />
        <path d={area} fill={LINE} fillOpacity={0.08} />
        <path d={line} fill="none" stroke={LINE} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {active !== null && (
          <line x1={points[active][0]} x2={points[active][0]} y1={PAD.top - 6} y2={baseline} stroke="#8E8E93" strokeWidth={1} strokeDasharray="2 3" />
        )}
        {points.map(([px, py], i) => (
          <circle
            key={snapshots[i].month}
            cx={px}
            cy={py}
            r={i === shownIndex ? 5 : 4}
            fill={i === shownIndex ? LINE : '#FFFFFF'}
            stroke={LINE}
            strokeWidth={2}
          />
        ))}
        {snapshots.map((s, i) =>
          labelled.has(i) ? (
            <text
              key={`label-${s.month}`}
              x={x(i)}
              y={H - 6}
              textAnchor={i === 0 ? 'start' : i === snapshots.length - 1 ? 'end' : 'middle'}
              fontSize={10}
              fill="#8E8E93"
            >
              {snapshotMonthLabel(s.month)}
            </text>
          ) : null
        )}
      </svg>

      {/* The same numbers as a table, for screen readers */}
      <table className="sr-only">
        <caption>Portfolio total, offshore share and weighted TER by statement month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Total</th>
            <th scope="col">Offshore</th>
            <th scope="col">Weighted TER</th>
          </tr>
        </thead>
        <tbody>
          {snapshots.map((s) => (
            <tr key={s.month}>
              <td>{snapshotMonthLabel(s.month)}</td>
              <td>{valueText(s)}</td>
              <td>{s.offshorePct}%</td>
              <td>{s.weightedTer.toFixed(2)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[11px] text-[#8E8E93]">
        One point per synced statement month: holdings plus cash in every account. Offshore now {last.offshorePct}%, weighted TER{' '}
        {last.weightedTer.toFixed(2)}%.
      </p>
    </div>
  );
};
