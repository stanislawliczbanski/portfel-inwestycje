import { createBrowserClient } from '@supabase/ssr';
import { getSupabasePublicConfig } from './config';

export function createSupabaseBrowserClient() {
  const cfg = getSupabasePublicConfig();
  if (!cfg) {
    throw new Error('Brak konfiguracji zmiennych środowiskowych Supabase.');
  }
  return createBrowserClient(cfg.url, cfg.publishableKey);
}
