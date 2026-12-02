import { NextResponse } from 'next/server';
import { rebuildUserSnapshots, syncUserMarketData } from '@/lib/market/sync';
import { parseXtbUpload } from '@/lib/parsers/xtb';
import { fetchAllPages } from '@/lib/supabase/paginate';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const maxDuration = 300;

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
    const syncAfter = formData.get('syncMarket') !== 'false';
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Nie wybrano pliku do importu.' }, { status: 400 });
    }

    const arrayBuf = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const parsed = await parseXtbUpload(buffer, file.name);

    // 1. Archive raw export file in private Supabase Storage bucket
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${user.id}/${Date.now()}_${safeName}`;
    const { error: uploadErr } = await supabase.storage
      .from('imports')
      .upload(storagePath, buffer, {
        contentType: file.type || 'application/octet-stream',
        upsert: true,
      });

    // 2. Create import batch row
    const { data: batchRow, error: batchErr } = await supabase
      .from('import_batches')
      .insert({
        user_id: user.id,
        file_name: file.name,
        storage_path: uploadErr ? null : storagePath,
        file_sha256: parsed.fileSha256,
        status: 'committed',
        accounts_count: parsed.workbooks.length,
        reconciliation: parsed.workbooks.map((w) => ({
          externalAccountId: w.externalAccountId,
          accountName: w.accountName,
          ...w.reconciliation,
        })),
      })
      .select('id')
      .single();

    if (batchErr || !batchRow) {
      return NextResponse.json(
        { error: batchErr?.message ?? 'Nie udało się utworzyć wpisu importu.' },
        { status: 500 }
      );
    }

    const batchId = String(batchRow.id);
    let rowsInserted = 0;
    let rowsSkipped = 0;

    // 3. Upsert accounts, instruments, and deduplicated transactions
    for (const wb of parsed.workbooks) {
      const { data: accData, error: accErr } = await supabase
        .from('accounts')
        .upsert(
          {
            user_id: user.id,
            broker: 'xtb',
            external_account_id: wb.externalAccountId,
            name: wb.accountName,
            currency: wb.currency,
            tax_wrapper: wb.taxWrapper,
          },
          { onConflict: 'user_id,broker,external_account_id' }
        )
        .select('id')
        .single();

      if (accErr || !accData) {
        throw new Error(accErr?.message ?? 'Błąd zapisu konta');
      }
      const accountId = String(accData.id);

      // Map open position current prices to seed last_known_price
      const openPriceByTicker = new Map(
        wb.openPositions
          .filter((p) => p.currentPrice !== null)
          .map((p) => [p.brokerTicker, p.currentPrice!])
      );

      if (wb.instruments.length > 0) {
        const instPayload = wb.instruments.map((inst) => ({
          user_id: user.id,
          broker_ticker: inst.brokerTicker,
          name: inst.name,
          category: inst.category,
          currency: inst.currency,
          quote_provider: inst.quoteProvider,
          provider_symbol: inst.providerSymbol,
          price_multiplier: inst.priceMultiplier,
          country: inst.country,
          ...(openPriceByTicker.has(inst.brokerTicker)
            ? {
                last_known_price: openPriceByTicker.get(inst.brokerTicker),
                last_known_price_at: new Date().toISOString(),
              }
            : {}),
        }));

        const { error: instErr } = await supabase
          .from('instruments')
          .upsert(instPayload, { onConflict: 'user_id,broker_ticker', ignoreDuplicates: true });

        if (instErr) throw new Error(instErr.message);

        // Always update last_known_price from XTB Open Positions snapshot
        for (const [ticker, price] of openPriceByTicker.entries()) {
          await supabase
            .from('instruments')
            .update({
              last_known_price: price,
              last_known_price_at: new Date().toISOString(),
            })
            .eq('user_id', user.id)
            .eq('broker_ticker', ticker);
        }
      }

      const { data: userInstruments } = await supabase
        .from('instruments')
        .select('id, broker_ticker')
        .eq('user_id', user.id);

      const instIdByTicker = new Map(
        (userInstruments ?? []).map((i) => [String(i.broker_ticker).toUpperCase(), String(i.id)])
      );

      const existingTxRows = await fetchAllPages((from, to) =>
        supabase
          .from('transactions')
          .select('external_id')
          .eq('account_id', accountId)
          .order('id')
          .range(from, to)
      );

      const existingIds = new Set(existingTxRows.map((r) => String(r.external_id)));
      const newTxs = wb.transactions.filter((tx) => !existingIds.has(tx.externalId));
      rowsSkipped += wb.transactions.length - newTxs.length;

      const txPayload = newTxs.map((tx) => ({
        user_id: user.id,
        account_id: accountId,
        import_batch_id: batchId,
        instrument_id: tx.brokerTicker ? (instIdByTicker.get(tx.brokerTicker) ?? null) : null,
        external_id: tx.externalId,
        position_id: tx.positionId,
        executed_at: tx.executedAt,
        type: tx.type,
        product: tx.product,
        quantity: tx.quantity,
        unit_price: tx.unitPrice,
        amount: tx.amount,
        currency: tx.currency,
        fx_rate: tx.fxRate,
        counterparty_account_ext: tx.counterpartyAccountExt,
        comment: tx.comment,
        raw_payload: tx.rawPayload,
      }));

      for (let i = 0; i < txPayload.length; i += 400) {
        const chunk = txPayload.slice(i, i + 400);
        const { error: txErr } = await supabase
          .from('transactions')
          .upsert(chunk, { onConflict: 'account_id,external_id', ignoreDuplicates: true });
        if (txErr) throw new Error(txErr.message);
        rowsInserted += chunk.length;
      }
    }

    await supabase
      .from('import_batches')
      .update({ rows_inserted: rowsInserted, rows_skipped: rowsSkipped })
      .eq('id', batchId)
      .eq('user_id', user.id);

    let syncSummary = null;
    let syncWarning: string | null = null;
    try {
      if (syncAfter) {
        syncSummary = await syncUserMarketData(supabase, user.id);
      } else {
        await rebuildUserSnapshots(supabase, user.id);
      }
    } catch (e) {
      syncWarning = e instanceof Error ? e.message : 'Częściowy błąd pobierania notowań';
      await rebuildUserSnapshots(supabase, user.id);
    }

    return NextResponse.json({
      batchId,
      rowsInserted,
      rowsSkipped,
      syncSummary,
      syncWarning,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Błąd zapisu importu';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
