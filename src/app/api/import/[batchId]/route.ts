import { NextResponse } from 'next/server';
import { rebuildUserSnapshots } from '@/lib/market/sync';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  try {
    const { batchId } = await context.params;
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Brak autoryzacji' }, { status: 401 });
    }

    const { error: delErr } = await supabase
      .from('transactions')
      .delete()
      .eq('import_batch_id', batchId)
      .eq('user_id', user.id);

    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 500 });
    }

    const { error: updErr } = await supabase
      .from('import_batches')
      .update({ status: 'rolled_back' })
      .eq('id', batchId)
      .eq('user_id', user.id);

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    await rebuildUserSnapshots(supabase, user.id);

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Błąd cofania importu' },
      { status: 500 }
    );
  }
}
