import type { AllocationTargetRow } from './dashboard';
import { buildFxIndex, findFxOnOrBefore } from './fifo';
import type { AccountRecord, FxRatePoint, InstrumentRecord, OpenPositionSummary } from './types';
import { toIsoDate } from '@/lib/utils';

export type BalanceDimension = 'asset' | 'region' | 'market' | 'currency';
export type AssetBucketKey = 'etf' | 'stock' | 'reit' | 'bond' | 'crypto' | 'cash';
export type RegionBucketKey = 'US' | 'PL' | 'EU' | 'ASIA' | 'OTHER';
export type MarketBucketKey = 'developed' | 'emerging' | 'cash_crypto';
export type CurrencyBucketKey = 'PLN' | 'USD' | 'EUR' | 'OTHER';

export interface BalanceBucketMeta<K extends string = string> {
  key: K;
  label: string;
  description: string;
  color: string;
}

export const ASSET_BUCKETS: BalanceBucketMeta<AssetBucketKey>[] = [
  {
    key: 'etf',
    label: 'ETF (akcyjne / sektorowe)',
    description: 'Indeksowe i sektorowe fundusze ETF na rynek akcji',
    color: '#10b981',
  },
  {
    key: 'stock',
    label: 'Akcje pojedyncze',
    description: 'Spółki giełdowe z GPW, USA i Europy',
    color: '#3b82f6',
  },
  {
    key: 'reit',
    label: 'REITy',
    description: 'Spółki nieruchomościowe i REIT-y dywidendowe',
    color: '#f59e0b',
  },
  {
    key: 'bond',
    label: 'Obligacje (ETF / skarbowe)',
    description: 'ETF-y obligacyjne (IB01, DTLA, ETFBCASH) i obligacje',
    color: '#8b5cf6',
  },
  {
    key: 'crypto',
    label: 'Krypto',
    description: 'ETP/ETN i ekspozycja kryptowalutowa',
    color: '#ec4899',
  },
  {
    key: 'cash',
    label: 'Gotówka',
    description: 'Wolne środki na kontach maklerskich',
    color: '#06b6d4',
  },
];

export const REGION_BUCKETS: BalanceBucketMeta<RegionBucketKey>[] = [
  {
    key: 'US',
    label: 'USA',
    description: 'Rynek amerykański (S&P 500, Nasdaq, spółki i REIT-y US)',
    color: '#3b82f6',
  },
  {
    key: 'PL',
    label: 'Polska',
    description: 'GPW (WIG20, sWIG80, spółki PL) i polskie obligacje',
    color: '#f43f5e',
  },
  {
    key: 'EU',
    label: 'Europa (bez PL)',
    description: 'Rynki Europy Zachodniej i Północnej',
    color: '#8b5cf6',
  },
  {
    key: 'ASIA',
    label: 'Azja',
    description: 'Indie, Chiny, Tajwan, Korea Południowa, Japonia',
    color: '#f59e0b',
  },
  {
    key: 'OTHER',
    label: 'Inne / Gotówka / Krypto',
    description: 'Pozostałe regiony (EM spoza Azji, Kanada/Australia), krypto i gotówka',
    color: '#64748b',
  },
];

export const MARKET_BUCKETS: BalanceBucketMeta<MarketBucketKey>[] = [
  {
    key: 'developed',
    label: 'Rynki rozwinięte (DM)',
    description: 'USA, Europa Zachodnia, Japonia, Australia, Kanada',
    color: '#10b981',
  },
  {
    key: 'emerging',
    label: 'Rynki wschodzące (EM)',
    description: 'Polska (wg klasyfikacji MSCI), Indie, Chiny, Tajwan, Ameryka Płd.',
    color: '#f59e0b',
  },
  {
    key: 'cash_crypto',
    label: 'Krypto / Gotówka / Inne',
    description: 'Gotówka na rachunkach, krypto i surowce/CFD',
    color: '#06b6d4',
  },
];

