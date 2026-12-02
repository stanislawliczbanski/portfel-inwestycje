import { toIsoDate } from '@/lib/utils';
import type {
  AccountRecord,
  ClosedTradeSummary,
  DailyPricePoint,
  FifoLot,
  FxRatePoint,
  InstrumentRecord,
  OpenPositionSummary,
  TransactionRecord,
} from './types';

export interface FxLookupResult {
  rateDate: string | null;
  rateToPln: number;
}

export function buildFxIndex(fxRates: FxRatePoint[]): Map<string, FxRatePoint[]> {
  const map = new Map<string, FxRatePoint[]>();
  for (const r of fxRates) {
    const code = r.currency.toUpperCase();
    const list = map.get(code) ?? [];
    list.push(r);
    map.set(code, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.rateDate.localeCompare(b.rateDate));
  }
  return map;
}

export function buildPriceIndex(prices: DailyPricePoint[]): Map<string, DailyPricePoint[]> {
  const map = new Map<string, DailyPricePoint[]>();
  for (const p of prices) {
    const list = map.get(p.instrumentId) ?? [];
    list.push(p);
    map.set(p.instrumentId, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.priceDate.localeCompare(b.priceDate));
  }
  return map;
}

export function findFxOnOrBefore(
  fxIndex: Map<string, FxRatePoint[]>,
  currency: string,
  isoDate: string
): FxLookupResult {
  const code = currency.toUpperCase();
  if (code === 'PLN') return { rateDate: isoDate, rateToPln: 1 };
  const list = fxIndex.get(code);
  if (!list || list.length === 0) return { rateDate: null, rateToPln: 1 };

  let lo = 0;
  let hi = list.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].rateDate <= isoDate) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best >= 0) {
    return { rateDate: list[best].rateDate, rateToPln: list[best].rateToPln };
  }
  return { rateDate: list[0].rateDate, rateToPln: list[0].rateToPln };
}

export function findFxStrictlyBefore(
  fxIndex: Map<string, FxRatePoint[]>,
  currency: string,
  isoDate: string
): FxLookupResult {
  const code = currency.toUpperCase();
  if (code === 'PLN') return { rateDate: isoDate, rateToPln: 1 };
  const list = fxIndex.get(code);
  if (!list || list.length === 0) return { rateDate: null, rateToPln: 1 };

  let lo = 0;
  let hi = list.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].rateDate < isoDate) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best >= 0) {
    return { rateDate: list[best].rateDate, rateToPln: list[best].rateToPln };
  }
  return { rateDate: list[0].rateDate, rateToPln: list[0].rateToPln };
}

export function findPriceOnOrBefore(
  priceIndex: Map<string, DailyPricePoint[]>,
  instrumentId: string,
  isoDate: string
): { priceDate: string | null; closePrice: number | null } {
  const list = priceIndex.get(instrumentId);
  if (!list || list.length === 0) return { priceDate: null, closePrice: null };

  let lo = 0;
  let hi = list.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].priceDate <= isoDate) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best >= 0) {
    return { priceDate: list[best].priceDate, closePrice: list[best].closePrice };
  }
  return { priceDate: null, closePrice: null };
}

const TX_SORT_PRIORITY: Record<string, number> = {
  deposit: 1,
  ike_deposit: 2,
  transfer: 3,
  buy: 4,
  spinoff: 5,
  sell: 6,
  dividend: 7,
  dividend_foreign_pl: 8,
  withholding_tax: 9,
  free_funds_interest: 10,
  free_funds_interest_tax: 11,
  cfd_close: 12,
  cfd_swap: 13,
  fee: 14,
  correction: 15,
  withdrawal: 16,
};

export function sortTransactionsChronologically(transactions: TransactionRecord[]): TransactionRecord[] {
  return [...transactions].sort((a, b) => {
    const ta = new Date(a.executedAt).getTime();
    const tb = new Date(b.executedAt).getTime();
    if (ta !== tb) return ta - tb;
    const pa = TX_SORT_PRIORITY[a.type] ?? 50;
    const pb = TX_SORT_PRIORITY[b.type] ?? 50;
    if (pa !== pb) return pa - pb;
    return a.externalId.localeCompare(b.externalId);
  });
}

export interface FifoComputationResult {
  openPositions: OpenPositionSummary[];
  closedTrades: ClosedTradeSummary[];
  cashByAccount: Map<string, number>;
  realizedPnlByAccount: Map<string, number>;
  cashTotalPln: number;
  realizedPnlTotalPln: number;
  unrealizedPnlTotalPln: number;
  investedValuePln: number;
  totalValuePln: number;
}

