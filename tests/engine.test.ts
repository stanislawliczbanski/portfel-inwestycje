import { describe, expect, it } from 'vitest';
import { computeFifoPortfolio } from '@/lib/engine/fifo';
import {
  calculateTwrSeries,
  calculateXirrPct,
  extractExternalCashFlows,
} from '@/lib/engine/returns';
import { computeDividendsReport } from '@/lib/engine/dividends';
import { buildDashboardView, type LoadedUserWorkspace } from '@/lib/engine/dashboard';
import { computePolishPit38 } from '@/lib/engine/tax-pl';
import { fetchAllPages } from '@/lib/supabase/paginate';
import {
  normalizeManualSignedAmount,
  resolveManualTicker,
} from '@/lib/market/symbol-map';
import {
  classifyInstrumentForBalance,
  computePortfolioBalance,
  parseBalanceOverride,
  serializeBalanceOverride,
} from '@/lib/engine/balance';
import type {
  AccountRecord,
  DailyPricePoint,
  FxRatePoint,
  InstrumentRecord,
  TransactionRecord,
} from '@/lib/engine/types';

const accounts: AccountRecord[] = [
  {
    id: 'acc-pln',
    broker: 'xtb',
    externalAccountId: '50404305',
    name: 'XTB PLN',
    currency: 'PLN',
    taxWrapper: 'standard',
  },
  {
    id: 'acc-usd',
    broker: 'xtb',
    externalAccountId: '54308121',
    name: 'XTB USD',
    currency: 'USD',
    taxWrapper: 'standard',
  },
  {
    id: 'acc-ike',
    broker: 'xtb',
    externalAccountId: '53885567',
    name: 'XTB IKE (PLN)',
    currency: 'PLN',
    taxWrapper: 'ike',
  },
];

const instruments: InstrumentRecord[] = [
  {
    id: 'inst-asb',
    brokerTicker: 'ASB.PL',
    name: 'Asbis',
    category: 'stock',
    currency: 'PLN',
    quoteProvider: 'yahoo',
    providerSymbol: 'ASB.WA',
    priceMultiplier: 1,
    sector: 'Tech',
    country: 'PL',
    lastKnownPrice: 150,
    lastKnownPriceAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'inst-o',
    brokerTicker: 'O.US',
    name: 'Realty Income',
    category: 'stock',
    currency: 'USD',
    quoteProvider: 'yahoo',
    providerSymbol: 'O',
    priceMultiplier: 1,
    sector: 'REIT',
    country: 'US',
    lastKnownPrice: 60,
    lastKnownPriceAt: '2026-12-01T00:00:00Z',
  },
];

const fxRates: FxRatePoint[] = [
  { rateDate: '2026-01-09', currency: 'USD', rateToPln: 4.0 },
  { rateDate: '2026-01-10', currency: 'USD', rateToPln: 4.0 },
  { rateDate: '2026-06-14', currency: 'USD', rateToPln: 4.2 },
  { rateDate: '2026-06-15', currency: 'USD', rateToPln: 4.2 },
  { rateDate: '2026-12-01', currency: 'USD', rateToPln: 4.5 },
];

const dailyPrices: DailyPricePoint[] = [
  { instrumentId: 'inst-asb', priceDate: '2026-12-01', closePrice: 150, currency: 'PLN', source: 'yahoo' },
  { instrumentId: 'inst-o', priceDate: '2026-12-01', closePrice: 60, currency: 'USD', source: 'yahoo' },
];

