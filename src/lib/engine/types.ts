export type TaxWrapper = 'standard' | 'ike' | 'ikze';
export type InstrumentCategory = 'stock' | 'etf' | 'etn' | 'bond' | 'cfd' | 'cash' | 'other';
export type QuoteProvider = 'yahoo' | 'stooq' | 'xtb_snapshot' | 'manual';

export type TransactionType =
  | 'buy'
  | 'sell'
  | 'spinoff'
  | 'dividend'
  | 'dividend_foreign_pl'
  | 'withholding_tax'
  | 'deposit'
  | 'withdrawal'
  | 'ike_deposit'
  | 'transfer'
  | 'free_funds_interest'
  | 'free_funds_interest_tax'
  | 'cfd_close'
  | 'cfd_swap'
  | 'fee'
  | 'correction';

export interface AccountRecord {
  id: string;
  broker: string;
  externalAccountId: string;
  name: string;
  currency: string;
  taxWrapper: TaxWrapper;
}

export interface InstrumentRecord {
  id: string;
  brokerTicker: string;
  name: string;
  category: InstrumentCategory;
  currency: string;
  quoteProvider: QuoteProvider;
  providerSymbol: string | null;
  priceMultiplier: number;
  sector: string | null;
  country: string | null;
  lastKnownPrice: number | null;
  lastKnownPriceAt: string | null;
}

export interface TransactionRecord {
  id: string;
  accountId: string;
  importBatchId?: string | null;
  instrumentId: string | null;
  externalId: string;
  positionId: string | null;
  executedAt: string; // ISO string
  type: TransactionType;
  product: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number; // Signed in account currency
  currency: string;
  fxRate: number | null;
  counterpartyAccountExt: string | null;
  comment: string | null;
}

export interface DailyPricePoint {
  instrumentId: string;
  priceDate: string; // YYYY-MM-DD
  closePrice: number;
  currency: string;
  source: string;
}

export interface FxRatePoint {
  rateDate: string; // YYYY-MM-DD
  currency: string;
  rateToPln: number;
}

export interface BenchmarkPoint {
  symbol: string;
  priceDate: string; // YYYY-MM-DD
  closePrice: number;
  currency?: string;
}

export interface FifoLot {
  buyTransactionId: string;
  executedAt: string;
  remainingQty: number;
  originalQty: number;
  unitCostInst: number;
  unitCostAccount: number;
  unitCostPln: number;
  impliedFxAccountPerInst: number;
  accountToPlnAtBuy: number;
}

export interface OpenPositionSummary {
  accountId: string;
  accountName: string;
  accountCurrency: string;
  taxWrapper: TaxWrapper;
  instrumentId: string;
  brokerTicker: string;
  instrumentName: string;
  category: InstrumentCategory;
  instrumentCurrency: string;
  quantity: number;
  avgCostInst: number;
  avgCostPln: number;
  totalCostInst: number;
  totalCostAccount: number;
  totalCostPln: number;
  currentPriceInst: number;
  currentPriceDate: string | null;
  currentFxToPln: number;
  marketValueInst: number;
  marketValueAccount: number;
  marketValuePln: number;
  unrealizedPnlInst: number;
  unrealizedPnlInstPct: number;
  unrealizedPnlAccount: number;
  unrealizedPnlPln: number;
  unrealizedPnlPct: number;
  marketPnlPln: number;
  fxPnlPln: number;
  totalDividendsPln: number;
  weightPct: number;
}

export interface ClosedTradeSummary {
  sellTransactionId: string;
  buyTransactionId: string | null;
  accountId: string;
  accountName: string;
  accountCurrency: string;
  taxWrapper: TaxWrapper;
  instrumentId: string | null;
  brokerTicker: string;
  instrumentName: string;
  category: InstrumentCategory;
  quantity: number;
  buyExecutedAt: string | null;
  sellExecutedAt: string;
  buyPriceInst: number | null;
  sellPriceInst: number | null;
  costPln: number;
  proceedsPln: number;
  realizedPnlPln: number;
  costAccount: number;
  proceedsAccount: number;
  realizedPnlAccount: number;
  realizedPnlPct: number;
  currency: string;
  isCfd: boolean;
}

export interface PortfolioSnapshotPoint {
  snapshotDate: string; // YYYY-MM-DD
  totalValuePln: number;
  investedValuePln: number;
  cashPln: number;
  netDepositsPln: number;
  realizedPnlPln: number;
  unrealizedPnlPln: number;
  dividendsPln: number;
  twrIndex: number;
}

export interface DividendEventSummary {
  transactionId: string;
  executedAt: string;
  monthKey: string; // YYYY-MM
  year: number;
  accountId: string;
  accountName: string;
  taxWrapper: TaxWrapper;
  instrumentId: string | null;
  brokerTicker: string;
  instrumentName: string;
  kind: 'dividend' | 'withholding_tax' | 'interest' | 'interest_tax';
  amountAccount: number;
  currency: string;
  amountPln: number;
}

export interface DividendByInstrumentRow {
  instrumentId: string | null;
  brokerTicker: string;
  instrumentName: string;
  grossPln: number;
  whtPln: number;
  netPln: number;
  currentCostPln: number;
  yieldOnCostPct: number | null;
}

export interface Pit38YearRow {
  year: number;
  revenuePln: number;
  costPln: number;
  profitPln: number;
  tax19Pln: number;
  tradesCount: number;
  foreignDividendsGrossPln: number;
  foreignDividendsTaxPaidPln: number;
  foreignDividendsTaxDue19Pln: number;
  foreignDividendsRemainingTaxPln: number;
  items: {
    sellDate: string;
    buyDate: string;
    brokerTicker: string;
    accountName: string;
    quantity: number;
    buyNbpDate: string | null;
    buyNbpRate: number;
    sellNbpDate: string | null;
    sellNbpRate: number;
    costPln: number;
    revenuePln: number;
    profitPln: number;
  }[];
}
