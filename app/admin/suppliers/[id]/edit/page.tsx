import Link from "next/link";
import { notFound } from "next/navigation";
import { isValidUuid } from "@/app/lib/validation";
import { requireAdmin } from "../../../../utils/supabase/admin";
import { updateSupplier } from "../../actions";

const EDIT_ERRORS: Record<string, string> = {
  missing_fields: "Please fill in all required fields.",
  invalid_slug: "Use lowercase letters, numbers and hyphens for the slug.",
  invalid_platform: "Unsupported source platform.",
  invalid_url:
    "Enter a valid HTTPS URL matching the selected platform (yupoo.com or findqc.com).",
  duplicate_slug: "Another supplier already uses this slug.",
  update_failed: "Could not save supplier changes.",
};

export default async function EditSupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { supabase } = await requireAdmin();
  const { id } = await params;
  const query = await searchParams;

  if (!isValidUuid(id)) {
    notFound();
  }

  const { data: supplier, error } = await supabase
    .from("suppliers")
    .select("id, name, slug, platform, base_url, notes, sync_config")
    .eq("id", id)
    .single();

  if (error || !supplier) {
    notFound();
  }

  const cfg = (supplier.sync_config ?? {}) as {
    defaultBrand?: string;
    defaultCategory?: string;
    autoApproveImages?: boolean;
    createDraftForUnmatched?: boolean;
  };
  const errorMessage = query.error
    ? EDIT_ERRORS[query.error] ?? "Could not update supplier."
    : null;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <Link
          href="/admin/suppliers"
          className="text-sm text-slate-400 hover:text-white"
        >
          ← Back to suppliers
        </Link>

        <h1 className="mt-4 text-3xl font-bold">Edit supplier</h1>
        <p className="mt-2 text-sm text-slate-400">
          Update authorized source settings and import defaults.
        </p>
      </div>

      {errorMessage && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          {errorMessage}
        </p>
      )}

      <form
        action={updateSupplier}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900 p-6"
      >
        <input type="hidden" name="id" value={supplier.id} />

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
              defaultValue={supplier.name}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm"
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
              defaultValue={supplier.slug}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor="platform"
              className="mb-2 block text-sm font-medium"
            >
              Platform *
            </label>
            <select
              id="platform"
              name="platform"
              defaultValue={supplier.platform}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm"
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
              Authorized Base URL *
            </label>
            <input
              id="base_url"
              name="base_url"
              type="url"
              required
              defaultValue={supplier.base_url}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="default_brand"
              className="mb-2 block text-sm font-medium"
            >
              Default Brand
            </label>
            <input
              id="default_brand"
              name="default_brand"
              maxLength={100}
              defaultValue={cfg.defaultBrand ?? ""}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="default_category"
              className="mb-2 block text-sm font-medium"
            >
              Default Category
            </label>
            <input
              id="default_category"
              name="default_category"
              maxLength={100}
              defaultValue={cfg.defaultCategory ?? ""}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm"
            />
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm">
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              name="auto_approve_images"
              defaultChecked={cfg.autoApproveImages === true}
              className="rounded border-slate-600"
            />
            <span>Auto-approve imported images for public display</span>
          </label>
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              name="create_draft_unmatched"
              defaultChecked={cfg.createDraftForUnmatched === true}
              className="rounded border-slate-600"
            />
            <span>Create draft canonical products for unmatched items</span>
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
            defaultValue={supplier.notes ?? ""}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm"
          />
        </div>

        <div className="flex gap-3">
          <button
            type="submit"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Save changes
          </button>
          <Link
            href={`/admin/suppliers/${supplier.id}`}
            className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
