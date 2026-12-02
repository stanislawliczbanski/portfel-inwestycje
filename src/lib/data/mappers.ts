import type {
  AccountRecord,
  BenchmarkPoint,
  DailyPricePoint,
  FxRatePoint,
  InstrumentRecord,
  PortfolioSnapshotPoint,
  TransactionRecord,
} from '@/lib/engine/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDbAccount(row: any): AccountRecord {
  return {
    id: row.id,
    broker: row.broker,
    externalAccountId: row.external_account_id,
    name: row.name,
    currency: row.currency,
    taxWrapper: row.tax_wrapper,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDbInstrument(row: any): InstrumentRecord {
  return {
    id: row.id,
    brokerTicker: row.broker_ticker,
    name: row.name,
    category: row.category,
    currency: row.currency,
    quoteProvider: row.quote_provider,
    providerSymbol: row.provider_symbol,
    priceMultiplier: Number(row.price_multiplier ?? 1),
    sector: row.sector,
    country: row.country,
    lastKnownPrice: row.last_known_price !== null ? Number(row.last_known_price) : null,
    lastKnownPriceAt: row.last_known_price_at,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDbTransaction(row: any): TransactionRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    importBatchId: row.import_batch_id,
    instrumentId: row.instrument_id,
    externalId: row.external_id,
    positionId: row.position_id,
    executedAt: row.executed_at,
    type: row.type,
    product: row.product,
    quantity: row.quantity !== null ? Number(row.quantity) : null,
    unitPrice: row.unit_price !== null ? Number(row.unit_price) : null,
    amount: Number(row.amount),
    currency: row.currency,
    fxRate: row.fx_rate !== null ? Number(row.fx_rate) : null,
    counterpartyAccountExt: row.counterparty_account_ext,
    comment: row.comment,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDbDailyPrice(row: any): DailyPricePoint {
  return {
    instrumentId: row.instrument_id,
    priceDate: row.price_date,
    closePrice: Number(row.close_price),
    currency: row.currency,
    source: row.source,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDbFxRate(row: any): FxRatePoint {
  return {
    rateDate: row.rate_date,
    currency: row.currency,
    rateToPln: Number(row.rate_to_pln),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDbBenchmark(row: any): BenchmarkPoint {
  return {
    symbol: row.symbol,
    priceDate: row.price_date,
    closePrice: Number(row.close_price),
    currency: row.currency ?? (row.symbol === 'WIG20' ? 'PLN' : 'USD'),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDbSnapshot(row: any): PortfolioSnapshotPoint {
  return {
    snapshotDate: row.snapshot_date,
    totalValuePln: Number(row.total_value_pln),
    investedValuePln: Number(row.invested_value_pln),
    cashPln: Number(row.cash_pln),
    netDepositsPln: Number(row.net_deposits_pln),
    realizedPnlPln: Number(row.realized_pnl_pln),
    unrealizedPnlPln: Number(row.unrealized_pnl_pln),
    dividendsPln: Number(row.dividends_pln),
    twrIndex: Number(row.twr_index),
  };
}
