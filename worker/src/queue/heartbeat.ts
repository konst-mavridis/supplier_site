import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../supabase";
import { config } from "../config";

export async function heartbeatSyncRun(
  runId: string,
  client: Pick<SupabaseClient, "rpc"> = supabase,
  workerId: string = config.workerId
): Promise<boolean> {
  const { data, error } = await client.rpc("heartbeat_sync_run", {
    p_run_id: runId,
    p_worker_id: workerId,
  });

  if (error) {
    throw new Error(`Heartbeat failed: ${error.message}`);
  }

  return data === true;
}