export function computeFifoPortfolio(params: {
  accounts: AccountRecord[];
  instruments: InstrumentRecord[];
  transactions: TransactionRecord[];
  dailyPrices: DailyPricePoint[];
  fxRates: FxRatePoint[];
  asOfDate?: string;
  accountFilterId?: string | null;
}): FifoComputationResult {
  const asOfDate = params.asOfDate ?? toIsoDate(new Date());
  const accountMap = new Map(params.accounts.map((a) => [a.id, a]));
  const instrumentMap = new Map(params.instruments.map((i) => [i.id, i]));
  const fxIndex = buildFxIndex(params.fxRates);
  const priceIndex = buildPriceIndex(params.dailyPrices);

  const filteredTxs = params.accountFilterId
    ? params.transactions.filter((t) => t.accountId === params.accountFilterId)
    : params.transactions;
  const sortedTxs = sortTransactionsChronologically(filteredTxs);

  const lotsMap = new Map<string, FifoLot[]>();
  const cashByAccount = new Map<string, number>();
  const realizedPnlByAccount = new Map<string, number>();
  const dividendsByAccInstPln = new Map<string, number>();
  const closedTrades: ClosedTradeSummary[] = [];
  let realizedPnlTotalPln = 0;

  for (const acc of params.accounts) {
    if (!params.accountFilterId || acc.id === params.accountFilterId) {
      cashByAccount.set(acc.id, 0);
      realizedPnlByAccount.set(acc.id, 0);
    }
  }

  for (const tx of sortedTxs) {
    const acc = accountMap.get(tx.accountId);
    if (!acc) continue;
    const txDate = toIsoDate(tx.executedAt);
    if (txDate > asOfDate) continue;

    cashByAccount.set(acc.id, (cashByAccount.get(acc.id) ?? 0) + tx.amount);

    const accFxAtTx = findFxOnOrBefore(fxIndex, acc.currency, txDate).rateToPln;
    const inst = tx.instrumentId ? instrumentMap.get(tx.instrumentId) : undefined;

    if ((tx.type === 'buy' || tx.type === 'spinoff') && inst && (tx.quantity ?? 0) > 0) {
      const qty = tx.quantity ?? 0;
      const unitCostAccount = qty > 0 ? Math.abs(tx.amount) / qty : 0;
      const unitCostInst =
        tx.type === 'spinoff'
          ? 0
          : tx.unitPrice && tx.unitPrice > 0
            ? tx.unitPrice
            : unitCostAccount;
      const impliedFxAccountPerInst =
        acc.currency === inst.currency || unitCostInst <= 0 ? 1 : unitCostAccount / unitCostInst;
      const unitCostPln = unitCostAccount * accFxAtTx;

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
        impliedFxAccountPerInst,
        accountToPlnAtBuy: accFxAtTx,
      });
      lotsMap.set(key, list);
      continue;
    }

    if (tx.type === 'sell' && inst && (tx.quantity ?? 0) > 0) {
      const sellQty = tx.quantity ?? 0;
      const key = `${acc.id}::${inst.id}`;
      const lots = lotsMap.get(key) ?? [];
      const totalProceedsAccount = Math.max(0, tx.amount);
      const totalProceedsPln = totalProceedsAccount * accFxAtTx;

      let remainingToSell = sellQty;
      for (const lot of lots) {
        if (remainingToSell <= 1e-9) break;
        if (lot.remainingQty <= 1e-9) continue;

        const matchedQty = Math.min(remainingToSell, lot.remainingQty);
        lot.remainingQty -= matchedQty;
        remainingToSell -= matchedQty;

        const fraction = sellQty > 0 ? matchedQty / sellQty : 0;
        const proceedsAccount = totalProceedsAccount * fraction;
        const costAccount = matchedQty * lot.unitCostAccount;
        const pnlAccount = proceedsAccount - costAccount;
        const proceedsPln = totalProceedsPln * fraction;
        const costPln = matchedQty * lot.unitCostPln;
        const pnlPln = proceedsPln - costPln;
        realizedPnlTotalPln += pnlPln;
        realizedPnlByAccount.set(acc.id, (realizedPnlByAccount.get(acc.id) ?? 0) + pnlAccount);

        closedTrades.push({
          sellTransactionId: tx.id,
          buyTransactionId: lot.buyTransactionId,
          accountId: acc.id,
          accountName: acc.name,
          accountCurrency: acc.currency,
          taxWrapper: acc.taxWrapper,
          instrumentId: inst.id,
          brokerTicker: inst.brokerTicker,
          instrumentName: inst.name,
          category: inst.category,
          quantity: matchedQty,
          buyExecutedAt: lot.executedAt,
          sellExecutedAt: tx.executedAt,
          buyPriceInst: lot.unitCostInst,
          sellPriceInst: tx.unitPrice,
          costPln,
          proceedsPln,
          realizedPnlPln: pnlPln,
          costAccount,
          proceedsAccount,
          realizedPnlAccount: pnlAccount,
          realizedPnlPct: costPln > 0 ? (pnlPln / costPln) * 100 : 0,
          currency: inst.currency,
          isCfd: false,
        });
      }

      if (remainingToSell > 1e-6) {
        const fraction = sellQty > 0 ? remainingToSell / sellQty : 0;
        const proceedsAccount = totalProceedsAccount * fraction;
        const proceedsPln = totalProceedsPln * fraction;
        realizedPnlTotalPln += proceedsPln;
        realizedPnlByAccount.set(acc.id, (realizedPnlByAccount.get(acc.id) ?? 0) + proceedsAccount);
        closedTrades.push({
          sellTransactionId: tx.id,
          buyTransactionId: null,
          accountId: acc.id,
          accountName: acc.name,
          accountCurrency: acc.currency,
          taxWrapper: acc.taxWrapper,
          instrumentId: inst.id,
          brokerTicker: inst.brokerTicker,
          instrumentName: inst.name,
          category: inst.category,
          quantity: remainingToSell,
          buyExecutedAt: null,
          sellExecutedAt: tx.executedAt,
          buyPriceInst: null,
          sellPriceInst: tx.unitPrice,
          costPln: 0,
          proceedsPln,
          realizedPnlPln: proceedsPln,
          costAccount: 0,
          proceedsAccount,
          realizedPnlAccount: proceedsAccount,
          realizedPnlPct: 0,
          currency: inst.currency,
          isCfd: false,
        });
      }
      continue;
    }

    if (
      (tx.type === 'dividend' || tx.type === 'dividend_foreign_pl' || tx.type === 'withholding_tax') &&
      inst
    ) {
      const key = `${acc.id}::${inst.id}`;
      const amountPln = tx.amount * accFxAtTx;
      dividendsByAccInstPln.set(key, (dividendsByAccInstPln.get(key) ?? 0) + amountPln);
      continue;
    }

    if (tx.type === 'cfd_close' || tx.type === 'cfd_swap') {
      const pnlPln = tx.amount * accFxAtTx;
      realizedPnlTotalPln += pnlPln;
      realizedPnlByAccount.set(acc.id, (realizedPnlByAccount.get(acc.id) ?? 0) + tx.amount);
      if (tx.type === 'cfd_close') {
        closedTrades.push({
          sellTransactionId: tx.id,
          buyTransactionId: null,
          accountId: acc.id,
          accountName: acc.name,
          accountCurrency: acc.currency,
          taxWrapper: acc.taxWrapper,
          instrumentId: inst?.id ?? null,
          brokerTicker: inst?.brokerTicker ?? 'CFD',
          instrumentName: inst?.name ?? 'CFD',
          category: 'cfd',
          quantity: tx.quantity ?? 1,
          buyExecutedAt: null,
          sellExecutedAt: tx.executedAt,
          buyPriceInst: null,
          sellPriceInst: null,
          costPln: 0,
          proceedsPln: pnlPln,
          realizedPnlPln: pnlPln,
          costAccount: 0,
          proceedsAccount: tx.amount,
          realizedPnlAccount: tx.amount,
          realizedPnlPct: 0,
          currency: acc.currency,
          isCfd: true,
        });
      }
    }
  }

  let cashTotalPln = 0;
  for (const [accId, cash] of cashByAccount.entries()) {
    const acc = accountMap.get(accId);
    if (!acc) continue;
    const fx = findFxOnOrBefore(fxIndex, acc.currency, asOfDate).rateToPln;
    cashTotalPln += cash * fx;
  }

  const openPositions: OpenPositionSummary[] = [];
  let investedValuePln = 0;
  let unrealizedPnlTotalPln = 0;

  for (const [key, lots] of lotsMap.entries()) {
    const activeLots = lots.filter((l) => l.remainingQty > 1e-7);
    if (activeLots.length === 0) continue;

    const [accId, instId] = key.split('::');
    const acc = accountMap.get(accId);
    const inst = instrumentMap.get(instId);
    if (!acc || !inst) continue;

    const totalQty = activeLots.reduce((s, l) => s + l.remainingQty, 0);
    if (totalQty <= 1e-7) continue;

    const totalCostInst = activeLots.reduce((s, l) => s + l.remainingQty * l.unitCostInst, 0);
    const totalCostAccount = activeLots.reduce((s, l) => s + l.remainingQty * l.unitCostAccount, 0);
    const totalCostPln = activeLots.reduce((s, l) => s + l.remainingQty * l.unitCostPln, 0);
    const avgCostInst = totalCostInst / totalQty;
    const avgCostPln = totalCostPln / totalQty;

    const quoted = findPriceOnOrBefore(priceIndex, inst.id, asOfDate);
    const currentPriceInst =
      quoted.closePrice ?? inst.lastKnownPrice ?? (avgCostInst > 0 ? avgCostInst : 0);
    const currentFxToPln = findFxOnOrBefore(fxIndex, inst.currency, asOfDate).rateToPln;
    const currentAccFx = findFxOnOrBefore(fxIndex, acc.currency, asOfDate).rateToPln;

    const marketValueInst = totalQty * currentPriceInst;
    const marketValuePln = marketValueInst * currentFxToPln;
    const marketValueAccount =
      acc.currency === inst.currency
        ? marketValueInst
        : currentAccFx > 0
          ? marketValuePln / currentAccFx
          : marketValuePln;
    const unrealizedPnlInst = marketValueInst - totalCostInst;
    const unrealizedPnlInstPct = totalCostInst > 0 ? (unrealizedPnlInst / totalCostInst) * 100 : 0;
    const unrealizedPnlAccount = marketValueAccount - totalCostAccount;
    const unrealizedPnlPln = marketValuePln - totalCostPln;
    const unrealizedPnlPct = totalCostPln > 0 ? (unrealizedPnlPln / totalCostPln) * 100 : 0;

    let marketPnlPln = 0;
    let fxPnlPln = 0;
    if (inst.currency === 'PLN') {
      // PLN-denominated instruments have no FX exposure; avoid 1-grosz fractional rounding noise
      marketPnlPln = unrealizedPnlPln;
      fxPnlPln = 0;
    } else {
      for (const lot of activeLots) {
        if (lot.unitCostInst <= 0) {
          marketPnlPln += lot.remainingQty * currentPriceInst * currentFxToPln;
        } else {
          const isSameCurrencyAccount = acc.currency === inst.currency;
          const lotCostInst = isSameCurrencyAccount ? lot.unitCostAccount : lot.unitCostInst;
          const fxAtBuy = isSameCurrencyAccount
            ? lot.accountToPlnAtBuy
            : lot.unitCostPln / lot.unitCostInst;
          marketPnlPln += (currentPriceInst - lotCostInst) * lot.remainingQty * fxAtBuy;
          fxPnlPln += currentPriceInst * lot.remainingQty * (currentFxToPln - fxAtBuy);
        }
      }
    }

    investedValuePln += marketValuePln;
    unrealizedPnlTotalPln += unrealizedPnlPln;

    openPositions.push({
      accountId: acc.id,
      accountName: acc.name,
      accountCurrency: acc.currency,
      taxWrapper: acc.taxWrapper,
      instrumentId: inst.id,
      brokerTicker: inst.brokerTicker,
      instrumentName: inst.name,
      category: inst.category,
      instrumentCurrency: inst.currency,
      quantity: totalQty,
      avgCostInst,
      avgCostPln,
      totalCostInst,
      totalCostAccount,
      totalCostPln,
      currentPriceInst,
      currentPriceDate: quoted.priceDate,
      currentFxToPln,
      marketValueInst,
      marketValueAccount,
      marketValuePln,
      unrealizedPnlInst,
      unrealizedPnlInstPct,
      unrealizedPnlAccount,
      unrealizedPnlPln,
      unrealizedPnlPct,
      marketPnlPln,
      fxPnlPln,
      totalDividendsPln: dividendsByAccInstPln.get(key) ?? 0,
      weightPct: 0,
    });
  }

  const totalValuePln = investedValuePln + cashTotalPln;
  for (const pos of openPositions) {
    pos.weightPct = totalValuePln > 0 ? (pos.marketValuePln / totalValuePln) * 100 : 0;
  }

  openPositions.sort((a, b) => b.marketValuePln - a.marketValuePln);
  closedTrades.sort(
    (a, b) => new Date(b.sellExecutedAt).getTime() - new Date(a.sellExecutedAt).getTime()
  );

  return {
    openPositions,
    closedTrades,
    cashByAccount,
    realizedPnlByAccount,
    cashTotalPln,
    realizedPnlTotalPln,
    unrealizedPnlTotalPln,
    investedValuePln,
    totalValuePln,
  };
}
