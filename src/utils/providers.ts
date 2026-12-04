// South African tax-free savings providers: names, and how to tell from a scrubbed certificate's text
// which one issued it. Pure and Node-safe.

export interface TfsaProvider {
  id: string; // stable, lower-case: saved in ledger entries and certificate ids
  name: string;
  domains: string[]; // website addresses printed in footers (survive scrubbing; emails do not)
  names: RegExp; // the name in a header or footer
}

/** Alphabetical, never a ranking; "Other" last */
export const TFSA_PROVIDERS: TfsaProvider[] = [
  { id: 'absa', name: 'Absa', domains: ['absa.co.za'], names: /\babsa\b/i },
  { id: 'african-bank', name: 'African Bank', domains: ['africanbank.co.za'], names: /\bafrican bank\b/i },
  { id: 'allan-gray', name: 'Allan Gray', domains: ['allangray.co.za'], names: /\ballan gray\b/i },
  { id: 'capitec', name: 'Capitec', domains: ['capitecbank.co.za'], names: /\bcapitec\b/i },
  { id: 'coronation', name: 'Coronation', domains: ['coronation.com'], names: /\bcoronation\b/i },
  { id: 'discovery', name: 'Discovery', domains: ['discovery.co.za'], names: /\bdiscovery\b/i },
  { id: 'easyequities', name: 'EasyEquities', domains: ['easyequities.co.za'], names: /\beasy ?equities\b/i },
  { id: 'fnb', name: 'FNB', domains: ['fnb.co.za'], names: /\bfnb\b|\bfirst national bank\b/i },
  { id: 'investec', name: 'Investec', domains: ['investec.com', 'investec.co.za'], names: /\binvestec\b/i },
  { id: 'liberty', name: 'Liberty', domains: ['liberty.co.za'], names: /\bliberty\b/i },
  { id: 'momentum', name: 'Momentum', domains: ['momentum.co.za'], names: /\bmomentum\b/i },
  { id: 'nedbank', name: 'Nedbank', domains: ['nedbank.co.za'], names: /\bnedbank\b/i },
  { id: 'ninety-one', name: 'Ninety One', domains: ['ninetyone.com'], names: /\bninety one\b/i },
  { id: 'old-mutual', name: 'Old Mutual', domains: ['oldmutual.co.za'], names: /\bold mutual\b/i },
  { id: 'psg', name: 'PSG', domains: ['psg.co.za'], names: /\bpsg\b/i },
  { id: 'sanlam', name: 'Sanlam', domains: ['sanlam.co.za'], names: /\bsanlam\b/i },
  { id: 'satrix', name: 'Satrix', domains: ['satrix.co.za', 'satrixnow.co.za'], names: /\bsatrix ?now\b|\bsatrix\b/i },
  { id: 'standard-bank', name: 'Standard Bank', domains: ['standardbank.co.za'], names: /\bstandard bank\b/i },
  { id: 'stanlib', name: 'STANLIB', domains: ['stanlib.com'], names: /\bstanlib\b/i },
  { id: 'sygnia', name: 'Sygnia', domains: ['sygnia.co.za'], names: /\bsygnia\b/i },
  { id: 'tymebank', name: 'TymeBank', domains: ['tymebank.co.za'], names: /\btyme ?bank\b/i },
  { id: '10x', name: '10X', domains: ['10x.co.za'], names: /\b10x\b/i },
  { id: 'other', name: 'Other provider', domains: [], names: /$^/ },
];

export const providerName = (id: string) => TFSA_PROVIDERS.find((p) => p.id === id)?.name ?? (id || 'Other provider');

export const isProviderId = (value: unknown): value is string =>
  typeof value === 'string' && TFSA_PROVIDERS.some((p) => p.id === value);

/**
 * Who issued a document, from its scrubbed text: a website in the footer first (an EasyEquities
 * certificate also names Satrix funds, so fund names alone are not enough), then a name in the
 * first lines. Null when it cannot tell; the person picks the provider instead.
 */
export function detectProvider(text: string): string | null {
  const lower = text.toLowerCase();
  const byDomain = TFSA_PROVIDERS.find((p) => p.domains.some((d) => lower.includes(d)));
  if (byDomain) return byDomain.id;
  const header = text.split(/\r?\n/).slice(0, 15).join('\n');
  const byName = TFSA_PROVIDERS.find((p) => p.names.test(header));
  return byName ? byName.id : null;
}
