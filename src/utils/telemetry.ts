// Anonymous click counts: which partner link or broker request was tapped, and where. No user id,
// email or portfolio data is sent. Fire-and-forget: a failure never blocks the link or the app.
import { supabase } from './supabase';

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

/** True for a slug or placement the referral_clicks table accepts */
export const isTelemetrySlug = (value: string) => SLUG_RE.test(value);

export function logReferralClick(partnerSlug: string, placement: string): void {
  if (!supabase || !isTelemetrySlug(partnerSlug) || !isTelemetrySlug(placement)) return;
  try {
    void supabase
      .from('referral_clicks')
      .insert({ partner_slug: partnerSlug, placement })
      .then(
        () => undefined,
        () => undefined
      );
  } catch {
    // never let counting get in the way
  }
}
