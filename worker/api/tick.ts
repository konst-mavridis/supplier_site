import { randomUUID, timingSafeEqual } from "node:crypto";
import dns from "node:dns";
import type { IncomingMessage, ServerResponse } from "node:http";
import { assertValidServiceRoleKey, config as workerConfig } from "../src/config";
import { createLogger } from "../src/logger";
import {
  notifySyncCompleted,
  notifySyncFailed,
  notifySyncStarted,
} from "../src/notifications/discord";
import { executeSupplierImportPipeline } from "../src/pipeline/import";
import { claimSyncRun } from "../src/queue/claim";
import { finishSyncRun } from "../src/queue/finish";
import { heartbeatSyncRun } from "../src/queue/heartbeat";
import { recoverStaleSyncRuns } from "../src/queue/recover";
import { WorkerQueueRunner } from "../src/queue/runner";
import { supabase } from "../src/supabase";

dns.setDefaultResultOrder("ipv4first");

export const config = {
  maxDuration: 60,
};

const MAX_CHAIN_DEPTH = 6;

function constantTimeBearerCheck(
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

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  if (req.method !== "GET" && req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return;
  }

  const configuredSecrets = [
    process.env.WORKER_TRIGGER_SECRET?.trim(),
    process.env.CRON_SECRET?.trim(),
  ].filter((s): s is string => Boolean(s && s.length >= 16));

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

  const invocationWorkerId = `${workerConfig.workerId}-${randomUUID().slice(0, 8)}`;
  const log = createLogger({ workerId: invocationWorkerId });

  // Leave a 15-second safety margin inside Vercel's 60s maxDuration so finish_sync_run always completes
  const budgetMs = Number(process.env.SERVERLESS_TIME_BUDGET_MS ?? 44_000);
  const safeBudgetMs =
    Number.isFinite(budgetMs) && budgetMs >= 10_000 ? budgetMs : 44_000;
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

    // If a large supplier catalog still has unseen items after hitting the 44s serverless budget,
    // enqueue a continuation run and fire a chained self-trigger (bounded by MAX_CHAIN_DEPTH).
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
        if (typeof host === "string" && host.length > 0) {
          const selfTickUrl = `https://${host}/api/tick`;
          fetch(selfTickUrl, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${configuredSecrets[0]}`,
              "x-chain-depth": String(chainDepth + 1),
            },
            signal: AbortSignal.timeout(2500),
          }).catch(() => {
            // Continuation run remains safely queued in DB even if self-poke times out
          });
          // Brief pause so outbound TCP request flushes before serverless response closes
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }

    log.info("serverless.tick_completed", {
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
    log.error("serverless.tick_error", { error: message });
    sendJson(res, 500, { ok: false, error: message });
  }
}
