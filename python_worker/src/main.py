from __future__ import annotations

import hmac
import json
import random
import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .config import WorkerConfig, load_config
from .discord import DiscordNotifier
from .logger import StructuredLogger
from .pipeline import run_supplier_sync_job
from .storage import HybridImageStorage
from .supabase_api import SupabaseServiceClient
from .yupoo_scraper import SyncPipelineError


def verify_bearer_token(auth_header: str | None, expected_secret: str) -> bool:
    if not expected_secret or len(expected_secret) < 16:
        return False
    if not auth_header or not auth_header.startswith("Bearer "):
        return False
    provided = auth_header[len("Bearer ") :].strip()
    if not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected_secret.encode("utf-8"))


def compute_backoff_seconds(attempt: int) -> int:
    return min(600, 30 * (2 ** max(0, attempt - 1)))


class WorkerServiceState:
    def __init__(self, cfg: WorkerConfig) -> None:
        self.cfg = cfg
        self.shutdown_event = threading.Event()
        self.wake_event = threading.Event()
        self.active_run_id: str | None = None
        self.jobs_processed: int = 0
        self._lock = threading.Lock()

    def set_active_run(self, run_id: str | None) -> None:
        with self._lock:
            self.active_run_id = run_id
            if run_id is None:
                self.jobs_processed += 1

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "ok": True,
                "service": "supplierhub-python-worker",
                "workerId": self.cfg.worker_id,
                "storageMode": "cloudflare-r2" if self.cfg.is_r2_configured else "supabase-storage",
                "readiness": {
                    "supabaseConfigured": self.cfg.is_supabase_configured,
                    "r2Configured": self.cfg.is_r2_configured,
                    "triggerSecretConfigured": len(self.cfg.trigger_secret) >= 16,
                },
                "activeRunId": self.active_run_id,
                "jobsProcessed": self.jobs_processed,
            }


