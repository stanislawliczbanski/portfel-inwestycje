import { handleSchedule } from '@vercel/schedules';
import { syncUserMarketData } from '@/lib/market/sync';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabasePublicConfig, getSupabaseSecretKey } from '@/lib/supabase/config';

export const maxDuration = 300;

export const POST = handleSchedule(async (metadata) => {
  if (!getSupabasePublicConfig() || !getSupabaseSecretKey()) {
    console.warn(`[schedule:${metadata.name}] Pominięto synchronizację — brak konfiguracji Supabase.`);
    return;
  }

  const admin = createSupabaseAdminClient();
  const { data: rows, error } = await admin.from('accounts').select('user_id');
  if (error) {
    throw new Error(`Błąd odczytu użytkowników: ${error.message}`);
  }

  const userIds = [...new Set((rows ?? []).map((r) => String(r.user_id)))];
  for (const userId of userIds) {
    const summary = await syncUserMarketData(admin, userId);
    console.info(
      `[schedule:${metadata.name}] user=${userId} exec=${metadata.executionId} fx=${summary.fxUpserted} prices=${summary.pricesUpserted} snapshots=${summary.snapshotsUpserted}`
    );
  }
});
