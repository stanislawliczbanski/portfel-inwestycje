import type { SupabaseClient } from '@supabase/supabase-js';
import { buildDailySnapshots } from '@/lib/engine/snapshots';
import { toIsoDate } from '@/lib/utils';
import {
  mapDbAccount,
  mapDbDailyPrice,
  mapDbFxRate,
  mapDbInstrument,
  mapDbTransaction,
} from '@/lib/data/mappers';
import { fetchAllPages } from '@/lib/supabase/paginate';
import { fetchNbpTabelaARates } from './nbp';
import { BENCHMARKS, fetchInstrumentDailyQuotes } from './quotes';

function subtractDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export interface MarketSyncSummary {
  fxUpserted: number;
  pricesUpserted: number;
  benchmarksUpserted: number;
  snapshotsUpserted: number;
  warnings: string[];
}

export async function rebuildUserSnapshots(
  supabase: SupabaseClient,
  userId: string
): Promise<number> {
  const [accRows, instRows, txRows, priceRows, fxRows] = await Promise.all([
    fetchAllPages((from, to) =>
      supabase.from('accounts').select('*').eq('user_id', userId).order('id').range(from, to)
    ),
    fetchAllPages((from, to) =>
      supabase.from('instruments').select('*').eq('user_id', userId).order('id').range(from, to)
    ),
    fetchAllPages((from, to) =>
      supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .order('executed_at')
        .order('id')
        .range(from, to)
    ),
    fetchAllPages((from, to) =>
      supabase
        .from('daily_prices')
        .select('*')
        .eq('user_id', userId)
        .order('price_date')
        .order('id')
        .range(from, to)
    ),
    fetchAllPages((from, to) =>
      supabase
        .from('fx_rates')
        .select('*')
        .eq('user_id', userId)
        .order('rate_date')
        .order('id')
        .range(from, to)
    ),
  ]);

  const accounts = accRows.map(mapDbAccount);
  const instruments = instRows.map(mapDbInstrument);
  const transactions = txRows.map(mapDbTransaction);
  const dailyPrices = priceRows.map(mapDbDailyPrice);
  const fxRates = fxRows.map(mapDbFxRate);

  const scopes: { scopeKey: string; accountFilterId: string | null }[] = [
    { scopeKey: 'ALL', accountFilterId: null },
    ...accounts.map((a) => ({ scopeKey: a.id, accountFilterId: a.id })),
  ];

  const today = toIsoDate(new Date());
  const rowsToUpsert: Record<string, unknown>[] = [];

  for (const sc of scopes) {
    const pts = buildDailySnapshots({
      accounts,
      instruments,
      transactions,
      dailyPrices,
      fxRates,
      accountFilterId: sc.accountFilterId,
      asOfDate: today,
    });
    for (const p of pts) {
      rowsToUpsert.push({
        user_id: userId,
        scope_key: sc.scopeKey,
        snapshot_date: p.snapshotDate,
        total_value_pln: Number(p.totalValuePln.toFixed(4)),
        invested_value_pln: Number(p.investedValuePln.toFixed(4)),
        cash_pln: Number(p.cashPln.toFixed(4)),
        net_deposits_pln: Number(p.netDepositsPln.toFixed(4)),
        realized_pnl_pln: Number(p.realizedPnlPln.toFixed(4)),
        unrealized_pnl_pln: Number(p.unrealizedPnlPln.toFixed(4)),
        dividends_pln: Number(p.dividendsPln.toFixed(4)),
        twr_index: Number(p.twrIndex.toFixed(8)),
      });
    }
  }

  // Delete old snapshots first so rollbacks don't leave ghost points
  const { error: delErr } = await supabase
    .from('portfolio_daily_snapshots')
    .delete()
    .eq('user_id', userId);
  if (delErr) throw delErr;

  let totalInserted = 0;
  for (let i = 0; i < rowsToUpsert.length; i += 500) {
    const chunk = rowsToUpsert.slice(i, i + 500);
    const { error } = await supabase
      .from('portfolio_daily_snapshots')
      .upsert(chunk, { onConflict: 'user_id,scope_key,snapshot_date' });
    if (error) throw error;
    totalInserted += chunk.length;
  }

  return totalInserted;
}

