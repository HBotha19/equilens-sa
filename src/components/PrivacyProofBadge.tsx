import React, { useState } from 'react';
import { ChevronDown, Plane } from 'lucide-react';

// The public address of the source code, once it is published. Empty hides the "Read the source" line.
export const SOURCE_CODE_URL = '';

/** "Don't trust us, test us": a quiet expandable note with ways a beta tester can check the privacy claims themselves */
export const PrivacyProofBadge: React.FC<{ tone?: 'light' | 'card' }> = ({ tone = 'light' }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className={`rounded-xl ${tone === 'card' ? 'bg-white' : 'bg-[#34C759]/10'} px-3 py-2`}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 text-left text-[12px] font-semibold text-[#248A3D] cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <Plane className="w-3.5 h-3.5" /> Verify our privacy
        </span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1.5 space-y-1.5 text-[11.5px] text-black leading-snug">
          <p>
            Your PDF and its password (often your ID number) are read in your browser and are never uploaded. Only the figures you
            choose to apply or save go to your account. You do not have to take our word for it:
          </p>
          <ol className="list-decimal pl-4 space-y-1">
            <li>
              <strong>Airplane Mode:</strong> turn it on before unlocking your PDF. It still reads, because nothing needs the internet.
            </li>
            <li>
              <strong>Network tab (computer):</strong> press F12, open Network, then unlock a statement. You will see no request that
              carries your PDF or its text. Expected requests: the app's own files, the daily dollar-rand rate (Frankfurter), and, when you
              sign in, apply or save, your figures going to your account (Supabase). Anonymous button counts, and feedback only if you
              send it, are saved without your user id.
            </li>
            <li>
              <strong>See what was read:</strong> on a tax certificate, "View scrubbed text" shows exactly what the reader saw, with your
              name, ID and account numbers already removed.
            </li>
            {SOURCE_CODE_URL && (
              <li>
                <strong>Read the code:</strong>{' '}
                <a href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" className="text-[#007AFF] font-medium">
                  the source is public
                </a>
                .
              </li>
            )}
          </ol>
        </div>
      )}
    </div>
  );
};
