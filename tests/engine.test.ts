import { describe, expect, it } from 'vitest';
import { computeFifoPortfolio } from '@/lib/engine/fifo';
import {
  calculateTwrSeries,
  calculateXirrPct,
  extractExternalCashFlows,
} from '@/lib/engine/returns';
import { computeDividendsReport } from '@/lib/engine/dividends';
import { computePolishPit38 } from '@/lib/engine/tax-pl';
import { fetchAllPages } from '@/lib/supabase/paginate';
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
});
