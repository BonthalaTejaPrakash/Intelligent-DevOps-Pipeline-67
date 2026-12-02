import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let cachedUrl = '';

export function getSupabaseClient(url?: string | null, anonKey?: string | null): SupabaseClient | null {
  const resolvedUrl = url || import.meta.env.VITE_SUPABASE_URL || '';
  const resolvedKey = anonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  if (!resolvedUrl || !resolvedKey) return null;
  if (cachedClient && cachedUrl === resolvedUrl) return cachedClient;
  cachedUrl = resolvedUrl;
  cachedClient = createClient(resolvedUrl, resolvedKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  return cachedClient;
}
