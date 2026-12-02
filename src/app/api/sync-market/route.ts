import { NextResponse } from 'next/server';
import { syncUserMarketData } from '@/lib/market/sync';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const maxDuration = 300;

export async function POST() {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Brak autoryzacji' }, { status: 401 });
    }

    const summary = await syncUserMarketData(supabase, user.id);
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd odświeżania notowań' },
      { status: 500 }
    );
  }
}