export const CURRENCY_BUCKETS: BalanceBucketMeta<CurrencyBucketKey>[] = [
  {
    key: 'PLN',
    label: 'PLN',
    description: 'Aktywa wyceniane w PLN (w tym ETF-y PLN-Hedged) i gotówka PLN',
    color: '#f43f5e',
  },
  {
    key: 'USD',
    label: 'USD',
    description: 'Aktywa i ETF-y dolarowe oraz gotówka USD',
    color: '#10b981',
  },
  {
    key: 'EUR',
    label: 'EUR',
    description: 'Aktywa i ETF-y w euro oraz gotówka EUR',
    color: '#3b82f6',
  },
  {
    key: 'OTHER',
    label: 'Inne waluty',
    description: 'NOK, GBP, CHF i pozostałe waluty',
    color: '#64748b',
  },
];

export function getBucketsForDimension(dimension: BalanceDimension): BalanceBucketMeta[] {
  if (dimension === 'asset') return ASSET_BUCKETS;
  if (dimension === 'region') return REGION_BUCKETS;
  if (dimension === 'market') return MARKET_BUCKETS;
  return CURRENCY_BUCKETS;
}

export function getTargetStorageKey(
  dimension: BalanceDimension,
  key: string
): { targetType: 'category' | 'currency'; targetKey: string } {
  if (dimension === 'currency') {
    return { targetType: 'currency', targetKey: key };
  }
  return { targetType: 'category', targetKey: `${dimension}:${key}` };
}

export interface BalanceOverride {
  asset?: AssetBucketKey;
  region?: RegionBucketKey;
  market?: MarketBucketKey;
}

const VALID_ASSETS = new Set<string>(ASSET_BUCKETS.map((b) => b.key));
const VALID_REGIONS = new Set<string>(REGION_BUCKETS.map((b) => b.key));
const VALID_MARKETS = new Set<string>(MARKET_BUCKETS.map((b) => b.key));

export function parseBalanceOverride(sector: string | null): BalanceOverride | null {
  if (!sector || !sector.startsWith('balance:')) return null;
  const body = sector.slice('balance:'.length);
  const out: BalanceOverride = {};
  for (const part of body.split(';')) {
    const [rawK, rawV] = part.split('=');
    const k = rawK?.trim();
    const v = rawV?.trim();
    if (!k || !v) continue;
    if (k === 'asset' && VALID_ASSETS.has(v)) out.asset = v as AssetBucketKey;
    else if (k === 'region' && VALID_REGIONS.has(v)) out.region = v as RegionBucketKey;
    else if (k === 'market' && VALID_MARKETS.has(v)) out.market = v as MarketBucketKey;
  }
  return out.asset || out.region || out.market ? out : null;
}

export function serializeBalanceOverride(override: BalanceOverride): string | null {
  const parts: string[] = [];
  if (override.asset) parts.push(`asset=${override.asset}`);
  if (override.region) parts.push(`region=${override.region}`);
  if (override.market) parts.push(`market=${override.market}`);
  return parts.length > 0 ? `balance:${parts.join(';')}` : null;
}

const REIT_TICKERS = new Set([
  'O.US',
  'VICI.US',
  'MAA.US',
  'PSA.US',
  'AMT.US',
  'WELL.US',
  'EQIX.US',
  'PLD.US',
  'REXR.US',
  'CPT.US',
  'ADC.US',
  'DLR.US',
  'SPG.US',
  'AVB.US',
  'EQR.US',
  'STAG.US',
  'WPC.US',
  'NNN.US',
  'VNQ.US',
  'IYR.US',
]);

const BOND_TICKERS = new Set([
  'ETFBCASH.PL',
  'IB01.UK',
  'DTLA.UK',
  'TLT.US',
  'SHY.US',
  'IEF.US',
  'AGG.US',
  'BND.US',
  'EDV.US',
  'TBIL.US',
  'IGLT.UK',
  'VAGF.DE',
  'EUNA.DE',
]);

