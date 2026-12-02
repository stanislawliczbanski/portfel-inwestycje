'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, ChevronUp, RotateCcw, Save, Scale, Upload } from 'lucide-react';
import {
  ASSET_BUCKETS,
  MARKET_BUCKETS,
  REGION_BUCKETS,
  computePortfolioBalance,
  getBucketsForDimension,
  getTargetStorageKey,
  serializeBalanceOverride,
  type AssetBucketKey,
  type BalanceDimension,
  type BalanceOverride,
  type MarketBucketKey,
  type RegionBucketKey,
} from '@/lib/engine/balance';
import type { LoadedUserWorkspace } from '@/lib/engine/dashboard';
import { computeFifoPortfolio } from '@/lib/engine/fifo';
import { cn, formatCurrency, formatPct, toIsoDate } from '@/lib/utils';

const DIMENSION_TABS: { id: BalanceDimension; label: string; hint: string }[] = [
  { id: 'asset', label: 'Typy aktywów', hint: 'ETF, akcje pojedyncze, REITy, obligacje, krypto, gotówka' },
  { id: 'region', label: 'Strefy gospodarcze', hint: 'USA, Polska, Europa, Azja (z rozbiciem koszyków ETF)' },
  { id: 'market', label: 'Rynki (DM / EM)', hint: 'Rynki rozwinięte vs wschodzące + gotówka i krypto' },
  { id: 'currency', label: 'Waluty', hint: 'Ekspozycja walutowa portfela (PLN, USD, EUR, inne)' },
];