export async function syncUserMarketData(
  supabase: SupabaseClient,
  userId: string
): Promise<MarketSyncSummary> {
  const warnings: string[] = [];
  const today = toIsoDate(new Date());

  const [accRes, instRes, txMinRes, existingFxRows, existingPriceRows, existingBenchRows] =
    await Promise.all([
      supabase.from('accounts').select('currency').eq('user_id', userId),
      supabase.from('instruments').select('*').eq('user_id', userId),
      supabase
        .from('transactions')
        .select('executed_at')
        .eq('user_id', userId)
        .order('executed_at', { ascending: true })
        .limit(1),
      fetchAllPages((from, to) =>
        supabase
          .from('fx_rates')
          .select('currency, rate_date')
          .eq('user_id', userId)
          .order('rate_date', { ascending: false })
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('daily_prices')
          .select('instrument_id, price_date')
          .eq('user_id', userId)
          .order('price_date', { ascending: false })
          .order('id')
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('benchmark_prices')
          .select('symbol, price_date')
          .eq('user_id', userId)
          .order('price_date', { ascending: false })
          .order('id')
          .range(from, to)
      ),
    ]);

  const minDate = txMinRes.data?.[0]?.executed_at
    ? subtractDaysIso(toIsoDate(txMinRes.data[0].executed_at), 7)
    : subtractDaysIso(today, 90);

  // 1. Sync FX rates (NBP Tabela A)
  const currencies = new Set<string>(['USD', 'EUR']);
  for (const a of accRes.data ?? []) {
    if (a.currency && a.currency !== 'PLN') currencies.add(a.currency.toUpperCase());
  }
  const instruments = (instRes.data ?? []).map(mapDbInstrument);
  for (const inst of instruments) {
    if (inst.currency && inst.currency !== 'PLN') currencies.add(inst.currency.toUpperCase());
  }

  const latestFxDateByCur = new Map<string, string>();
  for (const r of existingFxRows) {
    if (!latestFxDateByCur.has(r.currency)) {
      latestFxDateByCur.set(r.currency, r.rate_date);
    }
  }

  let fxUpserted = 0;
  for (const cur of currencies) {
    const last = latestFxDateByCur.get(cur);
    const startDate = last ? subtractDaysIso(last, 4) : minDate;
    const rates = await fetchNbpTabelaARates(cur, startDate, today);
    if (rates.length === 0) continue;

    const payload = rates.map((r) => ({
      user_id: userId,
      rate_date: r.rateDate,
      currency: r.currency,
      rate_to_pln: r.rateToPln,
      source: 'nbp',
    }));

    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await supabase
        .from('fx_rates')
        .upsert(payload.slice(i, i + 500), { onConflict: 'user_id,currency,rate_date' });
      if (error) warnings.push(`FX ${cur}: ${error.message}`);
      else fxUpserted += payload.slice(i, i + 500).length;
    }
  }

  // 2. Sync Instrument Quotes
  const latestPriceDateByInst = new Map<string, string>();
  for (const p of existingPriceRows) {
    if (!latestPriceDateByInst.has(p.instrument_id)) {
      latestPriceDateByInst.set(p.instrument_id, p.price_date);
    }
  }

  let pricesUpserted = 0;
  for (const inst of instruments) {
    if (inst.category === 'cfd' || inst.quoteProvider === 'manual') continue;
    const last = latestPriceDateByInst.get(inst.id);
    const startDate = last ? subtractDaysIso(last, 5) : minDate;

    const bars = await fetchInstrumentDailyQuotes({
      brokerTicker: inst.brokerTicker,
      quoteProvider: inst.quoteProvider,
      providerSymbol: inst.providerSymbol,
      priceMultiplier: inst.priceMultiplier,
      startDate,
      endDate: today,
    });

    if (bars.length === 0) {
      if (!inst.lastKnownPrice) {
        warnings.push(`Brak notowań dla ${inst.brokerTicker} (${inst.providerSymbol ?? 'brak symbolu'})`);
      }
      continue;
    }

    const payload = bars.map((b) => ({
      user_id: userId,
      instrument_id: inst.id,
      price_date: b.priceDate,
      close_price: b.closePrice,
      currency: inst.currency,
      source: b.source,
    }));

    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await supabase
        .from('daily_prices')
        .upsert(payload.slice(i, i + 500), { onConflict: 'instrument_id,price_date' });
      if (error) warnings.push(`Cena ${inst.brokerTicker}: ${error.message}`);
      else pricesUpserted += payload.slice(i, i + 500).length;
    }

    const newest = bars[bars.length - 1];
    await supabase
      .from('instruments')
      .update({
        last_known_price: newest.closePrice,
        last_known_price_at: new Date(`${newest.priceDate}T21:00:00Z`).toISOString(),
      })
      .eq('id', inst.id)
      .eq('user_id', userId);
  }

  // 3. Sync Benchmarks
  const latestBenchBySym = new Map<string, string>();
  for (const b of existingBenchRows) {
    if (!latestBenchBySym.has(b.symbol)) {
      latestBenchBySym.set(b.symbol, b.price_date);
    }
  }

  let benchmarksUpserted = 0;
  for (const bench of BENCHMARKS) {
    const last = latestBenchBySym.get(bench.symbol);
    const startDate = last ? subtractDaysIso(last, 5) : minDate;
    const bars = await bench.fetch(startDate, today);
    if (bars.length === 0) continue;

    const payload = bars.map((b) => ({
      user_id: userId,
      symbol: bench.symbol,
      price_date: b.priceDate,
      close_price: b.closePrice,
      currency: bench.currency,
      source: b.source,
    }));

    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await supabase
        .from('benchmark_prices')
        .upsert(payload.slice(i, i + 500), { onConflict: 'user_id,symbol,price_date' });
      if (error) warnings.push(`Benchmark ${bench.symbol}: ${error.message}`);
      else benchmarksUpserted += payload.slice(i, i + 500).length;
    }
  }

  // 4. Rebuild daily portfolio snapshots
  const snapshotsUpserted = await rebuildUserSnapshots(supabase, userId);

  return {
    fxUpserted,
    pricesUpserted,
    benchmarksUpserted,
    snapshotsUpserted,
    warnings,
  };
}