interface KnownExposureSpec {
  asset: AssetBucketKey;
  regions: Partial<Record<RegionBucketKey, number>>;
  markets: Partial<Record<MarketBucketKey, number>>;
  effectiveCurrency?: CurrencyBucketKey;
}

const KNOWN_EXPOSURES: Record<string, KnownExposureSpec> = {
  'ISAC.UK': {
    asset: 'etf',
    regions: { US: 0.64, EU: 0.15, ASIA: 0.16, OTHER: 0.05 },
    markets: { developed: 0.89, emerging: 0.11 },
  },
  'EIMI.UK': {
    asset: 'etf',
    regions: { ASIA: 0.80, OTHER: 0.20 },
    markets: { emerging: 1 },
  },
  'NDIA.UK': {
    asset: 'etf',
    regions: { ASIA: 1 },
    markets: { emerging: 1 },
  },
  'CNDX.UK': {
    asset: 'etf',
    regions: { US: 1 },
    markets: { developed: 1 },
  },
  'ETFBSPXPL.PL': {
    asset: 'etf',
    regions: { US: 1 },
    markets: { developed: 1 },
    effectiveCurrency: 'PLN',
  },
  'ETFBNDXPL.PL': {
    asset: 'etf',
    regions: { US: 1 },
    markets: { developed: 1 },
    effectiveCurrency: 'PLN',
  },
  'ETFBW20TR.PL': {
    asset: 'etf',
    regions: { PL: 1 },
    markets: { emerging: 1 },
  },
  'ETFBS80TR.PL': {
    asset: 'etf',
    regions: { PL: 1 },
    markets: { emerging: 1 },
  },
  'ETFBDIVPL.PL': {
    asset: 'etf',
    regions: { PL: 1 },
    markets: { emerging: 1 },
  },
  'ETFBCASH.PL': {
    asset: 'bond',
    regions: { PL: 1 },
    markets: { emerging: 1 },
  },
  'IB01.UK': {
    asset: 'bond',
    regions: { US: 1 },
    markets: { developed: 1 },
  },
  'DTLA.UK': {
    asset: 'bond',
    regions: { US: 1 },
    markets: { developed: 1 },
  },
  'NUCL.UK': {
    asset: 'etf',
    regions: { US: 0.50, OTHER: 0.25, EU: 0.15, ASIA: 0.10 },
    markets: { developed: 0.90, emerging: 0.10 },
  },
  'NUKL.DE': {
    asset: 'etf',
    regions: { US: 0.50, OTHER: 0.25, EU: 0.15, ASIA: 0.10 },
    markets: { developed: 0.90, emerging: 0.10 },
  },
  'SMH.UK': {
    asset: 'etf',
    regions: { US: 0.75, ASIA: 0.15, EU: 0.10 },
    markets: { developed: 0.85, emerging: 0.15 },
  },
  'FB2A.DE': {
    asset: 'stock',
    regions: { US: 1 },
    markets: { developed: 1 },
  },
  'ETNVIRBTCP.PL': {
    asset: 'crypto',
    regions: { OTHER: 1 },
    markets: { cash_crypto: 1 },
  },
};

const EUROPEAN_COUNTRIES = new Set([
  'DE',
  'FR',
  'NL',
  'GB',
  'UK',
  'CH',
  'NO',
  'SE',
  'DK',
  'ES',
  'IT',
  'IE',
  'BE',
  'FI',
  'AT',
  'PT',
]);
const ASIAN_DEVELOPED_COUNTRIES = new Set(['JP', 'SG', 'HK']);
const ASIAN_EMERGING_COUNTRIES = new Set(['CN', 'IN', 'KR', 'TW', 'ID', 'TH', 'MY', 'VN']);

export function toCurrencyBucket(currency: string | null | undefined): CurrencyBucketKey {
  const c = (currency ?? '').trim().toUpperCase();
  if (c === 'PLN' || c === 'USD' || c === 'EUR') return c;
  return 'OTHER';
}