function parseDecimal(raw: string): number {
  const normalized = raw.replace(/[\s\u00A0]+/g, '').replace(',', '.');
  if (!normalized) return 0;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

export function BalanceClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const router = useRouter();
  const [activeDim, setActiveDim] = useState<BalanceDimension>('asset');
  const [plannedDepositStr, setPlannedDepositStr] = useState('0');
  const [showClassifier, setShowClassifier] = useState(false);
  const [savingTargets, setSavingTargets] = useState(false);
  const [savingInstId, setSavingInstId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const fifo = useMemo(
    () =>
      computeFifoPortfolio({
        accounts: workspace.accounts,
        instruments: workspace.instruments,
        transactions: workspace.transactions,
        dailyPrices: workspace.dailyPrices,
        fxRates: workspace.fxRates,
        asOfDate: toIsoDate(new Date()),
      }),
    [workspace]
  );

  const plannedDepositPln = parseDecimal(plannedDepositStr);

  const balance = useMemo(
    () =>
      computePortfolioBalance({
        openPositions: fifo.openPositions,
        instruments: workspace.instruments,
        cashByAccount: fifo.cashByAccount,
        accounts: workspace.accounts,
        fxRates: workspace.fxRates,
        allocationTargets: workspace.allocationTargets,
        plannedDepositPln,
      }),
    [fifo, workspace.instruments, workspace.accounts, workspace.fxRates, workspace.allocationTargets, plannedDepositPln]
  );

  const [targetDrafts, setTargetDrafts] = useState<Record<BalanceDimension, Record<string, string>>>(() => {
    const init = {} as Record<BalanceDimension, Record<string, string>>;
    for (const dim of ['asset', 'region', 'market', 'currency'] as BalanceDimension[]) {
      const map: Record<string, string> = {};
      for (const row of balance.dimensions[dim]) {
        map[row.key] = row.targetPct > 0 ? String(Number(row.targetPct.toFixed(1))) : '0';
      }
      init[dim] = map;
    }
    return init;
  });

  if (workspace.transactions.length === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-slate-900/70 p-10 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <Scale className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-semibold text-white">Brak aktywów do zbalansowania</h1>
        <p className="mt-2 text-sm text-slate-400">
          Zaimportuj historię z XTB lub dodaj pierwszą operację ręcznie, aby zobaczyć podział walutowy, geograficzny i klas aktywów.
        </p>
        <Link
          href="/import"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
        >
          <Upload className="h-4 w-4" /> Przejdź do Importu XTB
        </Link>
      </div>
    );
  }

  const activeRows = balance.dimensions[activeDim].map((row) => {
    const draftPct = parseDecimal(targetDrafts[activeDim][row.key] ?? '0');
    const diffPct = row.currentPct - draftPct;
    const futureTotalPln = balance.totalValuePln + plannedDepositPln;
    const targetValueAfterPln = (futureTotalPln * draftPct) / 100;
    const deltaPln = targetValueAfterPln - row.currentPln;
    return {
      ...row,
      draftPct,
      diffPct,
      targetValueAfterPln,
      deltaPln,
    };
  });

  const activeSum = activeRows.reduce((s, r) => s + r.draftPct, 0);
  const hasAnyTargetInActive = activeRows.some((r) => r.draftPct > 0);

  function setDraftValue(dim: BalanceDimension, key: string, value: string) {
    setDirty(true);
    setStatusMsg(null);
    setTargetDrafts((prev) => ({
      ...prev,
      [dim]: {
        ...prev[dim],
        [key]: value,
      },
    }));
  }

  function applyCurrentAsTargets() {
    setDirty(true);
    setStatusMsg(null);
    const updated: Record<string, string> = {};
    let runningSum = 0;
    const rows = balance.dimensions[activeDim];
    rows.forEach((r, idx) => {
      if (idx === rows.length - 1) {
        const rest = Math.max(0, Number((100 - runningSum).toFixed(1)));
        updated[r.key] = String(rest);
      } else {
        const rounded = Number(r.currentPct.toFixed(1));
        runningSum += rounded;
        updated[r.key] = String(rounded);
      }
    });
    setTargetDrafts((prev) => ({ ...prev, [activeDim]: updated }));
  }

  function clearActiveTargets() {
    setDirty(true);
    setStatusMsg(null);
    const cleared: Record<string, string> = {};
    for (const b of getBucketsForDimension(activeDim)) {
      cleared[b.key] = '0';
    }
    setTargetDrafts((prev) => ({ ...prev, [activeDim]: cleared }));
  }

  async function saveAllTargets() {
    setSavingTargets(true);
    setStatusMsg(null);
    try {
      const targets: { targetType: 'category' | 'currency'; targetKey: string; targetPct: number }[] = [];
      for (const dim of ['asset', 'region', 'market', 'currency'] as BalanceDimension[]) {
        for (const b of getBucketsForDimension(dim)) {
          const val = parseDecimal(targetDrafts[dim][b.key] ?? '0');
          if (val > 0) {
            const storage = getTargetStorageKey(dim, b.key);
            targets.push({
              targetType: storage.targetType,
              targetKey: storage.targetKey,
              targetPct: Number(val.toFixed(2)),
            });
          }
        }
      }

      const res = await fetch('/api/settings/targets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets }),
      });
      if (!res.ok) {
        const data = await res.json();
        setStatusMsg(data.error || 'Błąd zapisu celów alokacji');
        return;
      }
      setDirty(false);
      setStatusMsg('Zapisano cele balansu portfela.');
      router.refresh();
    } catch {
      setStatusMsg('Błąd połączenia podczas zapisywania celów.');
    } finally {
      setSavingTargets(false);
    }
  }

  async function updateInstrumentOverride(instrumentId: string, override: BalanceOverride) {
    setSavingInstId(instrumentId);
    setStatusMsg(null);
    try {
      const serialized = serializeBalanceOverride(override);
      const res = await fetch(`/api/settings/instruments/${instrumentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sector: serialized }),
      });
      if (res.ok) {
        setStatusMsg('Zaktualizowano klasyfikację instrumentu.');
        router.refresh();
      }
    } finally {
      setSavingInstId(null);
    }
  }

  const dimSums = (['asset', 'region', 'market', 'currency'] as BalanceDimension[]).reduce(
    (acc, dim) => {
      acc[dim] = getBucketsForDimension(dim).reduce(
        (s, b) => s + parseDecimal(targetDrafts[dim][b.key] ?? '0'),
        0
      );
      return acc;
    },
    {} as Record<BalanceDimension, number>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Balans portfela</h1>
          <p className="text-xs text-slate-400">
            Równowaga klas aktywów, stref gospodarczych, rynków DM/EM i walut względem Twoich celów (
            {formatCurrency(balance.totalValuePln)})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs">
            <span className="text-slate-400">Planowana dopłata:</span>
            <input
              type="text"
              inputMode="decimal"
              value={plannedDepositStr}
              onChange={(e) => setPlannedDepositStr(e.target.value)}
              className="w-24 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
            />
            <span className="text-slate-500">PLN</span>
          </div>

          <button
            type="button"
            onClick={saveAllTargets}
            disabled={savingTargets}
            className={cn(
              'flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-60',
              dirty
                ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
            )}
          >
            <Save className="h-3.5 w-3.5" />
            {savingTargets ? 'Zapisywanie…' : 'Zapisz cele'}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <Check className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Dimension Selector Tabs */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {DIMENSION_TABS.map((t) => {
          const sum = dimSums[t.id];
          const active = activeDim === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveDim(t.id)}
              className={cn(
                'rounded-2xl border p-3.5 text-left transition',
                active
                  ? 'border-emerald-500/50 bg-emerald-500/10'
                  : 'border-slate-800/80 bg-slate-900/60 hover:bg-slate-800/60'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={cn('text-xs font-semibold', active ? 'text-emerald-300' : 'text-white')}>
                  {t.label}
                </span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums',
                    Math.abs(sum - 100) < 0.2
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : sum > 0
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-slate-800 text-slate-400'
                  )}
                >
                  {sum > 0 ? `Cel: ${sum.toFixed(0)}%` : 'Brak celu'}
                </span>
              </div>
              <div className="mt-1 line-clamp-1 text-[11px] text-slate-400">{t.hint}</div>
            </button>
          );
        })}
      </div>

      {/* Main Comparison Card */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {DIMENSION_TABS.find((t) => t.id === activeDim)?.label} — obecna waga vs cel
            </h2>
            <p className="text-[11px] text-slate-400">
              {DIMENSION_TABS.find((t) => t.id === activeDim)?.hint}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={cn(
                'rounded-lg px-2.5 py-1 font-semibold tabular-nums',
                Math.abs(activeSum - 100) < 0.2
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : hasAnyTargetInActive
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-slate-800 text-slate-400'
              )}
            >
              Suma celów: {activeSum.toFixed(1)}%
            </span>
            <button
              type="button"
              onClick={applyCurrentAsTargets}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              Ustaw wg obecnych
            </button>
            <button
              type="button"
              onClick={clearActiveTargets}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              Wyczyść
            </button>
          </div>
        </div>

        {/* Visual Progress Comparison Bars */}
        <div className="mb-6 space-y-3 rounded-xl border border-slate-800/70 bg-slate-950/50 p-4">
          {activeRows.map((row) => {
            const topTickers = row.contributors
              .slice(0, 4)
              .map((c) => `${c.ticker} (${formatCurrency(c.valuePln)})`)
              .join(' • ');
            return (
              <div key={row.key} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: row.color }}
                    />
                    <span className="font-medium text-white">{row.label}</span>
                    {topTickers && (
                      <span className="hidden text-[11px] text-slate-500 md:inline">
                        ({topTickers})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 tabular-nums">
                    <span className="font-semibold text-slate-200">{row.currentPct.toFixed(1)}%</span>
                    {row.draftPct > 0 && (
                      <>
                        <span className="text-slate-500">→ cel {row.draftPct.toFixed(1)}%</span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                            Math.abs(row.diffPct) <= 2
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : row.diffPct > 2
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-blue-500/15 text-blue-300'
                          )}
                        >
                          {Math.abs(row.diffPct) <= 2
                            ? `OK (${formatPct(row.diffPct)})`
                            : row.diffPct > 2
                              ? `Nadwaga ${formatPct(row.diffPct)}`
                              : `Niedowaga ${formatPct(row.diffPct)}`}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-800/90">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0, row.currentPct))}%`,
                      backgroundColor: row.color,
                    }}
                  />
                  {row.draftPct > 0 && (
                    <div
                      title={`Cel: ${row.draftPct.toFixed(1)}%`}
                      className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]"
                      style={{ left: `${Math.min(99.5, Math.max(0.5, row.draftPct))}%` }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Interactive Targets & Rebalancing Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="py-2 pr-3">Kategoria</th>
                <th className="px-3 py-2 text-right">Obecnie PLN</th>
                <th className="px-3 py-2 text-right">Obecnie %</th>
                <th className="px-3 py-2 text-right">Twój cel %</th>
                <th className="px-3 py-2 text-right">Odchylenie</th>
                <th className="py-2 pl-3 text-right">
                  {plannedDepositPln > 0 ? 'Dokupić / Zredukować (+dopłata)' : 'Dokupić / Zredukować'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {activeRows.map((row) => (
                <tr key={row.key} className="hover:bg-slate-800/20">
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-2 font-medium text-white">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: row.color }}
                      />
                      <span>{row.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {row.contributors.length > 0
                        ? row.contributors
                            .slice(0, 4)
                            .map((c) => c.ticker)
                            .join(', ') + (row.contributors.length > 4 ? ` +${row.contributors.length - 4}` : '')
                        : row.description}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-200">
                    {formatCurrency(row.currentPln)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                    {row.currentPct.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={targetDrafts[activeDim][row.key] ?? '0'}
                      onChange={(e) => setDraftValue(activeDim, row.key, e.target.value)}
                      className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-right font-semibold text-white tabular-nums focus:border-emerald-500 focus:outline-none"
                    />
                  </td>
                  <td
                    className={cn(
                      'px-3 py-2.5 text-right tabular-nums',
                      row.draftPct <= 0
                        ? 'text-slate-500'
                        : Math.abs(row.diffPct) <= 2
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                    )}
                  >
                    {row.draftPct > 0 ? formatPct(row.diffPct) : '—'}
                  </td>
                  <td
                    className={cn(
                      'py-2.5 pl-3 text-right font-semibold tabular-nums',
                      !hasAnyTargetInActive
                        ? 'text-slate-500'
                        : row.deltaPln >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                    )}
                  >
                    {!hasAnyTargetInActive
                      ? '—'
                      : row.deltaPln >= 0
                        ? `+${formatCurrency(row.deltaPln)}`
                        : formatCurrency(row.deltaPln)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Collapsible Instrument Classification Table */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70">
        <button
          type="button"
          onClick={() => setShowClassifier((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-4 text-left"
        >
          <div>
            <h2 className="text-sm font-semibold text-white">
              Klasyfikacja instrumentów ({balance.classifiedPositions.length})
            </h2>
            <p className="text-[11px] text-slate-400">
              Automatyczne rozpoznanie REIT-ów, ETF-ów, obligacji, krypto i stref gospodarczych z możliwością ręcznej korekty
            </p>
          </div>
          {showClassifier ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {showClassifier && (
          <div className="overflow-x-auto border-t border-slate-800/80 px-5 pb-5 pt-3">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Instrument</th>
                  <th className="px-2 py-2 text-right">Wartość PLN</th>
                  <th className="px-2 py-2">Typ aktywa</th>
                  <th className="px-2 py-2">Strefa</th>
                  <th className="px-2 py-2">Rynek</th>
                  <th className="py-2 pl-2 text-right">Reset</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {balance.classifiedPositions.map((row) => {
                  const ov = row.classification.override ?? {};
                  return (
                    <tr key={row.instrumentId} className="hover:bg-slate-800/20">
                      <td className="py-2 pr-3">
                        <div className="font-semibold text-white">{row.brokerTicker}</div>
                        <div className="max-w-[180px] truncate text-[11px] text-slate-400">
                          {row.instrumentName} ({row.classification.currencyBucket})
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-200">
                        {formatCurrency(row.marketValuePln)}
                      </td>
                      <td className="px-2 py-2">
                        <select
                          disabled={savingInstId === row.instrumentId}
                          value={ov.asset ?? ''}
                          onChange={(e) =>
                            updateInstrumentOverride(row.instrumentId, {
                              ...ov,
                              asset: (e.target.value || undefined) as AssetBucketKey | undefined,
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
                        >
                          <option value="">
                            Auto ({ASSET_BUCKETS.find((b) => b.key === row.classification.asset)?.label})
                          </option>
                          {ASSET_BUCKETS.map((b) => (
                            <option key={b.key} value={b.key}>
                              {b.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        <select
                          disabled={savingInstId === row.instrumentId}
                          value={ov.region ?? ''}
                          onChange={(e) =>
                            updateInstrumentOverride(row.instrumentId, {
                              ...ov,
                              region: (e.target.value || undefined) as RegionBucketKey | undefined,
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
                        >
                          <option value="">Auto ({row.regionSummary})</option>
                          {REGION_BUCKETS.map((b) => (
                            <option key={b.key} value={b.key}>
                              {b.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        <select
                          disabled={savingInstId === row.instrumentId}
                          value={ov.market ?? ''}
                          onChange={(e) =>
                            updateInstrumentOverride(row.instrumentId, {
                              ...ov,
                              market: (e.target.value || undefined) as MarketBucketKey | undefined,
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
                        >
                          <option value="">Auto ({row.marketSummary})</option>
                          {MARKET_BUCKETS.map((b) => (
                            <option key={b.key} value={b.key}>
                              {b.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 pl-2 text-right">
                        {row.classification.hasOverride ? (
                          <button
                            type="button"
                            disabled={savingInstId === row.instrumentId}
                            onClick={() => updateInstrumentOverride(row.instrumentId, {})}
                            title="Przywróć automatyczną klasyfikację"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                          >
                            <RotateCcw className="h-3 w-3" /> Auto
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-600">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
