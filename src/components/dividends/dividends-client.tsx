'use client';

import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Coins, Percent, ShieldCheck, Wallet } from 'lucide-react';
import { computeDividendsReport } from '@/lib/engine/dividends';
import { computeFifoPortfolio } from '@/lib/engine/fifo';
import type { LoadedUserWorkspace } from '@/lib/engine/dashboard';
import { cn, formatCurrency, formatDatePl, toIsoDate } from '@/lib/utils';

type ChartGrouping = 'monthly' | 'yearly';

export function DividendsClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [grouping, setGrouping] = useState<ChartGrouping>('monthly');

  const { report } = useMemo(() => {
    const accountFilterId = accountFilter === 'ALL' ? null : accountFilter;
    const fifo = computeFifoPortfolio({
      accounts: workspace.accounts,
      instruments: workspace.instruments,
      transactions: workspace.transactions,
      dailyPrices: workspace.dailyPrices,
      fxRates: workspace.fxRates,
      asOfDate: toIsoDate(new Date()),
      accountFilterId,
    });
    const divReport = computeDividendsReport({
      accounts: workspace.accounts,
      instruments: workspace.instruments,
      transactions: workspace.transactions,
      fxRates: workspace.fxRates,
      openPositions: fifo.openPositions,
      accountFilterId,
    });
    return { report: divReport };
  }, [workspace, accountFilter]);

  const chartData = useMemo(() => {
    if (grouping === 'monthly') {
      return report.monthlySeries.map((m) => ({
        period: m.monthKey,
        netDividendsPln: Number(m.netDividendsPln.toFixed(2)),
        whtPln: Number(m.whtPln.toFixed(2)),
        netInterestPln: Number(m.netInterestPln.toFixed(2)),
      }));
    }

    const yearMap = new Map<
      string,
      { period: string; netDividendsPln: number; whtPln: number; netInterestPln: number }
    >();
    for (const m of report.monthlySeries) {
      const yr = m.monthKey.slice(0, 4);
      const cur = yearMap.get(yr) ?? {
        period: yr,
        netDividendsPln: 0,
        whtPln: 0,
        netInterestPln: 0,
      };
      cur.netDividendsPln += m.netDividendsPln;
      cur.whtPln += m.whtPln;
      cur.netInterestPln += m.netInterestPln;
      yearMap.set(yr, cur);
    }
    return [...yearMap.values()].map((y) => ({
      period: y.period,
      netDividendsPln: Number(y.netDividendsPln.toFixed(2)),
      whtPln: Number(y.whtPln.toFixed(2)),
      netInterestPln: Number(y.netInterestPln.toFixed(2)),
    }));
  }, [report.monthlySeries, grouping]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-white">Dywidendy i odsetki</h1>
          <p className="text-xs text-slate-400">
            Zestawienie wypłat brutto/netto, podatku u źródła (WHT) oraz odsetek od wolnych środków
          </p>
        </div>

        <select
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200"
        >
          <option value="ALL">Wszystkie konta</option>
          {workspace.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Dywidendy brutto</span>
            <Coins className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white tabular-nums">
            {formatCurrency(report.totalGrossDividendsPln)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Podatek u źródła (WHT)</span>
            <Percent className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-300 tabular-nums">
            {formatCurrency(report.totalWhtPln)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Dywidendy netto</span>
            <ShieldCheck className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-300 tabular-nums">
            {formatCurrency(report.totalNetDividendsPln)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Odsetki netto od gotówki</span>
            <Wallet className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-cyan-300 tabular-nums">
            {formatCurrency(report.totalNetInterestPln)}
          </div>
        </div>
      </div>

      {/* Stacked Bar Chart */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Przepływy pasywne w czasie (PLN)</h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setGrouping('monthly')}
              className={cn(
                'rounded-lg px-3 py-1 text-xs font-medium',
                grouping === 'monthly'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:bg-slate-800'
              )}
            >
              Miesięcznie
            </button>
            <button
              type="button"
              onClick={() => setGrouping('yearly')}
              className={cn(
                'rounded-lg px-3 py-1 text-xs font-medium',
                grouping === 'yearly'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:bg-slate-800'
              )}
            >
              Rocznie
            </button>
          </div>
        </div>

        <div className="h-72 w-full">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-500">
              Brak zarejestrowanych wypłat dywidend lub odsetek.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="period" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} width={46} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    fontSize: '12px',
                  }}
                  formatter={(val, name) => {
                    const labels: Record<string, string> = {
                      netDividendsPln: 'Dywidendy netto',
                      netInterestPln: 'Odsetki netto',
                      whtPln: 'Podatek WHT',
                    };
                    return [formatCurrency(Number(val)), labels[String(name)] ?? String(name)];
                  }}
                />
                <Legend
                  formatter={(v) =>
                    v === 'netDividendsPln'
                      ? 'Dywidendy netto'
                      : v === 'netInterestPln'
                        ? 'Odsetki netto'
                        : 'Podatek WHT'
                  }
                />
                <Bar dataKey="netDividendsPln" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
                <Bar dataKey="netInterestPln" stackId="a" fill="#06b6d4" radius={[0, 0, 0, 0]} />
                <Bar dataKey="whtPln" stackId="a" fill="#f43f5e" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Breakdown by Instrument & Events */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-3 text-sm font-semibold text-white">Dywidendy według instrumentu</h2>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="py-2 pr-3">Instrument</th>
                <th className="px-2 py-2 text-right">Brutto PLN</th>
                <th className="px-2 py-2 text-right">WHT</th>
                <th className="px-2 py-2 text-right">Netto PLN</th>
                <th className="py-2 pl-2 text-right">YoC %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {report.byInstrument.map((row) => (
                <tr key={row.brokerTicker}>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-white">{row.brokerTicker}</div>
                    <div className="text-[11px] text-slate-400">{row.instrumentName}</div>
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-slate-300">
                    {formatCurrency(row.grossPln)}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-rose-300">
                    {formatCurrency(row.whtPln)}
                  </td>
                  <td className="px-2 py-2.5 text-right font-semibold tabular-nums text-emerald-400">
                    {formatCurrency(row.netPln)}
                  </td>
                  <td className="py-2.5 pl-2 text-right tabular-nums text-amber-300">
                    {row.yieldOnCostPct !== null ? `${row.yieldOnCostPct.toFixed(2)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-3 text-sm font-semibold text-white">Historia wypłat</h2>
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {report.events.map((ev) => (
              <div
                key={ev.transactionId}
                className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{ev.brokerTicker}</span>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-medium',
                        ev.taxWrapper === 'ike'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-300'
                      )}
                    >
                      {ev.taxWrapper === 'ike' ? 'IKE' : ev.accountName}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {formatDatePl(ev.executedAt)} •{' '}
                    {ev.kind === 'dividend'
                      ? 'Dywidenda'
                      : ev.kind === 'withholding_tax'
                        ? 'Podatek WHT'
                        : ev.kind === 'interest'
                          ? 'Odsetki'
                          : 'Podatek od odsetek'}
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <div
                    className={cn(
                      'font-semibold',
                      ev.amountPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    )}
                  >
                    {formatCurrency(ev.amountPln)}
                  </div>
                  {ev.currency !== 'PLN' && (
                    <div className="text-[10px] text-slate-500">
                      {formatCurrency(ev.amountAccount, ev.currency)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
