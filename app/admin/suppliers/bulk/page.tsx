import Link from "next/link";
import { requireAdmin } from "../../../utils/supabase/admin";
import { bulkCreateSuppliers } from "../actions";

export default async function BulkAddSuppliersPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAdmin();
  const params = await searchParams;

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-emerald-400">
            Bulk Onboarding
          </p>
          <h1 className="mt-1 text-3xl font-bold">Bulk Add Suppliers</h1>
          <p className="mt-1 text-sm text-slate-400">
            Paste multiple authorized Yupoo or FindQC store links (one per line)
            to add them all at once. Names and slugs are auto-generated from the
            subdomain unless you prefix with <code>Name | URL</code>.
          </p>
        </div>

        <Link
          href="/admin/suppliers"
          className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
        >
          ← Back
        </Link>
      </div>

      {params.error === "empty" && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          Please paste at least one valid Yupoo or FindQC URL.
        </p>
      )}

      <form
        action={bulkCreateSuppliers}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900 p-6"
      >
        <div>
          <label
            htmlFor="supplier_links"
            className="mb-1.5 block text-xs font-medium text-slate-300"
          >
            Supplier URLs (one per line, up to 100) *
          </label>
          <textarea
            id="supplier_links"
            name="supplier_links"
            rows={8}
            required
            placeholder={
              "https://firerep.x.yupoo.com\nhttps://seller2.x.yupoo.com/albums\nCustom Name | https://seller3.x.yupoo.com"
            }
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3.5 font-mono text-xs text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
          />
          <p className="mt-1.5 text-[11px] text-slate-500">
            Invalid URLs or already-existing slugs are automatically skipped.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="default_brand"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Default Brand (Optional)
            </label>
            <input
              id="default_brand"
              name="default_brand"
              maxLength={100}
              placeholder="Applied to synced items"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="default_category"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Default Category (Optional)
            </label>
            <input
              id="default_category"
              name="default_category"
              maxLength={100}
              placeholder="e.g. Outerwear, Footwear"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>
        </div>

        <label className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs text-slate-300">
          <input
            type="checkbox"
            name="queue_sync"
            defaultChecked
            value="on"
            className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-900 accent-emerald-500"
          />
          <span>
            <strong className="text-white">
              Queue initial sync jobs immediately
            </strong>
            <span className="mt-0.5 block text-slate-400">
              Automatically enqueues a sync run for each newly created supplier
              and wakes your Railway Python worker.
            </span>
          </span>
        </label>

        <button
          type="submit"
          className="w-full rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
        >
          Add All Suppliers
        </button>
      </form>
    </div>
  );
}
