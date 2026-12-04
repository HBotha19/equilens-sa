// Opt-in parser feedback from beta testers: a broker request and/or one instrument line that wasn't
// recognised. Everything is scrubbed again here, amounts are removed, and no user id is attached.
import { scrubPii } from './pdfParser';
import { supabase } from './supabase';

export const FEEDBACK_BROKERS = ['Sygnia', 'Allan Gray', 'SatrixNOW', '10X', 'Shyft', 'Other'] as const;
export type FeedbackBroker = (typeof FEEDBACK_BROKERS)[number];

export const MAX_SNIPPET_LENGTH = 200;
export const MAX_NOTE_LENGTH = 300;

/**
 * What would actually be sent for a pasted line: personal details scrubbed (ID, email, phone,
 * account and tax numbers, addresses), then amounts and quantities replaced, so only the
 * instrument's name and words remain.
 */
export function feedbackSafeText(text: string, max: number): string {
  const scrubbed = scrubPii(text).text;
  return scrubbed
    .replace(/[-−–]?\(?[R$]?\d[\d\s,]*\.\d+\)?%?/g, '#') // amounts and quantities with decimals
    .replace(/\b\d{4,}\b/g, '#') // any remaining long number
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, max);
}

export const feedbackConfigured = () => supabase !== null;

export async function submitParserFeedback(input: { broker: FeedbackBroker | null; snippet: string; note: string }): Promise<boolean> {
  if (!supabase) return false;
  const snippet = feedbackSafeText(input.snippet, MAX_SNIPPET_LENGTH);
  const note = feedbackSafeText(input.note, MAX_NOTE_LENGTH);
  if (!input.broker && !snippet && !note) return false;
  const { error } = await supabase.from('parser_feedback').insert({
    broker_request: input.broker,
    scrubbed_snippet: snippet || null,
    note: note || null,
  });
  return !error;
}
