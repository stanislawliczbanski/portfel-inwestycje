import { toIsoDate } from '@/lib/utils';
import { computeDividendsReport } from './dividends';
import { computeFifoPortfolio } from './fifo';
import { calculateXirrPct, extractExternalCashFlows } from './returns';
import { buildDailySnapshots } from './snapshots';
import { computePolishPit38 } from './tax-pl';
import type {
  AccountRecord,
  BenchmarkPoint,
  DailyPricePoint,
  FxRatePoint,
  InstrumentRecord,
  PortfolioSnapshotPoint,
  TransactionRecord,
} from './types';

export interface ImportBatchRow {
  id: string;
  fileName: string;
  storagePath: string | null;
  status: 'committed' | 'rolled_back';
  accountsCount: number;
  rowsInserted: number;
  rowsSkipped: number;
  reconciliation: unknown;
  createdAt: string;
}

export interface AllocationTargetRow {
  id: string;
  targetType: 'category' | 'instrument' | 'currency' | 'account';
  targetKey: string;
  targetPct: number;
}

export interface LoadedUserWorkspace {
  configured: boolean;
  userEmail: string | null;
  accounts: AccountRecord[];
  instruments: InstrumentRecord[];
  transactions: TransactionRecord[];
  dailyPrices: DailyPricePoint[];
  fxRates: FxRatePoint[];
  benchmarks: BenchmarkPoint[];
  snapshots: (PortfolioSnapshotPoint & { scopeKey: string })[];
  importBatches: ImportBatchRow[];
  allocationTargets: AllocationTargetRow[];
}

export function buildDashboardView(ws: LoadedUserWorkspace, scopeKey = 'ALL') {
  const accountFilterId = scopeKey === 'ALL' ? null : scopeKey;
  const today = toIsoDate(new Date());

  const fifo = computeFifoPortfolio({
    accounts: ws.accounts,
    instruments: ws.instruments,
    transactions: ws.transactions,
    dailyPrices: ws.dailyPrices,
    fxRates: ws.fxRates,
    asOfDate: today,
    accountFilterId,
  });

  const externalFlows = extractExternalCashFlows({
    accounts: ws.accounts,
    transactions: ws.transactions,
    fxRates: ws.fxRates,
    accountFilterId,
  });

  const netDepositsPln = externalFlows.reduce((s, f) => s + f.amountPln, 0);
  const xirrPct = calculateXirrPct(externalFlows, fifo.totalValuePln, today);

  const divReport = computeDividendsReport({
    accounts: ws.accounts,
    instruments: ws.instruments,
    transactions: ws.transactions,
    fxRates: ws.fxRates,
    openPositions: fifo.openPositions,
    accountFilterId,
  });

  let scopeSnapshots = ws.snapshots.filter((s) => s.scopeKey === scopeKey);
  if (scopeSnapshots.length === 0 && ws.transactions.length > 0) {
    scopeSnapshots = buildDailySnapshots({
      accounts: ws.accounts,
      instruments: ws.instruments,
      transactions: ws.transactions,
      dailyPrices: ws.dailyPrices,
      fxRates: ws.fxRates,
      accountFilterId,
      asOfDate: today,
    }).map((s) => ({ ...s, scopeKey }));
  }

  const latestSnap = scopeSnapshots[scopeSnapshots.length - 1];
  const twrPct = latestSnap ? latestSnap.twrIndex - 100 : 0;
  const totalProfitPln = fifo.totalValuePln - netDepositsPln;
  const totalProfitPct = netDepositsPln > 0 ? (totalProfitPln / netDepositsPln) * 100 : 0;

  const pit38 = computePolishPit38({
    accounts: ws.accounts,
    instruments: ws.instruments,
    transactions: ws.transactions,
    fxRates: ws.fxRates,
  });

  return {
    fifo,
    netDepositsPln,
    totalProfitPln,
    totalProfitPct,
    twrPct,
    xirrPct,
    divReport,
    scopeSnapshots,
    pit38,
  };
}
