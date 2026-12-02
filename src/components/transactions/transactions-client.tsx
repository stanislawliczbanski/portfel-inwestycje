'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Plus, Search, Trash2, X } from 'lucide-react';
import type { LoadedUserWorkspace } from '@/lib/engine/dashboard';
import { cn, formatCurrency, formatDateTimePl, formatNumber } from '@/lib/utils';

const TYPE_LABELS: Record<string, string> = {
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

export function TransactionsClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const router = useRouter();
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [accountId, setAccountId] = useState<string>(workspace.accounts[0]?.id ?? 'NEW');
  const [newAccountName, setNewAccountName] = useState('Obligacje Skarbowe EDO');
  const [newAccountCurrency, setNewAccountCurrency] = useState('PLN');
  const [newAccountWrapper, setNewAccountWrapper] = useState<'standard' | 'ike' | 'ikze'>('standard');
  const [executedAt, setExecutedAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [txType, setTxType] = useState<
    'buy' | 'sell' | 'deposit' | 'withdrawal' | 'dividend' | 'withholding_tax' | 'free_funds_interest' | 'fee'
  >('buy');
  const [brokerTicker, setBrokerTicker] = useState('');
  const [instrumentName, setInstrumentName] = useState('');
  const [instrumentCategory, setInstrumentCategory] = useState<
    'stock' | 'etf' | 'etn' | 'bond' | 'cfd' | 'cash' | 'other'
  >('bond');
  const [quantity, setQuantity] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');

  const accountMap = useMemo(
    () => new Map(workspace.accounts.map((a) => [a.id, a])),
    [workspace.accounts]
  );
  const instMap = useMemo(
    () => new Map(workspace.instruments.map((i) => [i.id, i])),
    [workspace.instruments]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.transactions.filter((tx) => {
      if (accountFilter !== 'ALL' && tx.accountId !== accountFilter) return false;
      if (typeFilter !== 'ALL' && tx.type !== typeFilter) return false;
      const d = tx.executedAt.slice(0, 10);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      if (q) {
        const inst = tx.instrumentId ? instMap.get(tx.instrumentId) : null;
        const hay = `${inst?.brokerTicker ?? ''} ${inst?.name ?? ''} ${tx.comment ?? ''} ${tx.externalId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workspace.transactions, accountFilter, typeFilter, search, dateFrom, dateTo, instMap]);

  function handleExportCsv() {
    const header = ['Data', 'Konto', 'Typ', 'Ticker', 'Ilość', 'Cena', 'Kwota', 'Waluta', 'Komentarz'];
    const rows = filtered.map((tx) => {
      const acc = accountMap.get(tx.accountId);
      const inst = tx.instrumentId ? instMap.get(tx.instrumentId) : null;
      return [
        tx.executedAt,
        acc?.name ?? '',
        TYPE_LABELS[tx.type] ?? tx.type,
        inst?.brokerTicker ?? '',
        tx.quantity ?? '',
        tx.unitPrice ?? '',
        tx.amount,
        tx.currency,
        `"${(tx.comment ?? '').replaceAll('"', '""')}"`,
      ].join(';');
    });
    const blob = new Blob([[header.join(';'), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portfel-operacje-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount)) {
      setFormError('Podaj prawidłową kwotę.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: accountId === 'NEW' ? undefined : accountId,
          newAccountName: accountId === 'NEW' ? newAccountName : undefined,
          newAccountCurrency: accountId === 'NEW' ? newAccountCurrency : undefined,
          newAccountTaxWrapper: accountId === 'NEW' ? newAccountWrapper : undefined,
          executedAt: new Date(executedAt).toISOString(),
          type: txType,
          brokerTicker: brokerTicker.trim() || undefined,
          instrumentName: instrumentName.trim() || undefined,
          instrumentCategory,
          quantity: quantity ? Number(quantity) : null,
          unitPrice: unitPrice ? Number(unitPrice) : null,
          amount: numAmount,
          comment: comment.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Błąd zapisu operacji');
        return;
      }
      setModalOpen(false);
      setBrokerTicker('');
      setInstrumentName('');
      setQuantity('');
      setUnitPrice('');
      setAmount('');
      setComment('');
      router.refresh();
    } catch {
      setFormError('Błąd sieci podczas zapisywania');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: 'DELETE' });
      if (res.ok) router.refresh();
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-white">Księga operacji</h1>
          <p className="text-xs text-slate-400">
            Wszystkie zaimportowane i ręczne operacje ({filtered.length} pozycji)
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" /> Eksport CSV
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" /> Dodaj operację ręcznie
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Szukaj tickera, komentarza lub ID…"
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

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200"
        >
          <option value="ALL">Wszystkie typy</option>
          {Object.entries(TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>

        <div className="flex gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            title="Data od"
            className="w-1/2 rounded-xl border border-slate-800 bg-slate-900 px-2 py-2 text-xs text-slate-200"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            title="Data do"
            className="w-1/2 rounded-xl border border-slate-800 bg-slate-900 px-2 py-2 text-xs text-slate-200"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">Data</th>
              <th className="px-3 py-3">Konto</th>
              <th className="px-3 py-3">Typ</th>
              <th className="px-3 py-3">Instrument</th>
              <th className="px-3 py-3 text-right">Ilość</th>
              <th className="px-3 py-3 text-right">Cena</th>
              <th className="px-3 py-3 text-right">Kwota</th>
              <th className="px-3 py-3">Komentarz</th>
              <th className="px-3 py-3 text-right">Akcja</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.slice(0, 300).map((tx) => {
              const acc = accountMap.get(tx.accountId);
              const inst = tx.instrumentId ? instMap.get(tx.instrumentId) : null;
              return (
                <tr key={tx.id} className="hover:bg-slate-800/30">
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-300">
                    {formatDateTimePl(tx.executedAt)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-slate-300">
                    {acc?.name ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span className="rounded-lg bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200">
                      {TYPE_LABELS[tx.type] ?? tx.type}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {inst ? (
                      <div>
                        <span className="font-semibold text-white">{inst.brokerTicker}</span>
                        <span className="ml-1.5 text-[11px] text-slate-400">{inst.name}</span>
                      </div>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                    {tx.quantity !== null ? formatNumber(tx.quantity, 4) : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                    {tx.unitPrice !== null ? formatNumber(tx.unitPrice, 3) : '—'}
                  </td>
                  <td
                    className={cn(
                      'whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums',
                      tx.amount >= 0 ? 'text-emerald-400' : 'text-slate-200'
                    )}
                  >
                    {formatCurrency(tx.amount, tx.currency)}
                  </td>
                  <td className="max-w-[260px] truncate px-3 py-2.5 text-[11px] text-slate-400">
                    {tx.comment ?? '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleDelete(tx.id)}
                      disabled={deletingId === tx.id}
                      title="Usuń operację"
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                  Brak operacji spełniających kryteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add Manual Transaction Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">
                Dodaj operację ręcznie (np. obligacje EDO/COI, gotówka)
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-300">Konto</label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                >
                  {workspace.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                  <option value="NEW">+ Utwórz nowe konto ręczne</option>
                </select>
              </div>

              {accountId === 'NEW' && (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <input
                    type="text"
                    required
                    value={newAccountName}
                    onChange={(e) => setNewAccountName(e.target.value)}
                    placeholder="Nazwa konta"
                    className="col-span-3 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                  />
                  <input
                    type="text"
                    required
                    maxLength={3}
                    value={newAccountCurrency}
                    onChange={(e) => setNewAccountCurrency(e.target.value.toUpperCase())}
                    placeholder="PLN"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                  />
                  <select
                    value={newAccountWrapper}
                    onChange={(e) =>
                      setNewAccountWrapper(e.target.value as 'standard' | 'ike' | 'ikze')
                    }
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                  >
                    <option value="standard">Standardowe (opodatkowane)</option>
                    <option value="ike">IKE</option>
                    <option value="ikze">IKZE</option>
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-300">Typ operacji</label>
                  <select
                    value={txType}
                    onChange={(e) => setTxType(e.target.value as typeof txType)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  >
                    <option value="buy">Kupno (uj. kwota)</option>
                    <option value="sell">Sprzedaż (dod. kwota)</option>
                    <option value="deposit">Wpłata (dod. kwota)</option>
                    <option value="withdrawal">Wypłata (uj. kwota)</option>
                    <option value="dividend">Dywidenda / Odsetki</option>
                    <option value="free_funds_interest">Odsetki od gotówki</option>
                    <option value="withholding_tax">Podatek (uj. kwota)</option>
                    <option value="fee">Opłata / Prowizja</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">Data i czas</label>
                  <input
                    type="datetime-local"
                    required
                    value={executedAt}
                    onChange={(e) => setExecutedAt(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-slate-300">Ticker (opcj.)</label>
                  <input
                    type="text"
                    value={brokerTicker}
                    onChange={(e) => setBrokerTicker(e.target.value)}
                    placeholder="np. EDO0536"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">Nazwa</label>
                  <input
                    type="text"
                    value={instrumentName}
                    onChange={(e) => setInstrumentName(e.target.value)}
                    placeholder="np. Obligacje 10-letnie"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">Kategoria</label>
                  <select
                    value={instrumentCategory}
                    onChange={(e) =>
                      setInstrumentCategory(e.target.value as typeof instrumentCategory)
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  >
                    <option value="bond">Obligacje</option>
                    <option value="stock">Akcje</option>
                    <option value="etf">ETF</option>
                    <option value="cash">Gotówka</option>
                    <option value="other">Inne</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-slate-300">Ilość</label>
                  <input
                    type="number"
                    step="any"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    placeholder="np. 50"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">Cena jedn.</label>
                  <input
                    type="number"
                    step="any"
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    placeholder="np. 100"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">Kwota gotówkowa*</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="-5000 lub +5000"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-slate-300">Komentarz</label>
                <input
                  type="text"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="np. Zakup obligacji EDO maj"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                />
              </div>

              {formError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-300">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-slate-300 hover:bg-slate-800"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-emerald-500 px-4 py-2 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {submitting ? 'Zapisywanie…' : 'Zapisz operację'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
