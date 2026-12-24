import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { assertValidServiceRoleKey, config } from "./config";

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!cachedClient) {
    assertValidServiceRoleKey();
    cachedClient = createClient(config.supabaseUrl, config.serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedClient;
}

/**
 * Lazy proxy so importing `supabase` never throws before the HTTP server binds `$PORT`.
 */
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop, receiver) {
    const client = getSupabaseClient();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
