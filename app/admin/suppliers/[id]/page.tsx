import Link from "next/link";
import { notFound } from "next/navigation";
import { isValidUuid } from "@/app/lib/validation";
import { requireAdmin } from "../../../utils/supabase/admin";
import {
  promoteUnmatchedSupplierProductsAction,
  queueSupplierSyncFromSuppliers,
} from "../actions";

export default async function SupplierDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ promoted?: string }>;
}) {
  const { supabase } = await requireAdmin();
  const { id } = await params;
  const query = await searchParams;

  if (!isValidUuid(id)) {
    notFound();
  }

  const [{ data: supplier }, { data: runs }, { data: items }] =
    await Promise.all([
      supabase
        .from("suppliers")
        .select(
          "id, name, slug, platform, base_url, status, notes, last_synced_at, created_at"
        )
        .eq("id", id)
        .single(),
      supabase
        .from("sync_runs")
        .select(
          "id, status, worker_id, attempts, max_attempts, total_found, total_imported, total_updated, total_skipped, total_errors, error_summary, started_at, finished_at, created_at"
        )
        .eq("supplier_id", id)
        .order("created_at", { ascending: false })
        .limit(25),
      supabase
        .from("supplier_products")
        .select(
          "id, source_title, source_url, match_status, last_seen_at, canonical_product_id, products(title, slug)"
        )
        .eq("supplier_id", id)
        .order("last_seen_at", { ascending: false })
        .limit(25),
    ]);

  if (!supplier) {
    notFound();
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/admin/suppliers"
            className="text-sm text-slate-400 hover:text-white"
          >
            ← Back to suppliers
          </Link>
          <div className="mt-3 flex items-center gap-3">
            <h1 className="text-3xl font-bold">{supplier.name}</h1>
            <span className="rounded bg-slate-800 px-2.5 py-0.5 font-mono text-xs uppercase text-slate-300">
              {supplier.platform}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                supplier.status === "active"
                  ? "bg-emerald-950 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {supplier.status}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Internal Base URL:{" "}
            <a
              href={supplier.base_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-400 hover:underline"
            >
              {supplier.base_url} ↗
            </a>
          </p>
          {supplier.notes && (
            <p className="mt-2 text-sm text-slate-300">{supplier.notes}</p>
          )}
        </div>

        <div className="flex gap-2.5">
          {supplier.status === "active" && (
            <form action={queueSupplierSyncFromSuppliers}>
              <input type="hidden" name="supplier_id" value={supplier.id} />
              <button
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Queue Manual Sync
              </button>
            </form>
          )}
          <Link
            href={`/admin/suppliers/${supplier.id}/edit`}
            className="rounded-lg border border-slate-700 px-4 py-2.5 text-sm hover:bg-slate-900"
          >
            Edit Settings
          </Link>
        </div>
      </div>

      {/* Synchronization History */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Synchronization History</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase text-slate-400">
              <tr>
                <th className="p-3.5">Queued At</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5">Attempts</th>
                <th className="p-3.5">Found / Imp / Upd / Err</th>
                <th className="p-3.5">Summary</th>
                <th className="p-3.5">Details</th>
              </tr>
            </thead>
            <tbody>
              {(runs ?? []).map((run) => (
                <tr key={run.id} className="border-t border-slate-800">
                  <td className="p-3.5 text-xs text-slate-300">
                    {new Date(run.created_at).toLocaleString()}
                  </td>
                  <td className="p-3.5">
                    <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs">
                      {run.status}
                    </span>
                  </td>
                  <td className="p-3.5 font-mono text-xs text-slate-400">
                    {run.attempts}/{run.max_attempts}
                  </td>
                  <td className="p-3.5 font-mono text-xs text-slate-300">
                    {run.total_found} / {run.total_imported} /{" "}
                    {run.total_updated} / {run.total_errors}
                  </td>
                  <td className="max-w-xs truncate p-3.5 text-xs text-slate-400">
                    {run.error_summary || "—"}
                  </td>
                  <td className="p-3.5">
                    <Link
                      href={`/admin/syncs/${run.id}`}
                      className="text-xs text-emerald-400 hover:underline"
                    >
                      Inspect →
                    </Link>
                  </td>
                </tr>
              ))}
              {(!runs || runs.length === 0) && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    No sync runs recorded for this supplier yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Imported Supplier Products */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            Recent Supplier Products ({items?.length ?? 0})
          </h2>

          {items && items.some((sp) => !sp.canonical_product_id) && (
            <form action={promoteUnmatchedSupplierProductsAction}>
              <input type="hidden" name="supplier_id" value={supplier.id} />
              <button
                type="submit"
                className="rounded-lg bg-sky-900 px-3.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-800"
              >
                Promote All Unmatched to Draft Products
              </button>
            </form>
          )}
        </div>

        {query.promoted === "1" && (
          <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-3 text-xs text-emerald-300">
            Promoted unmatched supplier items into draft canonical products.
          </p>
        )}

        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase text-slate-400">
              <tr>
                <th className="p-3.5">Source Title</th>
                <th className="p-3.5">Match Status</th>
                <th className="p-3.5">Canonical Product</th>
                <th className="p-3.5">Last Seen</th>
                <th className="p-3.5">Source Link</th>
              </tr>
            </thead>
            <tbody>
              {(items ?? []).map((sp) => {
                const canonical = Array.isArray(sp.products)
                  ? sp.products[0]
                  : sp.products;
                return (
                  <tr key={sp.id} className="border-t border-slate-800">
                    <td className="p-3.5 font-medium">{sp.source_title}</td>
                    <td className="p-3.5 text-xs text-slate-300">
                      {sp.match_status}
                    </td>
                    <td className="p-3.5 text-xs">
                      {canonical && sp.canonical_product_id ? (
                        <Link
                          href={`/admin/products/${sp.canonical_product_id}/edit`}
                          className="text-emerald-400 hover:underline"
                        >
                          {canonical.title}
                        </Link>
                      ) : (
                        <form
                          action={promoteUnmatchedSupplierProductsAction}
                          className="inline"
                        >
                          <input
                            type="hidden"
                            name="supplier_id"
                            value={supplier.id}
                          />
                          <input
                            type="hidden"
                            name="supplier_product_id"
                            value={sp.id}
                          />
                          <button
                            type="submit"
                            className="rounded bg-slate-800 px-2.5 py-1 text-xs text-emerald-300 hover:bg-slate-700"
                          >
                            + Create Draft Product
                          </button>
                        </form>
                      )}
                    </td>
                    <td className="p-3.5 text-xs text-slate-400">
                      {new Date(sp.last_seen_at).toLocaleString()}
                    </td>
                    <td className="p-3.5 text-xs">
                      <a
                        href={sp.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-emerald-400 hover:underline"
                      >
                        Source ↗
                      </a>
                    </td>
                  </tr>
                );
              })}
              {(!items || items.length === 0) && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-500">
                    No imported items for this supplier yet.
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
