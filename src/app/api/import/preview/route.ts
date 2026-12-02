import { NextResponse } from 'next/server';
import { parseXtbUpload } from '@/lib/parsers/xtb';
import { fetchAllPages } from '@/lib/supabase/paginate';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Brak autoryzacji' }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Nie wybrano pliku do importu.' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = await parseXtbUpload(buffer, file.name);

    const [{ data: existingAccounts }, { data: existingInstruments }, existingTxIds] =
      await Promise.all([
        supabase
          .from('accounts')
          .select('id, external_account_id')
          .eq('user_id', user.id)
          .eq('broker', 'xtb'),
        supabase.from('instruments').select('broker_ticker').eq('user_id', user.id),
        fetchAllPages((from, to) =>
          supabase
            .from('transactions')
            .select('account_id, external_id')
            .eq('user_id', user.id)
            .order('id')
            .range(from, to)
        ),
      ]);

    const accByExt = new Map(
      (existingAccounts ?? []).map((a) => [String(a.external_account_id), String(a.id)])
    );
    const knownTickers = new Set(
      (existingInstruments ?? []).map((i) => String(i.broker_ticker).toUpperCase())
    );
    const seenExternalKeys = new Set(
      existingTxIds.map((t) => `${t.account_id}::${t.external_id}`)
    );

    const previewWorkbooks = parsed.workbooks.map((wb) => {
      const existingAccId = accByExt.get(wb.externalAccountId);
      let newCount = 0;
      let duplicateCount = 0;
      const sampleNew: typeof wb.transactions = [];

      for (const tx of wb.transactions) {
        const exists =
          existingAccId !== undefined &&
          seenExternalKeys.has(`${existingAccId}::${tx.externalId}`);
        if (exists) {
          duplicateCount++;
        } else {
          newCount++;
          if (sampleNew.length < 8) sampleNew.push(tx);
        }
      }

      const newInstruments = wb.instruments.filter(
        (inst) => !knownTickers.has(inst.brokerTicker.toUpperCase())
      );

      return {
        fileName: wb.fileName,
        externalAccountId: wb.externalAccountId,
        accountName: wb.accountName,
        currency: wb.currency,
        taxWrapper: wb.taxWrapper,
        isNewAccount: existingAccId === undefined,
        totalRows: wb.transactions.length,
        newCount,
        duplicateCount,
        newInstruments,
        openPositionsCount: wb.openPositions.length,
        reconciliation: wb.reconciliation,
        sampleNew,
      };
    });

    return NextResponse.json({
      fileName: file.name,
      fileSha256: parsed.fileSha256,
      workbooks: previewWorkbooks,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Błąd parsowania pliku XTB';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