/**
 * Ensures historical quotes and NBP FX rates exist back to `txDate` (minus 7d buffer)
 * when a single transaction is created or edited manually. Best-effort: never throws
 * on transient upstream quote/NBP failures.
 */
export async function ensureMarketDataForTransaction(
  supabase: SupabaseClient,
  userId: string,
  opts: { instrumentId: string | null; currency: string; txDate: string }
): Promise<void> {
  const today = toIsoDate(new Date());
  const neededFrom = subtractDaysIso(opts.txDate, 7);
  const currenciesToCheck = new Set<string>();
  const accCur = opts.currency.trim().toUpperCase();
  if (accCur && accCur !== 'PLN') currenciesToCheck.add(accCur);

  if (opts.instrumentId) {
    try {
      const { data: instRow } = await supabase
        .from('instruments')
        .select('id, broker_ticker, category, currency, quote_provider, provider_symbol, price_multiplier')
        .eq('id', opts.instrumentId)
        .eq('user_id', userId)
        .maybeSingle();

      if (instRow) {
        const inst = mapDbInstrument(instRow);
        if (inst.currency && inst.currency !== 'PLN') {
          currenciesToCheck.add(inst.currency.toUpperCase());
        }

        if (inst.category !== 'cfd' && inst.quoteProvider !== 'manual') {
          const { data: earliestRows } = await supabase
            .from('daily_prices')
            .select('price_date')
            .eq('user_id', userId)
            .eq('instrument_id', inst.id)
            .order('price_date', { ascending: true })
            .limit(1);

          const earliestDate = earliestRows?.[0]?.price_date as string | undefined;
          if (!earliestDate || earliestDate > opts.txDate) {
            const bars = await fetchInstrumentDailyQuotes({
              brokerTicker: inst.brokerTicker,
              quoteProvider: inst.quoteProvider,
              providerSymbol: inst.providerSymbol,
              priceMultiplier: inst.priceMultiplier,
              startDate: neededFrom,
              endDate: today,
            });

            if (bars.length > 0) {
              const payload = bars.map((b) => ({
                user_id: userId,
                instrument_id: inst.id,
                price_date: b.priceDate,
                close_price: b.closePrice,
                currency: inst.currency,
                source: b.source,
              }));
              for (let i = 0; i < payload.length; i += 500) {
                await supabase
                  .from('daily_prices')
                  .upsert(payload.slice(i, i + 500), { onConflict: 'instrument_id,price_date' });
              }
              const newest = bars[bars.length - 1];
              await supabase
                .from('instruments')
                .update({
                  last_known_price: newest.closePrice,
                  last_known_price_at: new Date(`${newest.priceDate}T21:00:00Z`).toISOString(),
                })
                .eq('id', inst.id)
                .eq('user_id', userId);
            }
          }
        }
      }
    } catch {
      // Quote fetch is best-effort; never fail saving user's transaction
    }
  }

  for (const cur of currenciesToCheck) {
    try {
      const { data: earliestFx } = await supabase
        .from('fx_rates')
        .select('rate_date')
        .eq('user_id', userId)
        .eq('currency', cur)
        .order('rate_date', { ascending: true })
        .limit(1);

      const earliestRateDate = earliestFx?.[0]?.rate_date as string | undefined;
      if (!earliestRateDate || earliestRateDate > opts.txDate) {
        const rates = await fetchNbpTabelaARates(cur, neededFrom, today);
        if (rates.length > 0) {
          const payload = rates.map((r) => ({
            user_id: userId,
            rate_date: r.rateDate,
            currency: r.currency,
            rate_to_pln: r.rateToPln,
            source: 'nbp',
          }));
          for (let i = 0; i < payload.length; i += 500) {
            await supabase
              .from('fx_rates')
              .upsert(payload.slice(i, i + 500), { onConflict: 'user_id,currency,rate_date' });
          }
        }
      }
    } catch {
      // FX fetch is best-effort; never fail saving user's transaction
    }
  }
}
