import React, { useState } from 'react';

export interface DonutSegment {
  id: string;
  label: string;
  secondaryLabel?: string;
  value: number;
  percentage: number;
  color: string;
  icon?: string;
}

interface DonutChartProps {
  segments: DonutSegment[];
  totalValue: number;
  centerTitle?: string;
  centerSubtitle?: string;
  hideAmount?: boolean;
  onSegmentClick?: (segment: DonutSegment) => void;
  selectedSegmentId?: string | null;
}

export const DonutChart: React.FC<DonutChartProps> = ({
  segments,
  totalValue,
  centerTitle = 'Total Portfolio',
  centerSubtitle,
  hideAmount = false,
  onSegmentClick,
  selectedSegmentId,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const activeId = selectedSegmentId || hoveredId;
  const activeSegment = segments.find((s) => s.id === activeId) || null;

  const size = 320;
  const strokeWidth = 32;
  const radius = (size - strokeWidth) / 2;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;

  // Filter out tiny or 0 segments and compute offsets
  const validSegments = segments.filter((s) => s.percentage > 0);
  const totalPercentage = validSegments.reduce((sum, s) => sum + s.percentage, 0);

  let accumulatedPercent = 0;
  const renderedArcs = validSegments.map((segment) => {
    const normalizedPercent = totalPercentage > 0 ? (segment.percentage / totalPercentage) * 100 : 0;
    const strokeDasharray = `${(normalizedPercent / 100) * circumference} ${circumference}`;
    const strokeDashoffset = -((accumulatedPercent / 100) * circumference);

    accumulatedPercent += normalizedPercent;

    return {
      segment,
      strokeDasharray,
      strokeDashoffset,
      normalizedPercent,
    };
  });

  return (
    <div className="relative flex flex-col items-center justify-center select-none py-1">
      <div className="relative w-[210px] h-[210px] sm:w-[250px] sm:h-[250px]">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="w-full h-full transform -rotate-90"
        >
          {/* Base track */}
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="transparent"
            stroke="#E5E5EA"
            strokeWidth={strokeWidth}
          />

          {/* Arcs */}
          {renderedArcs.map((item) => {
            const isSelected = activeId === item.segment.id;
            return (
              <circle
                key={item.segment.id}
                cx={center}
                cy={center}
                r={radius}
                fill="transparent"
                stroke={item.segment.color}
                strokeWidth={isSelected ? strokeWidth + 4 : strokeWidth}
                strokeDasharray={item.strokeDasharray}
                strokeDashoffset={item.strokeDashoffset}
                className="transition-all duration-200 cursor-pointer"
                strokeLinecap="round"
                opacity={activeId && !isSelected ? 0.45 : 1}
                onMouseEnter={() => setHoveredId(item.segment.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSegmentClick?.(item.segment)}
              />
            );
          })}
        </svg>

        {/* Center Content */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
          {activeSegment ? (
            <div className="animate-fadeIn">
              <span className="text-[11px] uppercase tracking-wider text-[#8E8E93] font-semibold block truncate max-w-[150px]">
                {activeSegment.label}
              </span>
              <div className="text-xl sm:text-2xl font-bold font-sans tabular-nums tracking-tight text-black mt-0.5">
                {activeSegment.percentage.toFixed(1)}%
              </div>
              <div className="text-xs text-[#8E8E93] font-sans font-semibold tabular-nums mt-0.5">
                {hideAmount
                  ? '••••••'
                  : `R${activeSegment.value.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`}
              </div>
              {activeSegment.secondaryLabel && (
                <span className="text-[10px] text-[#8E8E93] mt-0.5 block truncate max-w-[140px]">
                  {activeSegment.secondaryLabel}
                </span>
              )}
            </div>
          ) : (
            <div>
              <span className="text-[10px] sm:text-[11px] uppercase tracking-wider text-[#8E8E93] font-medium block">
                {centerTitle}
              </span>
              <div className="text-lg sm:text-xl font-bold font-sans tabular-nums tracking-tight text-black mt-0.5">
                {hideAmount
                  ? '••••••••'
                  : `R${totalValue.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </div>
              {centerSubtitle && (
                <span className="text-[10px] sm:text-[11px] text-[#248A3D] font-semibold block mt-0.5">
                  {centerSubtitle}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
