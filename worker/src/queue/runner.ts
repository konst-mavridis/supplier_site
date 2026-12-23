import { SyncRunError } from "../adapters/types";
import { createLogger } from "../logger";
import type { SyncRun } from "./claim";
import type { SyncResult } from "./finish";

export interface QueueOperations {
  claim: () => Promise<SyncRun | null>;
  heartbeat: (runId: string) => Promise<boolean>;
  finish: (runId: string, result: SyncResult) => Promise<boolean>;
  recover: () => Promise<number>;
  processJob: (
    job: SyncRun,
    signal: AbortSignal
  ) => Promise<{ result: SyncResult; supplierName?: string; platform?: string }>;
  onJobStarted?: (job: SyncRun) => Promise<void> | void;
  onJobCompleted?: (
    job: SyncRun,
    result: SyncResult,
    supplierName?: string
  ) => Promise<void> | void;
  onJobFailed?: (
    job: SyncRun,
    errorMessage: string,
    willRetry: boolean,
    supplierName?: string
  ) => Promise<void> | void;
}

export interface RunnerConfig {
  workerId: string;
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
  recoveryIntervalMs: number;
  maxConsecutiveHeartbeatErrors: number;
}

function interruptibleSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function computeBackoffSeconds(attempt: number): number {
  return Math.min(600, 30 * Math.pow(2, Math.max(0, attempt - 1)));
}

export class WorkerQueueRunner {
  private readonly ops: QueueOperations;
  private readonly cfg: RunnerConfig;
  private readonly log: ReturnType<typeof createLogger>;
  private readonly stopController = new AbortController();
  private stopping = false;
  private lastRecoveryAt = 0;
  private nextRecoveryJitterMs = 0;

  constructor(ops: QueueOperations, cfg: RunnerConfig) {
    this.ops = ops;
    this.cfg = cfg;
    this.log = createLogger({ workerId: cfg.workerId });
  }

  get isStopping(): boolean {
    return this.stopping;
  }

  requestShutdown(reason = "SIGTERM"): void {
    if (this.stopping) {
      this.log.warn("worker.shutdown_already_in_progress", { reason });
      return;
    }
    this.stopping = true;
    this.stopController.abort();
    this.log.info("worker.shutdown_requested", { reason });
  }

  private async maybeRecoverStaleRuns(): Promise<void> {
    const now = Date.now();
    if (
      now - this.lastRecoveryAt <
      this.cfg.recoveryIntervalMs + this.nextRecoveryJitterMs
    ) {
      return;
    }
    this.lastRecoveryAt = now;
    this.nextRecoveryJitterMs = Math.floor(Math.random() * 5000);

    try {
      const recovered = await this.ops.recover();
      if (recovered > 0) {
        this.log.warn("queue.stale_runs_recovered", { recovered });
      }
    } catch (error) {
      this.log.warn("queue.recovery_check_failed", { error });
    }
  }

  async executeSingleJob(job: SyncRun): Promise<"finished" | "ownership_lost"> {
    const jobLog = this.log.child({
      runId: job.id,
      supplierId: job.supplier_id,
      attempt: job.attempts,
    });

    jobLog.info("job.claimed", { maxAttempts: job.max_attempts });

    const jobController = new AbortController();
    let ownershipLost = false;
    let heartbeatInProgress = false;
    let consecutiveHeartbeatErrors = 0;

    const heartbeatTimer = setInterval(async () => {
      if (heartbeatInProgress || ownershipLost) return;
      heartbeatInProgress = true;

      try {
        const alive = await this.ops.heartbeat(job.id);
        if (!alive) {
          ownershipLost = true;
          jobController.abort(new Error("Lost job ownership"));
          jobLog.error("job.ownership_lost");
        } else {
          consecutiveHeartbeatErrors = 0;
        }
      } catch (error) {
        consecutiveHeartbeatErrors++;
        jobLog.warn("job.heartbeat_transient_error", {
          consecutiveHeartbeatErrors,
          error,
        });

        if (
          consecutiveHeartbeatErrors >= this.cfg.maxConsecutiveHeartbeatErrors
        ) {
          ownershipLost = true;
          jobController.abort(
            new Error("Max consecutive heartbeat errors exceeded")
          );
          jobLog.error("job.heartbeat_lease_abandoned", {
            consecutiveHeartbeatErrors,
          });
        }
      } finally {
        heartbeatInProgress = false;
      }
    }, this.cfg.heartbeatIntervalMs);

    try {
      await this.ops.onJobStarted?.(job);

      const { result, supplierName } = await this.ops.processJob(
        job,
        jobController.signal
      );

      // CRITICAL INVARIANT: Never finish a job after losing ownership
      if (ownershipLost) {
        return "ownership_lost";
      }

      const finished = await this.ops.finish(job.id, result);
      if (!finished) {
        jobLog.error("job.finish_rejected_ownership_changed");
        return "ownership_lost";
      }

      jobLog.info("job.completed", {
        status: result.status,
        totalFound: result.totalFound,
        totalImported: result.totalImported,
        totalUpdated: result.totalUpdated,
        totalSkipped: result.totalSkipped,
        totalErrors: result.totalErrors,
      });

      await this.ops.onJobCompleted?.(job, result, supplierName);
      return "finished";
    } catch (error) {
      if (ownershipLost) {
        return "ownership_lost";
      }

      const message = error instanceof Error ? error.message : String(error);
      const isRetryable =
        error instanceof SyncRunError ? error.retryable : true;
      const retryDelaySeconds =
        error instanceof SyncRunError && error.retryAfterSeconds
          ? error.retryAfterSeconds
          : computeBackoffSeconds(job.attempts);
      const willRetry = isRetryable && job.attempts < job.max_attempts;

      jobLog.error("job.failed", {
        error: message,
        isRetryable,
        willRetry,
        retryDelaySeconds: willRetry ? retryDelaySeconds : null,
      });

      try {
        const finished = await this.ops.finish(job.id, {
          status: "failed",
          totalFound: 0,
          totalImported: 0,
          totalUpdated: 0,
          totalSkipped: 0,
          totalErrors: 1,
          errorSummary: message.slice(0, 1000),
          retryable: isRetryable,
          retryDelaySeconds,
        });

        if (!finished) {
          jobLog.error("job.fail_finish_rejected_ownership_changed");
          return "ownership_lost";
        }
      } catch (finishErr) {
        jobLog.error("job.fail_finish_rpc_error", { error: finishErr });
      }

      await this.ops.onJobFailed?.(job, message, willRetry);
      return "finished";
    } finally {
      clearInterval(heartbeatTimer);
    }
  }

  async runLoop(): Promise<void> {
    this.log.info("worker.started", {
      pollIntervalMs: this.cfg.pollIntervalMs,
      heartbeatIntervalMs: this.cfg.heartbeatIntervalMs,
      recoveryIntervalMs: this.cfg.recoveryIntervalMs,
    });

    while (!this.stopping) {
      await this.maybeRecoverStaleRuns();

      if (this.stopping) break;

      try {
        const job = await this.ops.claim();
        if (job) {
          await this.executeSingleJob(job);
        } else {
          await interruptibleSleep(
            this.cfg.pollIntervalMs,
            this.stopController.signal
          );
        }
      } catch (error) {
        this.log.error("queue.poll_error", { error });
        await interruptibleSleep(
          this.cfg.pollIntervalMs,
          this.stopController.signal
        );
      }
    }

    this.log.info("worker.stopped");
  }
}
