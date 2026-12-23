import Link from "next/link";
import { requireAdmin } from "../../../utils/supabase/admin";
import { createSupplier } from "../actions";

const errors: Record<string, string> = {
  missing_fields: "Please fill in all required fields.",
  invalid_slug: "Use lowercase letters, numbers and hyphens for the slug.",
  invalid_platform: "Select a valid authorized platform (Yupoo or FindQC).",
  invalid_url:
    "Enter a valid HTTPS URL matching the selected platform (yupoo.com or findqc.com).",
  duplicate_slug: "This supplier slug already exists.",
  database_error: "Could not create supplier. Please try again.",
};

export default async function NewSupplierPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAdmin();

  const params = await searchParams;
  const errorMessage = params.error ? errors[params.error] : null;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <Link
          href="/admin/suppliers"
          className="text-sm text-slate-400 hover:text-white"
        >
          ← Back to suppliers
        </Link>

        <h1 className="mt-4 text-3xl font-bold">Add supplier</h1>
        <p className="mt-2 text-sm text-slate-400">
          Connect an authorized Yupoo or FindQC store to your private supplier
          network.
        </p>
      </div>

      {errorMessage && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          {errorMessage}
        </p>
      )}

      <form
        action={createSupplier}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900 p-6"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="name" className="mb-2 block text-sm font-medium">
              Supplier name *
            </label>
            <input
              id="name"
              name="name"
              required
              maxLength={100}
              placeholder="Example Supplier"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label htmlFor="slug" className="mb-2 block text-sm font-medium">
              Slug *
            </label>
            <input
              id="slug"
              name="slug"
              required
              maxLength={100}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              placeholder="example-supplier"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor="platform"
              className="mb-2 block text-sm font-medium"
            >
              Source Platform *
            </label>
            <select
              id="platform"
              name="platform"
              defaultValue="yupoo"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm outline-none focus:border-emerald-500"
            >
              <option value="yupoo">Yupoo</option>
              <option value="findqc">FindQC</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="base_url"
              className="mb-2 block text-sm font-medium"
            >
              Authorized Base URL (HTTPS) *
            </label>
            <input
              id="base_url"
              name="base_url"
              type="url"
              required
              placeholder="https://example.x.yupoo.com or https://findqc.com/..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="default_brand"
              className="mb-2 block text-sm font-medium"
            >
              Default Brand (Optional)
            </label>
            <input
              id="default_brand"
              name="default_brand"
              maxLength={100}
              placeholder="Applied when source omits brand"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="default_category"
              className="mb-2 block text-sm font-medium"
            >
              Default Category (Optional)
            </label>
            <input
              id="default_category"
              name="default_category"
              maxLength={100}
              placeholder="e.g. Footwear, Outerwear"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm">
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              name="auto_approve_images"
              className="rounded border-slate-600"
            />
            <span>
              Auto-approve imported images (confirming image usage rights for
              this authorized supplier)
            </span>
          </label>
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              name="create_draft_unmatched"
              className="rounded border-slate-600"
            />
            <span>
              Create draft canonical products automatically for unmatched items
            </span>
          </label>
        </div>

        <div>
          <label htmlFor="notes" className="mb-2 block text-sm font-medium">
            Internal Admin Notes
          </label>
          <textarea
            id="notes"
            name="notes"
            rows={2}
            maxLength={1000}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm outline-none focus:border-emerald-500"
          />
        </div>

        <button
          type="submit"
          className="w-full rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
        >
          Create supplier
        </button>
      </form>
    </div>
  );
}
