// A signed-in account's own rows in Supabase: tax certificates and monthly snapshots. RLS keeps each
// row private to its owner. They are also saved with the account's settings, so a missing table (the
// SQL not yet run) or being offline never loses anything: these calls fail quietly.
import { supabase } from './supabase';
import type { TaxCertificate } from './taxCertificateParser';
import type { PortfolioSnapshot } from './portfolioMath';

const isCertificate = (value: unknown): value is TaxCertificate => {
  const c = value as TaxCertificate | null;
  return Boolean(c) && typeof c!.id === 'string' && typeof c!.taxYear === 'string' && typeof c!.bucket === 'string';
};

export async function loadCloudCertificates(userId: string): Promise<TaxCertificate[] | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.from('tax_certificates').select('data').eq('user_id', userId);
    if (error || !data) return null;
    return data.map((row) => (row as { data: unknown }).data).filter(isCertificate);
  } catch {
    return null;
  }
}

export function saveCloudCertificate(userId: string, cert: TaxCertificate): void {
  if (!supabase) return;
  void supabase
    .from('tax_certificates')
    .upsert(
      {
        user_id: userId,
        tax_year: cert.taxYear,
        account_bucket: cert.bucket,
        cert_types: cert.certTypes,
        data: cert,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,tax_year,account_bucket' }
    )
    .then(
      () => undefined,
      () => undefined
    );
}

export function deleteCloudCertificate(userId: string, cert: Pick<TaxCertificate, 'taxYear' | 'bucket'>): void {
  if (!supabase) return;
  void supabase
    .from('tax_certificates')
    .delete()
    .eq('user_id', userId)
    .eq('tax_year', cert.taxYear)
    .eq('account_bucket', cert.bucket)
    .then(
      () => undefined,
      () => undefined
    );
}

export async function loadCloudSnapshots(userId: string): Promise<PortfolioSnapshot[] | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('portfolio_snapshots')
      .select('month, total_zar, offshore_pct, weighted_ter')
      .eq('user_id', userId);
    if (error || !data) return null;
    return (data as { month: string; total_zar: number; offshore_pct: number; weighted_ter: number }[]).map((r) => ({
      month: r.month,
      totalZar: Number(r.total_zar),
      offshorePct: Number(r.offshore_pct),
      weightedTer: Number(r.weighted_ter),
    }));
  } catch {
    return null;
  }
}

export function saveCloudSnapshot(userId: string, snapshot: PortfolioSnapshot): void {
  if (!supabase) return;
  void supabase
    .from('portfolio_snapshots')
    .upsert(
      {
        user_id: userId,
        month: snapshot.month,
        total_zar: snapshot.totalZar,
        offshore_pct: snapshot.offshorePct,
        weighted_ter: snapshot.weightedTer,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,month' }
    )
    .then(
      () => undefined,
      () => undefined
    );
}

/** The local list with the server's rows merged in (the server's copy of the same record wins) */
export function mergeById<T>(local: T[], cloud: T[], key: (item: T) => string): T[] {
  const byKey = new Map(local.map((item) => [key(item), item]));
  for (const item of cloud) byKey.set(key(item), item);
  return [...byKey.values()];
}
