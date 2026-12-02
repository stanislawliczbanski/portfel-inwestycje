import { createClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig, getSupabaseSecretKey } from './config';

export function createSupabaseAdminClient() {
  const cfg = getSupabasePublicConfig();
  const secretKey = getSupabaseSecretKey();
  if (!cfg || !secretKey) {
    throw new Error('Brak NEXT_PUBLIC_SUPABASE_URL lub SUPABASE_SECRET_KEY na serwerze.');
  }
  return createClient(cfg.url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
