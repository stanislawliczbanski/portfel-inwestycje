import type {
  AllocationTargetRow,
  ImportBatchRow,
  LoadedUserWorkspace,
} from '@/lib/engine/dashboard';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { fetchAllPages } from '@/lib/supabase/paginate';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { toIsoDate } from '@/lib/utils';
import {
  mapDbAccount,
  mapDbBenchmark,
  mapDbDailyPrice,
  mapDbFxRate,
  mapDbInstrument,
  mapDbSnapshot,
  mapDbTransaction,
} from './mappers';

export type { AllocationTargetRow, ImportBatchRow, LoadedUserWorkspace };

function subtractDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function loadUserWorkspace(): Promise<LoadedUserWorkspace> {
  if (!isSupabaseConfigured()) {
    return {
      configured: false,
      userEmail: null,
      accounts: [],
      instruments: [],
      transactions: [],
      dailyPrices: [],
      fxRates: [],
      benchmarks: [],
      snapshots: [],
      importBatches: [],
      allocationTargets: [],
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      configured: true,
      userEmail: null,
      accounts: [],
      instruments: [],
      transactions: [],
      dailyPrices: [],
      fxRates: [],
      benchmarks: [],
      snapshots: [],
      importBatches: [],
      allocationTargets: [],
    };
  }

  const cutoff45d = subtractDaysIso(toIsoDate(new Date()), 45);

  const [accRows, instRows, txRows, recentPriceRows, fxRows, benchRows, snapRows, batchRows, targetRows] =
    await Promise.all([
      fetchAllPages((from, to) =>
        supabase.from('accounts').select('*').eq('user_id', user.id).order('name').order('id').range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('instruments')
          .select('*')
          .eq('user_id', user.id)
          .order('broker_ticker')
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('transactions')
          .select('*')
          .eq('user_id', user.id)
          .order('executed_at', { ascending: false })
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('daily_prices')
          .select('*')
          .eq('user_id', user.id)
          .gte('price_date', cutoff45d)
          .order('price_date')
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('fx_rates')
          .select('*')
          .eq('user_id', user.id)
          .order('rate_date')
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('benchmark_prices')
          .select('*')
          .eq('user_id', user.id)
          .order('price_date')
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('portfolio_daily_snapshots')
          .select('*')
          .eq('user_id', user.id)
          .order('snapshot_date')
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('import_batches')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('allocation_targets')
          .select('*')
          .eq('user_id', user.id)
          .order('id')
          .range(from, to)
      ),
    ]);

  // If no snapshots are stored yet, fetch full daily_prices so client fallback can build snapshots accurately
  const priceRows =
    snapRows.length === 0 && txRows.length > 0
      ? await fetchAllPages((from, to) =>
          supabase
            .from('daily_prices')
            .select('*')
            .eq('user_id', user.id)
            .order('price_date')
            .order('id')
            .range(from, to)
        )
      : recentPriceRows;

  return {
    configured: true,
    userEmail: user.email ?? null,
    accounts: accRows.map(mapDbAccount),
    instruments: instRows.map(mapDbInstrument),
    transactions: txRows.map(mapDbTransaction),
    dailyPrices: priceRows.map(mapDbDailyPrice),
    fxRates: fxRows.map(mapDbFxRate),
    benchmarks: benchRows.map(mapDbBenchmark),
    snapshots: snapRows.map((row) => ({
      ...mapDbSnapshot(row),
      scopeKey: String(row.scope_key),
    })),
    importBatches: batchRows.map((b) => ({
      id: b.id,
      fileName: b.file_name,
      storagePath: b.storage_path,
      status: b.status,
      accountsCount: b.accounts_count,
      rowsInserted: b.rows_inserted,
      rowsSkipped: b.rows_skipped,
      reconciliation: b.reconciliation,
      createdAt: b.created_at,
    })),
    allocationTargets: targetRows.map((t) => ({
      id: t.id,
      targetType: t.target_type,
      targetKey: t.target_key,
      targetPct: Number(t.target_pct),
    })),
  };
}
