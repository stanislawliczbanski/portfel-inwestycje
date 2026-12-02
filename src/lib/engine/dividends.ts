import { toIsoDate } from '@/lib/utils';
import { buildFxIndex, findFxOnOrBefore } from './fifo';
import type {
  AccountRecord,
  DividendByInstrumentRow,
  DividendEventSummary,
  FxRatePoint,
  InstrumentRecord,
  OpenPositionSummary,
  TransactionRecord,
} from './types';

export interface MonthlyDividendBar {
  monthKey: string;
  netDividendsPln: number;
  whtPln: number;
  netInterestPln: number;
  totalNetPln: number;
}

export interface DividendsReport {
  totalGrossDividendsPln: number;
  totalWhtPln: number;
  totalNetDividendsPln: number;
  totalNetInterestPln: number;
  totalPassiveIncomeNetPln: number;
  events: DividendEventSummary[];
  monthlySeries: MonthlyDividendBar[];
  byInstrument: DividendByInstrumentRow[];
}

export function computeDividendsReport(params: {
  accounts: AccountRecord[];
  instruments: InstrumentRecord[];
  transactions: TransactionRecord[];
  fxRates: FxRatePoint[];
  openPositions: OpenPositionSummary[];
  accountFilterId?: string | null;
}): DividendsReport {
  const accountMap = new Map(params.accounts.map((a) => [a.id, a]));
  const instrumentMap = new Map(params.instruments.map((i) => [i.id, i]));
  const fxIndex = buildFxIndex(params.fxRates);

  const events: DividendEventSummary[] = [];
  const monthMap = new Map<string, MonthlyDividendBar>();
  const instAggMap = new Map<
    string,
    {
      instrumentId: string | null;
      brokerTicker: string;
      instrumentName: string;
      grossPln: number;
      whtPln: number;
    }
  >();

  let totalGrossDividendsPln = 0;
  let totalWhtPln = 0;
  let totalNetInterestPln = 0;

  for (const tx of params.transactions) {
    if (params.accountFilterId && tx.accountId !== params.accountFilterId) continue;
    const acc = accountMap.get(tx.accountId);
    if (!acc) continue;

    let kind: DividendEventSummary['kind'] | null = null;
    if (tx.type === 'dividend' || tx.type === 'dividend_foreign_pl') {
      kind = 'dividend';
    } else if (tx.type === 'withholding_tax') {
      kind = 'withholding_tax';
    } else if (tx.type === 'free_funds_interest') {
      kind = 'interest';
    } else if (tx.type === 'free_funds_interest_tax') {
      kind = 'interest_tax';
    }

    if (!kind) continue;

    const date = toIsoDate(tx.executedAt);
    const monthKey = date.slice(0, 7);
    const year = Number(date.slice(0, 4));
    const fx = findFxOnOrBefore(fxIndex, acc.currency, date).rateToPln;
    const amountPln = tx.amount * fx;
    const inst = tx.instrumentId ? instrumentMap.get(tx.instrumentId) : undefined;

    events.push({
      transactionId: tx.id,
      executedAt: tx.executedAt,
      monthKey,
      year,
      accountId: acc.id,
      accountName: acc.name,
      taxWrapper: acc.taxWrapper,
      instrumentId: inst?.id ?? null,
      brokerTicker: inst?.brokerTicker ?? 'GOTÓWKA',
      instrumentName: inst?.name ?? 'Odsetki od wolnych środków',
      kind,
      amountAccount: tx.amount,
      currency: acc.currency,
      amountPln,
    });

    const bar = monthMap.get(monthKey) ?? {
      monthKey,
      netDividendsPln: 0,
      whtPln: 0,
      netInterestPln: 0,
      totalNetPln: 0,
    };

    if (kind === 'dividend') {
      totalGrossDividendsPln += amountPln;
      bar.netDividendsPln += amountPln;
      bar.totalNetPln += amountPln;
    } else if (kind === 'withholding_tax') {
      // WHT debits are negative; positive WHT refund corrections (e.g. XTB corr WHT) reduce net WHT paid
      const taxPaidPln = -amountPln;
      totalWhtPln += taxPaidPln;
      bar.whtPln += taxPaidPln;
      bar.netDividendsPln += amountPln; // negative reduces net; positive refund increases net
      bar.totalNetPln += amountPln;
    } else {
      totalNetInterestPln += amountPln;
      bar.netInterestPln += amountPln;
      bar.totalNetPln += amountPln;
    }
    monthMap.set(monthKey, bar);

    if (kind === 'dividend' || kind === 'withholding_tax') {
      const key = inst?.id ?? 'unknown';
      const agg = instAggMap.get(key) ?? {
        instrumentId: inst?.id ?? null,
        brokerTicker: inst?.brokerTicker ?? 'INNE',
        instrumentName: inst?.name ?? 'Inne',
        grossPln: 0,
        whtPln: 0,
      };
      if (kind === 'dividend') {
        agg.grossPln += amountPln;
      } else {
        agg.whtPln += -amountPln;
      }
      instAggMap.set(key, agg);
    }
  }

  const costByInstrument = new Map<string, number>();
  for (const pos of params.openPositions) {
    costByInstrument.set(
      pos.instrumentId,
      (costByInstrument.get(pos.instrumentId) ?? 0) + pos.totalCostPln
    );
  }

  const byInstrument: DividendByInstrumentRow[] = [...instAggMap.values()]
    .map((agg) => {
      const netPln = agg.grossPln - agg.whtPln;
      const currentCostPln = agg.instrumentId ? (costByInstrument.get(agg.instrumentId) ?? 0) : 0;
      return {
        instrumentId: agg.instrumentId,
        brokerTicker: agg.brokerTicker,
        instrumentName: agg.instrumentName,
        grossPln: agg.grossPln,
        whtPln: agg.whtPln,
        netPln,
        currentCostPln,
        yieldOnCostPct: currentCostPln > 0 ? (netPln / currentCostPln) * 100 : null,
      };
    })
    .sort((a, b) => b.netPln - a.netPln);

  events.sort((a, b) => new Date(b.executedAt).getTime() - new Date(a.executedAt).getTime());
  const monthlySeries = [...monthMap.values()].sort((a, b) => a.monthKey.localeCompare(b.monthKey));

  const totalNetDividendsPln = totalGrossDividendsPln - totalWhtPln;
  return {
    totalGrossDividendsPln,
    totalWhtPln,
    totalNetDividendsPln,
    totalNetInterestPln,
    totalPassiveIncomeNetPln: totalNetDividendsPln + totalNetInterestPln,
    events,
    monthlySeries,
    byInstrument,
  };
}