export interface InstrumentBalanceClassification {
  asset: AssetBucketKey;
  regions: Partial<Record<RegionBucketKey, number>>;
  markets: Partial<Record<MarketBucketKey, number>>;
  currencyBucket: CurrencyBucketKey;
  override: BalanceOverride | null;
  hasOverride: boolean;
}

export function classifyInstrumentForBalance(
  inst: InstrumentRecord
): InstrumentBalanceClassification {
  const ticker = inst.brokerTicker.trim().toUpperCase();
  const known = KNOWN_EXPOSURES[ticker];
  const override = parseBalanceOverride(inst.sector);

  let asset: AssetBucketKey;
  let regions: Partial<Record<RegionBucketKey, number>>;
  let markets: Partial<Record<MarketBucketKey, number>>;

  if (known) {
    asset = known.asset;
    regions = { ...known.regions };
    markets = { ...known.markets };
  } else {
    const isReit =
      REIT_TICKERS.has(ticker) ||
      /\breit\b|realty|properties|public storage|prologis|welltower|equinix|american tower|rexford/i.test(
        inst.name
      );
    const isBond =
      inst.category === 'bond' ||
      BOND_TICKERS.has(ticker) ||
      /obligacj|treasury|bond|\bedo\d|\bcoi\d|\btos\d|\bror\d|\bdor\d/i.test(
        `${ticker} ${inst.name}`
      );
    const isCrypto =
      (inst.category === 'etn' && /btc|bitcoin|eth|ethereum|sol|crypto/i.test(`${ticker} ${inst.name}`)) ||
      /bitcoin|ethereum|dogecoin|crypto|etnvirbtcp|\bibit\b|\bfbtc\b/i.test(
        `${ticker} ${inst.name}`
      );

    if (isReit) asset = 'reit';
    else if (isBond) asset = 'bond';
    else if (isCrypto) asset = 'crypto';
    else if (inst.category === 'etf') asset = 'etf';
    else if (inst.category === 'cash') asset = 'cash';
    else asset = 'stock';

    if (asset === 'crypto' || asset === 'cash' || inst.category === 'cfd') {
      regions = { OTHER: 1 };
      markets = { cash_crypto: 1 };
    } else {
      const country = (inst.country ?? '').trim().toUpperCase();
      if (ticker.endsWith('.PL') || country === 'PL') {
        regions = { PL: 1 };
        markets = { emerging: 1 };
      } else if (ticker.endsWith('.US') || country === 'US') {
        regions = { US: 1 };
        markets = { developed: 1 };
      } else if (EUROPEAN_COUNTRIES.has(country) || /\.(DE|FR|NL|UK|NO|SE|DK|CH|ES|IT)$/i.test(ticker)) {
        regions = { EU: 1 };
        markets = { developed: 1 };
      } else if (ASIAN_DEVELOPED_COUNTRIES.has(country)) {
        regions = { ASIA: 1 };
        markets = { developed: 1 };
      } else if (ASIAN_EMERGING_COUNTRIES.has(country)) {
        regions = { ASIA: 1 };
        markets = { emerging: 1 };
      } else {
        regions = { OTHER: 1 };
        markets = { developed: 1 };
      }
    }
  }

  if (override?.asset) {
    asset = override.asset;
  }
  if (override?.region) {
    regions = { [override.region]: 1 };
  }
  if (override?.market) {
    markets = { [override.market]: 1 };
  }

  return {
    asset,
    regions,
    markets,
    currencyBucket: known?.effectiveCurrency ?? toCurrencyBucket(inst.currency),
    override,
    hasOverride: override !== null,
  };
}

export interface BalanceRow {
  key: string;
  label: string;
  description: string;
  color: string;
  currentPln: number;
  currentPct: number;
  targetPct: number;
  diffPct: number;
  targetValueAfterPln: number;
  deltaPln: number;
  contributors: { ticker: string; name: string; valuePln: number }[];
}