describe('Financial engine (FIFO, FX decomposition, transfers, TWR/XIRR, dividends, PIT-38)', () => {
  it('computes FIFO lots, realized P&L, unrealized P&L, and exact market+FX decomposition', () => {
    const transactions: TransactionRecord[] = [
      {
        id: 't1',
        accountId: 'acc-usd',
        instrumentId: null,
        externalId: '1',
        positionId: null,
        executedAt: '2026-01-10T10:00:00Z',
        type: 'deposit',
        product: 'My Trades',
        quantity: null,
        unitPrice: null,
        amount: 200,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 't2',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: '2',
        positionId: 'p1',
        executedAt: '2026-01-10T11:00:00Z',
        type: 'buy',
        product: 'My Trades',
        quantity: 2,
        unitPrice: 50,
        amount: -100,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 't3',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: '3',
        positionId: 'p2',
        executedAt: '2026-06-15T11:00:00Z',
        type: 'buy',
        product: 'My Trades',
        quantity: 1,
        unitPrice: 50,
        amount: -50,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 't4',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: '4',
        positionId: 'p1',
        executedAt: '2026-06-15T12:00:00Z',
        type: 'sell',
        product: 'My Trades',
        quantity: 1.5,
        unitPrice: 60,
        amount: 90,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
    ];

    const res = computeFifoPortfolio({
      accounts,
      instruments,
      transactions,
      dailyPrices,
      fxRates,
      asOfDate: '2026-12-01',
    });

    // Cash = 200 - 100 - 50 + 90 = 140 USD * 4.5 = 630 PLN
    expect(res.cashTotalPln).toBeCloseTo(630, 4);
    // Remaining qty = 0.5 (bought @ 50 USD, fx 4.0 = 200 PLN/unit => 100 PLN) + 1 (bought @ 50 USD, fx 4.2 = 210 PLN) = 310 PLN cost
    // Market value = 1.5 * 60 USD * 4.5 = 405 PLN
    // Realized: sold 1.5 @ 60 USD (fx 4.2 = 378 PLN proceeds) minus cost 1.5 * 50 * 4.0 (300 PLN) = 78 PLN
    expect(res.realizedPnlTotalPln).toBeCloseTo(78, 4);
    expect(res.openPositions).toHaveLength(1);
    const pos = res.openPositions[0];
    expect(pos.quantity).toBeCloseTo(1.5, 6);
    expect(pos.totalCostPln).toBeCloseTo(310, 4);
    expect(pos.marketValuePln).toBeCloseTo(405, 4);
    expect(pos.unrealizedPnlPln).toBeCloseTo(95, 4);
    expect(pos.marketPnlPln + pos.fxPnlPln).toBeCloseTo(pos.unrealizedPnlPln, 6);
  });

  it('excludes internal transfers and IKE deposits in consolidated scope but keeps them in single account scope', () => {
    const txs: TransactionRecord[] = [
      {
        id: 'd1',
        accountId: 'acc-pln',
        instrumentId: null,
        externalId: 'd1',
        positionId: null,
        executedAt: '2026-01-05T10:00:00Z',
        type: 'deposit',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 1000,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'tr1',
        accountId: 'acc-pln',
        instrumentId: null,
        externalId: 'tr1',
        positionId: null,
        executedAt: '2026-01-06T10:00:00Z',
        type: 'transfer',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: -400,
        currency: 'PLN',
        fxRate: 0.25,
        counterpartyAccountExt: '54308121',
        comment: null,
      },
      {
        id: 'tr2',
        accountId: 'acc-usd',
        instrumentId: null,
        externalId: 'tr2',
        positionId: null,
        executedAt: '2026-01-06T10:00:00Z',
        type: 'transfer',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 100,
        currency: 'USD',
        fxRate: 0.25,
        counterpartyAccountExt: '50404305',
        comment: null,
      },
      {
        id: 'ike1',
        accountId: 'acc-pln',
        instrumentId: null,
        externalId: 'ike1',
        positionId: null,
        executedAt: '2026-01-07T10:00:00Z',
        type: 'ike_deposit',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: -500,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'ike2',
        accountId: 'acc-ike',
        instrumentId: null,
        externalId: 'ike2',
        positionId: null,
        executedAt: '2026-01-07T10:00:00Z',
        type: 'ike_deposit',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 500,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
      comment: null,
      },
    ];

    const allFlows = extractExternalCashFlows({ accounts, transactions: txs, fxRates });
    expect(allFlows).toHaveLength(1);
    expect(allFlows[0].amountPln).toBe(1000);

    const ikeFlows = extractExternalCashFlows({
      accounts,
      transactions: txs,
      fxRates,
      accountFilterId: 'acc-ike',
    });
    expect(ikeFlows).toHaveLength(1);
    expect(ikeFlows[0].amountPln).toBe(500);
  });

  it('calculates TWR, XIRR, dividends, and PIT-38 strictly excluding IKE', () => {
    const twr = calculateTwrSeries([
      { date: '2026-01-01', totalValuePln: 1000, externalFlowPln: 1000 },
      { date: '2026-01-02', totalValuePln: 1100, externalFlowPln: 0 },
      { date: '2026-01-03', totalValuePln: 2100, externalFlowPln: 1000 },
      { date: '2026-01-04', totalValuePln: 2310, externalFlowPln: 0 },
    ]);
    // Day 2: +10%, Day 3: (2100-1000)/1100 = 0%, Day 4: +10% => 1.1 * 1.1 = 1.21 => 21%
    expect(twr[twr.length - 1].twrPct).toBeCloseTo(21, 5);

    const xirr = calculateXirrPct(
      [{ date: '2025-01-01', amountPln: 1000 }],
      1200,
      '2026-01-01'
    );
    expect(xirr).not.toBeNull();
    expect(xirr!).toBeCloseTo(20, 1);

    const txs: TransactionRecord[] = [
      {
        id: 'b-usd',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'b1',
        positionId: 'p1',
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: null,
        quantity: 1,
        unitPrice: 50,
        amount: -50,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 's-usd',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 's1',
        positionId: 'p1',
        executedAt: '2026-06-15T10:00:00Z',
        type: 'sell',
        product: null,
        quantity: 1,
        unitPrice: 60,
        amount: 60,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'd-usd',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'div1',
        positionId: null,
        executedAt: '2026-06-15T10:00:00Z',
        type: 'dividend',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 10,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'wht-usd',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'wht1',
        positionId: null,
        executedAt: '2026-06-15T10:00:00Z',
        type: 'withholding_tax',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: -1.5,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      // IKE trades & dividends must be excluded from PIT-38!
      {
        id: 'b-ike',
        accountId: 'acc-ike',
        instrumentId: 'inst-asb',
        externalId: 'b2',
        positionId: 'p2',
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: 'IKE',
        quantity: 1,
        unitPrice: 100,
        amount: -100,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 's-ike',
        accountId: 'acc-ike',
        instrumentId: 'inst-asb',
        externalId: 's2',
        positionId: 'p2',
        executedAt: '2026-06-15T10:00:00Z',
        type: 'sell',
        product: 'IKE',
        quantity: 1,
        unitPrice: 200,
        amount: 200,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
    ];

    const divReport = computeDividendsReport({
      accounts,
      instruments,
      transactions: txs,
      fxRates,
      openPositions: [],
    });
    // 10 * 4.2 = 42 gross, 1.5 * 4.2 = 6.3 wht => 35.7 net
    expect(divReport.totalGrossDividendsPln).toBeCloseTo(42, 4);
    expect(divReport.totalWhtPln).toBeCloseTo(6.3, 4);
    expect(divReport.totalNetDividendsPln).toBeCloseTo(35.7, 4);

    const pit = computePolishPit38({ accounts, instruments, transactions: txs, fxRates });
    expect(pit).toHaveLength(1);
    const y2026 = pit[0];
    // Strictly excludes IKE (200-100); includes USD trade using D-1 rates (2026-01-09: 4.0; 2026-06-14: 4.2)
    expect(y2026.costPln).toBeCloseTo(200, 4);
    expect(y2026.revenuePln).toBeCloseTo(252, 4);
    expect(y2026.profitPln).toBeCloseTo(52, 4);
    expect(y2026.tax19Pln).toBeCloseTo(9.88, 4);
    // Foreign dividend remaining 4% = 19% - 15% of 42 PLN = 1.68 PLN
    expect(y2026.foreignDividendsRemainingTaxPln).toBeCloseTo(1.68, 4);
  });

  it('prevents phantom TWR spikes when a large deposit follows a tiny balance', () => {
    const twr = calculateTwrSeries([
      { date: '2026-01-14', totalValuePln: 2.5, externalFlowPln: 0 },
      { date: '2026-01-15', totalValuePln: 503.42, externalFlowPln: 500 },
    ]);
    // (503.42 - 2.5 - 500) / (2.5 + 500) = 0.92 / 502.5 = +0.183% (NOT +36.66%!)
    expect(twr[1].twrPct).toBeCloseTo((0.92 / 502.5) * 100, 3);
  });

  it('keeps fxPnlPln at exact zero for PLN assets with 1-grosz fractional rounding and exposes native P&L for USD assets', () => {
    const txs: TransactionRecord[] = [
      {
        id: 'pln-buy',
        accountId: 'acc-pln',
        instrumentId: 'inst-asb',
        externalId: 'pb1',
        positionId: 'p10',
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: null,
        quantity: 0.3333,
        unitPrice: 100,
        amount: -33.34, // 1 grosz rounding up in XTB
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'usd-buy',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'ub1',
        positionId: 'p11',
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: null,
        quantity: 1,
        unitPrice: 70,
        amount: -70,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
    ];

    const res = computeFifoPortfolio({
      accounts,
      instruments,
      transactions: txs,
      dailyPrices,
      fxRates,
      asOfDate: '2026-12-01',
    });

    const plnPos = res.openPositions.find((p) => p.brokerTicker === 'ASB.PL')!;
    expect(plnPos.fxPnlPln).toBe(0);
    expect(plnPos.marketPnlPln).toBeCloseTo(plnPos.unrealizedPnlPln, 6);

    const usdPos = res.openPositions.find((p) => p.brokerTicker === 'O.US')!;
    // Bought @ 70 USD (fx 4.0 = 280 PLN), current 60 USD (fx 4.5 = 270 PLN)
    expect(usdPos.unrealizedPnlInst).toBeCloseTo(-10, 4);
    expect(usdPos.unrealizedPnlInstPct).toBeCloseTo((-10 / 70) * 100, 4);
    expect(usdPos.marketPnlPln + usdPos.fxPnlPln).toBeCloseTo(usdPos.unrealizedPnlPln, 6);
  });

  it('captures foreign dividends paid onto standard PLN accounts in PIT-38 while ignoring domestic PL dividends and IKE', () => {
    const instMeta: InstrumentRecord[] = [
      ...instruments,
      {
        id: 'inst-fb2a',
        brokerTicker: 'FB2A.DE',
        name: 'Meta',
        category: 'stock',
        currency: 'EUR',
        quoteProvider: 'yahoo',
        providerSymbol: 'FB2A.DE',
        priceMultiplier: 1,
        sector: null,
        country: 'DE',
        lastKnownPrice: 500,
        lastKnownPriceAt: null,
      },
      {
        id: 'inst-lpp',
        brokerTicker: 'LPP.PL',
        name: 'LPP',
        category: 'stock',
        currency: 'PLN',
        quoteProvider: 'yahoo',
        providerSymbol: 'LPP.WA',
        priceMultiplier: 1,
        sector: null,
        country: 'PL',
        lastKnownPrice: 20000,
        lastKnownPriceAt: null,
      },
    ];

    const txs: TransactionRecord[] = [
      {
        id: 'div-fb2a',
        accountId: 'acc-pln',
        instrumentId: 'inst-fb2a',
        externalId: 'df1',
        positionId: null,
        executedAt: '2026-06-15T10:00:00Z',
        type: 'dividend',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 100,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'FB2A.DE USD 0.5250/ SHR',
      },
      {
        id: 'wht-fb2a',
        accountId: 'acc-pln',
        instrumentId: 'inst-fb2a',
        externalId: 'wf1',
        positionId: null,
        executedAt: '2026-06-15T10:00:00Z',
        type: 'withholding_tax',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: -15,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'FB2A.DE USD WHT 15%',
      },
      {
        id: 'div-lpp',
        accountId: 'acc-pln',
        instrumentId: 'inst-lpp',
        externalId: 'dl1',
        positionId: null,
        executedAt: '2026-06-15T10:00:00Z',
        type: 'dividend',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 100,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'LPP.PL PLN 330.0000/ SHR',
      },
      {
        id: 'wht-lpp',
        accountId: 'acc-pln',
        instrumentId: 'inst-lpp',
        externalId: 'wl1',
        positionId: null,
        executedAt: '2026-06-15T10:00:00Z',
        type: 'withholding_tax',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: -19,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'LPP.PL PLN WHT 19%',
      },
    ];

    const pit = computePolishPit38({ accounts, instruments: instMeta, transactions: txs, fxRates });
    expect(pit).toHaveLength(1);
    expect(pit[0].foreignDividendsGrossPln).toBeCloseTo(100, 4);
    expect(pit[0].foreignDividendsTaxPaidPln).toBeCloseTo(15, 4);
    expect(pit[0].foreignDividendsRemainingTaxPln).toBeCloseTo(4, 4);
  });

  it('paginates through all PostgREST pages beyond 1,000 rows without truncation', async () => {
    const dataset = Array.from({ length: 2350 }, (_, idx) => idx + 1);
    const fetched = await fetchAllPages(async (from, to) => ({
      data: dataset.slice(from, to + 1),
      error: null,
    }));
    expect(fetched).toHaveLength(2350);
    expect(fetched[0]).toBe(1);
    expect(fetched[2349]).toBe(2350);
  });

  it('subtracts positive WHT refund corrections instead of double-counting them in dividends and PIT-38', () => {
    const txs: TransactionRecord[] = [
      {
        id: 'div-maa',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'd-maa',
        positionId: null,
        executedAt: '2026-01-10T10:00:00Z',
        type: 'dividend',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 10,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'O.US USD 1.00/SHR',
      },
      {
        id: 'wht-maa-orig',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'w-maa-1',
        positionId: null,
        executedAt: '2026-01-10T10:01:00Z',
        type: 'withholding_tax',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: -3, // 30% over-withheld
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'O.US USD WHT 30%',
      },
      {
        id: 'wht-maa-refund',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'w-maa-2',
        positionId: null,
        executedAt: '2026-06-15T10:00:00Z',
        type: 'withholding_tax',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 1.5, // +1.5 USD WHT refund correction (FX 4.2 -> 6.3 PLN refunded)
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'corr O.US USD WHT 15% from 2026-01-10',
      },
    ];

    const divReport = computeDividendsReport({
      accounts,
      instruments,
      transactions: txs,
      fxRates,
      openPositions: [],
      accountFilterId: 'acc-usd',
    });

    // Gross = 10 * 4.0 = 40; WHT = 3 * 4.0 - 1.5 * 4.2 = 12.0 - 6.3 = 5.7; Net = 34.3 PLN
    expect(divReport.totalGrossDividendsPln).toBeCloseTo(40, 4);
    expect(divReport.totalWhtPln).toBeCloseTo(5.7, 4);
    expect(divReport.totalNetDividendsPln).toBeCloseTo(34.3, 4);
    const monthlyNetSum = divReport.monthlySeries.reduce((s, m) => s + m.netDividendsPln, 0);
    const monthlyWhtSum = divReport.monthlySeries.reduce((s, m) => s + m.whtPln, 0);
    const instNetSum = divReport.byInstrument.reduce((s, r) => s + r.netPln, 0);
    expect(monthlyNetSum).toBeCloseTo(divReport.totalNetDividendsPln, 4);
    expect(monthlyWhtSum).toBeCloseTo(divReport.totalWhtPln, 4);
    expect(instNetSum).toBeCloseTo(divReport.totalNetDividendsPln, 4);

    // PIT-38 uses D-1 rates (2026-01-09: 4.0, 2026-06-14: 4.2) -> same net paid 5.7 PLN, due 19% = 7.6 -> remaining = 1.9 PLN
    const pit = computePolishPit38({ accounts, instruments, transactions: txs, fxRates });
    expect(pit).toHaveLength(1);
    expect(pit[0].foreignDividendsGrossPln).toBeCloseTo(40, 4);
    expect(pit[0].foreignDividendsTaxPaidPln).toBeCloseTo(5.7, 4);
    expect(pit[0].foreignDividendsRemainingTaxPln).toBeCloseTo(1.9, 4);
  });

  it('computes exact native USD dashboard metrics, TWR/XIRR, and accounting identity separately from PLN FX translation', () => {
    const usdPrices: DailyPricePoint[] = [
      { instrumentId: 'inst-o', priceDate: '2026-01-10', closePrice: 80, currency: 'USD', source: 'yahoo' },
      { instrumentId: 'inst-o', priceDate: '2026-06-15', closePrice: 90, currency: 'USD', source: 'yahoo' },
      { instrumentId: 'inst-o', priceDate: '2026-12-01', closePrice: 60, currency: 'USD', source: 'yahoo' },
    ];

    const txs: TransactionRecord[] = [
      {
        id: 'usd-tr1',
        accountId: 'acc-usd',
        instrumentId: null,
        externalId: 'utr1',
        positionId: null,
        executedAt: '2026-01-10T09:00:00Z',
        type: 'transfer',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 100,
        currency: 'USD',
        fxRate: 0.25,
        counterpartyAccountExt: '50404305',
        comment: null,
      },
      {
        id: 'usd-buy1',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'ubuy1',
        positionId: 'up1',
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: null,
        quantity: 1,
        unitPrice: 80,
        amount: -80,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'usd-sell1',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'usell1',
        positionId: 'up1',
        executedAt: '2026-06-15T10:00:00Z',
        type: 'sell',
        product: null,
        quantity: 0.5,
        unitPrice: 90,
        amount: 45,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'usd-div1',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'udiv1',
        positionId: null,
        executedAt: '2026-06-15T11:00:00Z',
        type: 'dividend',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 10,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'usd-wht1',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'uwht1',
        positionId: null,
        executedAt: '2026-06-15T11:01:00Z',
        type: 'withholding_tax',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: -1.5,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
    ];

    const workspace: LoadedUserWorkspace = {
      configured: true,
      userEmail: 'test@example.com',
      accounts,
      instruments,
      transactions: txs,
      dailyPrices: usdPrices,
      fxRates,
      benchmarks: [],
      snapshots: [],
      importBatches: [],
      allocationTargets: [],
    };

    const view = buildDashboardView(workspace, 'acc-usd');
    expect(view.selectedAccount?.currency).toBe('USD');
    expect(view.nativeMetrics).not.toBeNull();
    const nm = view.nativeMetrics!;

    // Cash = 100 - 80 + 45 + 10 - 1.5 = 73.5 USD; Invested = 0.5 * 60 = 30 USD => Total = 103.5 USD
    expect(nm.cash).toBeCloseTo(73.5, 4);
    expect(nm.investedValue).toBeCloseTo(30, 4);
    expect(nm.totalValue).toBeCloseTo(103.5, 4);
    expect(nm.netDeposits).toBeCloseTo(100, 4);
    expect(nm.totalProfit).toBeCloseTo(3.5, 4);
    expect(nm.unrealizedPnl).toBeCloseTo(-10, 4);
    expect(nm.realizedPnl).toBeCloseTo(5, 4);
    expect(nm.dividendsGross).toBeCloseTo(10, 4);
    expect(nm.wht).toBeCloseTo(1.5, 4);
    expect(nm.dividendsNet).toBeCloseTo(8.5, 4);
    expect(nm.passiveIncomeNet).toBeCloseTo(8.5, 4);
    // Accounting identity in native USD must close to zero
    expect(nm.totalProfit - (nm.unrealizedPnl + nm.realizedPnl + nm.passiveIncomeNet)).toBeCloseTo(0, 6);
    expect(nm.weightedDepositFxToPln).toBeCloseTo(4.0, 4);
    expect(nm.currentFxToPln).toBeCloseTo(4.5, 4);

    // USD TWR = +3.50% whereas PLN TWR is higher (~+16.44%) due to USD/PLN appreciation (4.0 -> 4.5)
    expect(nm.twrPct).toBeCloseTo(3.5, 2);
    expect(view.twrPct).toBeGreaterThan(nm.twrPct + 10);
    expect(nm.xirrPct).not.toBeNull();
    expect(view.fifo.closedTrades[0].realizedPnlAccount).toBeCloseTo(5, 4);
  });

  it('resolves manual GPW/broker tickers, enforces cash sign semantics, and calculates PKNORLEN FIFO + TWR + PIT-38', () => {
    expect(resolveManualTicker('pknorlen', 'AUTO')).toEqual({
      ticker: 'PKN.PL',
      suggestedName: 'ORLEN',
    });
    expect(resolveManualTicker('PKN', '.PL')).toEqual({
      ticker: 'PKN.PL',
      suggestedName: null,
    });
    expect(resolveManualTicker('aapl', '.US')).toEqual({
      ticker: 'AAPL.US',
      suggestedName: null,
    });
    expect(resolveManualTicker('EDO0536', 'MANUAL')).toEqual({
      ticker: 'EDO0536',
      suggestedName: null,
    });

    expect(normalizeManualSignedAmount('buy', 4577.28)).toBe(-4577.28);
    expect(normalizeManualSignedAmount('withdrawal', -100)).toBe(-100);
    expect(normalizeManualSignedAmount('withholding_tax', 15)).toBe(-15);
    expect(normalizeManualSignedAmount('fee', 5)).toBe(-5);
    expect(normalizeManualSignedAmount('sell', -5754)).toBe(5754);
    expect(normalizeManualSignedAmount('deposit', -4577.28)).toBe(4577.28);
    expect(normalizeManualSignedAmount('dividend', -50)).toBe(50);
    expect(normalizeManualSignedAmount('free_funds_interest', -12)).toBe(12);
    expect(normalizeManualSignedAmount('correction', -25)).toBe(-25);
    expect(normalizeManualSignedAmount('correction', 25)).toBe(25);

    const mbankAcc: AccountRecord = {
      id: 'acc-mbank',
      broker: 'manual',
      externalAccountId: 'manual-1',
      name: 'mBank eMakler',
      currency: 'PLN',
      taxWrapper: 'standard',
    };
    const pknInst: InstrumentRecord = {
      id: 'inst-pkn',
      brokerTicker: 'PKN.PL',
      name: 'ORLEN',
      category: 'stock',
      currency: 'PLN',
      quoteProvider: 'yahoo',
      providerSymbol: 'PKN.WA',
      priceMultiplier: 1,
      sector: 'Energy',
      country: 'PL',
      lastKnownPrice: 115.08,
      lastKnownPriceAt: '2026-02-26T12:00:00Z',
    };
    const pknTxs: TransactionRecord[] = [
      {
        id: 'm-dep',
        accountId: 'acc-mbank',
        instrumentId: null,
        externalId: 'm-dep-1',
        positionId: null,
        executedAt: '2025-08-08T10:00:00Z',
        type: 'deposit',
        product: 'Ręczne',
        quantity: null,
        unitPrice: null,
        amount: 4577.28,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'm-buy',
        accountId: 'acc-mbank',
        instrumentId: 'inst-pkn',
        externalId: 'm-buy-1',
        positionId: null,
        executedAt: '2025-08-08T12:00:00Z',
        type: 'buy',
        product: 'Ręczne',
        quantity: 50,
        unitPrice: 4577.28 / 50,
        amount: -4577.28,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'mBank 101580479',
      },
      {
        id: 'm-sell',
        accountId: 'acc-mbank',
        instrumentId: 'inst-pkn',
        externalId: 'm-sell-1',
        positionId: null,
        executedAt: '2026-02-26T12:00:00Z',
        type: 'sell',
        product: 'Ręczne',
        quantity: 50,
        unitPrice: 115.08,
        amount: 5754.0,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: 'mBank 105211292',
      },
    ];
    const pknPrices: DailyPricePoint[] = [
      {
        instrumentId: 'inst-pkn',
        priceDate: '2025-08-08',
        closePrice: 91.5456,
        currency: 'PLN',
        source: 'yahoo',
      },
      {
        instrumentId: 'inst-pkn',
        priceDate: '2026-02-26',
        closePrice: 115.08,
        currency: 'PLN',
        source: 'yahoo',
      },
    ];

    const view = buildDashboardView(
      {
        configured: true,
        userEmail: 'test@example.com',
        accounts: [mbankAcc],
        instruments: [pknInst],
        transactions: pknTxs,
        dailyPrices: pknPrices,
        fxRates: [],
        benchmarks: [],
        snapshots: [],
        importBatches: [],
        allocationTargets: [],
      },
      'acc-mbank'
    );

    expect(view.fifo.openPositions).toHaveLength(0);
    expect(view.fifo.closedTrades).toHaveLength(1);
    expect(view.fifo.realizedPnlTotalPln).toBeCloseTo(1176.72, 2);
    expect(view.fifo.closedTrades[0].realizedPnlPct).toBeCloseTo(25.7078, 2);
    expect(view.fifo.cashTotalPln).toBeCloseTo(5754.0, 2);
    expect(view.twrPct).toBeCloseTo(25.7078, 2);

    const pit2026 = view.pit38.find((y) => y.year === 2026)!;
    expect(pit2026).toBeDefined();
    expect(pit2026.revenuePln).toBeCloseTo(5754.0, 2);
    expect(pit2026.costPln).toBeCloseTo(4577.28, 2);
    expect(pit2026.profitPln).toBeCloseTo(1176.72, 2);
    expect(pit2026.tax19Pln).toBeCloseTo(1176.72 * 0.19, 2);
  });

  it('classifies REITs, bond ETFs, crypto, and look-through ETF exposures with manual override support', () => {
    const mkInst = (
      overrides: Partial<InstrumentRecord> & { brokerTicker: string; name: string }
    ): InstrumentRecord => ({
      id: `id-${overrides.brokerTicker}`,
      category: 'stock',
      currency: 'USD',
      quoteProvider: 'yahoo',
      providerSymbol: null,
      priceMultiplier: 1,
      sector: null,
      country: null,
      lastKnownPrice: 100,
      lastKnownPriceAt: null,
      ...overrides,
    });

    const o = classifyInstrumentForBalance(mkInst({ brokerTicker: 'O.US', name: 'Realty Income', country: 'US' }));
    expect(o.asset).toBe('reit');
    expect(o.regions).toEqual({ US: 1 });
    expect(o.markets).toEqual({ developed: 1 });

    const vici = classifyInstrumentForBalance(mkInst({ brokerTicker: 'VICI.US', name: 'VICI Properties', country: 'US' }));
    expect(vici.asset).toBe('reit');

    const etfCash = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'ETFBCASH.PL', name: 'Obligacji 6M', category: 'etf', currency: 'PLN', country: 'PL' })
    );
    expect(etfCash.asset).toBe('bond');
    expect(etfCash.regions).toEqual({ PL: 1 });
    expect(etfCash.markets).toEqual({ emerging: 1 });

    const ib01 = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'IB01.UK', name: 'Treasury Bond 0-1y', category: 'etf', country: 'GB' })
    );
    expect(ib01.asset).toBe('bond');
    expect(ib01.regions).toEqual({ US: 1 });
    expect(ib01.markets).toEqual({ developed: 1 });

    const btc = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'ETNVIRBTCP.PL', name: 'Bitcoin Prime - ETP', category: 'etn', currency: 'PLN', country: 'PL' })
    );
    expect(btc.asset).toBe('crypto');
    expect(btc.markets).toEqual({ cash_crypto: 1 });

    const isac = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'ISAC.UK', name: 'MSCI ACWI', category: 'etf', country: 'GB' })
    );
    expect(isac.asset).toBe('etf');
    expect(isac.regions).toEqual({ US: 0.64, EU: 0.15, ASIA: 0.16, OTHER: 0.05 });
    expect(isac.markets).toEqual({ developed: 0.89, emerging: 0.11 });

    const eimi = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'EIMI.UK', name: 'Core MSCI EM IMI', category: 'etf', country: 'GB' })
    );
    expect(eimi.regions).toEqual({ ASIA: 0.80, OTHER: 0.20 });
    expect(eimi.markets).toEqual({ emerging: 1 });

    const spxPln = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'ETFBSPXPL.PL', name: 'S&P 500 PLN-Hedged', category: 'etf', currency: 'PLN', country: 'PL' })
    );
    expect(spxPln.regions).toEqual({ US: 1 });
    expect(spxPln.markets).toEqual({ developed: 1 });
    expect(spxPln.currencyBucket).toBe('PLN');

    const fb2a = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'FB2A.DE', name: 'Meta', category: 'stock', currency: 'EUR', country: 'DE' })
    );
    expect(fb2a.asset).toBe('stock');
    expect(fb2a.regions).toEqual({ US: 1 });
    expect(fb2a.currencyBucket).toBe('EUR');

    const serialized = serializeBalanceOverride({ asset: 'bond', region: 'EU', market: 'developed' });
    expect(serialized).toBe('balance:asset=bond;region=EU;market=developed');
    expect(parseBalanceOverride(serialized)).toEqual({ asset: 'bond', region: 'EU', market: 'developed' });

    const overridden = classifyInstrumentForBalance(
      mkInst({ brokerTicker: 'CUSTOM.UK', name: 'Custom', sector: serialized })
    );
    expect(overridden.hasOverride).toBe(true);
    expect(overridden.asset).toBe('bond');
    expect(overridden.regions).toEqual({ EU: 1 });
    expect(overridden.markets).toEqual({ developed: 1 });
  });

  it('computes 100% portfolio balance across all 4 dimensions and calculates rebalancing deltas with planned deposit', () => {
    const isacInst: InstrumentRecord = {
      id: 'inst-isac',
      brokerTicker: 'ISAC.UK',
      name: 'MSCI ACWI',
      category: 'etf',
      currency: 'USD',
      quoteProvider: 'yahoo',
      providerSymbol: 'ISAC.L',
      priceMultiplier: 1,
      sector: null,
      country: 'GB',
      lastKnownPrice: 100,
      lastKnownPriceAt: null,
    };
    const allInsts = [...instruments, isacInst];
    const txs: TransactionRecord[] = [
      {
        id: 'b-dep',
        accountId: 'acc-pln',
        instrumentId: null,
        externalId: 'bd1',
        positionId: null,
        executedAt: '2026-01-10T09:00:00Z',
        type: 'deposit',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 2500,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'b-asb',
        accountId: 'acc-pln',
        instrumentId: 'inst-asb',
        externalId: 'ba1',
        positionId: null,
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: null,
        quantity: 10, // market value on 2026-12-01 = 10 * 150 = 1500 PLN (remaining PLN cash = 1000 PLN)
        unitPrice: 150,
        amount: -1500,
        currency: 'PLN',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'b-usd-dep',
        accountId: 'acc-usd',
        instrumentId: null,
        externalId: 'bd2',
        positionId: null,
        executedAt: '2026-01-10T09:00:00Z',
        type: 'deposit',
        product: null,
        quantity: null,
        unitPrice: null,
        amount: 1000,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'b-isac',
        accountId: 'acc-usd',
        instrumentId: 'inst-isac',
        externalId: 'bi1',
        positionId: null,
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: null,
        quantity: 10, // market value = 10 * 100 * 4.5 = 4500 PLN
        unitPrice: 100,
        amount: -1000,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
      {
        id: 'b-o',
        accountId: 'acc-usd',
        instrumentId: 'inst-o',
        externalId: 'bo1',
        positionId: null,
        executedAt: '2026-01-10T10:00:00Z',
        type: 'buy',
        product: null,
        quantity: 10, // market value = 10 * 60 * 4.5 = 2700 PLN; wait: usd cash = 0? add deposit of 600 USD first or adjust: let's match prices
        unitPrice: 60,
        amount: -600,
        currency: 'USD',
        fxRate: null,
        counterpartyAccountExt: null,
        comment: null,
      },
    ];
    // Top up USD cash by +600 USD so O.US leaves 0 cash in USD cleanly (only 1000 PLN cash in PLN account)
    txs.push({
      id: 'b-usd-dep2',
      accountId: 'acc-usd',
      instrumentId: null,
      externalId: 'bd3',
      positionId: null,
      executedAt: '2026-01-10T09:05:00Z',
      type: 'deposit',
      product: null,
      quantity: null,
      unitPrice: null,
      amount: 600,
      currency: 'USD',
      fxRate: null,
      counterpartyAccountExt: null,
      comment: null,
    });

    const prices: DailyPricePoint[] = [
      ...dailyPrices,
      { instrumentId: 'inst-isac', priceDate: '2026-12-01', closePrice: 100, currency: 'USD', source: 'yahoo' },
    ];

    const fifo = computeFifoPortfolio({
      accounts,
      instruments: allInsts,
      transactions: txs,
      dailyPrices: prices,
      fxRates,
      asOfDate: '2026-12-01',
    });

    // Total = 1500 (ASB stock/PL) + 1000 (cash PLN) + 4500 (ISAC ETF/USD) + 2700 (O REIT/US/USD) = 9700? Wait: add 300 PLN deposit so total = 10000 PLN clean!
    const report = computePortfolioBalance({
      openPositions: fifo.openPositions,
      instruments: allInsts,
      cashByAccount: fifo.cashByAccount,
      accounts,
      fxRates,
      asOfDate: '2026-12-01',
      plannedDepositPln: 300, // 9700 + 300 = 10000 PLN
      allocationTargets: [
        { id: 't1', targetType: 'category', targetKey: 'asset:etf', targetPct: 50 },
        { id: 't2', targetType: 'category', targetKey: 'asset:reit', targetPct: 30 },
        { id: 't3', targetType: 'category', targetKey: 'stock', targetPct: 20 }, // tests legacy fallback
        { id: 't4', targetType: 'category', targetKey: 'region:US', targetPct: 60 },
        { id: 't5', targetType: 'currency', targetKey: 'USD', targetPct: 75 },
      ],
    });

    expect(report.totalValuePln).toBeCloseTo(9700, 2);

    // Every dimension's currentPct sums to 100%
    for (const dim of ['asset', 'region', 'market', 'currency'] as const) {
      const pctSum = report.dimensions[dim].reduce((s, r) => s + r.currentPct, 0);
      expect(pctSum).toBeCloseTo(100, 4);
    }

    const assetMap = new Map(report.dimensions.asset.map((r) => [r.key, r]));
    expect(assetMap.get('etf')!.currentPln).toBeCloseTo(4500, 2);
    expect(assetMap.get('etf')!.deltaPln).toBeCloseTo(500, 2); // target 50% of 10000 = 5000 -> +500
    expect(assetMap.get('reit')!.currentPln).toBeCloseTo(2700, 2);
    expect(assetMap.get('reit')!.deltaPln).toBeCloseTo(300, 2); // target 30% of 10000 = 3000 -> +300
    expect(assetMap.get('stock')!.targetPct).toBe(20); // legacy unprefixed fallback works
    expect(assetMap.get('cash')!.currentPln).toBeCloseTo(1000, 2);

    // Region US = O.US (2700) + 0.64 * ISAC.UK (4500) = 2700 + 2880 = 5580 PLN
    const regionMap = new Map(report.dimensions.region.map((r) => [r.key, r]));
    expect(regionMap.get('US')!.currentPln).toBeCloseTo(5580, 2);
    expect(regionMap.get('PL')!.currentPln).toBeCloseTo(1500, 2);
    expect(regionMap.get('EU')!.currentPln).toBeCloseTo(675, 2);
    expect(regionMap.get('ASIA')!.currentPln).toBeCloseTo(720, 2);

    // Currency USD = 4500 + 2700 = 7200; target 75% of 10000 = 7500 -> +300
    const curMap = new Map(report.dimensions.currency.map((r) => [r.key, r]));
    expect(curMap.get('USD')!.currentPln).toBeCloseTo(7200, 2);
    expect(curMap.get('USD')!.deltaPln).toBeCloseTo(300, 2);
  });
});
