import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ShieldCheck } from 'lucide-react';
import { Sheet } from './Sheet';
import {
  FEEDBACK_BROKERS,
  FeedbackBroker,
  MAX_NOTE_LENGTH,
  MAX_SNIPPET_LENGTH,
  feedbackConfigured,
  feedbackSafeText,
  submitParserFeedback,
} from '../utils/feedback';

interface ParserFeedbackModalProps {
  unmatchedNames: string[]; // instrument names the statement had no ticker for (already scrubbed)
  onClose: () => void;
}

/**
 * Opt-in: a tester asks for their broker, or sends one instrument line EquiLens didn't recognise,
 * after seeing exactly what will be sent (scrubbed, amounts removed, no account or user id).
 */
export const ParserFeedbackModal: React.FC<ParserFeedbackModalProps> = ({ unmatchedNames, onClose }) => {
  const [broker, setBroker] = useState<FeedbackBroker | null>(null);
  const [snippet, setSnippet] = useState(unmatchedNames[0] ?? '');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const safeSnippet = feedbackSafeText(snippet, MAX_SNIPPET_LENGTH);
  const safeNote = feedbackSafeText(note, MAX_NOTE_LENGTH);
  const hasText = safeSnippet.length > 0 || safeNote.length > 0;
  const canSend = feedbackConfigured() && state !== 'sending' && (broker !== null || hasText) && (!hasText || confirmed);

  const send = async () => {
    setState('sending');
    setState((await submitParserFeedback({ broker, snippet, note })) ? 'sent' : 'failed');
  };

  return createPortal(
    <Sheet title="Help us read your statement" ariaLabel="Parser feedback" onClose={onClose}>
      {state === 'sent' ? (
        <div className="p-6 text-center space-y-2">
          <span className="w-11 h-11 rounded-full bg-[#34C759]/12 text-[#248A3D] mx-auto flex items-center justify-center">
            <Check className="w-5 h-5" />
          </span>
          <p className="text-[15px] font-semibold">Thank you</p>
          <p className="text-[12px] text-[#8E8E93]">We read every one and add missing JSE ETFs and shares quickly.</p>
        </div>
      ) : (
        <div className="p-4 space-y-5">
          <section className="space-y-2">
            <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Using another broker?</h3>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Broker request">
              {FEEDBACK_BROKERS.map((b) => (
                <button
                  key={b}
                  type="button"
                  role="radio"
                  aria-checked={broker === b}
                  onClick={() => setBroker(broker === b ? null : b)}
                  className={`px-3 py-1.5 rounded-full text-[13px] font-semibold cursor-pointer ${
                    broker === b ? 'bg-[#007AFF] text-white' : 'bg-white text-black'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">A holding we didn't recognise</h3>
            {unmatchedNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {unmatchedNames.slice(0, 6).map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setSnippet(name)}
                    className="px-2.5 py-1 rounded-full bg-white text-[12px] text-black cursor-pointer"
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            <textarea
              value={snippet}
              onChange={(e) => {
                setSnippet(e.target.value);
                setConfirmed(false);
              }}
              rows={2}
              maxLength={400}
              placeholder="Paste the instrument's line or name, e.g. Satrix Global Aggregate Bond"
              aria-label="Instrument line"
              className="w-full bg-white rounded-xl px-3.5 py-2.5 text-[13px] text-black placeholder-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF]/40 resize-none"
            />
            <textarea
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setConfirmed(false);
              }}
              rows={2}
              maxLength={600}
              placeholder="Anything else? (optional)"
              aria-label="Note"
              className="w-full bg-white rounded-xl px-3.5 py-2.5 text-[13px] text-black placeholder-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF]/40 resize-none"
            />
          </section>

          {hasText && (
            <section className="space-y-2">
              <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Exactly what we'll receive</h3>
              <div className="ios-card p-3 space-y-1 text-[12px] font-mono break-words">
                {safeSnippet && <p>{safeSnippet}</p>}
                {safeNote && <p className="text-[#8E8E93]">{safeNote}</p>}
              </div>
              <p className="flex items-start gap-1.5 text-[11px] text-[#8E8E93]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#34C759] shrink-0 mt-px" />
                Names, ID, tax and account numbers are removed and every amount becomes #. No email, account or user id is attached.
              </p>
              <label className="flex items-start gap-2 text-[12px] text-black cursor-pointer">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 accent-[#007AFF]" />
                I've checked the text above: it contains no personal details.
              </label>
            </section>
          )}

          {!feedbackConfigured() && <p className="text-[12px] text-[#C93400]">Feedback isn't available in this version of the app.</p>}
          {state === 'failed' && <p className="text-[12px] text-[#D70015]">That didn't send. Try again in a moment.</p>}
          <button
            type="button"
            onClick={() => void send()}
            disabled={!canSend}
            className="w-full py-2.5 rounded-full bg-[#007AFF] text-white text-[15px] font-semibold cursor-pointer disabled:opacity-40"
          >
            {state === 'sending' ? 'Sending…' : 'Send'}
          </button>
        </div>
      )}
    </Sheet>,
    document.body
  );
};
