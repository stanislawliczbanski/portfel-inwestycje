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

export type ManualMarketSuffix = 'AUTO' | '.PL' | '.US' | '.DE' | '.UK' | 'MANUAL';

const GPW_BROKER_ALIASES: Record<string, { ticker: string; name: string }> = {
  PKNORLEN: { ticker: 'PKN.PL', name: 'ORLEN' },
  ORLEN: { ticker: 'PKN.PL', name: 'ORLEN' },
  PKOBP: { ticker: 'PKO.PL', name: 'PKO BP' },
  PEKAO: { ticker: 'PEO.PL', name: 'Bank Pekao' },
  CDPROJEKT: { ticker: 'CDR.PL', name: 'CD Projekt' },
  CDR: { ticker: 'CDR.PL', name: 'CD Projekt' },
  KGHM: { ticker: 'KGH.PL', name: 'KGHM' },
  PZU: { ticker: 'PZU.PL', name: 'PZU' },
  LPP: { ticker: 'LPP.PL', name: 'LPP' },
  DINOPL: { ticker: 'DNP.PL', name: 'Dino Polska' },
  DINO: { ticker: 'DNP.PL', name: 'Dino Polska' },
  ALLEGRO: { ticker: 'ALE.PL', name: 'Allegro' },
  KRUK: { ticker: 'KRU.PL', name: 'Kruk' },
  MBANK: { ticker: 'MBK.PL', name: 'mBank' },
  SANTANDER: { ticker: 'SPL.PL', name: 'Santander Bank Polska' },
  SANPL: { ticker: 'SPL.PL', name: 'Santander Bank Polska' },
  ALIOR: { ticker: 'ALR.PL', name: 'Alior Bank' },
  BUDIMEX: { ticker: 'BDX.PL', name: 'Budimex' },
  ORANGEPL: { ticker: 'OPL.PL', name: 'Orange Polska' },
  JSW: { ticker: 'JSW.PL', name: 'JSW' },
  PGE: { ticker: 'PGE.PL', name: 'PGE' },
  TAURONPE: { ticker: 'TPE.PL', name: 'Tauron PE' },
  TAURON: { ticker: 'TPE.PL', name: 'Tauron PE' },
  ENEA: { ticker: 'ENA.PL', name: 'Enea' },
  CYFRPLSAT: { ticker: 'CPS.PL', name: 'Cyfrowy Polsat' },
  CCC: { ticker: 'CCC.PL', name: 'CCC' },
  XTB: { ticker: 'XTB.PL', name: 'XTB' },
  ASBIS: { ticker: 'ASB.PL', name: 'Asbis' },
  GPW: { ticker: 'GPW.PL', name: 'GPW' },
  DIAGNOSTYKA: { ticker: 'DIA.PL', name: 'Diagnostyka' },
  BENEFIT: { ticker: 'BFT.PL', name: 'Benefit Systems' },
  KETY: { ticker: 'KTY.PL', name: 'Grupa Kęty' },
  PEPCO: { ticker: 'PCO.PL', name: 'Pepco Group' },
  ZABKA: { ticker: 'ZAB.PL', name: 'Żabka Group' },
  TEXT: { ticker: 'TXT.PL', name: 'Text' },
  '11BIT': { ticker: '11B.PL', name: '11 bit studios' },
  DOMDEV: { ticker: 'DOM.PL', name: 'Dom Development' },
  INTERCARS: { ticker: 'CAR.PL', name: 'Inter Cars' },
  MILLENNIUM: { ticker: 'MIL.PL', name: 'Bank Millennium' },
  HANDLOWY: { ticker: 'BHW.PL', name: 'Bank Handlowy' },
  INGBSK: { ticker: 'ING.PL', name: 'ING Bank Śląski' },
  PLAYWAY: { ticker: 'PLW.PL', name: 'PlayWay' },
};

/**
 * Resolves manual ticker inputs (including Polish broker names like mBank `PKNORLEN`)
 * into normalized `.PL` / `.US` / `.DE` / `.UK` symbols with quote provider support.
 */
export function resolveManualTicker(
  rawTicker: string,
  marketSuffix: ManualMarketSuffix = 'AUTO'
): { ticker: string; suggestedName: string | null } {
  const cleaned = rawTicker.trim().toUpperCase();
  if (!cleaned) {
    return { ticker: '', suggestedName: null };
  }

  if (marketSuffix !== 'MANUAL') {
    const aliasKey = cleaned.replace(/[\s\-_.]+/g, '');
    const alias = GPW_BROKER_ALIASES[aliasKey];
    if (alias) {
      return { ticker: alias.ticker, suggestedName: alias.name };
    }
  }

  if (
    !cleaned.includes('.') &&
    (marketSuffix === '.PL' ||
      marketSuffix === '.US' ||
      marketSuffix === '.DE' ||
      marketSuffix === '.UK')
  ) {
    return { ticker: `${cleaned}${marketSuffix}`, suggestedName: null };
  }

  return { ticker: cleaned, suggestedName: null };
}

/** Enforces account-cash sign semantics on manually entered transactions. */
export function normalizeManualSignedAmount(type: string, rawAmount: number): number {
  if (!Number.isFinite(rawAmount)) return 0;
  if (type === 'buy' || type === 'withdrawal' || type === 'withholding_tax' || type === 'fee') {
    return rawAmount === 0 ? 0 : -Math.abs(rawAmount);
  }
  if (
    type === 'sell' ||
    type === 'deposit' ||
    type === 'dividend' ||
    type === 'free_funds_interest'
  ) {
    return Math.abs(rawAmount);
  }
  return rawAmount;
}
