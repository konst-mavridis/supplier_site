import Link from "next/link";
import type { RequestStatus } from "@/app/lib/types";
import { ALLOWED_REQUEST_STATUSES } from "@/app/lib/validation";
import { requireAdmin } from "../../utils/supabase/admin";

export default async function AdminRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; error?: string }>;
}) {
  const { supabase } = await requireAdmin();
  const params = await searchParams;

  const statusFilter: "all" | RequestStatus = ALLOWED_REQUEST_STATUSES.includes(
    params.status as RequestStatus
  )
    ? (params.status as RequestStatus)
    : "all";

  let query = supabase
    .from("product_requests")
    .select(
      "id, requester_name, contact_method, contact_value, note, status, created_at, products(id, title, slug)"
    )
    .order("created_at", { ascending: false })
    .limit(100);

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }

  const { data: requests, error } = await query;

  if (error) {
    return (
      <p className="text-red-400">Could not load requests: {error.message}</p>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Guest Product Link Requests</h1>
        <p className="mt-1 text-sm text-slate-400">
          Review visitor inquiries, access internal supplier URLs, and fulfill
          requests manually.
        </p>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2 text-xs">
        {(["all", "pending", "processing", "completed", "rejected"] as const).map(
          (tab) => (
            <Link
              key={tab}
              href={
                tab === "all"
                  ? "/admin/requests"
                  : `/admin/requests?status=${tab}`
              }
              className={`rounded-lg px-3.5 py-2 font-medium capitalize ${
                statusFilter === tab
                  ? "bg-emerald-500 text-slate-950"
                  : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {tab}
            </Link>
          )
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase tracking-wider text-slate-400">
            <tr>
              <th className="p-4">Requested Product</th>
              <th className="p-4">Visitor</th>
              <th className="p-4">Contact</th>
              <th className="p-4">Status</th>
              <th className="p-4">Submitted</th>
              <th className="p-4">Action</th>
            </tr>
          </thead>

          <tbody>
            {(requests ?? []).map((req) => {
              const prod = Array.isArray(req.products)
                ? req.products[0]
                : req.products;

              return (
                <tr key={req.id} className="border-t border-slate-800">
                  <td className="p-4 font-medium">
                    <Link
                      href={`/admin/requests/${req.id}`}
                      className="text-white hover:text-emerald-400"
                    >
                      {prod?.title ?? "Catalog Product"}
                    </Link>
                    {req.note && (
                      <p className="mt-0.5 max-w-xs truncate text-xs text-slate-400">
                        “{req.note}”
                      </p>
                    )}
                  </td>
                  <td className="p-4 text-slate-200">{req.requester_name}</td>
                  <td className="p-4 text-xs">
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono uppercase text-slate-300">
                      {req.contact_method}
                    </span>{" "}
                    <span className="text-slate-200">{req.contact_value}</span>
                  </td>
                  <td className="p-4">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        req.status === "pending"
                          ? "bg-amber-950 text-amber-300"
                          : req.status === "processing"
                            ? "bg-sky-950 text-sky-300"
                            : req.status === "completed"
                              ? "bg-emerald-950 text-emerald-300"
                              : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {req.status}
                    </span>
                  </td>
                  <td className="p-4 text-xs text-slate-400">
                    {new Date(req.created_at).toLocaleString()}
                  </td>
                  <td className="p-4">
                    <Link
                      href={`/admin/requests/${req.id}`}
                      className="rounded-md bg-slate-800 px-3 py-1.5 text-xs text-emerald-300 hover:bg-slate-700"
                    >
                      Open Details →
                    </Link>
                  </td>
                </tr>
              );
            })}

            {(!requests || requests.length === 0) && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-400">
                  No product link requests found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