def make_http_handler(state: WorkerServiceState, log: StructuredLogger):
    class WorkerHttpHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            # Suppress noisy default BaseHTTPRequestHandler stderr access logs
            return

        def _send_json(self, status_code: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            path = self.path.split("?")[0].rstrip("/") or "/"
            if path in ("/", "/health", "/api", "/api/health", "/api/index"):
                self._send_json(200, state.snapshot())
                return
            if path in ("/api/tick", "/tick"):
                self._handle_tick()
                return
            self._send_json(404, {"ok": False, "error": "Not found"})

        def do_POST(self) -> None:
            path = self.path.split("?")[0].rstrip("/") or "/"
            if path in ("/api/tick", "/tick"):
                self._handle_tick()
                return
            self._send_json(404, {"ok": False, "error": "Not found"})

        def _handle_tick(self) -> None:
            if len(state.cfg.trigger_secret) < 16:
                self._send_json(
                    503,
                    {
                        "ok": False,
                        "error": "WORKER_TRIGGER_SECRET (>= 16 chars) must be configured.",
                    },
                )
                return

            auth_hdr = self.headers.get("Authorization")
            if not verify_bearer_token(auth_hdr, state.cfg.trigger_secret):
                self._send_json(401, {"ok": False, "error": "Unauthorized"})
                return

            state.wake_event.set()
            log.info("http.tick_woke_worker")
            self._send_json(
                202,
                {
                    "ok": True,
                    "status": "woken",
                    "activeRunId": state.active_run_id,
                },
            )

    return WorkerHttpHandler


def execute_claimed_job(
    cfg: WorkerConfig,
    db: SupabaseServiceClient,
    storage: HybridImageStorage,
    discord: DiscordNotifier,
    job: dict[str, Any],
    global_shutdown: threading.Event,
    log: StructuredLogger,
) -> None:
    run_id = str(job["id"])
    supplier_id = str(job["supplier_id"])
    attempt = int(job.get("attempts") or 1)
    max_attempts = int(job.get("max_attempts") or 3)

    job_log = log.child(runId=run_id, supplierId=supplier_id, attempt=attempt)
    job_log.info("job.claimed", maxAttempts=max_attempts)

    job_abort = threading.Event()
    stop_heartbeat = threading.Event()
    ownership_lost = False
    ownership_lock = threading.Lock()

    def set_ownership_lost() -> None:
        nonlocal ownership_lost
        with ownership_lock:
            ownership_lost = True
        job_abort.set()

    def is_ownership_lost() -> bool:
        with ownership_lock:
            return ownership_lost

    def heartbeat_loop() -> None:
        consecutive_errors = 0
        while not stop_heartbeat.wait(timeout=cfg.heartbeat_interval_seconds):
            if global_shutdown.is_set():
                job_abort.set()
                return
            try:
                alive = db.heartbeat_sync_run(run_id, cfg.worker_id)
                if not alive:
                    job_log.error("job.ownership_lost")
                    set_ownership_lost()
                    return
                consecutive_errors = 0
            except Exception as hb_exc:
                consecutive_errors += 1
                job_log.warn("job.heartbeat_transient_error", consecutive=consecutive_errors, error=hb_exc)
                if consecutive_errors >= 3:
                    job_log.error("job.heartbeat_abandoned")
                    set_ownership_lost()
                    return

    hb_thread = threading.Thread(target=heartbeat_loop, name=f"hb-{run_id[:8]}", daemon=True)
    hb_thread.start()

    # Forward global shutdown into job_abort
    def watch_shutdown() -> None:
        while not stop_heartbeat.is_set():
            if global_shutdown.wait(timeout=0.5):
                job_abort.set()
                return

    sd_thread = threading.Thread(target=watch_shutdown, daemon=True)
    sd_thread.start()

    supplier_row = None
    try:
        supplier_row = db.get_supplier(supplier_id)
        sup_name = str((supplier_row or {}).get("name") or supplier_id)
        discord.notify_started(run_id, sup_name, attempt, max_attempts)

        stats = run_supplier_sync_job(
            cfg=cfg,
            db=db,
            storage=storage,
            run_id=run_id,
            supplier_id=supplier_id,
            abort_event=job_abort,
            log=job_log,
        )

        # CRITICAL INVARIANT: Never finish a job after losing ownership
        if is_ownership_lost():
            return

        finished = db.finish_sync_run(
            run_id=run_id,
            worker_id=cfg.worker_id,
            status=stats.status,
            total_found=stats.total_found,
            total_imported=stats.total_imported,
            total_updated=stats.total_updated,
            total_skipped=stats.total_skipped,
            total_errors=stats.total_errors,
            error_summary=stats.error_summary,
        )
        if not finished:
            job_log.error("job.finish_rejected_ownership_changed")
            return

        job_log.info(
            "job.completed",
            status=stats.status,
            found=stats.total_found,
            imported=stats.total_imported,
            updated=stats.total_updated,
            skipped=stats.total_skipped,
            errors=stats.total_errors,
        )
        discord.notify_completed(
            run_id=run_id,
            supplier_name=stats.supplier_name,
            status=stats.status,
            found=stats.total_found,
            imported=stats.total_imported,
            updated=stats.total_updated,
            skipped=stats.total_skipped,
            errors=stats.total_errors,
        )
    except Exception as exc:
        if is_ownership_lost():
            return

        retryable = exc.retryable if isinstance(exc, SyncPipelineError) else True
        if global_shutdown.is_set():
            retryable = True

        retry_delay = (
            exc.retry_after_seconds
            if isinstance(exc, SyncPipelineError) and exc.retry_after_seconds
            else compute_backoff_seconds(attempt)
        )
        will_retry = retryable and attempt < max_attempts
        err_msg = str(exc)[:1000]

        job_log.error("job.failed", error=err_msg, retryable=retryable, willRetry=will_retry)

        try:
            db.finish_sync_run(
                run_id=run_id,
                worker_id=cfg.worker_id,
                status="failed",
                total_found=0,
                total_imported=0,
                total_updated=0,
                total_skipped=0,
                total_errors=1,
                error_summary=err_msg,
                retryable=retryable,
                retry_delay_seconds=retry_delay,
            )
        except Exception as fin_exc:
            job_log.error("job.finish_rpc_error", error=fin_exc)

        sup_name = str((supplier_row or {}).get("name") or supplier_id)
        discord.notify_failed(run_id, sup_name, attempt, max_attempts, will_retry, err_msg)
    finally:
        stop_heartbeat.set()
        hb_thread.join(timeout=2.0)


def queue_consumer_loop(state: WorkerServiceState, log: StructuredLogger) -> None:
    cfg = state.cfg
    if not cfg.is_supabase_configured:
        log.error(
            "worker.waiting_for_supabase_config",
            hint="Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (sb_secret_*) in Render Environment.",
        )
        while not state.shutdown_event.wait(timeout=15.0):
            pass
        return

    db = SupabaseServiceClient(cfg)
    storage = HybridImageStorage(cfg, supabase_client=db)
    discord = DiscordNotifier(cfg.discord_webhook_url, cfg.worker_id, log)

    last_recovery = 0.0
    recovery_jitter = 0.0

    log.info(
        "worker.queue_loop_started",
        storageMode="cloudflare-r2" if cfg.is_r2_configured else "supabase-storage",
        pollSeconds=cfg.poll_interval_seconds,
    )

    while not state.shutdown_event.is_set():
        now = time.monotonic()
        if now - last_recovery >= cfg.recovery_interval_seconds + recovery_jitter:
            last_recovery = now
            recovery_jitter = random.uniform(0.0, 5.0)
            try:
                recovered = db.recover_stale_sync_runs()
                if recovered > 0:
                    log.warn("queue.stale_runs_recovered", recovered=recovered)
            except Exception as rec_exc:
                log.warn("queue.recovery_error", error=rec_exc)

        if state.shutdown_event.is_set():
            break

        try:
            job = db.claim_sync_run(cfg.worker_id)
            if job:
                state.set_active_run(str(job["id"]))
                try:
                    execute_claimed_job(
                        cfg=cfg,
                        db=db,
                        storage=storage,
                        discord=discord,
                        job=job,
                        global_shutdown=state.shutdown_event,
                        log=log,
                    )
                finally:
                    state.set_active_run(None)
                continue
        except Exception as poll_exc:
            log.error("queue.poll_error", error=poll_exc)

        # Wait politely until either poll_interval_seconds elapses OR /api/tick wakes us immediately
        state.wake_event.wait(timeout=cfg.poll_interval_seconds)
        state.wake_event.clear()

    log.info("worker.queue_loop_stopped")


def main() -> None:
    cfg = load_config()
    log = StructuredLogger({"workerId": cfg.worker_id})
    state = WorkerServiceState(cfg)

    # 1. Bind Render $PORT HTTP server immediately so healthchecks pass on startup
    handler_cls = make_http_handler(state, log)
    http_server = ThreadingHTTPServer(("0.0.0.0", cfg.port), handler_cls)
    http_thread = threading.Thread(target=http_server.serve_forever, name="http-server", daemon=True)
    http_thread.start()
    log.info("worker.http_listening", port=cfg.port)

    # 2. Register graceful SIGTERM / SIGINT handlers for zero-corruption Render deploys
    def handle_signal(signum: int, _frame: Any) -> None:
        sig_name = signal.Signals(signum).name
        log.info("worker.shutdown_signal_received", signal=sig_name)
        state.shutdown_event.set()
        state.wake_event.set()

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)

    # 3. Run background queue loop until shutdown signal
    try:
        queue_consumer_loop(state, log)
    finally:
        http_server.shutdown()
        http_server.server_close()
        log.info("worker.exited_cleanly")


if __name__ == "__main__":
    main()
