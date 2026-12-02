import { toIsoDate } from '@/lib/utils';
import { computeDividendsReport } from './dividends';
import { buildFxIndex, computeFifoPortfolio, findFxOnOrBefore } from './fifo';
import { calculateTwrSeries, calculateXirrPct, extractExternalCashFlows } from './returns';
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

export interface NativeAccountMetrics {
  currency: string;
  currentFxToPln: number;
  weightedDepositFxToPln: number | null;
  totalValue: number;
  investedValue: number;
  cash: number;
  netDeposits: number;
  totalProfit: number;
  totalProfitPct: number;
  unrealizedPnl: number;
  realizedPnl: number;
  dividendsGross: number;
  wht: number;
  dividendsNet: number;
  interestNet: number;
  passiveIncomeNet: number;
  twrPct: number;
  xirrPct: number | null;
  snapshots: {
    snapshotDate: string;
    totalValue: number;
    netDeposits: number;
    twrIndex: number;
  }[];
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

  const selectedAccount = accountFilterId
    ? (ws.accounts.find((a) => a.id === accountFilterId) ?? null)
    : null;

  let nativeMetrics: NativeAccountMetrics | null = null;
  if (selectedAccount && selectedAccount.currency !== 'PLN') {
    const fxIndex = buildFxIndex(ws.fxRates);
    const currentFxToPln = findFxOnOrBefore(fxIndex, selectedAccount.currency, today).rateToPln;

    const nativeFlows = ws.transactions
      .filter(
        (tx) =>
          tx.accountId === selectedAccount.id &&
          (tx.type === 'deposit' ||
            tx.type === 'withdrawal' ||
            tx.type === 'ike_deposit' ||
            tx.type === 'transfer')
      )
      .map((tx) => ({ date: toIsoDate(tx.executedAt), amount: tx.amount }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const netDeposits = nativeFlows.reduce((s, f) => s + f.amount, 0);
    const weightedDepositFxToPln = netDeposits > 0 ? netDepositsPln / netDeposits : null;
    const cash = fifo.cashByAccount.get(selectedAccount.id) ?? 0;
    const investedValue = fifo.openPositions.reduce((s, p) => s + p.marketValueAccount, 0);
    const totalValue = investedValue + cash;
    const totalProfit = totalValue - netDeposits;
    const totalProfitPct = netDeposits > 0 ? (totalProfit / netDeposits) * 100 : 0;
    const unrealizedPnl = fifo.openPositions.reduce((s, p) => s + p.unrealizedPnlAccount, 0);
    const realizedPnl = fifo.realizedPnlByAccount.get(selectedAccount.id) ?? 0;

    let dividendsGross = 0;
    let wht = 0;
    let interestNet = 0;
    for (const ev of divReport.events) {
      if (ev.kind === 'dividend') dividendsGross += ev.amountAccount;
      else if (ev.kind === 'withholding_tax') wht += -ev.amountAccount;
      else interestNet += ev.amountAccount;
    }
    const dividendsNet = dividendsGross - wht;
    const passiveIncomeNet = dividendsNet + interestNet;

    const nativeXirrPct = calculateXirrPct(
      nativeFlows.map((f) => ({ date: f.date, amountPln: f.amount })),
      totalValue,
      today
    );

    const nativeFlowByDate = new Map<string, number>();
    for (const f of nativeFlows) {
      nativeFlowByDate.set(f.date, (nativeFlowByDate.get(f.date) ?? 0) + f.amount);
    }

    const rawNativeDaily = scopeSnapshots.map((s) => {
      const fx = findFxOnOrBefore(fxIndex, selectedAccount.currency, s.snapshotDate).rateToPln;
      return {
        snapshotDate: s.snapshotDate,
        totalValue: fx > 0 ? s.totalValuePln / fx : s.totalValuePln,
        externalFlow: nativeFlowByDate.get(s.snapshotDate) ?? 0,
      };
    });

    const nativeTwrSeries = calculateTwrSeries(
      rawNativeDaily.map((d) => ({
        date: d.snapshotDate,
        totalValuePln: d.totalValue,
        externalFlowPln: d.externalFlow,
      }))
    );

    let runningNetDeposits = 0;
    const nativeSnapshots = rawNativeDaily.map((d, idx) => {
      runningNetDeposits += d.externalFlow;
      return {
        snapshotDate: d.snapshotDate,
        totalValue: d.totalValue,
        netDeposits: runningNetDeposits,
        twrIndex: nativeTwrSeries[idx]?.twrIndex ?? 100,
      };
    });

    const nativeTwrPct =
      nativeSnapshots.length > 0 ? nativeSnapshots[nativeSnapshots.length - 1].twrIndex - 100 : 0;

    nativeMetrics = {
      currency: selectedAccount.currency,
      currentFxToPln,
      weightedDepositFxToPln,
      totalValue,
      investedValue,
      cash,
      netDeposits,
      totalProfit,
      totalProfitPct,
      unrealizedPnl,
      realizedPnl,
      dividendsGross,
      wht,
      dividendsNet,
      interestNet,
      passiveIncomeNet,
      twrPct: nativeTwrPct,
      xirrPct: nativeXirrPct,
      snapshots: nativeSnapshots,
    };
  }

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
    selectedAccount,
    nativeMetrics,
  };
}
