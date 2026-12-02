'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Coins,
  PiggyBank,
  TrendingUp,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  buildDashboardView,
  type LoadedUserWorkspace,
} from '@/lib/engine/dashboard';
import { buildFxIndex, findFxOnOrBefore } from '@/lib/engine/fifo';
import type { OpenPositionSummary } from '@/lib/engine/types';
import {
  cn,
  formatCurrency,
  formatNumber,
  formatPct,
} from '@/lib/utils';

type ChartMode = 'return' | 'value';
type ReturnMetric = 'simple' | 'twr';
type Timeframe = '1M' | '6M' | 'YTD' | '1Y' | '2Y' | 'ALL';
type AllocMode = 'category' | 'currency' | 'account' | 'top';

const TIMEFRAMES: { id: Timeframe; label: string; title: string }[] = [
  { id: '1M', label: '1M', title: 'Ostatni miesiąc' },
  { id: '6M', label: '6M', title: 'Ostatnie 6 miesięcy' },
  { id: 'YTD', label: 'YTD', title: 'Od początku roku' },
  { id: '1Y', label: '1R', title: 'Ostatni rok' },
  { id: '2Y', label: '2L', title: 'Ostatnie 2 lata' },
  { id: 'ALL', label: 'ALL', title: 'Cała historia (All Time)' },
];

const PIE_COLORS = [
  '#10b981',
  '#3b82f6',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#64748b',
];

const CATEGORY_LABELS: Record<string, string> = {
  stock: 'Akcje',
  etf: 'ETF',
  etn: 'ETN / Krypto',
  bond: 'Obligacje',
  cfd: 'CFD',
  cash: 'Gotówka',
  other: 'Inne',
};

const MONTHS_PL = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

function formatAxisDate(isoDate: string, timeframe: Timeframe): string {
  if (timeframe === '1M') {
    return `${isoDate.slice(8, 10)}.${isoDate.slice(5, 7)}`;
  }
  const monthIdx = Number(isoDate.slice(5, 7)) - 1;
  const mon = MONTHS_PL[monthIdx] ?? isoDate.slice(5, 7);
  return `${mon} ${isoDate.slice(2, 4)}`;
}

function resampleChartPoints<T extends { date: string }>(
  points: T[],
  timeframe: Timeframe
): { points: T[]; granularityLabel: string } {
  if (points.length <= 2) {
    return { points, granularityLabel: 'Dziennie' };
  }
  const first = points[0];
  const last = points[points.length - 1];
  const startMs = new Date(`${first.date}T00:00:00Z`).getTime();
  const endMs = new Date(`${last.date}T00:00:00Z`).getTime();
  const spanDays = Math.max(0, (endMs - startMs) / 86_400_000);

  let granularityLabel = 'Dziennie';
  const grouped: T[] = [];

  if (timeframe === '1M' || spanDays <= 45) {
    granularityLabel = 'Dziennie';
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (i === 0 || i === points.length - 1) {
        grouped.push(p);
      } else {
        const day = new Date(`${p.date}T00:00:00Z`).getUTCDay();
        if (day !== 0 && day !== 6) grouped.push(p);
      }
    }
    return { points: grouped, granularityLabel };
  }

  const bucketMap = new Map<string, T>();
  if (spanDays <= 400) {
    granularityLabel = 'Tygodniowo';
    for (const p of points) {
      const d = new Date(`${p.date}T00:00:00Z`);
      const diff = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - diff);
      bucketMap.set(d.toISOString().slice(0, 10), p);
    }
  } else if (spanDays <= 800) {
    granularityLabel = 'Co 2 tyg.';
    for (const p of points) {
      const curMs = new Date(`${p.date}T00:00:00Z`).getTime();
      const idx = Math.floor((curMs - startMs) / (14 * 86_400_000));
      bucketMap.set(String(idx), p);
    }
  } else {
    granularityLabel = 'Miesięcznie';
    for (const p of points) {
      bucketMap.set(p.date.slice(0, 7), p);
    }
  }

  const sampled = [...bucketMap.values()];
  if (sampled[0]?.date !== first.date) sampled.unshift(first);
  if (sampled[sampled.length - 1]?.date !== last.date) sampled.push(last);
  return { points: sampled, granularityLabel };
}

