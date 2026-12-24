import { randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { assertValidServiceRoleKey, config as workerConfig } from "./config";
import { createLogger } from "./logger";
import {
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

const MAX_CHAIN_DEPTH = 6;

export function getConfiguredTriggerSecrets(): string[] {
  return [
    process.env.WORKER_TRIGGER_SECRET?.trim(),
    process.env.CRON_SECRET?.trim(),
  ].filter((s): s is string => Boolean(s && s.length >= 16));
}

export function constantTimeBearerCheck(
  authHeader: string | undefined,
  expectedSecrets: string[]
): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const provided = Buffer.from(authHeader.slice("Bearer ".length).trim());
  if (provided.length === 0) return false;

  for (const secret of expectedSecrets) {
    const target = Buffer.from(secret);
    if (
      provided.length === target.length &&
      timingSafeEqual(provided, target)
    ) {
      return true;
    }
  }
  return false;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>
) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

export function handleHealthRequest(
  _req: IncomingMessage,
  res: ServerResponse
) {
  const triggerSecrets = getConfiguredTriggerSecrets();
  sendJson(res, 200, {
    ok: true,
    service: "supplierhub-worker",
    workerId: workerConfig.workerId,
    mode: workerConfig.isVercelRuntime ? "http-on-demand" : "hybrid-daemon",
    readiness: {
      supabaseUrlConfigured: Boolean(workerConfig.supabaseUrl),
      serviceRoleKeyConfigured:
        Boolean(workerConfig.serviceRoleKey) &&
        !workerConfig.isPublishableKeyMisconfigured,
      triggerSecretConfigured: triggerSecrets.length > 0,
    },
    endpoints: {
      health: "GET /",
      tick: "POST /api/tick (Bearer WORKER_TRIGGER_SECRET or CRON_SECRET)",
    },
  });
}

export async function handleTickRequest(
  req: IncomingMessage,
  res: ServerResponse
) {
  if (req.method !== "GET" && req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return;
  }

  const configuredSecrets = getConfiguredTriggerSecrets();
  if (configuredSecrets.length === 0) {
    sendJson(res, 503, {
      ok: false,
      error:
        "WORKER_TRIGGER_SECRET or CRON_SECRET (>= 16 chars) must be configured in the worker deployment environment.",
    });
    return;
  }

  const authHeader =
    typeof req.headers.authorization === "string"
      ? req.headers.authorization
      : undefined;

  if (!constantTimeBearerCheck(authHeader, configuredSecrets)) {
    sendJson(res, 401, { ok: false, error: "Unauthorized" });
    return;
  }

  try {
    assertValidServiceRoleKey();
  } catch (cfgErr) {
    sendJson(res, 500, {
      ok: false,
      error: cfgErr instanceof Error ? cfgErr.message : "Invalid worker config",
    });
    return;
  }

  const supabase = getSupabaseClient();
  const invocationWorkerId = `${workerConfig.workerId}-${randomUUID().slice(0, 8)}`;
  const log = createLogger({ workerId: invocationWorkerId });

  const safeBudgetMs = Math.max(10_000, workerConfig.serverlessTimeBudgetMs);
  const deadlineEpochMs = Date.now() + safeBudgetMs;

  const chainDepthRaw = Number(req.headers["x-chain-depth"] ?? "0");
  const chainDepth =
    Number.isInteger(chainDepthRaw) && chainDepthRaw >= 0 ? chainDepthRaw : 0;

  try {
    const recovered = await recoverStaleSyncRuns(supabase);
    const job = await claimSyncRun(supabase, invocationWorkerId);

    if (!job) {
      sendJson(res, 200, {
        ok: true,
        status: "idle",
        recovered,
      });
      return;
    }

    let stoppedByTimeBudget = false;
    let remainingUnseenCount = 0;

    const runner = new WorkerQueueRunner(
      {
        claim: async () => null,
        heartbeat: (runId) =>
          heartbeatSyncRun(runId, supabase, invocationWorkerId),
        finish: (runId, result) =>
          finishSyncRun(runId, result, supabase, invocationWorkerId),
        recover: () => recoverStaleSyncRuns(supabase),
        onJobStarted: async (claimed) => {
          const { data: sup } = await supabase
            .from("suppliers")
            .select("name, platform")
            .eq("id", claimed.supplier_id)
            .maybeSingle();

          await notifySyncStarted({
            runId: claimed.id,
            supplierName: sup?.name ?? claimed.supplier_id,
            platform: sup?.platform ?? "unknown",
            attempt: claimed.attempts,
            maxAttempts: claimed.max_attempts,
          });
        },
        processJob: async (claimed, signal) => {
          const output = await executeSupplierImportPipeline({
            supabase,
            runId: claimed.id,
            supplierId: claimed.supplier_id,
            signal,
            thresholds: {
              autoMatchThreshold: workerConfig.matchAutoThreshold,
              reviewThreshold: workerConfig.matchReviewThreshold,
            },
            defaultTimeoutMs: Math.min(workerConfig.adapterTimeoutMs, 15_000),
            defaultRequestDelayMs: Math.min(
              workerConfig.adapterRequestDelayMs,
              400
            ),
            defaultMaxItems: workerConfig.adapterMaxItemsPerSync,
            deadlineEpochMs,
          });

          stoppedByTimeBudget = output.stoppedByTimeBudget;
          remainingUnseenCount = output.remainingUnseenCount;
          return output;
        },
        onJobCompleted: async (claimed, result, supplierName) => {
          if (result.status === "succeeded" || result.status === "partial") {
            await notifySyncCompleted({
              runId: claimed.id,
              supplierName: supplierName ?? claimed.supplier_id,
              status: result.status,
              totalFound: result.totalFound,
              totalImported: result.totalImported,
              totalUpdated: result.totalUpdated,
              totalSkipped: result.totalSkipped,
              totalErrors: result.totalErrors,
            });
          }
        },
        onJobFailed: async (claimed, errorMessage, willRetry, supplierName) => {
          await notifySyncFailed({
            runId: claimed.id,
            supplierName: supplierName ?? claimed.supplier_id,
            attempt: claimed.attempts,
            maxAttempts: claimed.max_attempts,
            willRetry,
            errorSummary: errorMessage,
          });
        },
      },
      {
        workerId: invocationWorkerId,
        pollIntervalMs: 1000,
        heartbeatIntervalMs: 15_000,
        recoveryIntervalMs: 60_000,
        maxConsecutiveHeartbeatErrors: 3,
      }
    );

    const outcome = await runner.executeSingleJob(job);
    let chainedNextRunId: string | null = null;

    if (
      outcome === "finished" &&
      stoppedByTimeBudget &&
      remainingUnseenCount > 0 &&
      chainDepth < MAX_CHAIN_DEPTH
    ) {
      const { data: nextRun } = await supabase
        .from("sync_runs")
        .insert({
          supplier_id: job.supplier_id,
          status: "queued",
        })
        .select("id")
        .maybeSingle();

      if (nextRun?.id) {
        chainedNextRunId = nextRun.id;
        const host = req.headers["x-forwarded-host"] ?? req.headers.host;
        const protoHeader = req.headers["x-forwarded-proto"];
        const proto =
          typeof protoHeader === "string" && protoHeader === "http"
            ? "http"
            : "https";
        if (typeof host === "string" && host.length > 0) {
          const selfTickUrl = `${proto}://${host}/api/tick`;
          fetch(selfTickUrl, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${configuredSecrets[0]}`,
              "x-chain-depth": String(chainDepth + 1),
            },
            signal: AbortSignal.timeout(2500),
          }).catch(() => {
            // Continuation run remains queued in DB
          });
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }

    log.info("http.tick_completed", {
      runId: job.id,
      outcome,
      stoppedByTimeBudget,
      remainingUnseenCount,
      chainedNextRunId,
    });

    sendJson(res, 200, {
      ok: true,
      status: outcome,
      runId: job.id,
      recovered,
      stoppedByTimeBudget,
      remainingUnseenCount,
      chainedNextRunId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error("http.tick_error", { error: message });
    sendJson(res, 500, { ok: false, error: message });
  }
}

export async function routeWorkerHttpRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const pathname = (req.url ?? "/").split("?")[0].replace(/\/+$/, "") || "/";

  if (
    pathname === "/" ||
    pathname === "/health" ||
    pathname === "/api" ||
    pathname === "/api/index" ||
    pathname === "/api/health"
  ) {
    handleHealthRequest(req, res);
    return;
  }

  if (pathname === "/api/tick" || pathname === "/tick") {
    await handleTickRequest(req, res);
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not found" });
}
