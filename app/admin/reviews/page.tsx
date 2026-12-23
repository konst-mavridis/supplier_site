import Link from "next/link";
import { requireAdmin } from "../../utils/supabase/admin";
import { reviewMatchCandidateAction } from "./actions";

export default async function MatchReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; updated?: string; error?: string }>;
}) {
  const { supabase } = await requireAdmin();
  const params = await searchParams;
  const filterStatus =
    params.status === "accepted" ||
    params.status === "rejected" ||
    params.status === "all"
      ? params.status
      : "pending";

  let query = supabase
    .from("supplier_product_matches")
    .select(
      "id, confidence_score, status, reason, created_at, supplier_products(id, source_title, source_brand, source_category, source_url, suppliers(name, platform)), products(id, title, slug, brand, category, status)"
    )
    .order("confidence_score", { ascending: false })
    .limit(50);

  if (filterStatus !== "all") {
    query = query.eq("status", filterStatus);
  }

  const { data: matches, error } = await query;

  if (error) {
    return <p className="text-red-400">Could not load matches: {error.message}</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Canonical Matching Review</h1>
        <p className="mt-1 text-sm text-slate-400">
          Uncertain supplier-to-product matches enter this queue instead of
          merging automatically on similar titles alone.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {(["pending", "accepted", "rejected", "all"] as const).map((tab) => (
          <Link
            key={tab}
            href={
              tab === "pending"
                ? "/admin/reviews"
                : `/admin/reviews?status=${tab}`
            }
            className={`rounded-lg px-3.5 py-2 font-medium capitalize ${
              filterStatus === tab
                ? "bg-emerald-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            {tab}
          </Link>
        ))}
      </div>

      {params.updated === "1" && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Match decision recorded.
        </p>
      )}

      {params.error && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          Review action failed: {params.error}
        </p>
      )}

      <div className="space-y-4">
        {(matches ?? []).map((m) => {
          const sp = Array.isArray(m.supplier_products)
            ? m.supplier_products[0]
            : m.supplier_products;
          const sup = sp
            ? Array.isArray(sp.suppliers)
              ? sp.suppliers[0]
              : sp.suppliers
            : null;
          const prod = Array.isArray(m.products) ? m.products[0] : m.products;

          return (
            <div
              key={m.id}
              className="rounded-xl border border-slate-800 bg-slate-900 p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-amber-950 px-2.5 py-0.5 font-mono font-semibold text-amber-300">
                    Confidence: {(Number(m.confidence_score) * 100).toFixed(0)}%
                  </span>
                  <span className="text-slate-400">{m.reason}</span>
                </div>
                <span className="rounded-full bg-slate-800 px-2.5 py-0.5 capitalize text-slate-300">
                  {m.status}
                </span>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm">
                  <p className="text-xs font-semibold uppercase text-slate-400">
                    Imported Supplier Item ({sup?.name ?? "Supplier"} ·{" "}
                    {sup?.platform})
                  </p>
                  <p className="mt-1 font-semibold text-white">
                    {sp?.source_title ?? "Unknown item"}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Brand: {sp?.source_brand || "—"} · Category:{" "}
                    {sp?.source_category || "—"}
                  </p>
                  {sp?.source_url && (
                    <a
                      href={sp.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-block text-xs text-emerald-400 hover:underline"
                    >
                      Inspect Supplier Source ↗
                    </a>
                  )}
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm">
                  <p className="text-xs font-semibold uppercase text-slate-400">
                    Candidate Canonical Product
                  </p>
                  {prod ? (
                    <>
                      <Link
                        href={`/admin/products/${prod.id}/edit`}
                        className="mt-1 block font-semibold text-white hover:text-emerald-400"
                      >
                        {prod.title}
                      </Link>
                      <p className="mt-1 text-xs text-slate-400">
                        Brand: {prod.brand || "—"} · Category:{" "}
                        {prod.category || "—"} · Status: {prod.status}
                      </p>
                      <p className="mt-1 font-mono text-xs text-slate-500">
                        /{prod.slug}
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-slate-500">Product removed</p>
                  )}
                </div>
              </div>

              {m.status === "pending" && (
                <form
                  action={reviewMatchCandidateAction}
                  className="mt-4 flex flex-wrap gap-2.5"
                >
                  <input type="hidden" name="match_id" value={m.id} />
                  <button
                    type="submit"
                    name="decision"
                    value="accept"
                    className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    Approve &amp; Merge Offer
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="create_new"
                    className="rounded-lg bg-sky-900 px-4 py-2 text-xs font-medium text-sky-200 hover:bg-sky-800"
                  >
                    Create Separate Draft Product
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="reject"
                    className="rounded-lg bg-red-950 px-4 py-2 text-xs font-medium text-red-300 hover:bg-red-900"
                  >
                    Reject Match
                  </button>
                </form>
              )}
            </div>
          );
        })}

        {(!matches || matches.length === 0) && (
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-10 text-center text-sm text-slate-400">
            No {filterStatus === "all" ? "" : filterStatus} match candidates in
            queue.
          </div>
        )}
      </div>
    </div>
  );
}
