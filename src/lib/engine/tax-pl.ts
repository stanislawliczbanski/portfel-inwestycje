import { toIsoDate } from '@/lib/utils';
import {
  buildFxIndex,
  findFxStrictlyBefore,
  sortTransactionsChronologically,
} from './fifo';
import type {
  AccountRecord,
  FxRatePoint,
  InstrumentRecord,
  Pit38YearRow,
  TransactionRecord,
} from './types';

interface TaxLot {
  executedDate: string;
  remainingQty: number;
  unitCostAccount: number;
  nbpDate: string | null;
  nbpRate: number;
  unitCostPlnD1: number;
}

/**
 * Estimates Polish PIT-38 taxable revenue, cost, profit, and foreign dividend tax.
 * Strictly excludes tax-exempt wrappers (`ike` and `ikze`).
 * Uses NBP D-1 rule (last available Tabela A rate strictly BEFORE transaction date).
 */
export function computePolishPit38(params: {
  accounts: AccountRecord[];
  instruments: InstrumentRecord[];
  transactions: TransactionRecord[];
  fxRates: FxRatePoint[];
}): Pit38YearRow[] {
  const taxableAccountMap = new Map(
    params.accounts.filter((a) => a.taxWrapper === 'standard').map((a) => [a.id, a])
  );
  const instrumentMap = new Map(params.instruments.map((i) => [i.id, i]));
  const fxIndex = buildFxIndex(params.fxRates);

  const sortedTxs = sortTransactionsChronologically(
    params.transactions.filter((t) => taxableAccountMap.has(t.accountId))
  );

  const lotsMap = new Map<string, TaxLot[]>();
  const yearMap = new Map<number, Pit38YearRow>();

  const getOrCreateYear = (year: number): Pit38YearRow => {
    const existing = yearMap.get(year);
    if (existing) return existing;
    const row: Pit38YearRow = {
      year,
      revenuePln: 0,
      costPln: 0,
      profitPln: 0,
      tax19Pln: 0,
      tradesCount: 0,
      foreignDividendsGrossPln: 0,
      foreignDividendsTaxPaidPln: 0,
      foreignDividendsTaxDue19Pln: 0,
      foreignDividendsRemainingTaxPln: 0,
      items: [],
    };
    yearMap.set(year, row);
    return row;
  };

  for (const tx of sortedTxs) {
    const acc = taxableAccountMap.get(tx.accountId);
    if (!acc) continue;
    const txDate = toIsoDate(tx.executedAt);
    const year = Number(txDate.slice(0, 4));
    const nbpD1 = findFxStrictlyBefore(fxIndex, acc.currency, txDate);
    const inst = tx.instrumentId ? instrumentMap.get(tx.instrumentId) : undefined;

    if ((tx.type === 'buy' || tx.type === 'spinoff') && inst && (tx.quantity ?? 0) > 0) {
      const qty = tx.quantity ?? 0;
      const unitCostAccount = qty > 0 ? Math.abs(tx.amount) / qty : 0;
      const key = `${acc.id}::${inst.id}`;
      const list = lotsMap.get(key) ?? [];
      list.push({
        executedDate: txDate,
        remainingQty: qty,
        unitCostAccount,
        nbpDate: nbpD1.rateDate,
        nbpRate: nbpD1.rateToPln,
        unitCostPlnD1: unitCostAccount * nbpD1.rateToPln,
      });
      lotsMap.set(key, list);
      continue;
    }

    if (tx.type === 'sell' && inst && (tx.quantity ?? 0) > 0) {
      const sellQty = tx.quantity ?? 0;
      const key = `${acc.id}::${inst.id}`;
      const lots = lotsMap.get(key) ?? [];
      const totalProceedsPln = Math.max(0, tx.amount) * nbpD1.rateToPln;
      const row = getOrCreateYear(year);

      let remaining = sellQty;
      for (const lot of lots) {
        if (remaining <= 1e-9) break;
        if (lot.remainingQty <= 1e-9) continue;

        const matched = Math.min(remaining, lot.remainingQty);
        lot.remainingQty -= matched;
        remaining -= matched;

        const fraction = sellQty > 0 ? matched / sellQty : 0;
        const revenuePln = totalProceedsPln * fraction;
        const costPln = matched * lot.unitCostPlnD1;
        const profitPln = revenuePln - costPln;

        row.revenuePln += revenuePln;
        row.costPln += costPln;
        row.profitPln += profitPln;
        row.tradesCount += 1;
        row.items.push({
          sellDate: txDate,
          buyDate: lot.executedDate,
          brokerTicker: inst.brokerTicker,
          accountName: acc.name,
          quantity: matched,
          buyNbpDate: lot.nbpDate,
          buyNbpRate: lot.nbpRate,
          sellNbpDate: nbpD1.rateDate,
          sellNbpRate: nbpD1.rateToPln,
          costPln,
          revenuePln,
          profitPln,
        });
      }
      continue;
    }

    if (tx.type === 'cfd_close' || tx.type === 'cfd_swap') {
      const row = getOrCreateYear(year);
      const valPln = tx.amount * nbpD1.rateToPln;
      if (valPln >= 0) {
        row.revenuePln += valPln;
      } else {
        row.costPln += Math.abs(valPln);
      }
      row.profitPln += valPln;
      if (tx.type === 'cfd_close') row.tradesCount += 1;
      continue;
    }

    // Foreign dividends (non-PLN / foreign issuers) require reporting 19% minus WHT paid in PIT-38/36
    const isForeignDiv =
      tx.type === 'dividend_foreign_pl' ||
      acc.currency !== 'PLN' ||
      (inst !== undefined && inst.country !== null && inst.country !== 'PL') ||
      /\b(USD|EUR|GBP|NOK|CHF)\b/i.test(tx.comment ?? '');

    if ((tx.type === 'dividend' || tx.type === 'dividend_foreign_pl') && isForeignDiv) {
      const row = getOrCreateYear(year);
      row.foreignDividendsGrossPln += tx.amount * nbpD1.rateToPln;
    } else if (tx.type === 'withholding_tax' && isForeignDiv) {
      const row = getOrCreateYear(year);
      // Normal WHT is negative (adds tax paid); positive WHT refund corrections subtract from tax paid
      row.foreignDividendsTaxPaidPln += -tx.amount * nbpD1.rateToPln;
    }
  }

  const results: Pit38YearRow[] = [...yearMap.values()]
    .map((r) => {
      const tax19Pln = r.profitPln > 0 ? r.profitPln * 0.19 : 0;
      const divDue19 = r.foreignDividendsGrossPln * 0.19;
      const divRemaining = Math.max(0, divDue19 - Math.max(0, r.foreignDividendsTaxPaidPln));
      return {
        ...r,
        tax19Pln,
        foreignDividendsTaxDue19Pln: divDue19,
        foreignDividendsRemainingTaxPln: divRemaining,
      };
    })
    .sort((a, b) => b.year - a.year);

  return results;
}
