'use client';

import { useMemo, useState } from 'react';
import { ArrowUpDown, Search } from 'lucide-react';
import { computeFifoPortfolio } from '@/lib/engine/fifo';
import type { LoadedUserWorkspace } from '@/lib/engine/dashboard';
import { cn, formatCurrency, formatDatePl, formatNumber, formatPct, toIsoDate } from '@/lib/utils';

type Tab = 'open' | 'closed';
type SortKey = 'marketValuePln' | 'unrealizedPnlPln' | 'unrealizedPnlPct' | 'weightPct' | 'brokerTicker';

export function PositionsClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const [tab, setTab] = useState<Tab>('open');
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('marketValuePln');
  const [sortDesc, setSortDesc] = useState(true);

  const fifo = useMemo(
    () =>
      computeFifoPortfolio({
        accounts: workspace.accounts,
        instruments: workspace.instruments,
        transactions: workspace.transactions,
        dailyPrices: workspace.dailyPrices,
        fxRates: workspace.fxRates,
        asOfDate: toIsoDate(new Date()),
        accountFilterId: accountFilter === 'ALL' ? null : accountFilter,
      }),
    [workspace, accountFilter]
  );

  const openRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = fifo.openPositions.filter(
      (p) =>
        !q ||
        p.brokerTicker.toLowerCase().includes(q) ||
        p.instrumentName.toLowerCase().includes(q)
    );
    return list.sort((a, b) => {
      if (sortKey === 'brokerTicker') {
        return sortDesc
          ? b.brokerTicker.localeCompare(a.brokerTicker)
          : a.brokerTicker.localeCompare(b.brokerTicker);
      }
      const diff = Number(a[sortKey]) - Number(b[sortKey]);
      return sortDesc ? -diff : diff;
    });
  }, [fifo.openPositions, search, sortKey, sortDesc]);

  const selectedAccount = useMemo(
    () =>
      accountFilter === 'ALL'
        ? null
        : (workspace.accounts.find((a) => a.id === accountFilter) ?? null),
    [workspace.accounts, accountFilter]
  );

  const openSummary = useMemo(() => {
    let valuePln = 0;
    let costPln = 0;
    let pnlPln = 0;
    let valueAccount = 0;
    let costAccount = 0;
    let pnlAccount = 0;
    let marketPnlPln = 0;
    let fxPnlPln = 0;
    let dividendsPln = 0;
    for (const p of openRows) {
      valuePln += p.marketValuePln;
      costPln += p.totalCostPln;
      pnlPln += p.unrealizedPnlPln;
      valueAccount += p.marketValueAccount;
      costAccount += p.totalCostAccount;
      pnlAccount += p.unrealizedPnlAccount;
      marketPnlPln += p.marketPnlPln;
      fxPnlPln += p.fxPnlPln;
      dividendsPln += p.totalDividendsPln;
    }
    return {
      valuePln,
      costPln,
      pnlPln,
      pnlPct: costPln > 0 ? (pnlPln / costPln) * 100 : 0,
      valueAccount,
      costAccount,
      pnlAccount,
      pnlAccountPct: costAccount > 0 ? (pnlAccount / costAccount) * 100 : 0,
      marketPnlPln,
      fxPnlPln,
      dividendsPln,
    };
  }, [openRows]);

  const closedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fifo.closedTrades.filter(
      (c) =>
        !q ||
        c.brokerTicker.toLowerCase().includes(q) ||
        c.instrumentName.toLowerCase().includes(q)
    );
  }, [fifo.closedTrades, search]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDesc((v) => !v);
    else {
      setSortKey(key);
      setSortDesc(true);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-white">Pozycje FIFO</h1>
          <p className="text-xs text-slate-400">
            Rozbicie zysku na efekt cenowy (rynkowy) oraz kurs walutowy FX
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('open')}
            className={cn(
              'rounded-xl px-4 py-2 text-xs font-medium',
              tab === 'open'
                ? 'bg-emerald-500 text-slate-950'
                : 'border border-slate-800 bg-slate-900 text-slate-300'
            )}
          >
            Otwarte ({fifo.openPositions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('closed')}
            className={cn(
              'rounded-xl px-4 py-2 text-xs font-medium',
              tab === 'closed'
                ? 'bg-emerald-500 text-slate-950'
                : 'border border-slate-800 bg-slate-900 text-slate-300'
            )}
          >
            Zamknięte ({fifo.closedTrades.length})
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-xs flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Szukaj tickera lub spółki…"
            className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2 pr-3 pl-9 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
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

      {tab === 'open' ? (
        <div className="space-y-4">
          {/* Open Positions Summary Strip */}
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-400">Wartość pozycji PLN</div>
              <div className="mt-1 text-sm font-bold text-white tabular-nums">
                {formatCurrency(openSummary.valuePln)}
              </div>
              {selectedAccount && selectedAccount.currency !== 'PLN' && (
                <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                  {formatCurrency(openSummary.valueAccount, selectedAccount.currency)}
                </div>
              )}
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-400">Koszt zakupu PLN</div>
              <div className="mt-1 text-sm font-bold text-slate-200 tabular-nums">
                {formatCurrency(openSummary.costPln)}
              </div>
              {selectedAccount && selectedAccount.currency !== 'PLN' && (
                <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                  {formatCurrency(openSummary.costAccount, selectedAccount.currency)}
                </div>
              )}
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-400">Zysk niezrealizowany</div>
              <div
                className={cn(
                  'mt-1 text-sm font-bold tabular-nums',
                  openSummary.pnlPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                )}
              >
                {formatCurrency(openSummary.pnlPln)} ({formatPct(openSummary.pnlPct)})
              </div>
              {selectedAccount && selectedAccount.currency !== 'PLN' && (
                <div
                  className={cn(
                    'mt-0.5 text-[10px] tabular-nums',
                    openSummary.pnlAccount >= 0 ? 'text-emerald-500/80' : 'text-rose-400/80'
                  )}
                >
                  {formatCurrency(openSummary.pnlAccount, selectedAccount.currency)} (
                  {formatPct(openSummary.pnlAccountPct)})
                </div>
              )}
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-400">Łączny efekt ceny</div>
              <div
                className={cn(
                  'mt-1 text-sm font-bold tabular-nums',
                  openSummary.marketPnlPln >= 0 ? 'text-emerald-300' : 'text-rose-300'
                )}
              >
                {formatCurrency(openSummary.marketPnlPln)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-400">Łączny efekt FX</div>
              <div
                className={cn(
                  'mt-1 text-sm font-bold tabular-nums',
                  openSummary.fxPnlPln >= 0 ? 'text-emerald-300' : 'text-rose-300'
                )}
              >
                {formatCurrency(openSummary.fxPnlPln)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-400">Dywidendy pozycji</div>
              <div className="mt-1 text-sm font-bold text-amber-300 tabular-nums">
                {formatCurrency(openSummary.dividendsPln)}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('brokerTicker')}
                    className="flex items-center gap-1 hover:text-white"
                  >
                    Instrument <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3">Konto</th>
                <th className="px-3 py-3 text-right">Ilość</th>
                <th className="px-3 py-3 text-right">Śr. zakup</th>
                <th className="px-3 py-3 text-right">Kurs akt.</th>
                <th className="px-3 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('marketValuePln')}
                    className="ml-auto flex items-center gap-1 hover:text-white"
                  >
                    Wartość PLN <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('weightPct')}
                    className="ml-auto flex items-center gap-1 hover:text-white"
                  >
                    Udział <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('unrealizedPnlPln')}
                    className="ml-auto flex items-center gap-1 hover:text-white"
                  >
                    Zysk PLN / % <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 text-right">Efekt ceny</th>
                <th className="px-3 py-3 text-right">Efekt FX</th>
                <th className="px-4 py-3 text-right">Dywidendy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {openRows.map((p) => (
                <tr key={`${p.accountId}-${p.instrumentId}`} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{p.brokerTicker}</div>
                    <div className="max-w-[180px] truncate text-[11px] text-slate-400">
                      {p.instrumentName}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-slate-300">{p.accountName}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                    {formatNumber(p.quantity, 4)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">
                    {formatNumber(p.avgCostInst, 2)} {p.instrumentCurrency}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                    <div>
                      {formatNumber(p.currentPriceInst, 2)} {p.instrumentCurrency}
                    </div>
                    {p.currentPriceDate && (
                      <div className="text-[10px] text-slate-500">{p.currentPriceDate}</div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums text-white">
                    <div>{formatCurrency(p.marketValuePln)}</div>
                    {p.instrumentCurrency !== 'PLN' && (
                      <div className="text-[10px] font-normal text-slate-400">
                        {formatNumber(p.marketValueInst, 2)} {p.instrumentCurrency}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">
                    {p.weightPct.toFixed(1)}%
                  </td>
                  <td
                    className={cn(
                      'px-3 py-3 text-right font-semibold tabular-nums',
                      p.unrealizedPnlPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    )}
                  >
                    <div>{formatCurrency(p.unrealizedPnlPln)}</div>
                    <div className="text-[11px]">{formatPct(p.unrealizedPnlPct)}</div>
                    {p.instrumentCurrency !== 'PLN' && (
                      <div
                        className={cn(
                          'text-[10px] font-normal',
                          p.unrealizedPnlInst >= 0 ? 'text-emerald-500/80' : 'text-rose-400/80'
                        )}
                      >
                        {p.instrumentCurrency}: {formatNumber(p.unrealizedPnlInst, 2)} (
                        {formatPct(p.unrealizedPnlInstPct)})
                      </div>
                    )}
                  </td>
                  <td
                    className={cn(
                      'px-3 py-3 text-right tabular-nums',
                      p.marketPnlPln >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    )}
                  >
                    {formatCurrency(p.marketPnlPln)}
                  </td>
                  <td
                    className={cn(
                      'px-3 py-3 text-right tabular-nums',
                      p.fxPnlPln >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    )}
                  >
                    {formatCurrency(p.fxPnlPln)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-amber-300">
                    {formatCurrency(p.totalDividendsPln)}
                  </td>
                </tr>
              ))}
              {openRows.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                    Brak otwartych pozycji dla wybranego filtra.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">Instrument</th>
                <th className="px-3 py-3">Konto</th>
                <th className="px-3 py-3">Data kupna</th>
                <th className="px-3 py-3">Data zamknięcia</th>
                <th className="px-3 py-3 text-right">Ilość</th>
                <th className="px-3 py-3 text-right">Koszt PLN</th>
                <th className="px-3 py-3 text-right">Przychód PLN</th>
                <th className="px-4 py-3 text-right">Zysk zrealizowany</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {closedRows.map((c, idx) => (
                <tr key={`${c.sellTransactionId}-${idx}`} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{c.brokerTicker}</div>
                    <div className="text-[11px] text-slate-400">{c.instrumentName}</div>
                  </td>
                  <td className="px-3 py-3 text-slate-300">{c.accountName}</td>
                  <td className="px-3 py-3 text-slate-400">
                    {c.buyExecutedAt ? formatDatePl(c.buyExecutedAt) : '—'}
                  </td>
                  <td className="px-3 py-3 text-slate-300">{formatDatePl(c.sellExecutedAt)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                    {c.isCfd ? 'CFD' : formatNumber(c.quantity, 4)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">
                    <div>{formatCurrency(c.costPln)}</div>
                    {c.accountCurrency !== 'PLN' && (
                      <div className="text-[10px] text-slate-500">
                        {formatCurrency(c.costAccount, c.accountCurrency)}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                    <div>{formatCurrency(c.proceedsPln)}</div>
                    {c.accountCurrency !== 'PLN' && (
                      <div className="text-[10px] text-slate-500">
                        {formatCurrency(c.proceedsAccount, c.accountCurrency)}
                      </div>
                    )}
                  </td>
                  <td
                    className={cn(
                      'px-4 py-3 text-right font-semibold tabular-nums',
                      c.realizedPnlPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    )}
                  >
                    <div>{formatCurrency(c.realizedPnlPln)}</div>
                    {!c.isCfd && c.costPln > 0 && (
                      <div className="text-[11px]">{formatPct(c.realizedPnlPct)}</div>
                    )}
                    {c.accountCurrency !== 'PLN' && (
                      <div
                        className={cn(
                          'text-[10px] font-normal',
                          c.realizedPnlAccount >= 0 ? 'text-emerald-500/80' : 'text-rose-400/80'
                        )}
                      >
                        {formatCurrency(c.realizedPnlAccount, c.accountCurrency)}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {closedRows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Brak zamkniętych pozycji dla wybranego filtra.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
