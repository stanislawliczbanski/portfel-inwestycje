import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getSupabasePublicConfig } from './config';

export async function createSupabaseServerClient() {
  const cfg = getSupabasePublicConfig();
  if (!cfg) {
    throw new Error('Brak konfiguracji zmiennych środowiskowych Supabase.');
  }

  const cookieStore = await cookies();

  return createServerClient(cfg.url, cfg.publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component where mutating response cookies is a no-op; proxy handles refresh.
        }
      },
    },
  });
}
