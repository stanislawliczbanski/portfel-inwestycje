import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  excelSerialToIso,
  parseXtbCsv,
  parseXtbTradeComment,
  parseXtbTransferComment,
  parseXtbUpload,
} from '@/lib/parsers/xtb';
import { mapXtbTicker } from '@/lib/market/symbol-map';

describe('XTB parser helpers', () => {
  it('parses all XTB trade comment formats (with ticker, fractional split, legacy without ticker)', () => {
    expect(parseXtbTradeComment('OPEN BUY NUCL.UK 0.0514 @ 36.785')).toEqual({
      quantity: 0.0514,
      unitPrice: 36.785,
    });
    expect(parseXtbTradeComment('OPEN BUY ETNVIRBTCP.PL 1/1.7052 @ 24.465')).toEqual({
      quantity: 1,
      unitPrice: 24.465,
    });
    expect(parseXtbTradeComment('OPEN BUY 0.0824 @ 84.860')).toEqual({
      quantity: 0.0824,
      unitPrice: 84.86,
    });
    expect(parseXtbTradeComment('CLOSE BUY ASB.PL 0.5168/1.6404 @ 152.60')).toEqual({
      quantity: 0.5168,
      unitPrice: 152.6,
    });
  });

  it('parses Excel serial dates to UTC ISO strings', () => {
    expect(excelSerialToIso('46356.44041487268')).toBe('2026-11-30T10:34:11.845Z');
  });

  it('parses transfer currency conversion comment and counterparty', () => {
    const res = parseXtbTransferComment(
      'Currency conversion, PLN to USD from TA: 50404305 to: 54308121, Exchange rate:0.252711',
      '50404305'
    );
    expect(res).toEqual({
      counterpartyAccountExt: '54308121',
      fxRate: 0.252711,
    });
  });

  it('maps XTB suffixes to Yahoo Finance tickers and currencies', () => {
    expect(mapXtbTicker('ASB.PL', 'STOCK')).toMatchObject({
      providerSymbol: 'ASB.WA',
      currency: 'PLN',
      category: 'stock',
    });
    expect(mapXtbTicker('ISAC.UK', 'ETF')).toMatchObject({
      providerSymbol: 'ISAC.L',
      currency: 'USD',
      category: 'etf',
    });
    expect(mapXtbTicker('FB2A.DE', 'STOCK')).toMatchObject({
      providerSymbol: 'FB2A.DE',
      currency: 'EUR',
    });
    expect(mapXtbTicker('EQNR.NO', 'STOCK')).toMatchObject({
      providerSymbol: 'EQNR.OL',
      currency: 'NOK',
    });
    expect(mapXtbTicker('BRK.B.US', 'STOCK')).toMatchObject({
      providerSymbol: 'BRK-B',
      currency: 'USD',
    });
  });

  it('parses XTB CSV exports cleanly', () => {
    const csv = [
      'Type;Instrument;Ticker;Category;Time;Amount;ID;Comment;Product;Position ID',
      'Deposit;;;;2026-01-05 10:00:00;1000.00;1001;BLIK deposit;My Trades;',
      'Stock purchase;Asbis;ASB.PL;STOCK;2026-01-06 11:00:00;-300.00;1002;OPEN BUY ASB.PL 2 @ 150.00;My Trades;2001',
      'Dividend;Asbis;ASB.PL;STOCK;2026-05-10 08:00:00;10.00;1003;ASB.PL USD 0.20/ SHR;My Trades;',
      'Total;;;;;710.00;;;;',
    ].join('\n');

    const wb = parseXtbCsv(csv, 'PLN_50404305_2026-01-01_2026-12-02.csv');
    expect(wb.externalAccountId).toBe('50404305');
    expect(wb.currency).toBe('PLN');
    expect(wb.transactions).toHaveLength(3);
    expect(wb.reconciliation.isBalanced).toBe(true);
    expect(wb.reconciliation.cashDiff).toBe(0);
  });
});

describe('Real XTB ZIP export reconciliation', () => {
  const samplePath = path.resolve(
    process.cwd(),
    'Przykładowe_pliki/50404305_54308121_2006-01-01_2026-12-02.zip'
  );
  const exists = fs.existsSync(samplePath);

  it.skipIf(!exists)(
    'parses all 3 XTB accounts with 0 unmatched rows and 0 cash/position mismatches',
    async () => {
      const buffer = fs.readFileSync(samplePath);
      const parsed = await parseXtbUpload(buffer, path.basename(samplePath));

      expect(parsed.workbooks).toHaveLength(3);

      const byAcc = new Map(parsed.workbooks.map((w) => [w.externalAccountId, w]));
      expect(byAcc.get('54308121')).toMatchObject({ currency: 'USD', taxWrapper: 'standard' });
      expect(byAcc.get('50404305')).toMatchObject({ currency: 'PLN', taxWrapper: 'standard' });
      expect(byAcc.get('53885567')).toMatchObject({ currency: 'PLN', taxWrapper: 'ike' });

      for (const wb of parsed.workbooks) {
        expect(wb.reconciliation.unmatchedRows).toEqual([]);
        expect(wb.reconciliation.qtyMismatches).toEqual([]);
        expect(wb.reconciliation.cashDiff ?? 0).toBeLessThanOrEqual(0.01);
        expect(wb.reconciliation.isBalanced).toBe(true);
      }

      const ike = byAcc.get('53885567')!;
      expect(ike.reconciliation.spinoffsSynthesized).toBe(3); // CRQ.PL + 2x S2B.PL
    }
  );
});
