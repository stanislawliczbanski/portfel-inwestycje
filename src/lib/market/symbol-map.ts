import type { InstrumentCategory, QuoteProvider } from '@/lib/engine/types';

export interface MappedInstrumentMeta {
  brokerTicker: string;
  category: InstrumentCategory;
  currency: string;
  quoteProvider: QuoteProvider;
  providerSymbol: string | null;
  priceMultiplier: number;
  country: string | null;
}

const SUFFIX_MAP: Record<string, { yahooSuffix: string; currency: string; country: string }> = {
  '.PL': { yahooSuffix: '.WA', currency: 'PLN', country: 'PL' },
  '.DE': { yahooSuffix: '.DE', currency: 'EUR', country: 'DE' },
  '.UK': { yahooSuffix: '.L', currency: 'USD', country: 'GB' },
  '.US': { yahooSuffix: '', currency: 'USD', country: 'US' },
  '.NO': { yahooSuffix: '.OL', currency: 'NOK', country: 'NO' },
  '.FR': { yahooSuffix: '.PA', currency: 'EUR', country: 'FR' },
  '.NL': { yahooSuffix: '.AS', currency: 'EUR', country: 'NL' },
  '.ES': { yahooSuffix: '.MC', currency: 'EUR', country: 'ES' },
  '.IT': { yahooSuffix: '.MI', currency: 'EUR', country: 'IT' },
  '.CH': { yahooSuffix: '.SW', currency: 'CHF', country: 'CH' },
  '.SE': { yahooSuffix: '.ST', currency: 'SEK', country: 'SE' },
  '.DK': { yahooSuffix: '.CO', currency: 'DKK', country: 'DK' },
};

export function mapXtbCategory(rawCategory?: string | null): InstrumentCategory {
  const norm = (rawCategory ?? '').trim().toUpperCase();
  if (norm === 'ETF') return 'etf';
  if (norm === 'ETN' || norm === 'ETC') return 'etn';
  if (norm === 'CFD') return 'cfd';
  if (norm === 'BOND' || norm === 'BONDS') return 'bond';
  if (norm === 'CASH') return 'cash';
  if (norm === 'STOCK' || norm === 'STC' || norm === '') return 'stock';
  return 'other';
}

export function mapXtbTicker(
  brokerTicker: string,
  rawCategory?: string | null,
  fallbackCurrency = 'PLN'
): MappedInstrumentMeta {
  const cleanTicker = brokerTicker.trim().toUpperCase();
  const category = mapXtbCategory(rawCategory);

  if (category === 'cfd') {
    return {
      brokerTicker: cleanTicker,
      category: 'cfd',
      currency: fallbackCurrency,
      quoteProvider: 'manual',
      providerSymbol: null,
      priceMultiplier: 1,
      country: null,
    };
  }

  for (const [xtbSuffix, target] of Object.entries(SUFFIX_MAP)) {
    if (cleanTicker.endsWith(xtbSuffix)) {
      const base = cleanTicker.slice(0, -xtbSuffix.length);
      const normalizedBase = xtbSuffix === '.US' ? base.replaceAll('.', '-') : base;
      return {
        brokerTicker: cleanTicker,
        category,
        currency: target.currency,
        quoteProvider: 'yahoo',
        providerSymbol: `${normalizedBase}${target.yahooSuffix}`,
        priceMultiplier: 1,
        country: target.country,
      };
    }
  }

  return {
    brokerTicker: cleanTicker,
    category,
    currency: fallbackCurrency,
    quoteProvider: 'manual',
    providerSymbol: null,
    priceMultiplier: 1,
    country: null,
  };
}

export function getStooqSymbol(brokerTicker: string): string | null {
  const clean = brokerTicker.trim().toUpperCase();
  if (clean.endsWith('.PL')) {
    return clean.slice(0, -3).toLowerCase();
  }
  if (clean.endsWith('.US')) {
    return `${clean.slice(0, -3).toLowerCase().replaceAll('.', '-')}.us`;
  }
  if (clean.endsWith('.UK')) {
    return `${clean.slice(0, -3).toLowerCase()}.uk`;
  }
  if (clean.endsWith('.DE')) {
    return `${clean.slice(0, -3).toLowerCase()}.de`;
  }
  return null;
}
