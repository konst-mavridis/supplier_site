import Link from "next/link";
import { requireAdmin } from "../../utils/supabase/admin";
import {
  queueSupplierSyncFromSuppliers,
  updateSupplierStatus,
} from "./actions";

const ERROR_MESSAGES: Record<string, string> = {
  update_failed: "Could not update supplier.",
  invalid_status: "Invalid supplier status requested.",
  invalid_fields: "Invalid supplier parameters.",
  supplier_not_active: "Activate the supplier before starting a sync job.",
  sync_already_active:
    "A sync job is already queued or running for this supplier.",
  sync_queue_failed: "Could not queue synchronization job.",
};

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<{
    created?: string;
    updated?: string;
    edited?: string;
    bulk_created?: string;
    bulk_skipped?: string;
    bulk_queued?: string;
    error?: string;
  }>;
}) {
  const { supabase } = await requireAdmin();
  const params = await searchParams;

  const { data: suppliers, error } = await supabase
    .from("suppliers")
    .select("id, name, slug, platform, base_url, status, last_synced_at, created_at")
    .order("created_at", { ascending: false });

  if (error) {
    return <p className="text-red-400">Could not load suppliers: {error.message}</p>;
  }

  const errorBanner = params.error
    ? ERROR_MESSAGES[params.error] ?? "An unexpected supplier error occurred."
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Suppliers</h1>
          <p className="mt-1 text-sm text-slate-400">
            Manage authorized Yupoo and FindQC stores (kept strictly confidential
            from public visitors).
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/admin/suppliers/bulk"
            className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            Bulk Add Links
          </Link>
          <Link
            href="/admin/suppliers/new"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            + Add supplier
          </Link>
        </div>
      </div>

      {params.bulk_created !== undefined && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Bulk import finished: added <strong>{params.bulk_created}</strong>{" "}
          supplier(s), skipped <strong>{params.bulk_skipped || "0"}</strong>{" "}
          duplicate/invalid link(s), and queued{" "}
          <strong>{params.bulk_queued || "0"}</strong> sync job(s).
        </p>
      )}

      {params.created === "1" && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Supplier created successfully.
        </p>
      )}

      {params.updated === "1" && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Supplier status updated successfully.
        </p>
      )}

      {params.edited === "1" && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Supplier updated successfully.
        </p>
      )}

      {errorBanner && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          {errorBanner}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase tracking-wider text-slate-400">
            <tr>
              <th className="p-4">Name</th>
              <th className="p-4">Platform</th>
              <th className="p-4">Status</th>
              <th className="p-4">Last sync</th>
              <th className="p-4">Internal Source</th>
              <th className="p-4">Actions</th>
            </tr>
          </thead>

          <tbody>
            {suppliers?.map((supplier) => (
              <tr key={supplier.id} className="border-t border-slate-800">
                <td className="p-4 font-medium">
                  <Link
                    href={`/admin/suppliers/${supplier.id}`}
                    className="text-white hover:text-emerald-400"
                  >
                    {supplier.name}
                  </Link>
                  <p className="font-mono text-xs text-slate-500">
                    {supplier.slug}
                  </p>
                </td>
                <td className="p-4 uppercase text-slate-300">
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs">
                    {supplier.platform}
                  </span>
                </td>
                <td className="p-4">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      supplier.status === "active"
                        ? "bg-emerald-950 text-emerald-300"
                        : supplier.status === "paused"
                          ? "bg-amber-950 text-amber-300"
                          : "bg-red-950 text-red-300"
                    }`}
                  >
                    {supplier.status}
                  </span>
                </td>
                <td className="p-4 text-xs text-slate-400">
                  {supplier.last_synced_at
                    ? new Date(supplier.last_synced_at).toLocaleString()
                    : "Never"}
                </td>
                <td className="p-4">
                  <a
                    href={supplier.base_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-emerald-400 hover:underline"
                  >
                    Open Source ↗
                  </a>
                </td>

                <td className="p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {supplier.status === "active" && (
                      <form action={queueSupplierSyncFromSuppliers}>
                        <input
                          type="hidden"
                          name="supplier_id"
                          value={supplier.id}
                        />
                        <button
                          type="submit"
                          className="rounded-md bg-sky-900 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-800"
                        >
                          Sync Now
                        </button>
                      </form>
                    )}

                    <Link
                      href={`/admin/suppliers/${supplier.id}`}
                      className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      History
                    </Link>

                    <Link
                      href={`/admin/suppliers/${supplier.id}/edit`}
                      className="rounded-md bg-slate-700 px-3 py-1.5 text-xs text-white hover:bg-slate-600"
                    >
                      Edit
                    </Link>

                    <form
                      action={updateSupplierStatus}
                      className="flex flex-wrap gap-2"
                    >
                      <input type="hidden" name="id" value={supplier.id} />

                      {supplier.status === "active" ? (
                        <button
                          type="submit"
                          name="status"
                          value="paused"
                          className="rounded-md bg-amber-900 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-800"
                        >
                          Pause
                        </button>
                      ) : (
                        <button
                          type="submit"
                          name="status"
                          value="active"
                          className="rounded-md bg-emerald-900 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-800"
                        >
                          Activate
                        </button>
                      )}

                      {supplier.status !== "disabled" && (
                        <button
                          type="submit"
                          name="status"
                          value="disabled"
                          className="rounded-md bg-red-900 px-3 py-1.5 text-xs text-red-200 hover:bg-red-800"
                        >
                          Disable
                        </button>
                      )}
                    </form>
                  </div>
                </td>
              </tr>
            ))}

            {(!suppliers || suppliers.length === 0) && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-400">
                  No suppliers added yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