export interface ClassifiedPositionRow {
  instrumentId: string;
  brokerTicker: string;
  instrumentName: string;
  currency: string;
  marketValuePln: number;
  classification: InstrumentBalanceClassification;
  regionSummary: string;
  marketSummary: string;
}

export interface PortfolioBalanceReport {
  totalValuePln: number;
  plannedDepositPln: number;
  dimensions: Record<BalanceDimension, BalanceRow[]>;
  classifiedPositions: ClassifiedPositionRow[];
}

function summarizeWeights<K extends string>(
  weights: Partial<Record<K, number>>,
  buckets: BalanceBucketMeta<K>[]
): string {
  const labelMap = new Map(buckets.map((b) => [b.key, b.label]));
  return Object.entries(weights)
    .filter(([, w]) => typeof w === 'number' && w > 0.001)
    .sort(([, a], [, b]) => Number(b) - Number(a))
    .map(([k, w]) => {
      const label = labelMap.get(k as K) ?? k;
      const pct = Math.round(Number(w) * 100);
      return pct === 100 ? label : `${label} (${pct}%)`;
    })
    .join(', ');
}

export function computePortfolioBalance(params: {
  openPositions: OpenPositionSummary[];
  instruments: InstrumentRecord[];
  cashByAccount: Map<string, number>;
  accounts: AccountRecord[];
  fxRates: FxRatePoint[];
  allocationTargets: AllocationTargetRow[];
  plannedDepositPln?: number;
  asOfDate?: string;
}): PortfolioBalanceReport {
  const plannedDepositPln = Math.max(0, params.plannedDepositPln ?? 0);
  const asOfDate = params.asOfDate ?? toIsoDate(new Date());
  const fxIndex = buildFxIndex(params.fxRates);
  const instMap = new Map(params.instruments.map((i) => [i.id, i]));

  const targetLookup = new Map<string, number>();
  for (const t of params.allocationTargets) {
    targetLookup.set(`${t.targetType}::${t.targetKey}`, t.targetPct);
  }

  const getSavedTargetPct = (dim: BalanceDimension, key: string): number => {
    const { targetType, targetKey } = getTargetStorageKey(dim, key);
    const exact = targetLookup.get(`${targetType}::${targetKey}`);
    if (exact !== undefined) return exact;
    if (dim === 'asset') {
      return targetLookup.get(`category::${key}`) ?? 0;
    }
    return 0;
  };

  type Accumulator = {
    valuePln: number;
    contribByTicker: Map<string, { ticker: string; name: string; valuePln: number }>;
  };

  const makeAccMap = (buckets: BalanceBucketMeta[]) => {
    const m = new Map<string, Accumulator>();
    for (const b of buckets) {
      m.set(b.key, { valuePln: 0, contribByTicker: new Map() });
    }
    return m;
  };

  const accMaps: Record<BalanceDimension, Map<string, Accumulator>> = {
    asset: makeAccMap(ASSET_BUCKETS),
    region: makeAccMap(REGION_BUCKETS),
    market: makeAccMap(MARKET_BUCKETS),
    currency: makeAccMap(CURRENCY_BUCKETS),
  };

  const addContribution = (
    dim: BalanceDimension,
    bucketKey: string,
    ticker: string,
    name: string,
    valPln: number
  ) => {
    if (valPln <= 0) return;
    const acc = accMaps[dim].get(bucketKey);
    if (!acc) return;
    acc.valuePln += valPln;
    const prev = acc.contribByTicker.get(ticker);
    if (prev) {
      prev.valuePln += valPln;
    } else {
      acc.contribByTicker.set(ticker, { ticker, name, valuePln: valPln });
    }
  };

  const positionValueByInst = new Map<string, number>();
  let totalValuePln = 0;

  for (const pos of params.openPositions) {
    if (pos.marketValuePln <= 0) continue;
    const inst = instMap.get(pos.instrumentId);
    if (!inst) continue;

    totalValuePln += pos.marketValuePln;
    positionValueByInst.set(
      inst.id,
      (positionValueByInst.get(inst.id) ?? 0) + pos.marketValuePln
    );

    const cls = classifyInstrumentForBalance(inst);
    addContribution('asset', cls.asset, inst.brokerTicker, inst.name, pos.marketValuePln);
    addContribution('currency', cls.currencyBucket, inst.brokerTicker, inst.name, pos.marketValuePln);

    for (const [rKey, weight] of Object.entries(cls.regions)) {
      if (weight && weight > 0) {
        addContribution('region', rKey, inst.brokerTicker, inst.name, pos.marketValuePln * weight);
      }
    }
    for (const [mKey, weight] of Object.entries(cls.markets)) {
      if (weight && weight > 0) {
        addContribution('market', mKey, inst.brokerTicker, inst.name, pos.marketValuePln * weight);
      }
    }
  }

  for (const acc of params.accounts) {
    const rawCash = params.cashByAccount.get(acc.id) ?? 0;
    if (rawCash <= 0) continue;
    const fx = findFxOnOrBefore(fxIndex, acc.currency, asOfDate).rateToPln;
    const cashPln = rawCash * fx;
    if (cashPln <= 0) continue;
    totalValuePln += cashPln;

    const ticker = `GOTÓWKA_${acc.currency.toUpperCase()}`;
    const label = `Gotówka (${acc.name})`;
    addContribution('asset', 'cash', ticker, label, cashPln);
    addContribution('region', 'OTHER', ticker, label, cashPln);
    addContribution('market', 'cash_crypto', ticker, label, cashPln);
    addContribution('currency', toCurrencyBucket(acc.currency), ticker, label, cashPln);
  }

  const futureTotalPln = totalValuePln + plannedDepositPln;
  const buildDimensionRows = (dim: BalanceDimension): BalanceRow[] => {
    const buckets = getBucketsForDimension(dim);
    return buckets.map((b) => {
      const acc = accMaps[dim].get(b.key)!;
      const currentPln = acc.valuePln;
      const currentPct = totalValuePln > 0 ? (currentPln / totalValuePln) * 100 : 0;
      const targetPct = getSavedTargetPct(dim, b.key);
      const diffPct = currentPct - targetPct;
      const targetValueAfterPln = (futureTotalPln * targetPct) / 100;
      const deltaPln = targetValueAfterPln - currentPln;
      const contributors = [...acc.contribByTicker.values()]
        .filter((c) => c.valuePln > 0.01)
        .sort((a, b2) => b2.valuePln - a.valuePln);

      return {
        key: b.key,
        label: b.label,
        description: b.description,
        color: b.color,
        currentPln,
        currentPct,
        targetPct,
        diffPct,
        targetValueAfterPln,
        deltaPln,
        contributors,
      };
    });
  };

  const classifiedPositions: ClassifiedPositionRow[] = [];
  for (const [instId, valPln] of positionValueByInst.entries()) {
    const inst = instMap.get(instId);
    if (!inst) continue;
    const cls = classifyInstrumentForBalance(inst);
    classifiedPositions.push({
      instrumentId: inst.id,
      brokerTicker: inst.brokerTicker,
      instrumentName: inst.name,
      currency: inst.currency,
      marketValuePln: valPln,
      classification: cls,
      regionSummary: summarizeWeights(cls.regions, REGION_BUCKETS),
      marketSummary: summarizeWeights(cls.markets, MARKET_BUCKETS),
    });
  }
  classifiedPositions.sort((a, b) => b.marketValuePln - a.marketValuePln);

  return {
    totalValuePln,
    plannedDepositPln,
    dimensions: {
      asset: buildDimensionRows('asset'),
      region: buildDimensionRows('region'),
      market: buildDimensionRows('market'),
      currency: buildDimensionRows('currency'),
    },
    classifiedPositions,
  };
}
