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
import {
  cn,
  formatCurrency,
  formatDatePl,
  formatNumber,
  formatPct,
} from '@/lib/utils';

type ChartMode = 'value' | 'twr';
type Timeframe = '1M' | '3M' | 'YTD' | '1Y' | 'ALL';
type AllocMode = 'category' | 'currency' | 'account' | 'top';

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

const TX_LABELS: Record<string, string> = {
  buy: 'Kupno',
  sell: 'Sprzedaż',
  spinoff: 'Spin-off',
  dividend: 'Dywidenda',
  dividend_foreign_pl: 'Dywidenda zagr.',
  withholding_tax: 'Podatek WHT',
  deposit: 'Wpłata',
  withdrawal: 'Wypłata',
  ike_deposit: 'Transfer IKE',
  transfer: 'Przewalutowanie',
  free_funds_interest: 'Odsetki',
  free_funds_interest_tax: 'Podatek od odsetek',
  cfd_close: 'Zamknięcie CFD',
  cfd_swap: 'Swap CFD',
  fee: 'Prowizja',
  correction: 'Korekta',
};

function getCutoffDate(timeframe: Timeframe, latestDate: string): string {
  if (timeframe === 'ALL') return '1900-01-01';
  const d = new Date(`${latestDate}T00:00:00Z`);
  if (timeframe === '1M') d.setUTCMonth(d.getUTCMonth() - 1);
  else if (timeframe === '3M') d.setUTCMonth(d.getUTCMonth() - 3);
  else if (timeframe === '1Y') d.setUTCFullYear(d.getUTCFullYear() - 1);
  else if (timeframe === 'YTD') return `${d.getUTCFullYear()}-01-01`;
  return d.toISOString().slice(0, 10);
}

