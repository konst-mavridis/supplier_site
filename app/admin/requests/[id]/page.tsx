import Link from "next/link";
import { notFound } from "next/navigation";
import { isValidUuid } from "@/app/lib/validation";
import { requireAdmin } from "../../../utils/supabase/admin";
import { updateProductRequestAction } from "../actions";

export default async function AdminRequestDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { supabase } = await requireAdmin();
  const { id } = await params;
  const query = await searchParams;

  if (!isValidUuid(id)) {
    notFound();
  }

  const { data: requestRow } = await supabase
    .from("product_requests")
    .select(
      "id, product_id, requester_name, contact_method, contact_value, note, status, admin_notes, reviewed_at, created_at, products(id, title, slug, brand, category)"
    )
    .eq("id", id)
    .single();

  if (!requestRow) {
    notFound();
  }

  const prod = Array.isArray(requestRow.products)
    ? requestRow.products[0]
    : requestRow.products;

  // Load internal confidential supplier sources linked to this canonical product
  const { data: supplierSources } = await supabase
    .from("supplier_products")
    .select(
      "id, source_title, source_url, match_status, raw_data, suppliers(name, platform, status), supplier_offers(price, currency, availability)"
    )
    .eq("canonical_product_id", requestRow.product_id);

  return (
    <div className="max-w-4xl space-y-8">
      <div>
        <Link
          href="/admin/requests"
          className="text-sm text-slate-400 hover:text-white"
        >
          ← Back to requests
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">
            Request #{requestRow.id.slice(0, 8)}
          </h1>
          <span className="rounded-full bg-slate-800 px-3 py-0.5 text-xs font-medium capitalize text-emerald-300">
            {requestRow.status}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Submitted {new Date(requestRow.created_at).toLocaleString()}
          {requestRow.reviewed_at
            ? ` · Last updated ${new Date(
                requestRow.reviewed_at
              ).toLocaleString()}`
            : ""}
        </p>
      </div>

      {query.saved === "1" && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Request status updated.
        </p>
      )}

      {query.error && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          Could not update request.
        </p>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {/* Visitor Contact Card */}
        <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-6 text-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Visitor Contact Details
          </h2>
          <div>
            <p className="text-xs text-slate-400">Name</p>
            <p className="font-semibold text-white">
              {requestRow.requester_name}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">
              Channel ({requestRow.contact_method.toUpperCase()})
            </p>
            <p className="font-mono text-emerald-300">
              {requestRow.contact_value}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Visitor Note</p>
            <p className="whitespace-pre-line text-slate-200">
              {requestRow.note || "No note provided."}
            </p>
          </div>
        </section>

        {/* Requested Product + Internal Supplier Sources */}
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6 text-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Requested Product &amp; Internal Supplier Links
          </h2>
          {prod && (
            <div>
              <Link
                href={`/admin/products/${prod.id}/edit`}
                className="font-semibold text-white hover:text-emerald-400"
              >
                {prod.title}
              </Link>
              <p className="text-xs text-slate-400">
                {prod.brand || "No brand"} · {prod.category || "Uncategorized"}
              </p>
            </div>
          )}

          <div className="space-y-2 border-t border-slate-800 pt-3">
            <p className="text-xs font-medium text-slate-400">
              Confidential Supplier Sources ({supplierSources?.length ?? 0})
            </p>
            {(supplierSources ?? []).map((sp) => {
              const sup = Array.isArray(sp.suppliers)
                ? sp.suppliers[0]
                : sp.suppliers;
              const off = Array.isArray(sp.supplier_offers)
                ? sp.supplier_offers[0]
                : sp.supplier_offers;
              const rawData = (sp.raw_data ?? {}) as {
                purchase_links?: string[];
              };
              const purchaseLinks = Array.isArray(rawData.purchase_links)
                ? rawData.purchase_links
                : [];
              return (
                <div
                  key={sp.id}
                  className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
                >
                  <p className="font-medium text-white">
                    {sup?.name} ({sup?.platform}) —{" "}
                    {off?.price !== null && off?.price !== undefined
                      ? `${off.currency} ${off.price}`
                      : "No price"}{" "}
                    · {off?.availability ?? "unknown"}
                  </p>
                  <div>
                    <span className="text-slate-500">Album: </span>
                    <a
                      href={sp.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="break-all text-slate-300 hover:text-emerald-400 hover:underline"
                    >
                      {sp.source_url} ↗
                    </a>
                  </div>
                  {purchaseLinks.length > 0 && (
                    <div className="space-y-1 border-t border-slate-800/80 pt-1.5">
                      <p className="font-semibold text-emerald-400">
                        Direct Purchase Links (Admin Only):
                      </p>
                      {purchaseLinks.map((pLink) => (
                        <a
                          key={pLink}
                          href={pLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block break-all text-emerald-300 hover:underline"
                        >
                          {pLink} ↗
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {(!supplierSources || supplierSources.length === 0) && (
              <p className="text-xs text-slate-500">
                No supplier sources linked to this canonical product yet.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Status Management Form */}
      <form
        action={updateProductRequestAction}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6"
      >
        <h2 className="text-base font-semibold">Fulfillment &amp; Status</h2>
        <input type="hidden" name="request_id" value={requestRow.id} />

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="req-status"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Status
            </label>
            <select
              id="req-status"
              name="status"
              defaultValue={requestRow.status}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            >
              <option value="pending">Pending</option>
              <option value="processing">Processing</option>
              <option value="completed">Completed</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>

        <div>
          <label
            htmlFor="admin-notes"
            className="mb-1.5 block text-xs font-medium text-slate-300"
          >
            Internal Fulfillment Notes
          </label>
          <textarea
            id="admin-notes"
            name="admin_notes"
            rows={3}
            maxLength={2000}
            defaultValue={requestRow.admin_notes ?? ""}
            placeholder="Record which supplier link was shared or follow-up details..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
          />
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Save Status &amp; Notes
          </button>

          {requestRow.status !== "completed" && (
            <button
              type="submit"
              name="status"
              value="completed"
              className="rounded-lg bg-emerald-900 px-5 py-2.5 text-sm font-medium text-emerald-200 hover:bg-emerald-800"
            >
              ✓ Mark as Completed
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
