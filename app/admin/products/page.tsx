import Link from "next/link";
import { requireAdmin } from "../../utils/supabase/admin";
import {
  autoCategorizeAllProductsAction,
  cleanExistingCatalogWithAiAction,
  updateProductStatusQuick,
  visionOptimizeExistingCatalogAction,
} from "./actions";

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{
    created?: string;
    updated?: string;
    ai_cleaned?: string;
    vision_done?: string;
    categorized?: string;
    categories?: string;
    renamed?: string;
    covers?: string;
    removed?: string;
    provider?: string;
    status?: string;
    error?: string;
  }>;
}) {
  const { supabase } = await requireAdmin();
  const params = await searchParams;
  const statusFilter =
    params.status === "draft" ||
    params.status === "published" ||
    params.status === "archived"
      ? params.status
      : "all";

  let query = supabase
    .from("products")
    .select("id, title, slug, brand, category, status, created_at")
    .order("created_at", { ascending: false });

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }

  const { data: products, error } = await query;

  if (error) {
    return <p className="text-red-400">Could not load products: {error.message}</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Products</h1>
          <p className="mt-1 text-sm text-slate-400">
            Manage canonical products, public status, approved images, and
            linked supplier offers.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <form action={autoCategorizeAllProductsAction}>
            <button
              type="submit"
              className="rounded-lg border border-violet-700 bg-violet-950/70 px-4 py-2.5 text-sm font-medium text-violet-300 hover:bg-violet-900/70"
            >
              Auto-Categorize All
            </button>
          </form>
          <form action={visionOptimizeExistingCatalogAction}>
            <button
              type="submit"
              className="rounded-lg border border-sky-700 bg-sky-950/70 px-4 py-2.5 text-sm font-medium text-sky-300 hover:bg-sky-900/70"
            >
              AI Vision Optimize (Rename + Tag + Best Photo)
            </button>
          </form>
          <form action={cleanExistingCatalogWithAiAction}>
            <button
              type="submit"
              className="rounded-lg border border-emerald-700 bg-emerald-950/70 px-4 py-2.5 text-sm font-medium text-emerald-300 hover:bg-emerald-900/70"
            >
              AI Clean Catalog
            </button>
          </form>
          <Link
            href="/admin/import"
            className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            Import JSON (R2)
          </Link>
          <Link
            href="/admin/products/new"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            + Add product
          </Link>
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap gap-2 text-xs">
        {(["all", "published", "draft", "archived"] as const).map((tab) => (
          <Link
            key={tab}
            href={tab === "all" ? "/admin/products" : `/admin/products?status=${tab}`}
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

      {params.created === "1" && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Product created successfully.
        </p>
      )}

      {params.categorized === "1" && (
        <p className="rounded-lg border border-violet-800 bg-violet-950 p-4 text-sm text-violet-200">
          Auto-Categorization complete: organized{" "}
          <strong>{params.updated || "0"}</strong> product(s) across{" "}
          <strong>{params.categories || "0"}</strong> clean categories.
        </p>
      )}

      {params.vision_done === "1" && (
        <p className="rounded-lg border border-sky-800 bg-sky-950 p-4 text-sm text-sky-200">
          AI Vision Optimization complete: renamed &amp; tagged{" "}
          <strong>{params.renamed || "0"}</strong> product(s), reordered best
          cover photo on <strong>{params.covers || "0"}</strong> product(s), and
          archived <strong>{params.removed || "0"}</strong> non-product album(s).
        </p>
      )}

      {params.ai_cleaned === "1" && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          AI Catalog Cleanup complete ({params.provider || "rules-only"}):
          archived <strong>{params.removed || "0"}</strong> Discord/non-product
          album(s) and cleaned <strong>{params.updated || "0"}</strong> product
          listing(s).
        </p>
      )}

      {params.updated === "1" && !params.ai_cleaned && !params.categorized && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Product status updated.
        </p>
      )}

      {params.error && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          Action failed: {params.error}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase tracking-wider text-slate-400">
            <tr>
              <th className="p-4">Title</th>
              <th className="p-4">Brand</th>
              <th className="p-4">Category</th>
              <th className="p-4">Status</th>
              <th className="p-4">Created</th>
              <th className="p-4">Actions</th>
            </tr>
          </thead>

          <tbody>
            {products?.map((product) => (
              <tr key={product.id} className="border-t border-slate-800">
                <td className="p-4 font-medium">
                  <Link
                    href={`/admin/products/${product.id}/edit`}
                    className="text-white hover:text-emerald-400"
                  >
                    {product.title}
                  </Link>
                  <p className="font-mono text-xs text-slate-500">
                    /{product.slug}
                  </p>
                </td>
                <td className="p-4 text-slate-300">{product.brand || "—"}</td>
                <td className="p-4 text-slate-300">
                  {product.category || "—"}
                </td>
                <td className="p-4">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      product.status === "published"
                        ? "bg-emerald-950 text-emerald-300"
                        : product.status === "draft"
                          ? "bg-amber-950 text-amber-300"
                          : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {product.status}
                  </span>
                </td>
                <td className="p-4 text-xs text-slate-400">
                  {new Date(product.created_at).toLocaleDateString()}
                </td>
                <td className="p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/products/${product.id}/edit`}
                      className="rounded-md bg-slate-700 px-3 py-1.5 text-xs text-white hover:bg-slate-600"
                    >
                      Manage
                    </Link>

                    <form action={updateProductStatusQuick} className="flex gap-1.5">
                      <input type="hidden" name="id" value={product.id} />
                      {product.status !== "published" && (
                        <button
                          type="submit"
                          name="status"
                          value="published"
                          className="rounded-md bg-emerald-900 px-2.5 py-1.5 text-xs text-emerald-200 hover:bg-emerald-800"
                        >
                          Publish
                        </button>
                      )}
                      {product.status !== "archived" && (
                        <button
                          type="submit"
                          name="status"
                          value="archived"
                          className="rounded-md bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                        >
                          Archive
                        </button>
                      )}
                    </form>

                    {product.status === "published" && (
                      <Link
                        href={`/products/${encodeURIComponent(product.slug)}`}
                        target="_blank"
                        className="text-xs text-emerald-400 hover:underline"
                      >
                        Public ↗
                      </Link>
                    )}
                  </div>
                </td>
              </tr>
            ))}

            {(!products || products.length === 0) && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-400">
                  No products found in this view.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
