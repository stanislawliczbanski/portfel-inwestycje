import YahooFinance from 'yahoo-finance2';
import { getStooqSymbol } from './symbol-map';

export interface HistoricalQuoteBar {
  priceDate: string; // YYYY-MM-DD
  closePrice: number;
  source: string;
}

const yahooFinance = new YahooFinance({
  suppressNotices: ['yahooSurvey', 'ripHistorical'],
});

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function fetchYahooDailyQuotes(
  symbol: string,
  startDate: string,
  endDate: string,
  multiplier = 1
): Promise<HistoricalQuoteBar[]> {
  try {
    const res = await yahooFinance.chart(symbol, {
      period1: startDate,
      period2: addDaysIso(endDate, 1),
      interval: '1d',
    });
    const out: HistoricalQuoteBar[] = [];
    for (const q of res.quotes ?? []) {
      if (q.date && typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0) {
        out.push({
          priceDate: q.date.toISOString().slice(0, 10),
          closePrice: Number((q.close * multiplier).toFixed(6)),
          source: 'yahoo',
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function fetchStooqDailyQuotes(
  stooqSymbol: string,
  startDate: string,
  endDate: string,
  multiplier = 1
): Promise<HistoricalQuoteBar[]> {
  const d1 = startDate.replaceAll('-', '');
  const d2 = endDate.replaceAll('-', '');
  const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSymbol.toLowerCase())}&d1=${d1}&d2=${d2}&i=d`;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return [];
    const csv = await res.text();
    const lines = csv.trim().split(/\r?\n/);
    if (lines.length < 2 || !lines[0].toLowerCase().includes('close')) return [];

    const out: HistoricalQuoteBar[] = [];
    for (let i = 1; i < lines.length; i++) {
      const parts = lines[i].split(',');
      if (parts.length < 5) continue;
      const priceDate = parts[0]?.trim();
      const close = Number(parts[4]);
      if (priceDate && /^\d{4}-\d{2}-\d{2}$/.test(priceDate) && Number.isFinite(close) && close > 0) {
        out.push({
          priceDate,
          closePrice: Number((close * multiplier).toFixed(6)),
          source: 'stooq',
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function fetchInstrumentDailyQuotes(params: {
  brokerTicker: string;
  quoteProvider: string;
  providerSymbol: string | null;
  priceMultiplier: number;
  startDate: string;
  endDate: string;
}): Promise<HistoricalQuoteBar[]> {
  const { brokerTicker, quoteProvider, providerSymbol, priceMultiplier, startDate, endDate } = params;
  if (quoteProvider === 'manual' || quoteProvider === 'xtb_snapshot') {
    return [];
  }

  if (quoteProvider === 'stooq' && providerSymbol) {
    return fetchStooqDailyQuotes(providerSymbol, startDate, endDate, priceMultiplier);
  }

  if (providerSymbol) {
    const yahooBars = await fetchYahooDailyQuotes(
      providerSymbol,
      startDate,
      endDate,
      priceMultiplier
    );
    if (yahooBars.length > 0) return yahooBars;
  }

  // Fallback to Stooq (especially reliable for GPW .PL tickers)
  const stooqSym = getStooqSymbol(brokerTicker);
  if (stooqSym) {
    const stooqBars = await fetchStooqDailyQuotes(stooqSym, startDate, endDate, priceMultiplier);
    if (stooqBars.length > 0) return stooqBars;
  }

  return [];
}

export interface BenchmarkTarget {
  symbol: string;
  label: string;
  currency: string;
  fetch: (startDate: string, endDate: string) => Promise<HistoricalQuoteBar[]>;
}

export const BENCHMARKS: BenchmarkTarget[] = [
  {
    symbol: '^GSPC',
    label: 'S&P 500',
    currency: 'USD',
    fetch: (s, e) => fetchYahooDailyQuotes('^GSPC', s, e, 1),
  },
  {
    symbol: 'WIG20',
    label: 'WIG20',
    currency: 'PLN',
    fetch: async (s, e) => {
      const stooq = await fetchStooqDailyQuotes('wig20', s, e, 1);
      if (stooq.length > 0) return stooq;
      return fetchYahooDailyQuotes('ETFBW20TR.WA', s, e, 1);
    },
  },
  {
    symbol: 'ISAC.L',
    label: 'MSCI ACWI',
    currency: 'USD',
    fetch: (s, e) => fetchYahooDailyQuotes('ISAC.L', s, e, 1),
  },
];
