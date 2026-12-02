import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureMarketDataForTransaction, rebuildUserSnapshots } from '@/lib/market/sync';
import { normalizeManualSignedAmount } from '@/lib/market/symbol-map';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { toIsoDate } from '@/lib/utils';

const patchTxSchema = z.object({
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
  quantity: z.number().nonnegative().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  amount: z.number(),
  comment: z.string().trim().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Brak autoryzacji' }, { status: 401 });
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('transactions')
      .select('id, account_id, instrument_id, currency')
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: 'Nie znaleziono operacji' }, { status: 404 });
    }

    const body = await request.json();
    const parsed = patchTxSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Nieprawidłowe dane formularza', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const v = parsed.data;
    const trimmedDate = v.executedAt.trim();
    const executedAtIso = /^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)
      ? `${trimmedDate}T12:00:00.000Z`
      : new Date(trimmedDate).toISOString();

    const signedAmount = normalizeManualSignedAmount(v.type, v.amount);
    const derivedUnitPrice =
      v.unitPrice ??
      ((v.type === 'buy' || v.type === 'sell') && v.quantity && v.quantity > 0
        ? Number((Math.abs(signedAmount) / v.quantity).toFixed(6))
        : null);

    const { error: updErr } = await supabase
      .from('transactions')
      .update({
        executed_at: executedAtIso,
        type: v.type,
        quantity: v.quantity ?? null,
        unit_price: derivedUnitPrice,
        amount: signedAmount,
        comment: v.comment || null,
      })
      .eq('id', id)
      .eq('user_id', user.id);

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    await ensureMarketDataForTransaction(supabase, user.id, {
      instrumentId: existing.instrument_id ? String(existing.instrument_id) : null,
      currency: String(existing.currency),
      txDate: toIsoDate(executedAtIso),
    });
    await rebuildUserSnapshots(supabase, user.id);

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd aktualizacji operacji' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Brak autoryzacji' }, { status: 401 });
    }

    const { error } = await supabase
      .from('transactions')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await rebuildUserSnapshots(supabase, user.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd usuwania operacji' },
      { status: 500 }
    );
  }
}
