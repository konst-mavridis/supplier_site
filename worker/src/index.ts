import dns from "node:dns";
import { assertValidServiceRoleKey, config } from "./config";

// Prefer IPv4 first to prevent 10s dual-stack IPv6 connect timeouts against overseas CDNs
dns.setDefaultResultOrder("ipv4first");
import { createLogger } from "./logger";
import {
  notifyCriticalWorkerError,
  notifySyncCompleted,
  notifySyncFailed,
  notifySyncStarted,
} from "./notifications/discord";
import { executeSupplierImportPipeline } from "./pipeline/import";
import { claimSyncRun } from "./queue/claim";
import { finishSyncRun } from "./queue/finish";
import { heartbeatSyncRun } from "./queue/heartbeat";
import { recoverStaleSyncRuns } from "./queue/recover";
import { WorkerQueueRunner } from "./queue/runner";
import { supabase } from "./supabase";

const log = createLogger({ workerId: config.workerId });

async function main() {
  assertValidServiceRoleKey();

  const runner = new WorkerQueueRunner(
    {
      claim: () => claimSyncRun(),
      heartbeat: (runId) => heartbeatSyncRun(runId),
      finish: (runId, result) => finishSyncRun(runId, result),
      recover: () => recoverStaleSyncRuns(),
      onJobStarted: async (job) => {
        const { data: sup } = await supabase
          .from("suppliers")
          .select("name, platform")
          .eq("id", job.supplier_id)
          .maybeSingle();

        await notifySyncStarted({
          runId: job.id,
          supplierName: sup?.name ?? job.supplier_id,
          platform: sup?.platform ?? "unknown",
          attempt: job.attempts,
          maxAttempts: job.max_attempts,
        });
      },
      processJob: async (job, signal) => {
        return executeSupplierImportPipeline({
          supabase,
          runId: job.id,
          supplierId: job.supplier_id,
          signal,
          thresholds: {
            autoMatchThreshold: config.matchAutoThreshold,
            reviewThreshold: config.matchReviewThreshold,
          },
          defaultTimeoutMs: config.adapterTimeoutMs,
          defaultRequestDelayMs: config.adapterRequestDelayMs,
          defaultMaxItems: config.adapterMaxItemsPerSync,
        });
      },
      onJobCompleted: async (job, result, supplierName) => {
        if (result.status === "succeeded" || result.status === "partial") {
          await notifySyncCompleted({
            runId: job.id,
            supplierName: supplierName ?? job.supplier_id,
            status: result.status,
            totalFound: result.totalFound,
            totalImported: result.totalImported,
            totalUpdated: result.totalUpdated,
            totalSkipped: result.totalSkipped,
            totalErrors: result.totalErrors,
          });
        }
      },
      onJobFailed: async (job, errorMessage, willRetry, supplierName) => {
        await notifySyncFailed({
          runId: job.id,
          supplierName: supplierName ?? job.supplier_id,
          attempt: job.attempts,
          maxAttempts: job.max_attempts,
          willRetry,
          errorSummary: errorMessage,
        });
      },
    },
    {
      workerId: config.workerId,
      pollIntervalMs: config.pollIntervalMs,
      heartbeatIntervalMs: config.heartbeatIntervalMs,
      recoveryIntervalMs: config.recoveryIntervalMs,
      maxConsecutiveHeartbeatErrors: config.maxConsecutiveHeartbeatErrors,
    }
  );

  process.on("SIGINT", () => runner.requestShutdown("SIGINT"));
  process.on("SIGTERM", () => runner.requestShutdown("SIGTERM"));

  await runner.runLoop();
}

main().catch(async (error) => {
  const message = error instanceof Error ? error.message : String(error);
  log.error("worker.fatal_error", { error: message });
  await notifyCriticalWorkerError(message);
  process.exitCode = 1;
});
