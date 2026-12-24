import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buildPublicImageUrl } from "@/app/lib/catalog";
import { isValidUuid } from "@/app/lib/validation";
import { requireAdmin } from "../../../../utils/supabase/admin";
import {
  deleteProductImageAction,
  linkSupplierOfferAction,
  unlinkSupplierProductAction,
  updateExistingOfferAction,
  updateProduct,
  updateProductImageMetaAction,
  uploadProductImageAction,
  visionOptimizeSingleProductAction,
} from "../../actions";

export default async function EditProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    error?: string;
    created?: string;
    saved?: string;
    image_added?: string;
    image_deleted?: string;
    offer_saved?: string;
  }>;
}) {
  const { supabase } = await requireAdmin();
  const { id } = await params;
  const query = await searchParams;

  if (!isValidUuid(id)) {
    notFound();
  }

  const [
    { data: product, error },
    { data: images },
    { data: linkedSupplierProducts },
    { data: allSuppliers },
  ] = await Promise.all([
    supabase
      .from("products")
      .select(
        "id, title, slug, brand, category, description, attributes, status, created_at"
      )
      .eq("id", id)
      .single(),
    supabase
      .from("product_images")
      .select(
        "id, storage_bucket, storage_path, alt_text, sort_order, license_status, mime_type, byte_size"
      )
      .eq("product_id", id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("supplier_products")
      .select(
        "id, source_title, source_url, match_status, raw_data, last_seen_at, suppliers(id, name, platform, status), supplier_offers(id, price, currency, availability, is_visible)"
      )
      .eq("canonical_product_id", id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("suppliers")
      .select("id, name, platform, status")
      .order("name", { ascending: true }),
  ]);

  if (error || !product) {
    notFound();
  }

  const attributesJson =
    product.attributes && Object.keys(product.attributes).length > 0
      ? JSON.stringify(product.attributes, null, 2)
      : "";

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/admin/products"
            className="text-sm text-slate-400 hover:text-white"
          >
            ← Back to products
          </Link>
          <h1 className="mt-3 text-3xl font-bold">{product.title}</h1>
          <p className="mt-1 font-mono text-xs text-slate-400">
            /{product.slug} · Status:{" "}
            <span className="text-emerald-400">{product.status}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <form action={visionOptimizeSingleProductAction}>
            <input type="hidden" name="product_id" value={product.id} />
            <button
              type="submit"
              className="rounded-lg border border-sky-700 bg-sky-950/70 px-4 py-2 text-xs font-medium text-sky-300 hover:bg-sky-900/70"
            >
              AI Vision Optimize (Rename + Tag + Best Photo)
            </button>
          </form>

          {product.status === "published" && (
            <Link
              href={`/products/${encodeURIComponent(product.slug)}`}
              target="_blank"
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-emerald-400 hover:bg-slate-900"
            >
              View Public Page ↗
            </Link>
          )}
        </div>
      </div>

      {(query.created || query.saved || query.image_added || query.image_deleted || query.offer_saved) && (
        <p className="rounded-lg border border-emerald-800 bg-emerald-950 p-4 text-sm text-emerald-300">
          Changes saved and public catalog cache refreshed.
        </p>
      )}

      {query.error && (
        <p className="rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          {query.error === "duplicate"
            ? "This slug is already in use."
            : `Could not complete action (${query.error}).`}
        </p>
      )}

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left Column: Canonical Metadata */}
        <section className="lg:col-span-6">
          <form
            action={updateProduct}
            className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6"
          >
            <h2 className="text-lg font-semibold">Canonical Metadata</h2>
            <input type="hidden" name="id" value={product.id} />

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Product title *
              </label>
              <input
                name="title"
                required
                maxLength={200}
                defaultValue={product.title}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-sm"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Slug *
                </label>
                <input
                  name="slug"
                  required
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  defaultValue={product.slug}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Status
                </label>
                <select
                  name="status"
                  defaultValue={product.status}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-sm"
                >
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Brand
                </label>
                <input
                  name="brand"
                  maxLength={100}
                  defaultValue={product.brand ?? ""}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Category
                </label>
                <input
                  name="category"
                  maxLength={100}
                  defaultValue={product.category ?? ""}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Description
              </label>
              <textarea
                name="description"
                rows={4}
                maxLength={5000}
                defaultValue={product.description ?? ""}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-sm"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Structured Attributes (JSON)
              </label>
              <textarea
                name="attributes"
                rows={4}
                defaultValue={attributesJson}
                placeholder='{"Material": "Cotton", "model_code": "SKU-100"}'
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs"
              />
            </div>

            <button
              type="submit"
              className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save Product Metadata
            </button>
          </form>
        </section>

        {/* Right Column: Image Management */}
        <section className="space-y-6 lg:col-span-6">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-lg font-semibold">
              Product Images ({images?.length ?? 0})
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Only images marked <strong>approved</strong> appear on the public
              website. Uploaded files are validated by binary signature (JPEG,
              PNG, WebP, AVIF ≤ 5 MB) and stored under anonymized content-hash
              paths.
            </p>

            <form
              action={uploadProductImageAction}
              className="mt-4 space-y-3 rounded-lg border border-slate-800 bg-slate-950 p-4"
            >
              <input type="hidden" name="product_id" value={product.id} />
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Upload Image File *
                </label>
                <input
                  type="file"
                  name="image_file"
                  required
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  className="w-full text-xs text-slate-300 file:mr-3 file:rounded-md file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-slate-700"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  name="alt_text"
                  maxLength={200}
                  placeholder="Alt text"
                  className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs"
                />
                <input
                  name="sort_order"
                  type="number"
                  min={0}
                  defaultValue={images?.length ?? 0}
                  placeholder="Order"
                  className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs"
                />
                <select
                  name="license_status"
                  defaultValue="approved"
                  className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs"
                >
                  <option value="approved">Approved (Public)</option>
                  <option value="unverified">Unverified (Hidden)</option>
                  <option value="restricted">Restricted (Hidden)</option>
                </select>
              </div>

              <button
                type="submit"
                className="rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Upload Image
              </button>
            </form>

            <div className="mt-5 space-y-3">
              {(images ?? []).map((img) => {
                const publicUrl = buildPublicImageUrl(
                  img.storage_bucket,
                  img.storage_path
                );
                return (
                  <div
                    key={img.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="relative h-14 w-14 overflow-hidden rounded-md border border-slate-800 bg-slate-900">
                        <Image
                          src={publicUrl}
                          alt={img.alt_text || product.title}
                          fill
                          unoptimized
                          sizes="56px"
                          className="object-cover"
                        />
                      </div>
                      <div className="text-xs">
                        <p className="font-medium text-slate-200">
                          {img.alt_text || "No alt text"}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {img.mime_type || "image"} · order #{img.sort_order}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <form
                        action={updateProductImageMetaAction}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="hidden"
                          name="product_id"
                          value={product.id}
                        />
                        <input type="hidden" name="image_id" value={img.id} />
                        <input
                          type="number"
                          name="sort_order"
                          min={0}
                          defaultValue={img.sort_order}
                          className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs"
                        />
                        <select
                          name="license_status"
                          defaultValue={img.license_status}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs"
                        >
                          <option value="approved">approved</option>
                          <option value="unverified">unverified</option>
                          <option value="restricted">restricted</option>
                        </select>
                        <button
                          type="submit"
                          className="rounded bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700"
                        >
                          Update
                        </button>
                      </form>

                      <form action={deleteProductImageAction}>
                        <input
                          type="hidden"
                          name="product_id"
                          value={product.id}
                        />
                        <input type="hidden" name="image_id" value={img.id} />
                        <button
                          type="submit"
                          className="rounded bg-red-950 px-2.5 py-1 text-xs text-red-300 hover:bg-red-900"
                        >
                          Delete
                        </button>
                      </form>
                    </div>
                  </div>
                );
              })}

              {(!images || images.length === 0) && (
                <p className="py-4 text-center text-xs text-slate-500">
                  No images attached to this canonical product yet.
                </p>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Bottom Full-Width Section: Confidential Supplier Offers */}
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6">
        <div>
          <h2 className="text-lg font-semibold">
            Linked Supplier Products &amp; Offers (Confidential)
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Supplier identities and source URLs below are strictly admin-only.
            Public visitors only see aggregated price ranges and stock counts.
          </p>
        </div>

        {/* Existing Linked Offers */}
        <div className="space-y-3">
          {(linkedSupplierProducts ?? []).map((sp) => {
            const sup = Array.isArray(sp.suppliers)
              ? sp.suppliers[0]
              : sp.suppliers;
            const offer = Array.isArray(sp.supplier_offers)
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
                className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">
                      {sup?.name ?? "Supplier"}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-300">
                      {sup?.platform}
                    </span>
                    <span className="text-xs text-slate-400">
                      ({sp.match_status})
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-300">
                    {sp.source_title}
                  </p>
                  <a
                    href={sp.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block text-xs text-slate-400 hover:text-emerald-400 hover:underline"
                  >
                    Album: {sp.source_url} ↗
                  </a>
                  {purchaseLinks.map((pLink) => (
                    <a
                      key={pLink}
                      href={pLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block truncate text-xs font-medium text-emerald-400 hover:underline"
                    >
                      Buy Link: {pLink} ↗
                    </a>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <form
                    action={updateExistingOfferAction}
                    className="flex flex-wrap items-center gap-2 text-xs"
                  >
                    <input type="hidden" name="product_id" value={product.id} />
                    <input
                      type="hidden"
                      name="supplier_product_id"
                      value={sp.id}
                    />
                    <input
                      name="price"
                      type="number"
                      step="0.01"
                      min="0"
                      defaultValue={offer?.price ?? ""}
                      placeholder="Price"
                      className="w-24 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                    />
                    <input
                      name="currency"
                      maxLength={3}
                      defaultValue={offer?.currency ?? "CNY"}
                      className="w-16 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 uppercase"
                    />
                    <select
                      name="availability"
                      defaultValue={offer?.availability ?? "available"}
                      className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                    >
                      <option value="available">available</option>
                      <option value="unknown">unknown</option>
                      <option value="unavailable">unavailable</option>
                    </select>
                    <label className="flex items-center gap-1 text-slate-300">
                      <input
                        type="checkbox"
                        name="is_visible"
                        defaultChecked={offer?.is_visible ?? true}
                      />
                      Visible
                    </label>
                    <button
                      type="submit"
                      className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-slate-950 hover:bg-emerald-500"
                    >
                      Save Offer
                    </button>
                  </form>

                  <form action={unlinkSupplierProductAction}>
                    <input type="hidden" name="product_id" value={product.id} />
                    <input
                      type="hidden"
                      name="supplier_product_id"
                      value={sp.id}
                    />
                    <button
                      type="submit"
                      className="rounded bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-red-950 hover:text-red-300"
                    >
                      Unlink
                    </button>
                  </form>
                </div>
              </div>
            );
          })}

          {(!linkedSupplierProducts || linkedSupplierProducts.length === 0) && (
            <p className="py-3 text-xs text-slate-500">
              No supplier products linked yet. Add one manually below or approve
              matches from the Match Review queue.
            </p>
          )}
        </div>

        {/* Manual Link Supplier Offer Form */}
        {allSuppliers && allSuppliers.length > 0 && (
          <form
            action={linkSupplierOfferAction}
            className="mt-4 grid gap-3 rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs sm:grid-cols-6"
          >
            <input type="hidden" name="product_id" value={product.id} />

            <select
              name="supplier_id"
              required
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-2"
            >
              {allSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.platform})
                </option>
              ))}
            </select>

            <input
              name="source_title"
              required
              placeholder="Supplier item title *"
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-2"
            />

            <input
              name="source_url"
              type="url"
              required
              placeholder="https://...yupoo.com/albums/... *"
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-2 sm:col-span-2"
            />

            <div className="flex gap-1.5">
              <input
                name="price"
                type="number"
                step="0.01"
                min="0"
                placeholder="Price"
                className="w-2/3 rounded border border-slate-700 bg-slate-900 px-2 py-2"
              />
              <input
                name="currency"
                defaultValue="CNY"
                maxLength={3}
                className="w-1/3 rounded border border-slate-700 bg-slate-900 px-2 py-2 uppercase"
              />
            </div>

            <div className="flex gap-2">
              <select
                name="availability"
                defaultValue="available"
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-2"
              >
                <option value="available">In Stock</option>
                <option value="unknown">Unknown</option>
                <option value="unavailable">Out</option>
              </select>
              <button
                type="submit"
                className="rounded bg-emerald-500 px-3 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
              >
                + Link
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
