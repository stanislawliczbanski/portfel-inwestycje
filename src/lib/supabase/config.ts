export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();

  if (!url || !publishableKey || url.includes('your-project-ref')) {
    return null;
  }
  return { url, publishableKey };
}

export function getSupabaseSecretKey(): string | null {
  const key = (
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY
  )?.trim();
  if (!key || key.includes('your_key')) return null;
  return key;
}

export function isSupabaseConfigured(): boolean {
  return getSupabasePublicConfig() !== null;
}
