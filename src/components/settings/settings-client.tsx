'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, FileSpreadsheet, Landmark, Scale, SlidersHorizontal } from 'lucide-react';
import { buildDashboardView, type LoadedUserWorkspace } from '@/lib/engine/dashboard';
import type {
  AccountRecord,
  InstrumentCategory,
  InstrumentRecord,
  QuoteProvider,
  TaxWrapper,
} from '@/lib/engine/types';
import { cn, formatCurrency, formatNumber } from '@/lib/utils';

type SettingsTab = 'accounts' | 'instruments' | 'rebalance' | 'pit38';

const REBALANCE_CATEGORIES: { key: InstrumentCategory | 'cash'; label: string }[] = [
  { key: 'etf', label: 'ETF' },
  { key: 'stock', label: 'Akcje' },
  { key: 'etn', label: 'ETN / Krypto' },
  { key: 'bond', label: 'Obligacje' },
  { key: 'cash', label: 'Gotówka' },
  { key: 'other', label: 'Inne' },
];

export function SettingsClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const router = useRouter();
  const [tab, setTab] = useState<SettingsTab>('accounts');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [accountDrafts, setAccountDrafts] = useState<Record<string, { name: string; taxWrapper: TaxWrapper }>>(() =>
    Object.fromEntries(
      workspace.accounts.map((a: AccountRecord) => [
        a.id,
        { name: a.name, taxWrapper: a.taxWrapper },
      ])
    )
  );

  const [instDrafts, setInstDrafts] = useState<
    Record<
      string,
      {
        quoteProvider: QuoteProvider;
        providerSymbol: string;
        currency: string;
        priceMultiplier: string;
        lastKnownPrice: string;
      }
    >
  >(() =>
    Object.fromEntries(
      workspace.instruments.map((i: InstrumentRecord) => [
        i.id,
        {
          quoteProvider: i.quoteProvider,
          providerSymbol: i.providerSymbol ?? '',
          currency: i.currency,
          priceMultiplier: String(i.priceMultiplier),
          lastKnownPrice: i.lastKnownPrice !== null ? String(i.lastKnownPrice) : '',
        },
      ])
    )
  );

  const [targetPctMap, setTargetPctMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const c of REBALANCE_CATEGORIES) initial[c.key] = '0';
    for (const t of workspace.allocationTargets) {
      if (t.targetType === 'category') initial[t.targetKey] = String(t.targetPct);
    }
    return initial;
  });
  const [plannedDeposit, setPlannedDeposit] = useState('2000');

  const view = useMemo(() => buildDashboardView(workspace, 'ALL'), [workspace]);
  const [selectedPitYear, setSelectedPitYear] = useState<number>(
    view.pit38[0]?.year ?? new Date().getFullYear()
  );

  const currentPitRow = useMemo(
    () => view.pit38.find((r) => r.year === selectedPitYear) ?? null,
    [view.pit38, selectedPitYear]
  );

  const rebalanceRows = useMemo(() => {
    const currentByCat = new Map<string, number>();
    for (const p of view.fifo.openPositions) {
      currentByCat.set(p.category, (currentByCat.get(p.category) ?? 0) + p.marketValuePln);
    }
    currentByCat.set('cash', view.fifo.cashTotalPln);

    const currentTotal = view.fifo.totalValuePln;
    const depositVal = Math.max(0, Number(plannedDeposit) || 0);
    const futureTotal = currentTotal + depositVal;

    return REBALANCE_CATEGORIES.map((c) => {
      const currentVal = currentByCat.get(c.key) ?? 0;
      const currentPct = currentTotal > 0 ? (currentVal / currentTotal) * 100 : 0;
      const targetPct = Math.max(0, Number(targetPctMap[c.key]) || 0);
      const targetValueAfter = (futureTotal * targetPct) / 100;
      const deltaPln = targetValueAfter - currentVal;
      return {
        ...c,
        currentVal,
        currentPct,
        targetPct,
        targetValueAfter,
        deltaPln,
      };
    });
  }, [view.fifo, plannedDeposit, targetPctMap]);

  const targetSum = useMemo(
    () => REBALANCE_CATEGORIES.reduce((s, c) => s + (Number(targetPctMap[c.key]) || 0), 0),
    [targetPctMap]
  );

  async function saveAccount(id: string) {
    setStatusMsg(null);
    const draft = accountDrafts[id];
    const res = await fetch(`/api/settings/accounts/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    });
    if (res.ok) {
      setStatusMsg('Zapisano ustawienia konta.');
      router.refresh();
    }
  }

  async function saveInstrument(id: string) {
    setStatusMsg(null);
    const d = instDrafts[id];
    const res = await fetch(`/api/settings/instruments/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quoteProvider: d.quoteProvider,
        providerSymbol: d.providerSymbol.trim() || null,
        currency: d.currency.trim().toUpperCase(),
        priceMultiplier: Number(d.priceMultiplier) || 1,
        lastKnownPrice: d.lastKnownPrice !== '' ? Number(d.lastKnownPrice) : null,
      }),
    });
    if (res.ok) {
      setStatusMsg('Zapisano mapowanie instrumentu.');
      router.refresh();
    }
  }

  async function saveTargets() {
    setStatusMsg(null);
    const targets = REBALANCE_CATEGORIES.map((c) => ({
      targetType: 'category' as const,
      targetKey: c.key,
      targetPct: Number(targetPctMap[c.key]) || 0,
    })).filter((t) => t.targetPct > 0);

    const res = await fetch('/api/settings/targets', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets }),
    });
    if (res.ok) {
      setStatusMsg('Zapisano docelowe wagi alokacji.');
      router.refresh();
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Ustawienia i narzędzia</h1>
        <p className="text-xs text-slate-400">
          Zarządzanie kontami, mapowaniem notowań (Yahoo/Stooq), rebalancingiem oraz estymacją PIT-38
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'accounts', label: 'Konta', icon: Landmark },
          { id: 'instruments', label: 'Instrumenty i notowania', icon: SlidersHorizontal },
          { id: 'rebalance', label: 'Rebalancing', icon: Scale },
          { id: 'pit38', label: 'Szacunek PIT-38', icon: FileSpreadsheet },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id as SettingsTab);
                setStatusMsg(null);
              }}
              className={cn(
                'flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium transition',
                active
                  ? 'bg-emerald-500 text-slate-950'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <Check className="h-4 w-4" /> {statusMsg}
        </div>
      )}

      {/* Accounts Tab */}
      {tab === 'accounts' && (
        <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          {workspace.accounts.map((acc) => {
            const draft = accountDrafts[acc.id] ?? { name: acc.name, taxWrapper: acc.taxWrapper };
            return (
              <div
                key={acc.id}
                className="grid items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs sm:grid-cols-5"
              >
                <div>
                  <div className="font-semibold text-white">{acc.externalAccountId}</div>
                  <div className="text-[11px] text-slate-400">
                    {acc.broker.toUpperCase()} • {acc.currency}
                  </div>
                </div>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) =>
                    setAccountDrafts((prev) => ({
                      ...prev,
                      [acc.id]: { ...draft, name: e.target.value },
                    }))
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white sm:col-span-2"
                />
                <select
                  value={draft.taxWrapper}
                  onChange={(e) =>
                    setAccountDrafts((prev) => ({
                      ...prev,
                      [acc.id]: { ...draft, taxWrapper: e.target.value as TaxWrapper },
                    }))
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
                >
                  <option value="standard">Opodatkowane (PIT-38)</option>
                  <option value="ike">IKE (zwolnione)</option>
                  <option value="ikze">IKZE (zwolnione)</option>
                </select>
                <button
                  type="button"
                  onClick={() => saveAccount(acc.id)}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 font-medium text-emerald-300 hover:bg-slate-700"
                >
                  Zapisz
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Instruments Tab */}
      {tab === 'instruments' && (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="py-2 pr-3">Ticker XTB</th>
                <th className="px-2 py-2">Źródło</th>
                <th className="px-2 py-2">Symbol Yahoo/Stooq</th>
                <th className="px-2 py-2">Waluta</th>
                <th className="px-2 py-2">Mnożnik</th>
                <th className="px-2 py-2">Ostatnia cena</th>
                <th className="py-2 pl-2 text-right">Zapis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {workspace.instruments.map((inst) => {
                const d = instDrafts[inst.id];
                if (!d) return null;
                return (
                  <tr key={inst.id}>
                    <td className="py-2 pr-3">
                      <div className="font-semibold text-white">{inst.brokerTicker}</div>
                      <div className="max-w-[160px] truncate text-[11px] text-slate-400">
                        {inst.name}
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      <select
                        value={d.quoteProvider}
                        onChange={(e) =>
                          setInstDrafts((p) => ({
                            ...p,
                            [inst.id]: { ...d, quoteProvider: e.target.value as QuoteProvider },
                          }))
                        }
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                      >
                        <option value="yahoo">Yahoo</option>
                        <option value="stooq">Stooq</option>
                        <option value="xtb_snapshot">Snapshot XTB</option>
                        <option value="manual">Ręczne</option>
                      </select>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="text"
                        value={d.providerSymbol}
                        onChange={(e) =>
                          setInstDrafts((p) => ({
                            ...p,
                            [inst.id]: { ...d, providerSymbol: e.target.value },
                          }))
                        }
                        className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="text"
                        maxLength={3}
                        value={d.currency}
                        onChange={(e) =>
                          setInstDrafts((p) => ({
                            ...p,
                            [inst.id]: { ...d, currency: e.target.value.toUpperCase() },
                          }))
                        }
                        className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="any"
                        value={d.priceMultiplier}
                        onChange={(e) =>
                          setInstDrafts((p) => ({
                            ...p,
                            [inst.id]: { ...d, priceMultiplier: e.target.value },
                          }))
                        }
                        className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="any"
                        value={d.lastKnownPrice}
                        onChange={(e) =>
                          setInstDrafts((p) => ({
                            ...p,
                            [inst.id]: { ...d, lastKnownPrice: e.target.value },
                          }))
                        }
                        className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                      />
                    </td>
                    <td className="py-2 pl-2 text-right">
                      <button
                        type="button"
                        onClick={() => saveInstrument(inst.id)}
                        className="rounded-lg bg-slate-800 px-3 py-1 text-emerald-300 hover:bg-slate-700"
                      >
                        Zapisz
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Rebalancing Tab */}
      {tab === 'rebalance' && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <label className="mb-1 block text-xs text-slate-300">
                Planowana nowa wpłata do zainwestowania (PLN)
              </label>
              <input
                type="number"
                value={plannedDeposit}
                onChange={(e) => setPlannedDeposit(e.target.value)}
                className="w-48 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-semibold text-white"
              />
            </div>

            <div className="flex items-center gap-3 text-xs">
              <span
                className={cn(
                  'font-semibold',
                  Math.abs(targetSum - 100) < 0.1 ? 'text-emerald-400' : 'text-amber-300'
                )}
              >
                Suma wag docelowych: {targetSum.toFixed(1)}%
              </span>
              <button
                type="button"
                onClick={saveTargets}
                className="rounded-xl bg-emerald-500 px-4 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Zapisz cele
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Kategoria</th>
                  <th className="px-3 py-2 text-right">Obecnie PLN</th>
                  <th className="px-3 py-2 text-right">Udział akt.</th>
                  <th className="px-3 py-2 text-right">Cel %</th>
                  <th className="px-3 py-2 text-right">Wartość docelowa</th>
                  <th className="py-2 pl-3 text-right">Dokupić / Zredukować</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {rebalanceRows.map((r) => (
                  <tr key={r.key}>
                    <td className="py-2.5 pr-3 font-medium text-white">{r.label}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                      {formatCurrency(r.currentVal)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                      {r.currentPct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <input
                        type="number"
                        step="0.5"
                        value={targetPctMap[r.key] ?? '0'}
                        onChange={(e) =>
                          setTargetPctMap((p) => ({ ...p, [r.key]: e.target.value }))
                        }
                        className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-right text-white tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                      {formatCurrency(r.targetValueAfter)}
                    </td>
                    <td
                      className={cn(
                        'py-2.5 pl-3 text-right font-semibold tabular-nums',
                        r.deltaPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      )}
                    >
                      {r.deltaPln >= 0 ? `+${formatCurrency(r.deltaPln)}` : formatCurrency(r.deltaPln)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PIT-38 Estimator Tab */}
      {tab === 'pit38' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-xs text-emerald-200 sm:flex-row sm:items-center sm:justify-between">
            <span>
              Kalkulator szacunkowy wg kursu <strong>NBP D-1</strong>. Konta oznaczone jako{' '}
              <strong>IKE / IKZE</strong> są automatycznie pomijane w wyliczeniach podatkowych.
            </span>
            <select
              value={selectedPitYear}
              onChange={(e) => setSelectedPitYear(Number(e.target.value))}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
            >
              {view.pit38.length === 0 ? (
                <option value={selectedPitYear}>{selectedPitYear}</option>
              ) : (
                view.pit38.map((r) => (
                  <option key={r.year} value={r.year}>
                    Rok {r.year}
                  </option>
                ))
              )}
            </select>
          </div>

          {currentPitRow ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                  <div className="text-xs text-slate-400">Przychód (PIT-38)</div>
                  <div className="mt-1 text-xl font-bold text-white tabular-nums">
                    {formatCurrency(currentPitRow.revenuePln)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                  <div className="text-xs text-slate-400">Koszty uzyskania</div>
                  <div className="mt-1 text-xl font-bold text-white tabular-nums">
                    {formatCurrency(currentPitRow.costPln)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                  <div className="text-xs text-slate-400">Dochód / Strata</div>
                  <div
                    className={cn(
                      'mt-1 text-xl font-bold tabular-nums',
                      currentPitRow.profitPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    )}
                  >
                    {formatCurrency(currentPitRow.profitPln)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                  <div className="text-xs text-slate-400">Podatek 19% + dopłata dywidend</div>
                  <div className="mt-1 text-xl font-bold text-amber-300 tabular-nums">
                    {formatCurrency(
                      currentPitRow.tax19Pln + currentPitRow.foreignDividendsRemainingTaxPln
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Zyski kap.: {formatCurrency(currentPitRow.tax19Pln)} • Dywid. zagr.:{' '}
                    {formatCurrency(currentPitRow.foreignDividendsRemainingTaxPln)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Ticker</th>
                      <th className="px-2 py-2">Konto</th>
                      <th className="px-2 py-2">Kupno (NBP D-1)</th>
                      <th className="px-2 py-2">Sprzedaż (NBP D-1)</th>
                      <th className="px-2 py-2 text-right">Ilość</th>
                      <th className="px-2 py-2 text-right">Koszt PLN</th>
                      <th className="px-2 py-2 text-right">Przychód PLN</th>
                      <th className="py-2 pl-2 text-right">Wynik PLN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {currentPitRow.items.map((it, idx) => (
                      <tr key={`${it.sellDate}-${it.brokerTicker}-${idx}`}>
                        <td className="py-2 pr-3 font-semibold text-white">{it.brokerTicker}</td>
                        <td className="px-2 py-2 text-slate-300">{it.accountName}</td>
                        <td className="px-2 py-2 text-slate-400">
                          {it.buyDate} ({formatNumber(it.buyNbpRate, 4)})
                        </td>
                        <td className="px-2 py-2 text-slate-300">
                          {it.sellDate} ({formatNumber(it.sellNbpRate, 4)})
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-slate-200">
                          {formatNumber(it.quantity, 4)}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-slate-300">
                          {formatCurrency(it.costPln)}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-slate-200">
                          {formatCurrency(it.revenuePln)}
                        </td>
                        <td
                          className={cn(
                            'py-2 pl-2 text-right font-semibold tabular-nums',
                            it.profitPln >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          )}
                        >
                          {formatCurrency(it.profitPln)}
                        </td>
                      </tr>
                    ))}
                    {currentPitRow.items.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-slate-500">
                          Brak opodatkowanych sprzedaży w tym roku.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-xs text-slate-500">
              Brak zdarzeń podatkowych do wyliczenia PIT-38.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
