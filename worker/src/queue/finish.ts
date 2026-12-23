import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../supabase";
import { config } from "../config";

export interface SyncResult {
  status: "succeeded" | "partial" | "failed";
  totalFound: number;
  totalImported: number;
  totalUpdated: number;
  totalSkipped: number;
  totalErrors: number;
  errorSummary?: string | null;
  retryable?: boolean;
  retryDelaySeconds?: number;
}

export async function finishSyncRun(
  runId: string,
  result: SyncResult,
  client: Pick<SupabaseClient, "rpc"> = supabase,
  workerId: string = config.workerId
): Promise<boolean> {
  const { data, error } = await client.rpc("finish_sync_run", {
    p_run_id: runId,
    p_worker_id: workerId,
    p_status: result.status,
    p_total_found: result.totalFound,
    p_total_imported: result.totalImported,
    p_total_updated: result.totalUpdated,
    p_total_skipped: result.totalSkipped,
    p_total_errors: result.totalErrors,
    p_error_summary: result.errorSummary ?? null,
    p_retryable: result.retryable ?? false,
    p_retry_delay_seconds: result.retryDelaySeconds ?? 30,
  });

  if (error) {
    throw new Error(`Finish failed: ${error.message}`);
  }

  return data === true;
}
