import Link from "next/link";
import { requireAdmin } from "../utils/supabase/admin";

export default async function AdminDashboard() {
  const { supabase } = await requireAdmin();

  const [
    totalProductsRes,
    publishedProductsRes,
    draftProductsRes,
    totalSuppliersRes,
    activeSuppliersRes,
    runningSyncsRes,
    failedSyncsRes,
    pendingRequestsRes,
    pendingReviewsRes,
    recentRequestsRes,
    recentSyncsRes,
    allRequestProductsRes,
    zeroSearchRes,
  ] = await Promise.all([
    supabase.from("products").select("*", { count: "exact", head: true }),
    supabase
      .from("products")
      .select("*", { count: "exact", head: true })
      .eq("status", "published"),
    supabase
      .from("products")
      .select("*", { count: "exact", head: true })
      .eq("status", "draft"),
    supabase.from("suppliers").select("*", { count: "exact", head: true }),
    supabase
      .from("suppliers")
      .select("*", { count: "exact", head: true })
      .eq("status", "active"),
    supabase
      .from("sync_runs")
      .select("*", { count: "exact", head: true })
      .in("status", ["queued", "running"]),
    supabase
      .from("sync_runs")
      .select("*", { count: "exact", head: true })
      .eq("status", "failed"),
    supabase
      .from("product_requests")
      .select("*", { count: "exact", head: true })
      .eq("status", "pending"),
    supabase
      .from("supplier_product_matches")
      .select("*", { count: "exact", head: true })
      .eq("status", "pending"),
    supabase
      .from("product_requests")
      .select(
        "id, requester_name, contact_method, status, created_at, products(title)"
      )
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("sync_runs")
      .select(
        "id, status, total_imported, total_updated, total_errors, created_at, suppliers(name, platform)"
      )
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("product_requests")
      .select("product_id, products(id, title, slug)")
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("search_queries")
      .select("normalized_query, query_text")
      .eq("result_count", 0)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  // Aggregate Most Requested Products
  const reqCountMap = new Map<
    string,
    { id: string; title: string; slug: string; count: number }
  >();
  for (const row of allRequestProductsRes.data ?? []) {
    const p = Array.isArray(row.products) ? row.products[0] : row.products;
    if (!p?.id) continue;
    const prev = reqCountMap.get(p.id);
    if (prev) {
      prev.count++;
    } else {
      reqCountMap.set(p.id, {
        id: p.id,
        title: p.title,
        slug: p.slug,
        count: 1,
      });
    }
  }
  const topRequestedProducts = Array.from(reqCountMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  // Aggregate Top Zero-Result Search Terms
  const zeroSearchMap = new Map<string, { label: string; count: number }>();
  for (const row of zeroSearchRes.data ?? []) {
    const key = row.normalized_query;
    const prev = zeroSearchMap.get(key);
    if (prev) {
      prev.count++;
    } else {
      zeroSearchMap.set(key, { label: row.query_text, count: 1 });
    }
  }
  const topZeroSearches = Array.from(zeroSearchMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const stats = [
    {
      label: "Total products",
      value: totalProductsRes.count ?? 0,
      href: "/admin/products",
      accent: "text-white",
    },
    {
      label: "Published products",
      value: publishedProductsRes.count ?? 0,
      href: "/admin/products",
      accent: "text-emerald-400",
    },
    {
      label: "Draft products",
      value: draftProductsRes.count ?? 0,
      href: "/admin/products",
      accent: "text-amber-300",
    },
    {
      label: "Total suppliers",
      value: totalSuppliersRes.count ?? 0,
      href: "/admin/suppliers",
      accent: "text-white",
    },
    {
      label: "Active suppliers",
      value: activeSuppliersRes.count ?? 0,
      href: "/admin/suppliers",
      accent: "text-emerald-400",
    },
    {
      label: "Queued / Running syncs",
      value: runningSyncsRes.count ?? 0,
      href: "/admin/syncs",
      accent: "text-sky-400",
    },
    {
      label: "Failed sync jobs",
      value: failedSyncsRes.count ?? 0,
      href: "/admin/syncs?status=failed",
      accent: (failedSyncsRes.count ?? 0) > 0 ? "text-red-400" : "text-slate-300",
    },
    {
      label: "Pending link requests",
      value: pendingRequestsRes.count ?? 0,
      href: "/admin/requests?status=pending",
      accent:
        (pendingRequestsRes.count ?? 0) > 0
          ? "text-emerald-400"
          : "text-slate-300",
    },
    {
      label: "Match reviews pending",
      value: pendingReviewsRes.count ?? 0,
      href: "/admin/reviews",
      accent:
        (pendingReviewsRes.count ?? 0) > 0
          ? "text-amber-300"
          : "text-slate-300",
    },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-emerald-400">
            Control Center
          </p>
          <h1 className="mt-1 text-3xl font-bold">Operations Dashboard</h1>
          <p className="mt-1 text-sm text-slate-400">
            Monitor canonical catalog health, supplier synchronizations, and
            visitor link requests.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/admin/suppliers/new"
            className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            + Add Supplier
          </Link>
          <Link
            href="/admin/products/new"
            className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            + Add Product
          </Link>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stats.map((stat) => (
          <Link
            key={stat.label}
            href={stat.href}
            className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 transition hover:border-slate-700 hover:bg-slate-900"
          >
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              {stat.label}
            </p>
            <p className={`mt-2.5 text-3xl font-bold ${stat.accent}`}>
              {stat.value}
            </p>
          </Link>
        ))}
      </div>

      {/* Recent Activity Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Recent Guest Link Requests */}
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Recent Link Requests</h2>
            <Link
              href="/admin/requests"
              className="text-xs font-medium text-emerald-400 hover:underline"
            >
              View all →
            </Link>
          </div>

          <div className="mt-4 divide-y divide-slate-800 text-sm">
            {(recentRequestsRes.data ?? []).map((req) => {
              const prod = Array.isArray(req.products)
                ? req.products[0]
                : req.products;
              return (
                <div
                  key={req.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/admin/requests/${req.id}`}
                      className="block truncate font-medium text-white hover:text-emerald-400"
                    >
                      {prod?.title ?? "Catalog Product"}
                    </Link>
                    <p className="text-xs text-slate-400">
                      {req.requester_name} · {req.contact_method.toUpperCase()} ·{" "}
                      {new Date(req.created_at).toLocaleString()}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      req.status === "pending"
                        ? "bg-amber-950 text-amber-300"
                        : req.status === "completed"
                          ? "bg-emerald-950 text-emerald-300"
                          : req.status === "processing"
                            ? "bg-sky-950 text-sky-300"
                            : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {req.status}
                  </span>
                </div>
              );
            })}

            {(!recentRequestsRes.data || recentRequestsRes.data.length === 0) && (
              <p className="py-6 text-center text-sm text-slate-500">
                No guest link requests submitted yet.
              </p>
            )}
          </div>
        </section>

        {/* Recent Sync Runs */}
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Recent Synchronizations</h2>
            <Link
              href="/admin/syncs"
              className="text-xs font-medium text-emerald-400 hover:underline"
            >
              Manage queue →
            </Link>
          </div>

          <div className="mt-4 divide-y divide-slate-800 text-sm">
            {(recentSyncsRes.data ?? []).map((run) => {
              const sup = Array.isArray(run.suppliers)
                ? run.suppliers[0]
                : run.suppliers;
              return (
                <div
                  key={run.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/admin/syncs/${run.id}`}
                      className="block truncate font-medium text-white hover:text-emerald-400"
                    >
                      {sup?.name ?? "Supplier"} ({sup?.platform ?? "yupoo"})
                    </Link>
                    <p className="text-xs text-slate-400">
                      +{run.total_imported} imported · {run.total_updated} updated ·{" "}
                      {run.total_errors} errors
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      run.status === "succeeded"
                        ? "bg-emerald-950 text-emerald-300"
                        : run.status === "failed"
                          ? "bg-red-950 text-red-300"
                          : run.status === "running"
                            ? "bg-sky-950 text-sky-300"
                            : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {run.status}
                  </span>
                </div>
              );
            })}

            {(!recentSyncsRes.data || recentSyncsRes.data.length === 0) && (
              <p className="py-6 text-center text-sm text-slate-500">
                No synchronization jobs recorded yet.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Request & Search Demand Analytics */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Most Requested Products</h2>
            <Link
              href="/admin/requests"
              className="text-xs font-medium text-emerald-400 hover:underline"
            >
              All requests →
            </Link>
          </div>
          <div className="mt-4 divide-y divide-slate-800 text-sm">
            {topRequestedProducts.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <Link
                  href={`/admin/products/${item.id}/edit`}
                  className="truncate font-medium text-white hover:text-emerald-400"
                >
                  {item.title}
                </Link>
                <span className="shrink-0 rounded-full bg-emerald-950 px-2.5 py-0.5 font-mono text-xs text-emerald-300">
                  {item.count} req
                </span>
              </div>
            ))}
            {topRequestedProducts.length === 0 && (
              <p className="py-6 text-center text-sm text-slate-500">
                Product demand rankings appear once visitors submit link requests.
              </p>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">
              Top Searches With 0 Results
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              Sourcing Opportunities
            </span>
          </div>
          <div className="mt-4 divide-y divide-slate-800 text-sm">
            {topZeroSearches.map((term) => (
              <div
                key={term.label}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <span className="truncate font-medium text-amber-200">
                  &ldquo;{term.label}&rdquo;
                </span>
                <span className="shrink-0 rounded-full bg-amber-950 px-2.5 py-0.5 font-mono text-xs text-amber-300">
                  {term.count}x
                </span>
              </div>
            ))}
            {topZeroSearches.length === 0 && (
              <p className="py-6 text-center text-sm text-slate-500">
                No zero-result catalog searches recorded yet.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
