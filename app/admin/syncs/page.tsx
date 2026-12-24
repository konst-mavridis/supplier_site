import Link from "next/link";
import type { SyncRunStatus } from "@/app/lib/types";
import { requireAdmin } from "../../utils/supabase/admin";
import {
  cancelQueuedSyncAction,
  retrySyncRunAction,
  startManualSyncAction,
  wakeRemoteWorkerAction,
} from "./actions";

const TABS: readonly ("all" | SyncRunStatus)[] = [
  "all",
  "queued",
  "running",
  "succeeded",
  "partial",
  "failed",
  "cancelled",
];

const ERROR_BANNERS: Record<string, string> = {
  invalid_supplier: "Please select a valid active supplier.",
  supplier_not_active: "Selected supplier is paused or disabled.",
  sync_already_active:
    "That supplier already has a queued or running synchronization job.",
  queue_failed: "Could not enqueue synchronization job.",
  not_retryable: "Only failed, partial, or cancelled runs can be retried.",
};

export default async function SyncRunsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    queued?: string;
    retried?: string;
    cancelled?: string;
    woken?: string;
    error?: string;
  }>;
}) {
  const { supabase } = await requireAdmin();
  const params = await searchParams;

  const statusFilter = TABS.includes(params.status as SyncRunStatus)
    ? (params.status as "all" | SyncRunStatus)
    : "all";

  let runsQuery = supabase
    .from("sync_runs")
    .select(
      "id, supplier_id, status, worker_id, attempts, max_attempts, total_found, total_imported, total_updated, total_skipped, total_errors, error_summary, started_at, finished_at, heartbeat_at, next_retry_at, created_at, suppliers(name, platform)"
    )
    .order("created_at", { ascending: false })
    .limit(60);

  if (statusFilter !== "all") {
    runsQuery = runsQuery.eq("status", statusFilter);
  }

  const [{ data: runs, error }, { data: activeSuppliers }] = await Promise.all([
    runsQuery,
    supabase
      .from("suppliers")
      .select("id, name, platform")
      .eq("status", "active")
      .order("name", { ascending: true }),
  ]);

  if (error) {
    return <p className="text-red-400">Could not load sync runs: {error.message}</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Synchronization Jobs</h1>
          <p className="mt-1 text-sm text-slate-400">
            Start manual syncs, monitor worker heartbeats, inspect item errors,
            and retry failed runs.
          </p>
        </div>

        {/* Manual Sync Launcher & Remote Worker Trigger */}
        <div className="flex flex-wrap items-center gap-2">
          <form action={wakeRemoteWorkerAction}>
            <button
              type="submit"
              className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Wake Remote Worker
            </button>
          </form>

          {activeSuppliers && activeSuppliers.length > 0 && (
            <form
              action={startManualSyncAction}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-2"
            >
              <label htmlFor="sync-supplier" className="sr-only">
                Select supplier
              </label>
              <select
                id="sync-supplier"
                name="supplier_id"
                required
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {activeSuppliers.map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    {sup.name} ({sup.platform.toUpperCase()})
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Start Manual Sync
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Status Tabs */}
      <div className="flex flex-wrap gap-2 text-xs">
        {TABS.map((tab) => (
          <Link
            key={tab}
            href={tab === "all" ? "/admin/syncs" : `/admin/syncs?status=${tab}`}
            className={`rounded-lg px-3.5 py-2 font-medium capitalize ${
              statusFilter === tab
                ? "bg-emerald-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            {tab}
          </Link>
        ))}
      </div>

      {(params.queued || params.retried || params.cancelled || params.woken) && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          {params.queued
            ? "Manual synchronization job queued and worker notified."
            : params.retried
              ? "Retry job queued and worker notified."
              : params.woken
                ? "Remote worker tick dispatched."
                : "Queued synchronization job cancelled."}
        </p>
      )}

      {params.error && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          {ERROR_BANNERS[params.error] ?? `Sync error: ${params.error}`}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase tracking-wider text-slate-400">
            <tr>
              <th className="p-4">Supplier</th>
              <th className="p-4">Status</th>
              <th className="p-4">Worker / Attempts</th>
              <th className="p-4">Found / Imp / Upd / Err</th>
              <th className="p-4">Timing</th>
              <th className="p-4">Actions</th>
            </tr>
          </thead>

          <tbody>
            {(runs ?? []).map((run) => {
              const sup = Array.isArray(run.suppliers)
                ? run.suppliers[0]
                : run.suppliers;

              return (
                <tr key={run.id} className="border-t border-slate-800">
                  <td className="p-4">
                    <Link
                      href={`/admin/syncs/${run.id}`}
                      className="font-medium text-white hover:text-emerald-400"
                    >
                      {sup?.name ?? "Supplier"}
                    </Link>
                    <p className="font-mono text-xs uppercase text-slate-500">
                      {sup?.platform} · #{run.id.slice(0, 8)}
                    </p>
                  </td>
                  <td className="p-4">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        run.status === "succeeded"
                          ? "bg-emerald-950 text-emerald-300"
                          : run.status === "failed"
                            ? "bg-red-950 text-red-300"
                            : run.status === "running"
                              ? "bg-sky-950 text-sky-300"
                              : run.status === "partial"
                                ? "bg-amber-950 text-amber-300"
                                : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {run.status}
                    </span>
                    {run.error_summary && (
                      <p className="mt-1 max-w-xs truncate text-xs text-red-300">
                        {run.error_summary}
                      </p>
                    )}
                  </td>
                  <td className="p-4 font-mono text-xs text-slate-300">
                    <p>{run.worker_id || "—"}</p>
                    <p className="text-slate-500">
                      Attempt {run.attempts}/{run.max_attempts}
                    </p>
                  </td>
                  <td className="p-4 font-mono text-xs text-slate-300">
                    {run.total_found} / +{run.total_imported} / ~
                    {run.total_updated} / !{run.total_errors}
                  </td>
                  <td className="p-4 text-xs text-slate-400">
                    <p>Queued: {new Date(run.created_at).toLocaleString()}</p>
                    {run.heartbeat_at && (
                      <p className="text-sky-400">
                        HB: {new Date(run.heartbeat_at).toLocaleTimeString()}
                      </p>
                    )}
                    {run.finished_at && (
                      <p>Done: {new Date(run.finished_at).toLocaleTimeString()}</p>
                    )}
                  </td>
                  <td className="p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/admin/syncs/${run.id}`}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                      >
                        Inspect
                      </Link>

                      {["failed", "partial", "cancelled"].includes(
                        run.status
                      ) && (
                        <form action={retrySyncRunAction}>
                          <input type="hidden" name="run_id" value={run.id} />
                          <button
                            type="submit"
                            className="rounded-md bg-emerald-900 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-800"
                          >
                            Retry
                          </button>
                        </form>
                      )}

                      {(run.status === "queued" || run.status === "running") && (
                        <form action={cancelQueuedSyncAction}>
                          <input type="hidden" name="run_id" value={run.id} />
                          <button
                            type="submit"
                            className="rounded-md bg-red-950 px-3 py-1.5 text-xs text-red-300 hover:bg-red-900"
                          >
                            Cancel
                          </button>
                        </form>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}

            {(!runs || runs.length === 0) && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-400">
                  No synchronization jobs match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
