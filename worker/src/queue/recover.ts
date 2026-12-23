import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../supabase";

export async function recoverStaleSyncRuns(
  client: Pick<SupabaseClient, "rpc"> = supabase
): Promise<number> {
  const { data, error } = await client.rpc("recover_stale_sync_runs");

  if (error) {
    throw new Error(`Recovery failed: ${error.message}`);
  }

  return Number(data ?? 0);
}
