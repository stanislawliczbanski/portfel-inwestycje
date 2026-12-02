import { toIsoDate } from '@/lib/utils';
import { buildFxIndex, findFxOnOrBefore } from './fifo';
import type { AccountRecord, FxRatePoint, TransactionRecord } from './types';

export interface ExternalCashFlow {
  date: string;
  amountPln: number;
}

/**
 * Computes external cash flows in PLN.
 * When `accountFilterId` is null/undefined (consolidated 'ALL' scope), internal transfers
 * between user's own accounts (e.g. PLN -> USD conversion or PLN -> IKE transfer) are excluded
 * so net deposits & TWR/XIRR reflect only real external cash entering/leaving the portfolio.
 */
export function extractExternalCashFlows(params: {
  accounts: AccountRecord[];
  transactions: TransactionRecord[];
  fxRates: FxRatePoint[];
  accountFilterId?: string | null;
}): ExternalCashFlow[] {
  const accountMap = new Map(params.accounts.map((a) => [a.id, a]));
  const ownExtIds = new Set(params.accounts.map((a) => a.externalAccountId));
  const fxIndex = buildFxIndex(params.fxRates);
  const isConsolidated = !params.accountFilterId;

  const flows: ExternalCashFlow[] = [];
  for (const tx of params.transactions) {
    if (params.accountFilterId && tx.accountId !== params.accountFilterId) continue;
    const acc = accountMap.get(tx.accountId);
    if (!acc) continue;

    let isExternalFlow = false;
    if (tx.type === 'deposit' || tx.type === 'withdrawal') {
      isExternalFlow = true;
    } else if (tx.type === 'ike_deposit' || tx.type === 'transfer') {
      if (!isConsolidated) {
        isExternalFlow = true;
      } else {
        // Consolidated: skip if counterparty is one of user's own accounts (or matched leg)
        const isInternalLeg =
          tx.type === 'ike_deposit' ||
          (tx.counterpartyAccountExt !== null && ownExtIds.has(tx.counterpartyAccountExt));
        isExternalFlow = !isInternalLeg;
      }
    }

    if (!isExternalFlow) continue;
    const date = toIsoDate(tx.executedAt);
    const fx = findFxOnOrBefore(fxIndex, acc.currency, date).rateToPln;
    flows.push({ date, amountPln: tx.amount * fx });
  }

  return flows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Computes annualized Money-Weighted Return (XIRR) as a percentage (e.g. 14.5 = 14.5% p.a.).
 * Expects external cash flows with positive = deposit into portfolio, negative = withdrawal out,
 * plus final `terminalValuePln` on `asOfDate`.
 */
export function calculateXirrPct(
  externalCashFlows: ExternalCashFlow[],
  terminalValuePln: number,
  asOfDate: string
): number | null {
  if (externalCashFlows.length === 0 || terminalValuePln <= 0) return null;

  // Investor perspective: deposits are negative cash outflows, withdrawals & terminal value are positive inflows
  const cfs: { days: number; amount: number }[] = [];
  const t0 = new Date(`${externalCashFlows[0].date}T00:00:00Z`).getTime();
  const tEnd = new Date(`${asOfDate}T00:00:00Z`).getTime();
  const totalDays = (tEnd - t0) / 86_400_000;
  if (totalDays < 7) return null; // Too short for meaningful annualized XIRR

  for (const cf of externalCashFlows) {
    const t = new Date(`${cf.date}T00:00:00Z`).getTime();
    if (t <= tEnd) {
      cfs.push({ days: (t - t0) / 86_400_000, amount: -cf.amountPln });
    }
  }
  cfs.push({ days: totalDays, amount: terminalValuePln });

  const hasPos = cfs.some((c) => c.amount > 0);
  const hasNeg = cfs.some((c) => c.amount < 0);
  if (!hasPos || !hasNeg) return null;

  const npv = (rate: number): number => {
    let sum = 0;
    for (const c of cfs) {
      sum += c.amount / Math.pow(1 + rate, c.days / 365);
    }
    return sum;
  };

  const dnpv = (rate: number): number => {
    let sum = 0;
    for (const c of cfs) {
      const exp = c.days / 365;
      sum -= (exp * c.amount) / Math.pow(1 + rate, exp + 1);
    }
    return sum;
  };

  // Try Newton-Raphson first
  let rate = 0.1;
  for (let i = 0; i < 60; i++) {
    const f = npv(rate);
    if (Math.abs(f) < 1e-6) return rate * 100;
    const df = dnpv(rate);
    if (Math.abs(df) < 1e-10) break;
    const next = rate - f / df;
    if (!Number.isFinite(next) || next <= -0.99 || next > 50) break;
    rate = next;
  }

  // Fallback: Bisection over [-0.95, 10.0]
  let low = -0.95;
  let high = 10.0;
  let fLow = npv(low);
  const fHigh = npv(high);
  if (fLow * fHigh > 0) return null;

  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-6 || high - low < 1e-7) return mid * 100;
    if (fLow * fMid <= 0) {
      high = mid;
    } else {
      low = mid;
      fLow = fMid;
    }
  }
  return ((low + high) / 2) * 100;
}

export interface DailyValuationInput {
  date: string;
  totalValuePln: number;
  externalFlowPln: number;
}

/**
 * Computes Time-Weighted Return (TWR) chain starting at index 100.
 */
export function calculateTwrSeries(
  dailyPoints: DailyValuationInput[]
): { date: string; twrIndex: number; twrPct: number }[] {
  if (dailyPoints.length === 0) return [];

  const result: { date: string; twrIndex: number; twrPct: number }[] = [];
  let twrIndex = 100;
  let prevValue = 0;

  for (let i = 0; i < dailyPoints.length; i++) {
    const pt = dailyPoints[i];
    const cf = pt.externalFlowPln;
    // Standard Dietz/start-of-day inflow, end-of-day outflow denominator prevents small-balance deposit distortion
    const denom = cf >= 0 ? prevValue + cf : prevValue;
    if (denom > 1) {
      const subReturn = (pt.totalValuePln - prevValue - cf) / denom;
      if (Number.isFinite(subReturn) && subReturn > -0.99 && subReturn < 2) {
        twrIndex = twrIndex * (1 + subReturn);
      }
    }
    prevValue = pt.totalValuePln;
    result.push({
      date: pt.date,
      twrIndex,
      twrPct: twrIndex - 100,
    });
  }

  return result;
}
