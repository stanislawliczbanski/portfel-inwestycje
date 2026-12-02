import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const putTargetsSchema = z.object({
  targets: z.array(
    z.object({
      targetType: z.enum(['category', 'instrument', 'currency', 'account']),
      targetKey: z.string().trim().min(1),
      targetPct: z.number().min(0).max(100),
    })
  ),
});

export async function PUT(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Brak autoryzacji' }, { status: 401 });
    }

    const body = await request.json();
    const parsed = putTargetsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Nieprawidłowe cele alokacji' }, { status: 400 });
    }

    const { error: delErr } = await supabase
      .from('allocation_targets')
      .delete()
      .eq('user_id', user.id);
    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 500 });
    }

    if (parsed.data.targets.length > 0) {
      const rows = parsed.data.targets.map((t) => ({
        user_id: user.id,
        target_type: t.targetType,
        target_key: t.targetKey,
        target_pct: t.targetPct,
      }));
      const { error: insErr } = await supabase.from('allocation_targets').insert(rows);
      if (insErr) {
        return NextResponse.json({ error: insErr.message }, { status: 500 });
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd zapisu celów alokacji' },
      { status: 500 }
    );
  }
}
