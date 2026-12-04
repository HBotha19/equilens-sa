import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface SheetProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  ariaLabel: string;
  onClose: () => void;
  children: React.ReactNode;
  // Fixed rows under the title (a segmented control) and under the body (actions); neither scrolls
  header?: React.ReactNode;
  footer?: React.ReactNode;
  closeOnEscape?: boolean; // false while something on top (a cropper) handles Escape itself
  showDone?: boolean;
  bodyClassName?: string;
  // On a phone, fill the screen from just below the status bar instead of rising to 88% of it
  tall?: boolean;
}

/**
 * The one sheet every modal uses. It stays inside the visible screen on iPhone (safe areas and the
 * dynamic viewport), keeps the title, a 44 x 44 X and Done fixed at the top while only the body
 * scrolls, and closes on a tap on the backdrop or Escape.
 */
export const Sheet: React.FC<SheetProps> = ({
  title,
  subtitle,
  ariaLabel,
  onClose,
  children,
  header,
  footer,
  closeOnEscape = true,
  showDone = true,
  bodyClassName = '',
  tall = false,
}) => {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!closeOnEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [closeOnEscape]);

  // The page behind doesn't scroll while the sheet is open
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs sm:p-4 animate-fadeIn ${
        tall ? 'h-[100dvh] pt-[max(0.5rem,env(safe-area-inset-top))]' : 'pt-[max(1rem,env(safe-area-inset-top))]'
      }`}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
        className={`w-full flex flex-col bg-[#F2F2F7] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl text-black ${
          tall ? 'h-full sm:h-auto sm:max-w-lg sm:max-h-[88dvh]' : 'max-w-lg max-h-[88dvh]'
        }`}
      >
        <div className="shrink-0 z-10 bg-[#F2F2F7]/95 backdrop-blur-xl border-b border-black/[0.06] pl-5 pr-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0 py-3">
            <h2 className="text-[17px] font-semibold tracking-tight text-black truncate">{title}</h2>
            {subtitle && <div className="text-[12px] text-[#8E8E93] leading-snug">{subtitle}</div>}
          </div>
          <div className="flex items-center shrink-0">
            {showDone && (
              <button type="button" onClick={onClose} className="h-11 px-2 text-[17px] font-semibold text-[#007AFF] cursor-pointer">
                Done
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-11 h-11 flex items-center justify-center cursor-pointer"
            >
              <span className="w-7 h-7 rounded-full bg-[#767680]/12 text-[#8E8E93] flex items-center justify-center">
                <X className="w-4 h-4" />
              </span>
            </button>
          </div>
        </div>
        {header && <div className="shrink-0">{header}</div>}
        <div
          className={`overflow-y-auto flex-1 overscroll-contain ${
            footer ? 'pb-4' : 'pb-[max(1.5rem,env(safe-area-inset-bottom))]'
          } ${bodyClassName}`}
        >
          {children}
        </div>
        {footer && <div className="shrink-0 pb-[env(safe-area-inset-bottom)]">{footer}</div>}
      </div>
    </div>
  );
};