function getCutoffDate(timeframe: Timeframe, latestDate: string): string {
  if (timeframe === 'ALL') return '1900-01-01';
  const d = new Date(`${latestDate}T00:00:00Z`);
  if (timeframe === '1M') d.setUTCMonth(d.getUTCMonth() - 1);
  else if (timeframe === '6M') d.setUTCMonth(d.getUTCMonth() - 6);
  else if (timeframe === '1Y') d.setUTCFullYear(d.getUTCFullYear() - 1);
  else if (timeframe === '2Y') d.setUTCFullYear(d.getUTCFullYear() - 2);
  else if (timeframe === 'YTD') return `${d.getUTCFullYear()}-01-01`;
  return d.toISOString().slice(0, 10);
}

export function DashboardClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const [scopeKey, setScopeKey] = useState<string>('ALL');
  const [currencyMode, setCurrencyMode] = useState<'PLN' | 'ACCOUNT'>('PLN');
  const [chartMode, setChartMode] = useState<ChartMode>('return');
  const [returnMetric, setReturnMetric] = useState<ReturnMetric>('simple');
  const [timeframe, setTimeframe] = useState<Timeframe>('ALL');
  const [allocMode, setAllocMode] = useState<AllocMode>('category');
  const [visibleBenchmarks, setVisibleBenchmarks] = useState({
    sp500: true,
    acwi: true,
    wig20: true,
    target8: true,
  });

  const view = useMemo(() => buildDashboardView(workspace, scopeKey), [workspace, scopeKey]);
  const isNative = currencyMode === 'ACCOUNT' && view.nativeMetrics !== null;
  const displayCurrency = isNative ? view.nativeMetrics!.currency : 'PLN';

  const fxIndex = useMemo(() => buildFxIndex(workspace.fxRates), [workspace.fxRates]);

  const benchmarkSortedMap = useMemo(() => {
    const map = new Map<string, { priceDate: string; closePrice: number; currency: string }[]>();
    for (const b of workspace.benchmarks) {
      let list = map.get(b.symbol);
      if (!list) {
        list = [];
        map.set(b.symbol, list);
      }
      list.push({
        priceDate: b.priceDate,
        closePrice: b.closePrice,
        currency: b.currency ?? (b.symbol === 'WIG20' ? 'PLN' : 'USD'),
      });
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.priceDate.localeCompare(b.priceDate));
    }
    return map;
  }, [workspace.benchmarks]);

  const chartSeries = useMemo(() => {
    const sourceSnaps =
      isNative && view.nativeMetrics
        ? view.nativeMetrics.snapshots.map((s) => ({
            snapshotDate: s.snapshotDate,
            totalValue: s.totalValue,
            netDeposits: s.netDeposits,
            twrIndex: s.twrIndex,
          }))
        : view.scopeSnapshots.map((s) => ({
            snapshotDate: s.snapshotDate,
            totalValue: s.totalValuePln,
            netDeposits: s.netDepositsPln,
            twrIndex: s.twrIndex,
          }));

    if (sourceSnaps.length === 0) {
      return { points: [], granularityLabel: 'Dziennie' };
    }
    const latestDate = sourceSnaps[sourceSnaps.length - 1].snapshotDate;
    const cutoff = getCutoffDate(timeframe, latestDate);
    const filtered = sourceSnaps.filter((s) => s.snapshotDate >= cutoff);
    if (filtered.length === 0) {
      return { points: [], granularityLabel: 'Dziennie' };
    }

    const findBenchDisplayPrice = (sym: string, isoDate: string): number | null => {
      const list = benchmarkSortedMap.get(sym);
      if (!list || list.length === 0) return null;
      let lo = 0;
      let hi = list.length - 1;
      let best = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].priceDate <= isoDate) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (best < 0) return null;
      const bar = list[best];
      const benchCur = bar.currency.toUpperCase();
      const tgtCur = displayCurrency.toUpperCase();
      if (benchCur === tgtCur) return bar.closePrice;
      const fromToPln =
        benchCur === 'PLN' ? 1 : findFxOnOrBefore(fxIndex, benchCur, isoDate).rateToPln;
      const tgtToPln =
        tgtCur === 'PLN' ? 1 : findFxOnOrBefore(fxIndex, tgtCur, isoDate).rateToPln;
      return tgtToPln > 0 ? (bar.closePrice * fromToPln) / tgtToPln : bar.closePrice;
    };

    const findBenchBase = (sym: string): number | null => {
      for (const s of filtered) {
        const val = findBenchDisplayPrice(sym, s.snapshotDate);
        if (val && val > 0) return val;
      }
      return null;
    };

    const s0 = filtered[0];
    const startMs = new Date(`${s0.snapshotDate}T00:00:00Z`).getTime();
    const baseProfit = s0.totalValue - s0.netDeposits;
    const baseTwr = s0.twrIndex || 100;
    const spBase = findBenchBase('^GSPC');
    const wigBase = findBenchBase('WIG20');
    const acwiBase = findBenchBase('ISAC.L');

    const rawSeries = filtered.map((s) => {
      const curSp = findBenchDisplayPrice('^GSPC', s.snapshotDate);
      const curWig = findBenchDisplayPrice('WIG20', s.snapshotDate);
      const curAcwi = findBenchDisplayPrice('ISAC.L', s.snapshotDate);

      let portfolioSimplePct = 0;
      if (timeframe === 'ALL') {
        portfolioSimplePct =
          s.netDeposits > 0 ? ((s.totalValue - s.netDeposits) / s.netDeposits) * 100 : 0;
      } else {
        const periodProfit = s.totalValue - s.netDeposits - baseProfit;
        const capitalBase = s0.totalValue + Math.max(0, s.netDeposits - s0.netDeposits);
        portfolioSimplePct = capitalBase > 0 ? (periodProfit / capitalBase) * 100 : 0;
      }

      const curMs = new Date(`${s.snapshotDate}T00:00:00Z`).getTime();
      const days = Math.max(0, (curMs - startMs) / 86_400_000);
      const target8Pct = (Math.pow(1.08, days / 365.25) - 1) * 100;

      return {
        date: s.snapshotDate,
        totalValue: Number(s.totalValue.toFixed(2)),
        netDeposits: Number(s.netDeposits.toFixed(2)),
        portfolioSimplePct: Number(portfolioSimplePct.toFixed(2)),
        portfolioTwrPct: Number((((s.twrIndex / baseTwr) - 1) * 100).toFixed(2)),
        target8Pct: Number(target8Pct.toFixed(2)),
        sp500Pct: spBase && curSp ? Number((((curSp / spBase) - 1) * 100).toFixed(2)) : null,
        wig20Pct: wigBase && curWig ? Number((((curWig / wigBase) - 1) * 100).toFixed(2)) : null,
        acwiPct: acwiBase && curAcwi ? Number((((curAcwi / acwiBase) - 1) * 100).toFixed(2)) : null,
      };
    });

    return resampleChartPoints(rawSeries, timeframe);
  }, [view.scopeSnapshots, view.nativeMetrics, isNative, displayCurrency, timeframe, benchmarkSortedMap, fxIndex]);

  const allocationData = useMemo(() => {
    const agg = new Map<string, number>();
    const posVal = (p: OpenPositionSummary) =>
      isNative ? p.marketValueAccount : p.marketValuePln;
    const cashVal =
      isNative && view.nativeMetrics ? view.nativeMetrics.cash : view.fifo.cashTotalPln;

    if (allocMode === 'category') {
      for (const p of view.fifo.openPositions) {
        const label = CATEGORY_LABELS[p.category] ?? p.category;
        agg.set(label, (agg.get(label) ?? 0) + posVal(p));
      }
      if (cashVal > 1) {
        agg.set('Gotówka', (agg.get('Gotówka') ?? 0) + cashVal);
      }
    } else if (allocMode === 'currency') {
      for (const p of view.fifo.openPositions) {
        agg.set(p.instrumentCurrency, (agg.get(p.instrumentCurrency) ?? 0) + posVal(p));
      }
      if (cashVal > 1) {
        agg.set('Gotówka', (agg.get('Gotówka') ?? 0) + cashVal);
      }
    } else if (allocMode === 'account') {
      for (const p of view.fifo.openPositions) {
        agg.set(p.accountName, (agg.get(p.accountName) ?? 0) + posVal(p));
      }
    } else {
      const sorted = [...view.fifo.openPositions].sort((a, b) => posVal(b) - posVal(a));
      let other = 0;
      sorted.forEach((p, idx) => {
        if (idx < 7) agg.set(p.brokerTicker, posVal(p));
        else other += posVal(p);
      });
      if (other > 0) agg.set('Pozostałe', other);
    }

    const total = [...agg.values()].reduce((s, v) => s + v, 0);
    return [...agg.entries()]
      .filter(([, v]) => v > 0)
      .map(([name, value]) => ({
        name,
        value: Number(value.toFixed(2)),
        pct: total > 0 ? (value / total) * 100 : 0,
      }))
      .sort((a, b) => b.value - a.value);
  }, [view.fifo, view.nativeMetrics, isNative, allocMode]);

  if (workspace.transactions.length === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-slate-900/70 p-10 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <Upload className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-semibold text-white">Twój portfel jest jeszcze pusty</h1>
        <p className="mt-2 text-sm text-slate-400">
          Wgraj pełny plik <code className="rounded bg-slate-800 px-1.5 py-0.5">.zip</code> lub{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5">.xlsx</code> /{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5">.csv</code> wyeksportowany z
          platformy XTB, aby automatycznie zbudować wszystkie konta (PLN, USD, IKE), pozycje FIFO,
          dywidendy i historyczne wykresy.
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

  const cashBreakdown = workspace.accounts
    .filter((a) => scopeKey === 'ALL' || a.id === scopeKey)
    .map((a) => `${a.name}: ${formatNumber(view.fifo.cashByAccount.get(a.id) ?? 0, 2)} ${a.currency}`)
    .join(' • ');

  const nm = isNative ? view.nativeMetrics : null;
  const totalValueDisplay = nm ? nm.totalValue : view.fifo.totalValuePln;
  const investedValueDisplay = nm ? nm.investedValue : view.fifo.investedValuePln;
  const cashTotalDisplay = nm ? nm.cash : view.fifo.cashTotalPln;
  const netDepositsDisplay = nm ? nm.netDeposits : view.netDepositsPln;
  const totalProfitDisplay = nm ? nm.totalProfit : view.totalProfitPln;
  const totalProfitPctDisplay = nm ? nm.totalProfitPct : view.totalProfitPct;
  const unrealizedDisplay = nm ? nm.unrealizedPnl : view.fifo.unrealizedPnlTotalPln;
  const realizedDisplay = nm ? nm.realizedPnl : view.fifo.realizedPnlTotalPln;
  const passiveIncomeDisplay = nm ? nm.passiveIncomeNet : view.divReport.totalPassiveIncomeNetPln;
  const dividendsNetDisplay = nm ? nm.dividendsNet : view.divReport.totalNetDividendsPln;
  const whtDisplay = nm ? nm.wht : view.divReport.totalWhtPln;
  const twrPctDisplay = nm ? nm.twrPct : view.twrPct;
  const xirrPctDisplay = nm ? nm.xirrPct : view.xirrPct;

  const fxCashDiffDisplay =
    totalProfitDisplay - (unrealizedDisplay + realizedDisplay + passiveIncomeDisplay);

  const fxContextText = (() => {
    const info = view.nativeMetrics;
    if (!info || !info.weightedDepositFxToPln || info.weightedDepositFxToPln <= 0) return null;
    const fxChangePct = ((info.currentFxToPln / info.weightedDepositFxToPln) - 1) * 100;
    return `Śr. kurs wpłat: ${formatNumber(info.weightedDepositFxToPln, 4)} zł/${info.currency} → Dziś: ${formatNumber(info.currentFxToPln, 4)} zł/${info.currency} (${formatPct(fxChangePct)})`;
  })();

  return (
    <div className="space-y-6">
      {/* Header + Account Scope Filter */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Pulpit portfela</h1>
          <p className="text-xs text-slate-400">
            {isNative
              ? `Wycena w walucie konta (${displayCurrency}) • ${fxContextText ?? 'Księga FIFO'}`
              : fxContextText
                ? `Skonsolidowana wycena w PLN • ${fxContextText}`
                : 'Skonsolidowana wycena w PLN na podstawie księgi operacji FIFO i kursów NBP'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setScopeKey('ALL')}
            className={cn(
              'rounded-xl px-3.5 py-1.5 text-xs font-medium transition',
              scopeKey === 'ALL'
                ? 'bg-emerald-500 text-slate-950'
                : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
            )}
          >
            Cały portfel
          </button>
          {workspace.accounts.map((acc) => (
            <button
              key={acc.id}
              type="button"
              onClick={() => setScopeKey(acc.id)}
              className={cn(
                'rounded-xl px-3.5 py-1.5 text-xs font-medium transition',
                scopeKey === acc.id
                  ? 'bg-emerald-500 text-slate-950'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              )}
            >
              {acc.name}
            </button>
          ))}
          {view.nativeMetrics && (
            <div className="ml-1 flex rounded-xl border border-slate-800 bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setCurrencyMode('PLN')}
                className={cn(
                  'rounded-lg px-2.5 py-1 text-xs font-semibold transition',
                  !isNative
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                )}
              >
                PLN
              </button>
              <button
                type="button"
                onClick={() => setCurrencyMode('ACCOUNT')}
                className={cn(
                  'rounded-lg px-2.5 py-1 text-xs font-semibold transition',
                  isNative
                    ? 'bg-blue-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                )}
              >
                {view.nativeMetrics.currency}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 6 KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Wartość portfela</span>
            <Wallet className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-white tabular-nums">
            {formatCurrency(totalValueDisplay, displayCurrency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            Aktywa: {formatCurrency(investedValueDisplay, displayCurrency)} • Gotówka:{' '}
            {formatCurrency(cashTotalDisplay, displayCurrency)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Wpłacony kapitał netto</span>
            <PiggyBank className="h-4 w-4 text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-white tabular-nums">
            {formatCurrency(netDepositsDisplay, displayCurrency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-400">
            {scopeKey === 'ALL'
              ? 'Z wyłączeniem transferów wewnętrznych'
              : `Wpłaty minus wypłaty (${displayCurrency})`}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Zysk całkowity (Total Return)</span>
            {totalProfitDisplay >= 0 ? (
              <ArrowUpRight className="h-4 w-4 text-emerald-400" />
            ) : (
              <ArrowDownRight className="h-4 w-4 text-rose-400" />
            )}
          </div>
          <div
            className={cn(
              'mt-2 flex items-baseline gap-2 text-2xl font-bold tracking-tight tabular-nums',
              totalProfitDisplay >= 0 ? 'text-emerald-400' : 'text-rose-400'
            )}
          >
            <span>{formatCurrency(totalProfitDisplay, displayCurrency)}</span>
            <span className="text-sm font-semibold">{formatPct(totalProfitPctDisplay)}</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            Niezreal.: {formatCurrency(unrealizedDisplay, displayCurrency)} • Zreal.:{' '}
            {formatCurrency(realizedDisplay, displayCurrency)} • Dywid.:{' '}
            {formatCurrency(passiveIncomeDisplay, displayCurrency)}
            {Math.abs(fxCashDiffDisplay) >= (isNative ? 0.05 : 1) &&
              ` • FX/Spread: ${formatCurrency(fxCashDiffDisplay, displayCurrency)}`}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Stopa zwrotu TWR / XIRR ({displayCurrency})</span>
            <TrendingUp className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-3 tabular-nums">
            <span
              className={cn(
                'text-2xl font-bold tracking-tight',
                twrPctDisplay >= 0 ? 'text-emerald-400' : 'text-rose-400'
              )}
            >
              {formatPct(twrPctDisplay)}
            </span>
            <span className="text-xs text-slate-400">TWR</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            XIRR (rocznie):{' '}
            <span className="font-medium text-slate-200">
              {xirrPctDisplay !== null ? formatPct(xirrPctDisplay) : '—'}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Dywidendy i odsetki netto</span>
            <Coins className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-amber-300 tabular-nums">
            {formatCurrency(passiveIncomeDisplay, displayCurrency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            Dywidendy netto: {formatCurrency(dividendsNetDisplay, displayCurrency)} • WHT:{' '}
            {formatCurrency(whtDisplay, displayCurrency)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Wolna gotówka</span>
            <Wallet className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-white tabular-nums">
            {formatCurrency(cashTotalDisplay, displayCurrency)}
          </div>
          <div className="mt-1.5 truncate text-xs text-slate-400" title={cashBreakdown}>
            {isNative
              ? `Równowartość: ${formatCurrency(view.fifo.cashTotalPln, 'PLN')}`
              : cashBreakdown || '—'}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Return / Equity Chart */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 lg:col-span-2">
          <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setChartMode('return')}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-medium',
                  chartMode === 'return'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                )}
              >
                Wynik % vs Benchmarki
              </button>
              <button
                type="button"
                onClick={() => setChartMode('value')}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-medium',
                  chartMode === 'value'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                )}
              >
                Wartość vs Wpłaty
              </button>

              {chartMode === 'return' && (
                <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setReturnMetric('simple')}
                    className={cn(
                      'rounded-md px-2 py-0.5 font-medium',
                      returnMetric === 'simple'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    )}
                  >
                    Prosta stopa %
                  </button>
                  <button
                    type="button"
                    onClick={() => setReturnMetric('twr')}
                    className={cn(
                      'rounded-md px-2 py-0.5 font-medium',
                      returnMetric === 'twr'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    )}
                  >
                    TWR %
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  title={tf.title}
                  onClick={() => setTimeframe(tf.id)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 text-[11px] font-medium',
                    timeframe === tf.id
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:bg-slate-800'
                  )}
                >
                  {tf.label}
                </button>
              ))}
            </div>
          </div>

          {(() => {
            const latestPt = chartSeries.points[chartSeries.points.length - 1] ?? null;
            const latestPortPct = latestPt
              ? returnMetric === 'simple'
                ? latestPt.portfolioSimplePct
                : latestPt.portfolioTwrPct
              : null;

            return chartMode === 'return' ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-semibold text-emerald-300 tabular-nums">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    <span>
                      Portfel ({displayCurrency}):{' '}
                      {latestPortPct !== null ? formatPct(latestPortPct) : '—'}
                    </span>
                  </span>
                  {(
                    [
                      {
                        key: 'sp500',
                        label: `S&P 500`,
                        color: '#3b82f6',
                        val: latestPt?.sp500Pct ?? null,
                      },
                      {
                        key: 'acwi',
                        label: `MSCI ACWI`,
                        color: '#a855f7',
                        val: latestPt?.acwiPct ?? null,
                      },
                      {
                        key: 'wig20',
                        label: `WIG20`,
                        color: '#f59e0b',
                        val: latestPt?.wig20Pct ?? null,
                      },
                      {
                        key: 'target8',
                        label: 'Cel 8%/rok',
                        color: '#38bdf8',
                        val: latestPt?.target8Pct ?? null,
                      },
                    ] as const
                  ).map((b) => {
                    const active = visibleBenchmarks[b.key];
                    return (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() =>
                          setVisibleBenchmarks((prev) => ({ ...prev, [b.key]: !prev[b.key] }))
                        }
                        className={cn(
                          'flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium tabular-nums transition',
                          active
                            ? 'border-slate-700 bg-slate-800/80 text-slate-200'
                            : 'border-slate-800/70 bg-slate-950/50 text-slate-500 opacity-55 hover:opacity-80'
                        )}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: b.color }}
                        />
                        <span>
                          {b.label}
                          {b.val !== null ? `: ${formatPct(b.val)}` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <span className="text-[10px] font-medium text-slate-500">
                  Podziałka: {chartSeries.granularityLabel}
                </span>
              </div>
            ) : (
              <div className="mb-2 flex justify-end text-[10px] font-medium text-slate-500">
                Podziałka: {chartSeries.granularityLabel}
              </div>
            );
          })()}

          <div className="h-96 w-full">
            {chartSeries.points.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                Brak danych historycznych. Kliknij „Odśwież notowania”, aby wygenerować krzywą.
              </div>
            ) : chartMode === 'value' ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={chartSeries.points}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="valGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickFormatter={(d: string) => formatAxisDate(d, timeframe)}
                    minTickGap={42}
                  />
                  <YAxis
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickFormatter={(v: number) =>
                      Math.abs(v) < 10000
                        ? `${(v / 1000).toFixed(1).replace('.', ',')}k`
                        : `${Math.round(v / 1000)}k`
                    }
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                    labelFormatter={(d) => `Data: ${String(d)}`}
                    formatter={(val, name) => [
                      formatCurrency(Number(val), displayCurrency),
                      name === 'totalValue' ? 'Wartość portfela' : 'Wpłaty netto',
                    ]}
                  />
                  <Legend
                    formatter={(v) =>
                      v === 'totalValue' ? 'Wartość portfela' : 'Wpłaty netto'
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="totalValue"
                    stroke="#10b981"
                    strokeWidth={2}
                    fill="url(#valGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="netDeposits"
                    stroke="#64748b"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    fill="transparent"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartSeries.points}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickFormatter={(d: string) => formatAxisDate(d, timeframe)}
                    minTickGap={42}
                  />
                  <YAxis
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickFormatter={(v: number) => `${v}%`}
                    width={44}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                    labelFormatter={(d) => `Data: ${String(d)}`}
                    formatter={(val, name) => {
                      const labels: Record<string, string> = {
                        portfolioSimplePct: `Twój portfel (prosta stopa ${displayCurrency})`,
                        portfolioTwrPct: `Twój portfel (TWR ${displayCurrency})`,
                        sp500Pct: `S&P 500 (${displayCurrency})`,
                        wig20Pct: `WIG20 (${displayCurrency})`,
                        acwiPct: `MSCI ACWI (${displayCurrency})`,
                        target8Pct: 'Cel 8% rocznie',
                      };
                      return [`${Number(val).toFixed(2)}%`, labels[String(name)] ?? String(name)];
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey={returnMetric === 'simple' ? 'portfolioSimplePct' : 'portfolioTwrPct'}
                    stroke="#10b981"
                    strokeWidth={2.5}
                    dot={false}
                  />
                  {visibleBenchmarks.sp500 && (
                    <Line
                      type="monotone"
                      dataKey="sp500Pct"
                      stroke="#3b82f6"
                      strokeWidth={1.75}
                      dot={false}
                      connectNulls
                    />
                  )}
                  {visibleBenchmarks.wig20 && (
                    <Line
                      type="monotone"
                      dataKey="wig20Pct"
                      stroke="#f59e0b"
                      strokeWidth={1.75}
                      dot={false}
                      connectNulls
                    />
                  )}
                  {visibleBenchmarks.acwi && (
                    <Line
                      type="monotone"
                      dataKey="acwiPct"
                      stroke="#a855f7"
                      strokeWidth={1.75}
                      dot={false}
                      connectNulls
                    />
                  )}
                  {visibleBenchmarks.target8 && (
                    <Line
                      type="monotone"
                      dataKey="target8Pct"
                      stroke="#38bdf8"
                      strokeWidth={1.5}
                      strokeDasharray="5 4"
                      dot={false}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Allocation Donut */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">Struktura portfela</h2>
              <Link href="/balance" className="text-[11px] font-medium text-emerald-400 hover:underline">
                Balans i cele →
              </Link>
            </div>
            <select
              value={allocMode}
              onChange={(e) => setAllocMode(e.target.value as AllocMode)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
            >
              <option value="category">Kategorie</option>
              <option value="currency">Waluty</option>
              <option value="account">Konta</option>
              <option value="top">Top pozycje</option>
            </select>
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={allocationData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={56}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {allocationData.map((entry, idx) => (
                    <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    fontSize: '12px',
                  }}
                  formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-3 space-y-2">
            {allocationData.slice(0, 6).map((row, idx) => (
              <div key={row.name} className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 truncate">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                  />
                  <span className="truncate text-slate-300">{row.name}</span>
                </div>
                <span className="font-medium text-slate-200 tabular-nums">
                  {row.pct.toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
