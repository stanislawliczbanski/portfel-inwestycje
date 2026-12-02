'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  FileArchive,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type { LoadedUserWorkspace } from '@/lib/engine/dashboard';
import type { WorkbookReconciliation } from '@/lib/parsers/xtb';
import { cn, formatDateTimePl, formatNumber } from '@/lib/utils';

interface PreviewWorkbook {
  fileName: string;
  externalAccountId: string;
  accountName: string;
  currency: string;
  taxWrapper: string;
  isNewAccount: boolean;
  totalRows: number;
  newCount: number;
  duplicateCount: number;
  spinoffs?: number;
  newInstruments: {
    brokerTicker: string;
    name: string;
    category: string;
    currency: string;
    providerSymbol: string | null;
  }[];
  openPositionsCount: number;
  reconciliation: WorkbookReconciliation;
}

interface PreviewResponse {
  fileName: string;
  fileSha256: string;
  workbooks: PreviewWorkbook[];
}

export function ImportClient({ workspace }: { workspace: LoadedUserWorkspace }) {
  const router = useRouter();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [commitLoading, setCommitLoading] = useState(false);
  const [syncMarketAfter, setSyncMarketAfter] = useState(true);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState<string | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  async function runPreview(file: File) {
    setSelectedFile(file);
    setError(null);
    setCommitMsg(null);
    setPreview(null);
    setPreviewLoading(true);

    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/import/preview', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Błąd analizy pliku');
      } else {
        setPreview(data as PreviewResponse);
      }
    } catch {
      setError('Błąd połączenia podczas analizy pliku');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleCommit() {
    if (!selectedFile) return;
    setCommitLoading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('syncMarket', syncMarketAfter ? 'true' : 'false');
      const res = await fetch('/api/import/commit', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Błąd zapisu importu');
      } else {
        const extra = data.syncSummary
          ? ` Pobrano ${data.syncSummary.pricesUpserted} notowań i ${data.syncSummary.fxUpserted} kursów NBP.`
          : '';
        setCommitMsg(
          `Zaimportowano ${data.rowsInserted} nowych operacji (${data.rowsSkipped} duplikatów pominięto).${extra}`
        );
        setPreview(null);
        setSelectedFile(null);
        router.refresh();
      }
    } catch {
      setError('Błąd sieci podczas zapisu importu');
    } finally {
      setCommitLoading(false);
    }
  }

  async function handleRollback(batchId: string) {
    setRollingBackId(batchId);
    setError(null);
    try {
      const res = await fetch(`/api/import/${batchId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Nie udało się cofnąć importu');
      } else {
        router.refresh();
      }
    } finally {
      setRollingBackId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Import historii z XTB</h1>
        <p className="text-xs text-slate-400">
          Wrzuć pełny plik <code>.zip</code> z xStation (zawierający PLN, USD i IKE) albo pojedynczy{' '}
          <code>.xlsx</code> / <code>.csv</code>. Duplikaty są automatycznie pomijane po ID operacji.
        </p>
      </div>

      {/* Drop Zone */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void runPreview(file);
        }}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition',
          dragActive
            ? 'border-emerald-400 bg-emerald-500/10'
            : 'border-slate-700 bg-slate-900/60 hover:border-slate-600 hover:bg-slate-900'
        )}
      >
        <input
          type="file"
          accept=".zip,.xlsx,.csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void runPreview(file);
          }}
        />
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
          <Upload className="h-6 w-6" />
        </div>
        <div className="text-sm font-medium text-white">
          {previewLoading
            ? 'Analizuję plik i weryfikuję bilans z XTB…'
            : 'Przeciągnij tutaj eksport z XTB lub kliknij, aby wybrać plik'}
        </div>
        <div className="mt-1 text-xs text-slate-400">
          Obsługiwane formaty: <code>.zip</code> (zalecane), <code>.xlsx</code>, <code>.csv</code>
        </div>
      </label>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {error}
        </div>
      )}

      {commitMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{commitMsg}</span>
        </div>
      )}

      {/* Dry-run Preview */}
      {preview && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <FileArchive className="h-5 w-5 text-emerald-400" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Podgląd importu: {preview.fileName}
                </h2>
                <p className="text-[11px] text-slate-400">
                  Wykryto {preview.workbooks.length} konta / arkusze do przetworzenia
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={syncMarketAfter}
                  onChange={(e) => setSyncMarketAfter(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-emerald-500"
                />
                Odśwież notowania i kursy NBP po zapisie
              </label>

              <button
                type="button"
                onClick={handleCommit}
                disabled={commitLoading}
                className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {commitLoading ? 'Zapisywanie i synchronizacja…' : 'Zatwierdź import'}
              </button>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {preview.workbooks.map((wb) => (
              <div
                key={`${wb.externalAccountId}-${wb.fileName}`}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{wb.accountName}</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                    {wb.currency} • {wb.taxWrapper.toUpperCase()}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  ID: {wb.externalAccountId} • {wb.isNewAccount ? 'Nowe konto' : 'Istniejące'}
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-900 p-2.5">
                  <div>
                    <div className="text-[10px] text-slate-400">Nowe operacje</div>
                    <div className="text-sm font-bold text-emerald-400 tabular-nums">
                      {wb.newCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Duplikaty (pominięte)</div>
                    <div className="text-sm font-bold text-slate-300 tabular-nums">
                      {wb.duplicateCount}
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-1 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    {wb.reconciliation.isBalanced ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        <span className="text-emerald-300">
                          100% zgodności z XTB ({wb.reconciliation.openPositionsChecked} walorów)
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                        <span className="text-amber-300">
                          Niezgodności: {wb.reconciliation.qtyMismatches.length} pozycji,{' '}
                          {wb.reconciliation.unmatchedRows.length} nierozpoznanych
                        </span>
                      </>
                    )}
                  </div>
                  <div className="text-slate-400">
                    Gotówka obliczona: {formatNumber(wb.reconciliation.computedCashBalance, 2)}{' '}
                    {wb.currency}
                    {wb.reconciliation.spinoffsSynthesized > 0 &&
                      ` • Wykryte spin-offy: ${wb.reconciliation.spinoffsSynthesized}`}
                  </div>
                  {wb.newInstruments.length > 0 && (
                    <div className="pt-1 text-slate-400">
                      Nowe tickery:{' '}
                      <span className="text-slate-200">
                        {wb.newInstruments.map((i) => i.brokerTicker).join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Import History */}
      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="mb-3 text-sm font-semibold text-white">Historia importów</h2>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
            <tr>
              <th className="py-2 pr-3">Data</th>
              <th className="px-3 py-2">Plik</th>
              <th className="px-3 py-2 text-right">Konta</th>
              <th className="px-3 py-2 text-right">Dodane</th>
              <th className="px-3 py-2 text-right">Pominięte</th>
              <th className="px-3 py-2">Status</th>
              <th className="py-2 pl-3 text-right">Akcja</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {workspace.importBatches.map((b) => (
              <tr key={b.id}>
                <td className="whitespace-nowrap py-2.5 pr-3 text-slate-300">
                  {formatDateTimePl(b.createdAt)}
                </td>
                <td className="px-3 py-2.5 font-medium text-white">{b.fileName}</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                  {b.accountsCount}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-emerald-400">
                  {b.rowsInserted}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">
                  {b.rowsSkipped}
                </td>
                <td className="px-3 py-2.5">
                  <span
                    className={cn(
                      'rounded px-2 py-0.5 text-[10px] font-medium',
                      b.status === 'committed'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    )}
                  >
                    {b.status === 'committed' ? 'Zapisany' : 'Cofnięty'}
                  </span>
                </td>
                <td className="py-2.5 pl-3 text-right">
                  {b.status === 'committed' && (
                    <button
                      type="button"
                      onClick={() => handleRollback(b.id)}
                      disabled={rollingBackId === b.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {rollingBackId === b.id ? 'Cofanie…' : 'Cofnij import'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {workspace.importBatches.length === 0 && (
              <tr>
                <td colSpan={7} className="py-6 text-center text-slate-500">
                  Brak wcześniejszych importów.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
