import dns from "node:dns";
import { createServer, type Server } from "node:http";
import { assertValidServiceRoleKey, config } from "./config";
import { routeWorkerHttpRequest } from "./http-handler";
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
import { getSupabaseClient } from "./supabase";

// Prefer IPv4 first to prevent 10s dual-stack IPv6 connect timeouts against overseas CDNs
dns.setDefaultResultOrder("ipv4first");

const log = createLogger({ workerId: config.workerId });

function startHttpServer(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      routeWorkerHttpRequest(req, res).catch((err) => {
        log.error("http.unhandled_request_error", { error: err });
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: false, error: "Internal server error" }));
        }
      });
    });

    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      server.removeListener("error", reject);
      log.info("worker.http_listening", { port });
      resolve(server);
    });
  });
}

async function main() {
  let httpServer: Server | null = null;

  // Bind to process.env.PORT immediately when provided (required by Vercel $PORT=80, Cloud Run, Render, Fly.io)
  if (config.port !== null && Number.isInteger(config.port) && config.port >= 0) {
    httpServer = await startHttpServer(config.port);
  }

  // On Vercel / serverless-on-demand mode, requests drive execution via POST /api/tick
  // so instances never hibernate mid-job on an untracked background loop.
  if (config.isVercelRuntime && httpServer) {
    log.info("worker.http_on_demand_ready", {
      port: config.port,
      supabaseConfigured:
        Boolean(config.supabaseUrl) &&
        Boolean(config.serviceRoleKey) &&
        !config.isPublishableKeyMisconfigured,
    });

    const closeHttp = (sig: string) => {
      log.info("worker.http_shutdown", { signal: sig });
      httpServer?.close();
    };
    process.on("SIGINT", () => closeHttp("SIGINT"));
    process.on("SIGTERM", () => closeHttp("SIGTERM"));
    return;
  }

  // Persistent CLI / dedicated container polling daemon mode
  assertValidServiceRoleKey();
  const supabase = getSupabaseClient();

  const runner = new WorkerQueueRunner(
    {
      claim: () => claimSyncRun(supabase),
      heartbeat: (runId) => heartbeatSyncRun(runId, supabase),
      finish: (runId, result) => finishSyncRun(runId, result, supabase),
      recover: () => recoverStaleSyncRuns(supabase),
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

  const shutdownAll = (sig: string) => {
    runner.requestShutdown(sig);
    httpServer?.close();
  };

  process.on("SIGINT", () => shutdownAll("SIGINT"));
  process.on("SIGTERM", () => shutdownAll("SIGTERM"));

  await runner.runLoop();
}

main().catch(async (error) => {
  const message = error instanceof Error ? error.message : String(error);
  log.error("worker.fatal_error", { error: message });
  await notifyCriticalWorkerError(message);
  process.exitCode = 1;
});
