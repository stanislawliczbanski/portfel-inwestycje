import { NextResponse } from 'next/server';
import { z } from 'zod';
import { rebuildUserSnapshots } from '@/lib/market/sync';
import { mapXtbTicker } from '@/lib/market/symbol-map';
import { createSupabaseServerClient } from '@/lib/supabase/server';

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
  ]),
  brokerTicker: z.string().trim().optional(),
  instrumentName: z.string().trim().optional(),
  instrumentCategory: z
    .enum(['stock', 'etf', 'etn', 'bond', 'cfd', 'cash', 'other'])
    .default('bond'),
  quantity: z.number().nonnegative().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  amount: z.number(),
  comment: z.string().trim().optional(),
});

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
    if (v.brokerTicker && v.brokerTicker.trim() !== '') {
      const ticker = v.brokerTicker.trim().toUpperCase();
      const { data: existingInst } = await supabase
        .from('instruments')
        .select('id')
        .eq('user_id', user.id)
        .eq('broker_ticker', ticker)
        .maybeSingle();

      if (existingInst) {
        instrumentId = String(existingInst.id);
      } else {
        const meta = mapXtbTicker(ticker, v.instrumentCategory.toUpperCase(), accountCurrency);
        const { data: createdInst, error: instErr } = await supabase
          .from('instruments')
          .insert({
            user_id: user.id,
            broker_ticker: ticker,
            name: v.instrumentName || ticker,
            category: v.instrumentCategory,
            currency: accountCurrency,
            quote_provider: v.instrumentCategory === 'bond' ? 'manual' : meta.quoteProvider,
            provider_symbol: v.instrumentCategory === 'bond' ? null : meta.providerSymbol,
            last_known_price: v.unitPrice ?? null,
            last_known_price_at: v.unitPrice ? new Date().toISOString() : null,
          })
          .select('id')
          .single();
        if (instErr || !createdInst) {
          return NextResponse.json({ error: instErr?.message ?? 'Błąd instrumentu' }, { status: 500 });
        }
        instrumentId = String(createdInst.id);
      }
    }

    const executedAtIso = new Date(v.executedAt).toISOString();
    const { data: inserted, error: txErr } = await supabase
      .from('transactions')
      .insert({
        user_id: user.id,
        account_id: accountId,
        instrument_id: instrumentId,
        external_id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        executed_at: executedAtIso,
        type: v.type,
        product: 'Ręczne',
        quantity: v.quantity ?? null,
        unit_price: v.unitPrice ?? null,
        amount: v.amount,
        currency: accountCurrency,
        comment: v.comment || null,
      })
      .select('id')
      .single();

    if (txErr || !inserted) {
      return NextResponse.json({ error: txErr?.message ?? 'Błąd zapisu operacji' }, { status: 500 });
    }

    await rebuildUserSnapshots(supabase, user.id);

    return NextResponse.json({ id: inserted.id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd dodawania operacji' },
      { status: 500 }
    );
  }
}
