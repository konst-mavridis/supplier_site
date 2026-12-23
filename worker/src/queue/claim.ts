import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../supabase";
import { config } from "../config";

export interface SyncRun {
  id: string;
  supplier_id: string;
  status: string;
  attempts: number;
  max_attempts: number;
  worker_id: string | null;
  started_at?: string | null;
  next_retry_at?: string | null;
}

export async function claimSyncRun(
  client: Pick<SupabaseClient, "rpc"> = supabase,
  workerId: string = config.workerId
): Promise<SyncRun | null> {
  const { data, error } = await client.rpc("claim_sync_run", {
    p_worker_id: workerId,
  });

  if (error) {
    throw new Error(`Claim failed: ${error.message}`);
  }

  return (data?.[0] as SyncRun | undefined) ?? null;
}
