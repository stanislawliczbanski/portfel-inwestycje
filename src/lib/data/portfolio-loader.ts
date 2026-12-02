import type {
  AllocationTargetRow,
  ImportBatchRow,
  LoadedUserWorkspace,
} from '@/lib/engine/dashboard';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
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

  const [accRes, instRes, txRes, priceRes, fxRes, benchRes, snapRes, batchRes, targetRes] =
    await Promise.all([
      supabase.from('accounts').select('*').eq('user_id', user.id).order('name'),
      supabase.from('instruments').select('*').eq('user_id', user.id).order('broker_ticker'),
      supabase
        .from('transactions')
        .select('*')
        .eq('user_id', user.id)
        .order('executed_at', { ascending: false }),
      supabase.from('daily_prices').select('*').eq('user_id', user.id).order('price_date'),
      supabase.from('fx_rates').select('*').eq('user_id', user.id).order('rate_date'),
      supabase.from('benchmark_prices').select('*').eq('user_id', user.id).order('price_date'),
      supabase
        .from('portfolio_daily_snapshots')
        .select('*')
        .eq('user_id', user.id)
        .order('snapshot_date'),
      supabase
        .from('import_batches')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false }),
      supabase.from('allocation_targets').select('*').eq('user_id', user.id),
    ]);

  return {
    configured: true,
    userEmail: user.email ?? null,
    accounts: (accRes.data ?? []).map(mapDbAccount),
    instruments: (instRes.data ?? []).map(mapDbInstrument),
    transactions: (txRes.data ?? []).map(mapDbTransaction),
    dailyPrices: (priceRes.data ?? []).map(mapDbDailyPrice),
    fxRates: (fxRes.data ?? []).map(mapDbFxRate),
    benchmarks: (benchRes.data ?? []).map(mapDbBenchmark),
    snapshots: (snapRes.data ?? []).map((row) => ({
      ...mapDbSnapshot(row),
      scopeKey: String(row.scope_key),
    })),
    importBatches: (batchRes.data ?? []).map((b) => ({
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
    allocationTargets: (targetRes.data ?? []).map((t) => ({
      id: t.id,
      targetType: t.target_type,
      targetKey: t.target_key,
      targetPct: Number(t.target_pct),
    })),
  };
}
