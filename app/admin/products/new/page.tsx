import Link from "next/link";
import { requireAdmin } from "../../../utils/supabase/admin";
import { createProduct } from "../actions";

export default async function NewProductPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAdmin();
  const params = await searchParams;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <Link
          href="/admin/products"
          className="text-sm text-slate-400 hover:text-white"
        >
          ← Back to products
        </Link>

        <h1 className="mt-4 text-3xl font-bold">Add canonical product</h1>
        <p className="mt-2 text-sm text-slate-400">
          Create a canonical catalog entry. You can attach images and multiple
          supplier offers right after creation.
        </p>
      </div>

      {params.error && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          {params.error === "duplicate"
            ? "This slug is already in use."
            : params.error === "invalid_attributes_json"
              ? "Attributes must be valid JSON (e.g. {\"Material\": \"Cotton\"})."
              : `Validation error: ${params.error}`}
        </p>
      )}

      <form
        action={createProduct}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900 p-6"
      >
        <div>
          <label htmlFor="title" className="mb-2 block text-sm font-medium">
            Product title *
          </label>
          <input
            id="title"
            name="title"
            required
            minLength={2}
            maxLength={200}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
            placeholder="e.g. Classic Heavyweight Cotton Hoodie"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="slug" className="mb-2 block text-sm font-medium">
              Slug *
            </label>
            <input
              id="slug"
              name="slug"
              required
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
              placeholder="classic-heavyweight-hoodie"
            />
          </div>

          <div>
            <label htmlFor="status" className="mb-2 block text-sm font-medium">
              Initial Status
            </label>
            <select
              id="status"
              name="status"
              defaultValue="draft"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
            >
              <option value="draft">Draft</option>
              <option value="published">Published</option>
            </select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="brand" className="mb-2 block text-sm font-medium">
              Brand
            </label>
            <input
              id="brand"
              name="brand"
              maxLength={100}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="category"
              className="mb-2 block text-sm font-medium"
            >
              Category
            </label>
            <input
              id="category"
              name="category"
              maxLength={100}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
              placeholder="e.g. Outerwear"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="description"
            className="mb-2 block text-sm font-medium"
          >
            Description
          </label>
          <textarea
            id="description"
            name="description"
            rows={4}
            maxLength={5000}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="attributes"
            className="mb-2 block text-sm font-medium"
          >
            Structured Attributes (JSON)
          </label>
          <textarea
            id="attributes"
            name="attributes"
            rows={3}
            placeholder='{"Material": "100% Cotton", "Weight": "480gsm", "model_code": "CH-01"}'
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs"
          />
        </div>

        <div className="flex gap-3">
          <button
            type="submit"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Create product
          </button>

          <Link
            href="/admin/products"
            className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
