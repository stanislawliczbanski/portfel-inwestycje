import type { FxRatePoint } from '@/lib/engine/types';

interface NbpApiResponse {
  code?: string;
  rates?: {
    effectiveDate: string;
    mid: number;
  }[];
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Fetches official NBP Tabela A mid exchange rates to PLN for a currency in <= 90-day windows.
 */
export async function fetchNbpTabelaARates(
  currency: string,
  startDate: string,
  endDate: string
): Promise<FxRatePoint[]> {
  const code = currency.trim().toUpperCase();
  if (code === 'PLN' || startDate > endDate) return [];

  const results: FxRatePoint[] = [];
  let cursor = startDate;

  while (cursor <= endDate) {
    const windowEndCandidate = addDaysIso(cursor, 89);
    const windowEnd = windowEndCandidate < endDate ? windowEndCandidate : endDate;

    const url = `https://api.nbp.pl/api/exchangerates/rates/a/${code.toLowerCase()}/${cursor}/${windowEnd}/?format=json`;
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 404) {
        // Weekends or holidays with no published table
        cursor = addDaysIso(windowEnd, 1);
        continue;
      }
      if (!res.ok) {
        cursor = addDaysIso(windowEnd, 1);
        continue;
      }
      const data = (await res.json()) as NbpApiResponse;
      for (const r of data.rates ?? []) {
        if (r.effectiveDate && Number.isFinite(r.mid) && r.mid > 0) {
          results.push({
            rateDate: r.effectiveDate,
            currency: code,
            rateToPln: r.mid,
          });
        }
      }
    } catch {
      // Ignore transient network errors for individual windows
    }

    cursor = addDaysIso(windowEnd, 1);
  }

  return results;
}
