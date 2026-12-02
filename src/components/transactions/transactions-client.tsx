'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Download, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { LoadedUserWorkspace } from '@/lib/engine/dashboard';
import type { TransactionRecord } from '@/lib/engine/types';
import {
  mapXtbTicker,
  normalizeManualSignedAmount,
  resolveManualTicker,
  type ManualMarketSuffix,
} from '@/lib/market/symbol-map';
import { cn, formatCurrency, formatDateTimePl, formatNumber, toIsoDate } from '@/lib/utils';

type ManualTxType =
  | 'buy'
  | 'sell'
  | 'deposit'
  | 'withdrawal'
  | 'dividend'
  | 'withholding_tax'
  | 'free_funds_interest'
  | 'fee'
  | 'correction';

const EDITABLE_TYPES = new Set<string>([
  'buy',
  'sell',
  'deposit',
  'withdrawal',
  'dividend',
  'withholding_tax',
  'free_funds_interest',
  'fee',
  'correction',
]);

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

function parseDecimal(raw: string): number | null {
  const normalized = raw.replace(/[\s\u00A0]+/g, '').replace(',', '.');
  if (!normalized) return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

export function TransactionsClient({
  workspace,
  initialOpenModal = false,
}: {
  workspace: LoadedUserWorkspace;
  initialOpenModal?: boolean;
}) {
  const router = useRouter();
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [modalOpen, setModalOpen] = useState(() => Boolean(initialOpenModal));
  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [accountId, setAccountId] = useState<string>(workspace.accounts[0]?.id ?? 'NEW');
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountCurrency, setNewAccountCurrency] = useState('PLN');
  const [newAccountWrapper, setNewAccountWrapper] = useState<'standard' | 'ike' | 'ikze'>('standard');
  const [executedDate, setExecutedDate] = useState(() => toIsoDate(new Date()));
  const [txType, setTxType] = useState<ManualTxType>('buy');
  const [brokerTicker, setBrokerTicker] = useState('');
  const [marketSuffix, setMarketSuffix] = useState<ManualMarketSuffix>('AUTO');
  const [instrumentName, setInstrumentName] = useState('');
  const [instrumentCategory, setInstrumentCategory] = useState<
    'stock' | 'etf' | 'etn' | 'bond' | 'cfd' | 'cash' | 'other'
  >('stock');
  const [quantity, setQuantity] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [lastEditedNumericField, setLastEditedNumericField] = useState<'price' | 'amount' | null>(
    null
  );
  const [autoFundDeposit, setAutoFundDeposit] = useState(() => {
    const firstId = workspace.accounts[0]?.id;
    if (!firstId) return true;
    const avail = workspace.transactions
      .filter((t) => t.accountId === firstId)
      .reduce((s, t) => s + t.amount, 0);
    return avail <= 0;
  });
  const [autoWithdrawProceeds, setAutoWithdrawProceeds] = useState(false);
  const [comment, setComment] = useState('');

  const accountMap = useMemo(
    () => new Map(workspace.accounts.map((a) => [a.id, a])),
    [workspace.accounts]
  );
  const instMap = useMemo(
    () => new Map(workspace.instruments.map((i) => [i.id, i])),
    [workspace.instruments]
  );
  const instByTickerMap = useMemo(
    () => new Map(workspace.instruments.map((i) => [i.brokerTicker.toUpperCase(), i])),
    [workspace.instruments]
  );
  const accountCashMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const acc of workspace.accounts) map.set(acc.id, 0);
    for (const tx of workspace.transactions) {
      map.set(tx.accountId, (map.get(tx.accountId) ?? 0) + tx.amount);
    }
    return map;
  }, [workspace.accounts, workspace.transactions]);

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

  function shouldDefaultAutoFund(accId: string, type: ManualTxType, rawAmt: number | null): boolean {
    if (type !== 'buy') return false;
    if (accId === 'NEW') return true;
    const avail = accountCashMap.get(accId) ?? 0;
    if (rawAmt === null || rawAmt <= 0) return avail <= 0;
    return avail < Math.abs(rawAmt) - 0.01;
  }

  function openCreateModal() {
    const defaultAccId =
      accountFilter !== 'ALL' ? accountFilter : (workspace.accounts[0]?.id ?? 'NEW');
    setEditingTxId(null);
    setFormError(null);
    setAccountId(defaultAccId);
    setNewAccountName('');
    setNewAccountCurrency('PLN');
    setNewAccountWrapper('standard');
    setExecutedDate(toIsoDate(new Date()));
    setTxType('buy');
    setBrokerTicker('');
    setMarketSuffix('AUTO');
    setInstrumentName('');
    setInstrumentCategory('stock');
    setQuantity('');
    setUnitPrice('');
    setAmount('');
    setLastEditedNumericField(null);
    setAutoFundDeposit(shouldDefaultAutoFund(defaultAccId, 'buy', null));
    setAutoWithdrawProceeds(false);
    setComment('');
    setModalOpen(true);
  }

  function openEditModal(tx: TransactionRecord) {
    const inst = tx.instrumentId ? instMap.get(tx.instrumentId) : null;
    const mappedType: ManualTxType = EDITABLE_TYPES.has(tx.type)
      ? (tx.type as ManualTxType)
      : 'correction';
    setEditingTxId(tx.id);
    setFormError(null);
    setAccountId(tx.accountId);
    setExecutedDate(toIsoDate(tx.executedAt));
    setTxType(mappedType);
    setBrokerTicker(inst?.brokerTicker ?? '');
    setMarketSuffix('AUTO');
    setInstrumentName(inst?.name ?? '');
    setInstrumentCategory(inst?.category ?? 'stock');
    setQuantity(tx.quantity !== null ? String(tx.quantity) : '');
    setUnitPrice(tx.unitPrice !== null ? String(tx.unitPrice) : '');
    setAmount(mappedType === 'correction' ? String(tx.amount) : String(Math.abs(tx.amount)));
    setLastEditedNumericField('amount');
    setAutoFundDeposit(false);
    setAutoWithdrawProceeds(false);
    setComment(tx.comment ?? '');
    setModalOpen(true);
  }

  function handleAccountChange(nextAccId: string) {
    setAccountId(nextAccId);
    if (!editingTxId) {
      setAutoFundDeposit(shouldDefaultAutoFund(nextAccId, txType, parseDecimal(amount)));
    }
  }

  function handleTypeChange(nextType: ManualTxType) {
    setTxType(nextType);
    if (!editingTxId) {
      setAutoFundDeposit(shouldDefaultAutoFund(accountId, nextType, parseDecimal(amount)));
      if (nextType !== 'sell') setAutoWithdrawProceeds(false);
    }
  }

  function handleQtyChange(nextQtyStr: string) {
    setQuantity(nextQtyStr);
    const q = parseDecimal(nextQtyStr);
    const p = parseDecimal(unitPrice);
    const a = parseDecimal(amount);
    if (lastEditedNumericField === 'amount' && q && q > 0 && a !== null) {
      setUnitPrice((Math.abs(a) / q).toFixed(4).replace(/\.?0+$/, ''));
    } else if (q && q > 0 && p !== null && p > 0) {
      const calc = (q * p).toFixed(2);
      setAmount(calc);
      if (!editingTxId) {
        setAutoFundDeposit(shouldDefaultAutoFund(accountId, txType, Number(calc)));
      }
    }
  }

  function handlePriceChange(nextPriceStr: string) {
    setUnitPrice(nextPriceStr);
    setLastEditedNumericField('price');
    const q = parseDecimal(quantity);
    const p = parseDecimal(nextPriceStr);
    if (q && q > 0 && p !== null && p >= 0) {
      const calc = (q * p).toFixed(2);
      setAmount(calc);
      if (!editingTxId) {
        setAutoFundDeposit(shouldDefaultAutoFund(accountId, txType, Number(calc)));
      }
    }
  }

  function handleAmountChange(nextAmountStr: string) {
    setAmount(nextAmountStr);
    setLastEditedNumericField('amount');
    const q = parseDecimal(quantity);
    const a = parseDecimal(nextAmountStr);
    if (q && q > 0 && a !== null) {
      setUnitPrice((Math.abs(a) / q).toFixed(4).replace(/\.?0+$/, ''));
    }
    if (!editingTxId) {
      setAutoFundDeposit(shouldDefaultAutoFund(accountId, txType, a));
    }
  }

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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSuccessMsg(null);

    const parsedAmount = parseDecimal(amount);
    if (parsedAmount === null) {
      setFormError('Podaj prawidłową kwotę (np. 4577,28).');
      return;
    }

    const isCashOnly =
      txType === 'deposit' ||
      txType === 'withdrawal' ||
      txType === 'free_funds_interest' ||
      txType === 'fee';
    const showQty = txType === 'buy' || txType === 'sell';
    const parsedQty = showQty ? parseDecimal(quantity) : null;
    const parsedPrice = showQty ? parseDecimal(unitPrice) : null;

    if (showQty && parsedQty !== null && parsedQty < 0) {
      setFormError('Ilość nie może być ujemna.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = editingTxId ? `/api/transactions/${editingTxId}` : '/api/transactions';
      const method = editingTxId ? 'PATCH' : 'POST';

      const payload = editingTxId
        ? {
            executedAt: executedDate,
            type: txType,
            quantity: parsedQty,
            unitPrice: parsedPrice,
            amount: parsedAmount,
            comment: comment.trim() || null,
          }
        : {
            accountId: accountId === 'NEW' ? undefined : accountId,
            newAccountName: accountId === 'NEW' ? newAccountName : undefined,
            newAccountCurrency: accountId === 'NEW' ? newAccountCurrency : undefined,
            newAccountTaxWrapper: accountId === 'NEW' ? newAccountWrapper : undefined,
            executedAt: executedDate,
            type: txType,
            brokerTicker: !isCashOnly ? brokerTicker.trim() || undefined : undefined,
            marketSuffix: !isCashOnly ? marketSuffix : 'AUTO',
            instrumentName: !isCashOnly ? instrumentName.trim() || undefined : undefined,
            instrumentCategory,
            quantity: parsedQty,
            unitPrice: parsedPrice,
            amount: parsedAmount,
            autoFundDeposit: txType === 'buy' ? autoFundDeposit : false,
            autoWithdrawProceeds: txType === 'sell' ? autoWithdrawProceeds : false,
            comment: comment.trim() || undefined,
          };

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Błąd zapisu operacji');
        return;
      }
      setModalOpen(false);
      setEditingTxId(null);
      setSuccessMsg(
        editingTxId
          ? 'Zaktualizowano operację i przeliczono portfel.'
          : 'Zapisano operację, pobrano notowania i przeliczono portfel.'
      );
      router.refresh();
    } catch {
      setFormError('Błąd sieci podczas zapisywania');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setSuccessMsg('Usunięto operację i przeliczono portfel.');
        router.refresh();
      }
    } finally {
      setDeletingId(null);
    }
  }

  const isCashOnlyType =
    txType === 'deposit' ||
    txType === 'withdrawal' ||
    txType === 'free_funds_interest' ||
    txType === 'fee';
  const showQtyPrice = txType === 'buy' || txType === 'sell';
  const activeCurrency =
    accountId === 'NEW'
      ? newAccountCurrency.toUpperCase() || 'PLN'
      : (accountMap.get(accountId)?.currency ?? 'PLN');
  const activeCash = accountId === 'NEW' ? 0 : (accountCashMap.get(accountId) ?? 0);

  const tickerResolution = resolveManualTicker(brokerTicker, marketSuffix);
  const matchedExistingInst = tickerResolution.ticker
    ? instByTickerMap.get(tickerResolution.ticker)
    : undefined;
  const metaPreview = tickerResolution.ticker
    ? mapXtbTicker(tickerResolution.ticker, instrumentCategory.toUpperCase(), activeCurrency)
    : null;

  const parsedAmountPreview = parseDecimal(amount);
  const signedAmountPreview =
    parsedAmountPreview !== null ? normalizeManualSignedAmount(txType, parsedAmountPreview) : null;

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
            onClick={openCreateModal}
            className="flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" /> Dodaj operację ręcznie
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <span className="flex items-center gap-2">
            <Check className="h-4 w-4" /> {successMsg}
          </span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="rounded p-0.5 text-emerald-400 hover:bg-emerald-500/20"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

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
              const isEditable = EDITABLE_TYPES.has(tx.type);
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
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      {isEditable && (
                        <button
                          type="button"
                          onClick={() => openEditModal(tx)}
                          title="Edytuj operację"
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-emerald-300"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(tx.id)}
                        disabled={deletingId === tx.id}
                        title="Usuń operację"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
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

      {/* Add / Edit Manual Transaction Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 overflow-y-auto">
          <div className="my-auto w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {editingTxId ? 'Edytuj operację' : 'Dodaj pojedynczą operację'}
                </h2>
                <p className="text-[11px] text-slate-400">
                  {editingTxId
                    ? 'Zmień parametry transakcji — portfel i TWR/XIRR zostaną automatycznie przeliczone.'
                    : 'Akcje z innych maklerów (np. mBank, BOSSA), obligacje EDO/COI lub operacje gotówkowe.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
              {/* Account */}
              {editingTxId ? (
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-slate-300">
                  <span>
                    Konto:{' '}
                    <strong className="text-white">
                      {accountMap.get(accountId)?.name ?? 'Konto'}
                    </strong>{' '}
                    ({activeCurrency})
                  </span>
                  {brokerTicker && (
                    <span>
                      Walor: <strong className="text-emerald-300">{brokerTicker}</strong>
                    </span>
                  )}
                </div>
              ) : (
                <>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-slate-300">
                      <span>Konto</span>
                      {accountId !== 'NEW' && (
                        <span className="text-[11px] text-slate-400">
                          Wolna gotówka: {formatCurrency(activeCash, activeCurrency)}
                        </span>
                      )}
                    </label>
                    <select
                      value={accountId}
                      onChange={(e) => handleAccountChange(e.target.value)}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                    >
                      {workspace.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.currency} • gotówka:{' '}
                          {formatNumber(accountCashMap.get(a.id) ?? 0, 2)} {a.currency})
                        </option>
                      ))}
                      <option value="NEW">+ Utwórz nowe konto (np. mBank / IKE / Obligacje)</option>
                    </select>
                  </div>

                  {accountId === 'NEW' && (
                    <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                      <input
                        type="text"
                        required
                        value={newAccountName}
                        onChange={(e) => setNewAccountName(e.target.value)}
                        placeholder="np. mBank eMakler / Obligacje EDO"
                        className="col-span-3 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white placeholder-slate-500"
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
                        <option value="standard">Standardowe (PIT-38)</option>
                        <option value="ike">IKE (zwolnione z podatku)</option>
                        <option value="ikze">IKZE (zwolnione z podatku)</option>
                      </select>
                    </div>
                  )}
                </>
              )}

              {/* Type + Date */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-300">Typ operacji</label>
                  <select
                    value={txType}
                    onChange={(e) => handleTypeChange(e.target.value as ManualTxType)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  >
                    <option value="buy">Kupno waloru</option>
                    <option value="sell">Sprzedaż waloru</option>
                    <option value="deposit">Wpłata gotówki</option>
                    <option value="withdrawal">Wypłata gotówki</option>
                    <option value="dividend">Dywidenda</option>
                    <option value="withholding_tax">Podatek u źródła (WHT)</option>
                    <option value="free_funds_interest">Odsetki od gotówki</option>
                    <option value="fee">Opłata / Prowizja</option>
                    <option value="correction">Korekta salda</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">Data sesji / operacji</label>
                  <input
                    type="date"
                    required
                    value={executedDate}
                    onChange={(e) => setExecutedDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
              </div>

              {/* Instrument block (only for Create mode and non-cash types) */}
              {!editingTxId && !isCashOnlyType && (
                <div className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/40 p-3">
                  <datalist id="manual-instruments-list">
                    {workspace.instruments.map((inst) => (
                      <option
                        key={inst.id}
                        value={inst.brokerTicker}
                        label={`${inst.name} (${inst.currency})`}
                      />
                    ))}
                  </datalist>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="mb-1 block text-slate-300">Ticker / Nazwa z maklera</label>
                      <input
                        type="text"
                        list="manual-instruments-list"
                        value={brokerTicker}
                        onChange={(e) => setBrokerTicker(e.target.value)}
                        placeholder="np. PKNORLEN, PKN.PL"
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white placeholder-slate-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-300">Rynek / Giełda</label>
                      <select
                        value={marketSuffix}
                        onChange={(e) => setMarketSuffix(e.target.value as ManualMarketSuffix)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
                      >
                        <option value="AUTO">Auto (rozpoznaj)</option>
                        <option value=".PL">GPW (.PL)</option>
                        <option value=".US">USA (.US)</option>
                        <option value=".DE">Europa (.DE)</option>
                        <option value=".UK">Londyn (.UK)</option>
                        <option value="MANUAL">Bez giełdy / Obligacje</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-300">Kategoria</label>
                      <select
                        value={instrumentCategory}
                        onChange={(e) =>
                          setInstrumentCategory(e.target.value as typeof instrumentCategory)
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
                      >
                        <option value="stock">Akcje</option>
                        <option value="etf">ETF</option>
                        <option value="etn">ETN / Krypto</option>
                        <option value="bond">Obligacje</option>
                        <option value="cash">Gotówka</option>
                        <option value="other">Inne</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-slate-300">Pełna nazwa (opcjonalnie)</label>
                    <input
                      type="text"
                      value={instrumentName}
                      onChange={(e) => setInstrumentName(e.target.value)}
                      placeholder={
                        tickerResolution.suggestedName
                          ? `Domyślnie: ${tickerResolution.suggestedName}`
                          : 'np. ORLEN / Obligacje 10-letnie'
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white placeholder-slate-500"
                    />
                  </div>

                  {tickerResolution.ticker && (
                    <div className="rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-[11px] text-slate-300">
                      {matchedExistingInst ? (
                        <span>
                          Znaleziono w portfelu:{' '}
                          <strong className="text-emerald-400">
                            {matchedExistingInst.brokerTicker}
                          </strong>{' '}
                          ({matchedExistingInst.name}, {matchedExistingInst.currency})
                        </span>
                      ) : instrumentCategory === 'bond' || marketSuffix === 'MANUAL' ? (
                        <span>
                          <strong className="text-amber-300">{tickerResolution.ticker}</strong> —
                          tryb ręczny (wycena na podstawie ostatniej ceny / zakupu)
                        </span>
                      ) : metaPreview && metaPreview.quoteProvider !== 'manual' ? (
                        <span>
                          Rozpoznano:{' '}
                          <strong className="text-emerald-400">{tickerResolution.ticker}</strong>
                          {tickerResolution.suggestedName
                            ? ` (${tickerResolution.suggestedName})`
                            : ''}{' '}
                          — automatyczne notowania ({metaPreview.providerSymbol ?? metaPreview.quoteProvider})
                        </span>
                      ) : (
                        <span>
                          Symbol: <strong className="text-white">{tickerResolution.ticker}</strong>{' '}
                          — wybierz giełdę (np. GPW .PL lub USA .US), aby pobierać notowania automatycznie
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Quantity / Unit Price / Amount */}
              <div className={cn('grid gap-3', showQtyPrice ? 'grid-cols-3' : 'grid-cols-1')}>
                {showQtyPrice && (
                  <>
                    <div>
                      <label className="mb-1 block text-slate-300">Ilość</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={quantity}
                        onChange={(e) => handleQtyChange(e.target.value)}
                        placeholder="np. 50"
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-300">Cena jedn. (opcj.)</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={unitPrice}
                        onChange={(e) => handlePriceChange(e.target.value)}
                        placeholder="np. 115,08"
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white tabular-nums"
                      />
                    </div>
                  </>
                )}
                <div>
                  <label className="mb-1 block text-slate-300">
                    Kwota całkowita (z prowizją)* ({activeCurrency})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={amount}
                    onChange={(e) => handleAmountChange(e.target.value)}
                    placeholder="np. 4 577,28"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white tabular-nums"
                  />
                </div>
              </div>

              {signedAmountPreview !== null && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/70 px-3 py-2 text-[11px]">
                  <span className="text-slate-400">
                    Wpływ na gotówkę konta:{' '}
                    <strong
                      className={cn(
                        'tabular-nums',
                        signedAmountPreview >= 0 ? 'text-emerald-400' : 'text-rose-300'
                      )}
                    >
                      {signedAmountPreview > 0 ? '+' : ''}
                      {formatCurrency(signedAmountPreview, activeCurrency)}
                    </strong>
                  </span>
                  {txType !== 'correction' && (
                    <span className="text-slate-500">
                      Znak (+/−) ustawiany automatycznie wg typu
                    </span>
                  )}
                </div>
              )}

              {/* Companion cash flows in Create mode */}
              {!editingTxId && txType === 'buy' && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                  <input
                    type="checkbox"
                    checked={autoFundDeposit}
                    onChange={(e) => setAutoFundDeposit(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-emerald-500"
                  />
                  <div>
                    <div className="font-medium text-emerald-300">
                      Dodaj automatyczną wpłatę gotówki na konto (
                      {parsedAmountPreview !== null
                        ? `+${formatCurrency(Math.abs(parsedAmountPreview), activeCurrency)}`
                        : `+kwota`}
                      )
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Zapobiega ujemnemu saldu gotówki i poprawnie liczy kapitał wpłacony oraz TWR / XIRR (zalecane przy dopisywaniu transakcji z innego maklera).
                    </div>
                  </div>
                </label>
              )}

              {!editingTxId && txType === 'sell' && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <input
                    type="checkbox"
                    checked={autoWithdrawProceeds}
                    onChange={(e) => setAutoWithdrawProceeds(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-emerald-500"
                  />
                  <div>
                    <div className="font-medium text-slate-200">
                      Wypłać środki ze sprzedaży z konta (
                      {parsedAmountPreview !== null
                        ? formatCurrency(-Math.abs(parsedAmountPreview), activeCurrency)
                        : '-kwota'}
                      )
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Zaznacz, jeśli po sprzedaży wypłaciłeś tę kwotę poza portfel (np. na konto bankowe).
                    </div>
                  </div>
                </label>
              )}

              <div>
                <label className="mb-1 block text-slate-300">Komentarz (opcjonalnie)</label>
                <input
                  type="text"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="np. mBank zlecenie 101580479"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white placeholder-slate-500"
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
                  {submitting
                    ? 'Zapisywanie i pobieranie notowań…'
                    : editingTxId
                      ? 'Zapisz zmiany'
                      : 'Zapisz operację'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