export function DashboardClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const [scopeKey, setScopeKey] = useState<string>('ALL');
  const [chartMode, setChartMode] = useState<ChartMode>('value');
  const [timeframe, setTimeframe] = useState<Timeframe>('ALL');
  const [allocMode, setAllocMode] = useState<AllocMode>('category');

  const view = useMemo(() => buildDashboardView(workspace, scopeKey), [workspace, scopeKey]);

  const benchmarkIndexMap = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const b of workspace.benchmarks) {
      let inner = map.get(b.symbol);
      if (!inner) {
        inner = new Map<string, number>();
        map.set(b.symbol, inner);
      }
      inner.set(b.priceDate, b.closePrice);
    }
    return map;
  }, [workspace.benchmarks]);

  const chartSeries = useMemo(() => {
    const snaps = view.scopeSnapshots;
    if (snaps.length === 0) return [];
    const latestDate = snaps[snaps.length - 1].snapshotDate;
    const cutoff = getCutoffDate(timeframe, latestDate);
    const filtered = snaps.filter((s) => s.snapshotDate >= cutoff);
    if (filtered.length === 0) return [];

    const baseTwr = filtered[0].twrIndex || 100;
    const findBenchBase = (sym: string): number | null => {
      const m = benchmarkIndexMap.get(sym);
      if (!m) return null;
      for (const s of filtered) {
        const val = m.get(s.snapshotDate);
        if (val && val > 0) return val;
      }
      return null;
    };

    const spBase = findBenchBase('^GSPC');
    const wigBase = findBenchBase('WIG20');
    const acwiBase = findBenchBase('ISAC.L');

    let lastSp = spBase;
    let lastWig = wigBase;
    let lastAcwi = acwiBase;

    return filtered.map((s) => {
      const curSp = benchmarkIndexMap.get('^GSPC')?.get(s.snapshotDate) ?? lastSp;
      const curWig = benchmarkIndexMap.get('WIG20')?.get(s.snapshotDate) ?? lastWig;
      const curAcwi = benchmarkIndexMap.get('ISAC.L')?.get(s.snapshotDate) ?? lastAcwi;
      if (curSp) lastSp = curSp;
      if (curWig) lastWig = curWig;
      if (curAcwi) lastAcwi = curAcwi;

      return {
        date: s.snapshotDate,
        totalValuePln: Number(s.totalValuePln.toFixed(2)),
        netDepositsPln: Number(s.netDepositsPln.toFixed(2)),
        portfolioTwrPct: Number((((s.twrIndex / baseTwr) - 1) * 100).toFixed(2)),
        sp500Pct: spBase && curSp ? Number((((curSp / spBase) - 1) * 100).toFixed(2)) : null,
        wig20Pct: wigBase && curWig ? Number((((curWig / wigBase) - 1) * 100).toFixed(2)) : null,
        acwiPct: acwiBase && curAcwi ? Number((((curAcwi / acwiBase) - 1) * 100).toFixed(2)) : null,
      };
    });
  }, [view.scopeSnapshots, timeframe, benchmarkIndexMap]);

  const allocationData = useMemo(() => {
    const agg = new Map<string, number>();
    if (allocMode === 'category') {
      for (const p of view.fifo.openPositions) {
        const label = CATEGORY_LABELS[p.category] ?? p.category;
        agg.set(label, (agg.get(label) ?? 0) + p.marketValuePln);
      }
      if (view.fifo.cashTotalPln > 1) {
        agg.set('Gotówka', (agg.get('Gotówka') ?? 0) + view.fifo.cashTotalPln);
      }
    } else if (allocMode === 'currency') {
      for (const p of view.fifo.openPositions) {
        agg.set(p.instrumentCurrency, (agg.get(p.instrumentCurrency) ?? 0) + p.marketValuePln);
      }
      if (view.fifo.cashTotalPln > 1) {
        agg.set('Gotówka', (agg.get('Gotówka') ?? 0) + view.fifo.cashTotalPln);
      }
    } else if (allocMode === 'account') {
      for (const p of view.fifo.openPositions) {
        agg.set(p.accountName, (agg.get(p.accountName) ?? 0) + p.marketValuePln);
      }
    } else {
      const sorted = [...view.fifo.openPositions].sort((a, b) => b.marketValuePln - a.marketValuePln);
      let other = 0;
      sorted.forEach((p, idx) => {
        if (idx < 7) agg.set(p.brokerTicker, p.marketValuePln);
        else other += p.marketValuePln;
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
  }, [view.fifo, allocMode]);

  const topPerformers = useMemo(() => {
    const byProfit = [...view.fifo.openPositions].sort(
      (a, b) => b.unrealizedPnlPln - a.unrealizedPnlPln
    );
    return {
      best: byProfit.slice(0, 4),
      worst: [...byProfit].reverse().slice(0, 4),
    };
  }, [view.fifo.openPositions]);

  const recentTxs = useMemo(() => {
    const accMap = new Map(workspace.accounts.map((a) => [a.id, a]));
    const instMap = new Map(workspace.instruments.map((i) => [i.id, i]));
    return workspace.transactions
      .filter((t) => scopeKey === 'ALL' || t.accountId === scopeKey)
      .slice(0, 8)
      .map((t) => ({
        ...t,
        accountName: accMap.get(t.accountId)?.name ?? 'Konto',
        ticker: t.instrumentId ? (instMap.get(t.instrumentId)?.brokerTicker ?? '') : '',
      }));
  }, [workspace.accounts, workspace.instruments, workspace.transactions, scopeKey]);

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

  const fxCashDiffPln =
    view.totalProfitPln -
    (view.fifo.unrealizedPnlTotalPln +
      view.fifo.realizedPnlTotalPln +
      view.divReport.totalPassiveIncomeNetPln);

  return (
    <div className="space-y-6">
      {/* Header + Account Scope Filter */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Pulpit portfela</h1>
          <p className="text-xs text-slate-400">
            Skonsolidowana wycena w PLN na podstawie księgi operacji FIFO i kursów NBP
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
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
            {formatCurrency(view.fifo.totalValuePln, 'PLN')}
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            Aktywa: {formatCurrency(view.fifo.investedValuePln, 'PLN')} • Gotówka:{' '}
            {formatCurrency(view.fifo.cashTotalPln, 'PLN')}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Wpłacony kapitał netto</span>
            <PiggyBank className="h-4 w-4 text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-white tabular-nums">
            {formatCurrency(view.netDepositsPln, 'PLN')}
          </div>
          <div className="mt-1.5 text-xs text-slate-400">
            {scopeKey === 'ALL'
              ? 'Z wyłączeniem transferów wewnętrznych'
              : 'Wpłaty minus wypłaty dla wybranego konta'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Zysk całkowity (Total Return)</span>
            {view.totalProfitPln >= 0 ? (
              <ArrowUpRight className="h-4 w-4 text-emerald-400" />
            ) : (
              <ArrowDownRight className="h-4 w-4 text-rose-400" />
            )}
          </div>
          <div
            className={cn(
              'mt-2 flex items-baseline gap-2 text-2xl font-bold tracking-tight tabular-nums',
              view.totalProfitPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
            )}
          >
            <span>{formatCurrency(view.totalProfitPln, 'PLN')}</span>
            <span className="text-sm font-semibold">{formatPct(view.totalProfitPct)}</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            Niezreal.: {formatCurrency(view.fifo.unrealizedPnlTotalPln)} • Zreal.:{' '}
            {formatCurrency(view.fifo.realizedPnlTotalPln)} • Dywid.:{' '}
            {formatCurrency(view.divReport.totalPassiveIncomeNetPln)}
            {Math.abs(fxCashDiffPln) >= 1 &&
              ` • FX/Spread: ${formatCurrency(fxCashDiffPln)}`}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Stopa zwrotu TWR / XIRR</span>
            <TrendingUp className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-3 tabular-nums">
            <span
              className={cn(
                'text-2xl font-bold tracking-tight',
                view.twrPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              )}
            >
              {formatPct(view.twrPct)}
            </span>
            <span className="text-xs text-slate-400">TWR</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            XIRR (rocznie):{' '}
            <span className="font-medium text-slate-200">
              {view.xirrPct !== null ? formatPct(view.xirrPct) : '—'}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Dywidendy i odsetki netto</span>
            <Coins className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-amber-300 tabular-nums">
            {formatCurrency(view.divReport.totalPassiveIncomeNetPln, 'PLN')}
          </div>
          <div className="mt-1.5 text-xs text-slate-400 tabular-nums">
            Dywidendy netto: {formatCurrency(view.divReport.totalNetDividendsPln)} • WHT:{' '}
            {formatCurrency(view.divReport.totalWhtPln)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Wolna gotówka</span>
            <Wallet className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-white tabular-nums">
            {formatCurrency(view.fifo.cashTotalPln, 'PLN')}
          </div>
          <div className="mt-1.5 truncate text-xs text-slate-400" title={cashBreakdown}>
            {cashBreakdown || '—'}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Equity / TWR Chart */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 lg:col-span-2">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-2">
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
              <button
                type="button"
                onClick={() => setChartMode('twr')}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-medium',
                  chartMode === 'twr'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                )}
              >
                TWR vs Benchmarki
              </button>
            </div>

            <div className="flex gap-1">
              {(['1M', '3M', 'YTD', '1Y', 'ALL'] as Timeframe[]).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 text-[11px] font-medium',
                    timeframe === tf
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:bg-slate-800'
                  )}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <div className="h-72 w-full">
            {chartSeries.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                Brak danych historycznych. Kliknij „Odśwież notowania”, aby wygenerować krzywą.
              </div>
            ) : chartMode === 'value' ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="valGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} minTickGap={30} />
                  <YAxis
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                    formatter={(val, name) => [
                      formatCurrency(Number(val), 'PLN'),
                      name === 'totalValuePln' ? 'Wartość portfela' : 'Wpłaty netto',
                    ]}
                  />
                  <Legend
                    formatter={(v) =>
                      v === 'totalValuePln' ? 'Wartość portfela' : 'Wpłaty netto'
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="totalValuePln"
                    stroke="#10b981"
                    strokeWidth={2}
                    fill="url(#valGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="netDepositsPln"
                    stroke="#64748b"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    fill="transparent"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} minTickGap={30} />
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
                    formatter={(val, name) => {
                      const labels: Record<string, string> = {
                        portfolioTwrPct: 'Twój portfel (TWR)',
                        sp500Pct: 'S&P 500',
                        wig20Pct: 'WIG20',
                        acwiPct: 'MSCI ACWI',
                      };
                      return [`${Number(val).toFixed(2)}%`, labels[String(name)] ?? String(name)];
                    }}
                  />
                  <Legend
                    formatter={(v) => {
                      const labels: Record<string, string> = {
                        portfolioTwrPct: 'Portfel (TWR)',
                        sp500Pct: 'S&P 500',
                        wig20Pct: 'WIG20',
                        acwiPct: 'MSCI ACWI',
                      };
                      return labels[v] ?? v;
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="portfolioTwrPct"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="sp500Pct"
                    stroke="#3b82f6"
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="wig20Pct"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="acwiPct"
                    stroke="#a855f7"
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Allocation Donut */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Struktura portfela</h2>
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

          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={allocationData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={50}
                  outerRadius={78}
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
                  formatter={(v) => formatCurrency(Number(v), 'PLN')}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-2 space-y-1.5">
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

      {/* Bottom Row: Top/Bottom + Recent Operations */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Najlepsze i najsłabsze pozycje</h2>
            <Link href="/positions" className="text-xs text-emerald-400 hover:underline">
              Wszystkie pozycje →
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-emerald-400">
                Liderzy (PLN)
              </div>
              <div className="space-y-2">
                {topPerformers.best.map((p) => (
                  <div
                    key={`${p.accountId}-${p.instrumentId}`}
                    className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-white">{p.brokerTicker}</div>
                      <div className="truncate text-[11px] text-slate-400">{p.accountName}</div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="font-medium text-emerald-400">
                        {formatCurrency(p.unrealizedPnlPln)}
                      </div>
                      <div className="text-[11px] text-emerald-500">
                        {formatPct(p.unrealizedPnlPct)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-rose-400">
                Maruderzy (PLN)
              </div>
              <div className="space-y-2">
                {topPerformers.worst.map((p) => (
                  <div
                    key={`${p.accountId}-${p.instrumentId}`}
                    className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-white">{p.brokerTicker}</div>
                      <div className="truncate text-[11px] text-slate-400">{p.accountName}</div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div
                        className={cn(
                          'font-medium',
                          p.unrealizedPnlPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        )}
                      >
                        {formatCurrency(p.unrealizedPnlPln)}
                      </div>
                      <div
                        className={cn(
                          'text-[11px]',
                          p.unrealizedPnlPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        )}
                      >
                        {formatPct(p.unrealizedPnlPct)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Ostatnie operacje</h2>
            <Link href="/transactions" className="text-xs text-emerald-400 hover:underline">
              Pełna księga →
            </Link>
          </div>
          <div className="space-y-2">
            {recentTxs.map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-white">
                      {TX_LABELS[tx.type] ?? tx.type}
                    </span>
                    {tx.ticker && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {tx.ticker}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {formatDatePl(tx.executedAt)} • {tx.accountName}
                  </div>
                </div>
                <div
                  className={cn(
                    'font-semibold tabular-nums',
                    tx.amount >= 0 ? 'text-emerald-400' : 'text-slate-200'
                  )}
                >
                  {formatCurrency(tx.amount, tx.currency)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
