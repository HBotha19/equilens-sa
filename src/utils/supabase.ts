import { createClient, SupabaseClient } from '@supabase/supabase-js';

// The Supabase project behind accounts and synced portfolios. Both values are
// public by design (row level security protects the data) and come from .env.local at build time.
const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>;
const url = env.VITE_SUPABASE_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;

/** null when the build has no Supabase project: the app then keeps accounts in the browser only */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true, // confirmation and password-reset links sign the person in
          // Implicit flow: a confirmation link works in whichever browser the email app opens it in
          flowType: 'implicit',
          storageKey: 'equilens-auth',
        },
        global: {
          // Supabase answers without `Vary: Origin`, so a reply cached for one address (localhost, a
          // deployment preview) would be refused by the browser on another. Never cache them.
          fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
        },
      })
    : null;

export const cloudEnabled = supabase !== null;

/** Where Supabase's emails send people back to: this page, wherever it is hosted */
export const appUrl = () =>
  typeof window === 'undefined' ? '' : `${window.location.origin}${window.location.pathname}`;
