import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureMarketDataForTransaction, rebuildUserSnapshots } from '@/lib/market/sync';
import {
  mapXtbTicker,
  normalizeManualSignedAmount,
  resolveManualTicker,
} from '@/lib/market/symbol-map';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { toIsoDate } from '@/lib/utils';

const manualTxSchema = z.object({
  accountId: z.string().uuid().optional(),
  newAccountName: z.string().trim().min(1).optional(),
  newAccountCurrency: z.string().trim().length(3).default('PLN'),
  newAccountTaxWrapper: z.enum(['standard', 'ike', 'ikze']).default('standard'),
  executedAt: z.string().min(4),
  type: z.enum([
    'buy',
    'sell',
    'deposit',
    'withdrawal',
    'dividend',
    'withholding_tax',
    'free_funds_interest',
    'fee',
    'correction',
  ]),
  brokerTicker: z.string().trim().optional(),
  instrumentName: z.string().trim().optional(),
  instrumentCategory: z
    .enum(['stock', 'etf', 'etn', 'bond', 'cfd', 'cash', 'other'])
    .default('stock'),
  marketSuffix: z.enum(['AUTO', '.PL', '.US', '.DE', '.UK', 'MANUAL']).default('AUTO'),
  quantity: z.number().nonnegative().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  amount: z.number(),
  autoFundDeposit: z.boolean().default(false),
  autoWithdrawProceeds: z.boolean().default(false),
  comment: z.string().trim().optional(),
});

