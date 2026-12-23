import Link from "next/link";
import { notFound } from "next/navigation";
import { isValidUuid } from "@/app/lib/validation";
import { requireAdmin } from "../../../utils/supabase/admin";
import { retrySyncRunAction } from "../actions";

export default async function SyncRunDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { supabase } = await requireAdmin();
  const { id } = await params;

  if (!isValidUuid(id)) {
    notFound();
  }

  const [{ data: run }, { data: errors }] = await Promise.all([
    supabase
      .from("sync_runs")
      .select("*, suppliers(id, name, platform, base_url)")
      .eq("id", id)
      .single(),
    supabase
      .from("sync_errors")
      .select("id, error_code, message, details, created_at")
      .eq("sync_run_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  if (!run) {
    notFound();
  }

  const sup = Array.isArray(run.suppliers) ? run.suppliers[0] : run.suppliers;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/admin/syncs"
            className="text-sm text-slate-400 hover:text-white"
          >
            ← Back to sync jobs
          </Link>
          <h1 className="mt-3 text-2xl font-bold">
            Sync Run #{run.id.slice(0, 8)} — {sup?.name ?? "Supplier"}
          </h1>
          <p className="mt-1 font-mono text-xs text-slate-400">
            Status: {run.status} · Worker: {run.worker_id || "none"} · Attempts:{" "}
            {run.attempts}/{run.max_attempts}
          </p>
        </div>

        {["failed", "partial", "cancelled"].includes(run.status) && (
          <form action={retrySyncRunAction}>
            <input type="hidden" name="run_id" value={run.id} />
            <button
              type="submit"
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Retry This Supplier Sync
            </button>
          </form>
        )}
      </div>

      {/* Metrics Summary */}
      <div className="grid gap-4 sm:grid-cols-5">
        {[
          { label: "Discovered", val: run.total_found },
          { label: "Imported", val: run.total_imported },
          { label: "Updated", val: run.total_updated },
          { label: "Skipped", val: run.total_skipped },
          { label: "Errors", val: run.total_errors },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-slate-800 bg-slate-900 p-4"
          >
            <p className="text-xs text-slate-400">{item.label}</p>
            <p className="mt-1 text-2xl font-bold">{item.val}</p>
          </div>
        ))}
      </div>

      {run.error_summary && (
        <div className="rounded-xl border border-red-800 bg-red-950/60 p-4 text-sm text-red-200">
          <p className="font-semibold">Run Error Summary</p>
          <p className="mt-1 font-mono text-xs">{run.error_summary}</p>
        </div>
      )}

      {/* Recorded Item/Pipeline Errors */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          Recorded Errors ({errors?.length ?? 0})
        </h2>
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase text-slate-400">
              <tr>
                <th className="p-3.5">Timestamp</th>
                <th className="p-3.5">Code</th>
                <th className="p-3.5">Message</th>
                <th className="p-3.5">Details</th>
              </tr>
            </thead>
            <tbody>
              {(errors ?? []).map((err) => (
                <tr key={err.id} className="border-t border-slate-800">
                  <td className="p-3.5 text-xs text-slate-400">
                    {new Date(err.created_at).toLocaleString()}
                  </td>
                  <td className="p-3.5 font-mono text-xs text-red-300">
                    {err.error_code || "ERROR"}
                  </td>
                  <td className="p-3.5 text-xs text-slate-200">
                    {err.message}
                  </td>
                  <td className="p-3.5 font-mono text-[11px] text-slate-400">
                    {err.details && Object.keys(err.details).length > 0
                      ? JSON.stringify(err.details)
                      : "—"}
                  </td>
                </tr>
              ))}
              {(!errors || errors.length === 0) && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-slate-500">
                    No item-level errors logged for this synchronization run.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
