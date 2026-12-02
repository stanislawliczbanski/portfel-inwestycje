import { toIsoDate } from '@/lib/utils';
import {
  buildFxIndex,
  buildPriceIndex,
  findFxOnOrBefore,
  findPriceOnOrBefore,
  sortTransactionsChronologically,
} from './fifo';
import { calculateTwrSeries } from './returns';
import type {
  AccountRecord,
  DailyPricePoint,
  FifoLot,
  FxRatePoint,
  InstrumentRecord,
  PortfolioSnapshotPoint,
  TransactionRecord,
} from './types';

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Generates daily valuation snapshots (with TWR index) for a scope ('ALL' or accountId)
 * from earliest transaction date up to `asOfDate`.
 */
export function buildDailySnapshots(params: {
  accounts: AccountRecord[];
  instruments: InstrumentRecord[];
  transactions: TransactionRecord[];
  dailyPrices: DailyPricePoint[];
  fxRates: FxRatePoint[];
  accountFilterId?: string | null;
  asOfDate?: string;
}): PortfolioSnapshotPoint[] {
  const asOfDate = params.asOfDate ?? toIsoDate(new Date());
  const accountMap = new Map(params.accounts.map((a) => [a.id, a]));
  const ownExtIds = new Set(params.accounts.map((a) => a.externalAccountId));
  const instrumentMap = new Map(params.instruments.map((i) => [i.id, i]));
  const fxIndex = buildFxIndex(params.fxRates);
  const priceIndex = buildPriceIndex(params.dailyPrices);
  const isConsolidated = !params.accountFilterId;

  const txs = sortTransactionsChronologically(
    params.accountFilterId
      ? params.transactions.filter((t) => t.accountId === params.accountFilterId)
      : params.transactions
  ).filter((t) => toIsoDate(t.executedAt) <= asOfDate);

  if (txs.length === 0) return [];

  const startDate = toIsoDate(txs[0].executedAt);
  const txsByDate = new Map<string, TransactionRecord[]>();
  for (const tx of txs) {
    const d = toIsoDate(tx.executedAt);
    const list = txsByDate.get(d) ?? [];
    list.push(tx);
    txsByDate.set(d, list);
  }

  const cashByAccount = new Map<string, number>();
  for (const acc of params.accounts) {
    if (!params.accountFilterId || acc.id === params.accountFilterId) {
      cashByAccount.set(acc.id, 0);
    }
  }

  const lotsMap = new Map<string, FifoLot[]>();
  const lastTradePrice = new Map<string, number>();
  let netDepositsPln = 0;
  let realizedPnlPln = 0;
  let dividendsPln = 0;

  const rawDaily: {
    date: string;
    totalValuePln: number;
    investedValuePln: number;
    cashPln: number;
    netDepositsPln: number;
    realizedPnlPln: number;
    unrealizedPnlPln: number;
    dividendsPln: number;
    externalFlowPln: number;
  }[] = [];

  for (let cur = startDate; cur <= asOfDate; cur = addDaysIso(cur, 1)) {
    const dayTxs = txsByDate.get(cur) ?? [];
    let dayExternalFlowPln = 0;

    for (const tx of dayTxs) {
      const acc = accountMap.get(tx.accountId);
      if (!acc) continue;
      cashByAccount.set(acc.id, (cashByAccount.get(acc.id) ?? 0) + tx.amount);

      const accFx = findFxOnOrBefore(fxIndex, acc.currency, cur).rateToPln;
      const inst = tx.instrumentId ? instrumentMap.get(tx.instrumentId) : undefined;

      if (tx.type === 'deposit' || tx.type === 'withdrawal') {
        const flow = tx.amount * accFx;
        dayExternalFlowPln += flow;
        netDepositsPln += flow;
      } else if (tx.type === 'ike_deposit' || tx.type === 'transfer') {
        const isInternal =
          isConsolidated &&
          (tx.type === 'ike_deposit' ||
            (tx.counterpartyAccountExt !== null && ownExtIds.has(tx.counterpartyAccountExt)));
        if (!isInternal) {
          const flow = tx.amount * accFx;
          dayExternalFlowPln += flow;
          netDepositsPln += flow;
        }
      } else if ((tx.type === 'buy' || tx.type === 'spinoff') && inst && (tx.quantity ?? 0) > 0) {
        const qty = tx.quantity ?? 0;
        const unitCostAccount = qty > 0 ? Math.abs(tx.amount) / qty : 0;
        const unitCostInst =
          tx.type === 'spinoff'
            ? 0
            : tx.unitPrice && tx.unitPrice > 0
              ? tx.unitPrice
              : unitCostAccount;
        const unitCostPln = unitCostAccount * accFx;
        if (unitCostInst > 0) lastTradePrice.set(inst.id, unitCostInst);

        const key = `${acc.id}::${inst.id}`;
        const list = lotsMap.get(key) ?? [];
        list.push({
          buyTransactionId: tx.id,
          executedAt: tx.executedAt,
          remainingQty: qty,
          originalQty: qty,
          unitCostInst,
          unitCostAccount,
          unitCostPln,
          impliedFxAccountPerInst: 1,
          accountToPlnAtBuy: accFx,
        });
        lotsMap.set(key, list);
      } else if (tx.type === 'sell' && inst && (tx.quantity ?? 0) > 0) {
        const sellQty = tx.quantity ?? 0;
        if (tx.unitPrice && tx.unitPrice > 0) lastTradePrice.set(inst.id, tx.unitPrice);
        const key = `${acc.id}::${inst.id}`;
        const lots = lotsMap.get(key) ?? [];
        const totalProceedsPln = Math.max(0, tx.amount) * accFx;

        let remaining = sellQty;
        for (const lot of lots) {
          if (remaining <= 1e-9) break;
          if (lot.remainingQty <= 1e-9) continue;
          const matched = Math.min(remaining, lot.remainingQty);
          lot.remainingQty -= matched;
          remaining -= matched;
          const fraction = sellQty > 0 ? matched / sellQty : 0;
          realizedPnlPln += totalProceedsPln * fraction - matched * lot.unitCostPln;
        }
      } else if (
        tx.type === 'dividend' ||
        tx.type === 'dividend_foreign_pl' ||
        tx.type === 'withholding_tax' ||
        tx.type === 'free_funds_interest' ||
        tx.type === 'free_funds_interest_tax'
      ) {
        dividendsPln += tx.amount * accFx;
      } else if (tx.type === 'cfd_close' || tx.type === 'cfd_swap') {
        realizedPnlPln += tx.amount * accFx;
      }
    }

    let cashPln = 0;
    for (const [accId, cash] of cashByAccount.entries()) {
      const acc = accountMap.get(accId);
      if (!acc) continue;
      cashPln += cash * findFxOnOrBefore(fxIndex, acc.currency, cur).rateToPln;
    }

    let investedValuePln = 0;
    let totalCostRemainingPln = 0;
    for (const [key, lots] of lotsMap.entries()) {
      let qtySum = 0;
      let costSum = 0;
      for (const l of lots) {
        if (l.remainingQty > 1e-7) {
          qtySum += l.remainingQty;
          costSum += l.remainingQty * l.unitCostPln;
        }
      }
      if (qtySum <= 1e-7) continue;

      const [, instId] = key.split('::');
      const inst = instrumentMap.get(instId);
      if (!inst) continue;

      const quoted = findPriceOnOrBefore(priceIndex, inst.id, cur);
      const priceInst =
        quoted.closePrice ?? lastTradePrice.get(inst.id) ?? inst.lastKnownPrice ?? 0;
      const fxInst = findFxOnOrBefore(fxIndex, inst.currency, cur).rateToPln;
      investedValuePln += qtySum * priceInst * fxInst;
      totalCostRemainingPln += costSum;
    }

    const totalValuePln = investedValuePln + cashPln;
    rawDaily.push({
      date: cur,
      totalValuePln,
      investedValuePln,
      cashPln,
      netDepositsPln,
      realizedPnlPln,
      unrealizedPnlPln: investedValuePln - totalCostRemainingPln,
      dividendsPln,
      externalFlowPln: dayExternalFlowPln,
    });
  }

  const twrSeries = calculateTwrSeries(
    rawDaily.map((d) => ({
      date: d.date,
      totalValuePln: d.totalValuePln,
      externalFlowPln: d.externalFlowPln,
    }))
  );

  return rawDaily.map((d, idx) => ({
    snapshotDate: d.date,
    totalValuePln: d.totalValuePln,
    investedValuePln: d.investedValuePln,
    cashPln: d.cashPln,
    netDepositsPln: d.netDepositsPln,
    realizedPnlPln: d.realizedPnlPln,
    unrealizedPnlPln: d.unrealizedPnlPln,
    dividendsPln: d.dividendsPln,
    twrIndex: twrSeries[idx]?.twrIndex ?? 100,
  }));
}