function buildManualTimestamps(rawExecutedAt: string): {
  mainIso: string;
  beforeIso: string;
  afterIso: string;
  txDate: string;
} {
  const trimmed = rawExecutedAt.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return {
      mainIso: `${trimmed}T12:00:00.000Z`,
      beforeIso: `${trimmed}T10:00:00.000Z`,
      afterIso: `${trimmed}T14:00:00.000Z`,
      txDate: trimmed,
    };
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Nieprawidłowa data operacji');
  }
  const mainIso = d.toISOString();
  return {
    mainIso,
    beforeIso: new Date(d.getTime() - 60_000).toISOString(),
    afterIso: new Date(d.getTime() + 60_000).toISOString(),
    txDate: toIsoDate(mainIso),
  };
}

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Brak autoryzacji' }, { status: 401 });
    }

    const body = await request.json();
    const parsed = manualTxSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Nieprawidłowe dane formularza', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const v = parsed.data;
    const { mainIso, beforeIso, afterIso, txDate } = buildManualTimestamps(v.executedAt);
    const signedAmount = normalizeManualSignedAmount(v.type, v.amount);
    const derivedUnitPrice =
      v.unitPrice ??
      ((v.type === 'buy' || v.type === 'sell') && v.quantity && v.quantity > 0
        ? Number((Math.abs(signedAmount) / v.quantity).toFixed(6))
        : null);

    let accountId = v.accountId;
    let accountCurrency = v.newAccountCurrency.toUpperCase();

    if (!accountId) {
      const extId = `manual-${Date.now()}`;
      const { data: acc, error: accErr } = await supabase
        .from('accounts')
        .insert({
          user_id: user.id,
          broker: 'manual',
          external_account_id: extId,
          name: v.newAccountName || `Konto ręczne (${accountCurrency})`,
          currency: accountCurrency,
          tax_wrapper: v.newAccountTaxWrapper,
        })
        .select('id, currency')
        .single();
      if (accErr || !acc) {
        return NextResponse.json({ error: accErr?.message ?? 'Błąd konta' }, { status: 500 });
      }
      accountId = String(acc.id);
      accountCurrency = String(acc.currency);
    } else {
      const { data: acc } = await supabase
        .from('accounts')
        .select('currency')
        .eq('id', accountId)
        .eq('user_id', user.id)
        .single();
      if (!acc) {
        return NextResponse.json({ error: 'Nie znaleziono konta' }, { status: 404 });
      }
      accountCurrency = String(acc.currency);
    }

    let instrumentId: string | null = null;
    let resolvedTicker: string | null = null;
    if (v.brokerTicker && v.brokerTicker.trim() !== '') {
      const resolved = resolveManualTicker(v.brokerTicker, v.marketSuffix);
      resolvedTicker = resolved.ticker;
      const { data: existingInst } = await supabase
        .from('instruments')
        .select('id')
        .eq('user_id', user.id)
        .eq('broker_ticker', resolved.ticker)
        .maybeSingle();

      if (existingInst) {
        instrumentId = String(existingInst.id);
      } else {
        const meta = mapXtbTicker(
          resolved.ticker,
          v.instrumentCategory.toUpperCase(),
          accountCurrency
        );
        const isManualQuote = v.instrumentCategory === 'bond' || v.marketSuffix === 'MANUAL';
        const { data: createdInst, error: instErr } = await supabase
          .from('instruments')
          .insert({
            user_id: user.id,
            broker_ticker: resolved.ticker,
            name: v.instrumentName || resolved.suggestedName || resolved.ticker,
            category: v.instrumentCategory,
            currency: meta.currency,
            country: meta.country,
            quote_provider: isManualQuote ? 'manual' : meta.quoteProvider,
            provider_symbol: isManualQuote ? null : meta.providerSymbol,
            last_known_price: derivedUnitPrice,
            last_known_price_at: derivedUnitPrice ? new Date().toISOString() : null,
          })
          .select('id')
          .single();
        if (instErr || !createdInst) {
          return NextResponse.json({ error: instErr?.message ?? 'Błąd instrumentu' }, { status: 500 });
        }
        instrumentId = String(createdInst.id);
      }
    }

    let companionCreated = false;
    if (v.type === 'buy' && v.autoFundDeposit && Math.abs(signedAmount) > 0) {
      const { error: depErr } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: accountId,
        instrument_id: null,
        external_id: `manual-dep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        executed_at: beforeIso,
        type: 'deposit',
        product: 'Ręczne',
        quantity: null,
        unit_price: null,
        amount: Math.abs(signedAmount),
        currency: accountCurrency,
        comment: `Automatyczna wpłata pod zakup ${resolvedTicker ?? ''}`.trim(),
      });
      if (depErr) {
        return NextResponse.json({ error: depErr.message }, { status: 500 });
      }
      companionCreated = true;
    }

    const { data: inserted, error: txErr } = await supabase
      .from('transactions')
      .insert({
        user_id: user.id,
        account_id: accountId,
        instrument_id: instrumentId,
        external_id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        executed_at: mainIso,
        type: v.type,
        product: 'Ręczne',
        quantity: v.quantity ?? null,
        unit_price: derivedUnitPrice,
        amount: signedAmount,
        currency: accountCurrency,
        comment: v.comment || null,
      })
      .select('id')
      .single();

    if (txErr || !inserted) {
      return NextResponse.json({ error: txErr?.message ?? 'Błąd zapisu operacji' }, { status: 500 });
    }

    if (v.type === 'sell' && v.autoWithdrawProceeds && Math.abs(signedAmount) > 0) {
      const { error: wdErr } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: accountId,
        instrument_id: null,
        external_id: `manual-wd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        executed_at: afterIso,
        type: 'withdrawal',
        product: 'Ręczne',
        quantity: null,
        unit_price: null,
        amount: -Math.abs(signedAmount),
        currency: accountCurrency,
        comment: `Automatyczna wypłata po sprzedaży ${resolvedTicker ?? ''}`.trim(),
      });
      if (wdErr) {
        return NextResponse.json({ error: wdErr.message }, { status: 500 });
      }
      companionCreated = true;
    }

    await ensureMarketDataForTransaction(supabase, user.id, {
      instrumentId,
      currency: accountCurrency,
      txDate,
    });
    await rebuildUserSnapshots(supabase, user.id);

    return NextResponse.json({ id: inserted.id, companionCreated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd dodawania operacji' },
      { status: 500 }
    );
  }
}
