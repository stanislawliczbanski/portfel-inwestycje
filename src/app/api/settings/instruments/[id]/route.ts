import { NextResponse } from 'next/server';
import { z } from 'zod';
import { rebuildUserSnapshots } from '@/lib/market/sync';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const patchInstrumentSchema = z.object({
  name: z.string().trim().min(1).optional(),
  category: z.enum(['stock', 'etf', 'etn', 'bond', 'cfd', 'cash', 'other']).optional(),
  currency: z.string().trim().length(3).optional(),
  quoteProvider: z.enum(['yahoo', 'stooq', 'xtb_snapshot', 'manual']).optional(),
  providerSymbol: z.string().trim().nullable().optional(),
  priceMultiplier: z.number().positive().optional(),
  sector: z.string().trim().max(200).nullable().optional(),
  lastKnownPrice: z.number().nonnegative().nullable().optional(),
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

    const body = await request.json();
    const parsed = patchInstrumentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Nieprawidłowe dane' }, { status: 400 });
    }

    const d = parsed.data;
    const updateFields: Record<string, unknown> = {};
    if (d.name !== undefined) updateFields.name = d.name;
    if (d.category !== undefined) updateFields.category = d.category;
    if (d.currency !== undefined) updateFields.currency = d.currency.toUpperCase();
    if (d.quoteProvider !== undefined) updateFields.quote_provider = d.quoteProvider;
    if (d.providerSymbol !== undefined) updateFields.provider_symbol = d.providerSymbol;
    if (d.priceMultiplier !== undefined) updateFields.price_multiplier = d.priceMultiplier;
    if (d.sector !== undefined) updateFields.sector = d.sector;
    if (d.lastKnownPrice !== undefined) {
      updateFields.last_known_price = d.lastKnownPrice;
      updateFields.last_known_price_at = d.lastKnownPrice !== null ? new Date().toISOString() : null;
    }

    const { error } = await supabase
      .from('instruments')
      .update(updateFields)
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const affectsValuation =
      d.currency !== undefined ||
      d.quoteProvider !== undefined ||
      d.providerSymbol !== undefined ||
      d.priceMultiplier !== undefined ||
      d.lastKnownPrice !== undefined ||
      d.category !== undefined;

    if (affectsValuation) {
      await rebuildUserSnapshots(supabase, user.id);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd aktualizacji instrumentu' },
      { status: 500 }
    );
  }
}
