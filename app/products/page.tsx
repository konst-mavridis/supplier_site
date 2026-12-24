import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import ProductCard from "@/app/components/public/product-card";
import SiteFooter from "@/app/components/public/site-footer";
import SiteHeader from "@/app/components/public/site-header";
import { getPublicCatalogFacets, searchPublicCatalog } from "@/app/lib/catalog";
import type { CatalogSortOption } from "@/app/lib/types";

export const metadata: Metadata = {
  title: "Product Catalog",
  description:
    "Search, filter, and compare verified canonical products across authorized suppliers.",
};

type RawCatalogQuery = {
  q?: string;
  category?: string;
  brand?: string;
  color?: string;
  fit?: string;
  material?: string;
  availability?: string;
  sort?: string;
  page?: string;
};

const VALID_SORTS: readonly CatalogSortOption[] = [
  "newest",
  "price_asc",
  "price_desc",
  "title_asc",
];

function buildCatalogHref(
  current: RawCatalogQuery,
  overrides: Partial<RawCatalogQuery>
): string {
  const merged = { ...current, ...overrides };
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) {
    if (v && v.trim() !== "" && !(k === "page" && v === "1")) {
      sp.set(k, v.trim());
    }
  }
  const qs = sp.toString();
  return qs ? `/products?${qs}` : "/products";
}

function CatalogSkeleton() {
  return (
    <div className="grid gap-8 lg:grid-cols-4">
      <div className="h-96 animate-pulse rounded-xl border border-stone-200 bg-white" />
      <div className="grid gap-6 sm:grid-cols-2 lg:col-span-3 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="h-80 animate-pulse rounded-xl border border-stone-200 bg-white"
          />
        ))}
      </div>
    </div>
  );
}

async function CatalogContent({
  searchParams,
}: {
  searchParams: Promise<RawCatalogQuery>;
}) {
  const raw = await searchParams;
  const q = raw.q?.trim() || "";
  const category = raw.category?.trim() || "";
  const brand = raw.brand?.trim() || "";
  const color = raw.color?.trim() || "";
  const fit = raw.fit?.trim() || "";
  const material = raw.material?.trim() || "";
  const availability = raw.availability === "available" ? "available" : "all";
  const sort: CatalogSortOption = VALID_SORTS.includes(
    raw.sort as CatalogSortOption
  )
    ? (raw.sort as CatalogSortOption)
    : "newest";
  const page = Math.max(1, Number.parseInt(raw.page ?? "1", 10) || 1);

  const [facets, results] = await Promise.all([
    getPublicCatalogFacets(),
    searchPublicCatalog({
      q,
      category,
      brand,
      color,
      fit,
      material,
      availability,
      sort,
      page,
      pageSize: 12,
    }),
  ]);

  // Fire-and-forget anonymous search demand logging (non-blocking)
  if (q.length >= 2 && page === 1) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (supabaseUrl && supabaseKey) {
      fetch(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/log_catalog_search`, {
        method: "POST",
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_query: q.slice(0, 120),
          p_result_count: results.total,
        }),
      }).catch(() => {});
    }
  }

  const hasFilters = Boolean(
    q || category || brand || color || fit || material || availability === "available"
  );

  return (
    <div className="grid gap-8 lg:grid-cols-4">
      {/* Filter Sidebar */}
      <aside aria-label="Catalog filters" className="space-y-6">
        <form
          action="/products"
          method="get"
          className="space-y-5 rounded-xl border border-stone-200 bg-white p-5"
        >
          <div>
            <label
              htmlFor="filter-q"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
            >
              Keyword
            </label>
            <input
              id="filter-q"
              name="q"
              type="search"
              defaultValue={q}
              placeholder="Title, brand, keyword..."
              className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-sm outline-none focus:border-emerald-700 focus:bg-white"
            />
          </div>

          <div>
            <label
              htmlFor="filter-category"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
            >
              Category
            </label>
            <select
              id="filter-category"
              name="category"
              defaultValue={category}
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-700"
            >
              <option value="">All categories</option>
              {facets.categories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-brand"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
            >
              Brand
            </label>
            <select
              id="filter-brand"
              name="brand"
              defaultValue={brand}
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-700"
            >
              <option value="">All brands</option>
              {facets.brands.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name} ({b.count})
                </option>
              ))}
            </select>
          </div>

          {facets.colors.length > 0 && (
            <div>
              <label
                htmlFor="filter-color"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
              >
                Color
              </label>
              <select
                id="filter-color"
                name="color"
                defaultValue={color}
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-700"
              >
                <option value="">All colors</option>
                {facets.colors.slice(0, 25).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </select>
            </div>
          )}

          {facets.fits.length > 0 && (
            <div>
              <label
                htmlFor="filter-fit"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
              >
                Fit
              </label>
              <select
                id="filter-fit"
                name="fit"
                defaultValue={fit}
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-700"
              >
                <option value="">All fits</option>
                {facets.fits.slice(0, 15).map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.name} ({f.count})
                  </option>
                ))}
              </select>
            </div>
          )}

          {facets.materials.length > 0 && (
            <div>
              <label
                htmlFor="filter-material"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
              >
                Material
              </label>
              <select
                id="filter-material"
                name="material"
                defaultValue={material}
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-700"
              >
                <option value="">All materials</option>
                {facets.materials.slice(0, 20).map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.count})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="filter-availability"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
            >
              Availability
            </label>
            <select
              id="filter-availability"
              name="availability"
              defaultValue={availability === "available" ? "available" : ""}
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-700"
            >
              <option value="">All items</option>
              <option value="available">In Stock Offers Only</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-sort"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-700"
            >
              Sort By
            </label>
            <select
              id="filter-sort"
              name="sort"
              defaultValue={sort}
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-700"
            >
              <option value="newest">Newest Arrivals</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="title_asc">Title: A–Z</option>
            </select>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="submit"
              className="w-full rounded-lg bg-zinc-950 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800"
            >
              Apply Filters
            </button>
            {hasFilters && (
              <Link
                href="/products"
                className="w-full rounded-lg border border-stone-300 py-2 text-center text-xs font-medium text-zinc-700 hover:bg-stone-50"
              >
                Reset all filters
              </Link>
            )}
          </div>
        </form>
      </aside>

      {/* Product Grid & Pagination */}
      <div className="space-y-6 lg:col-span-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
          <p className="text-zinc-600">
            Showing{" "}
            <span className="font-semibold text-zinc-950">
              {results.items.length}
            </span>{" "}
            of{" "}
            <span className="font-semibold text-zinc-950">{results.total}</span>{" "}
            {results.total === 1 ? "product" : "products"}
          </p>

          {hasFilters && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {q && (
                <Link
                  href={buildCatalogHref(raw, { q: "", page: "1" })}
                  className="rounded-full bg-stone-100 px-2.5 py-1 text-zinc-700 hover:bg-stone-200"
                >
                  “{q}” ×
                </Link>
              )}
              {category && (
                <Link
                  href={buildCatalogHref(raw, { category: "", page: "1" })}
                  className="rounded-full bg-stone-100 px-2.5 py-1 text-zinc-700 hover:bg-stone-200"
                >
                  {category} ×
                </Link>
              )}
              {brand && (
                <Link
                  href={buildCatalogHref(raw, { brand: "", page: "1" })}
                  className="rounded-full bg-stone-100 px-2.5 py-1 text-zinc-700 hover:bg-stone-200"
                >
                  {brand} ×
                </Link>
              )}
              {availability === "available" && (
                <Link
                  href={buildCatalogHref(raw, { availability: "", page: "1" })}
                  className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-800 hover:bg-emerald-100"
                >
                  In Stock ×
                </Link>
              )}
            </div>
          )}
        </div>

        {results.items.length > 0 ? (
          <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
            {results.items.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center">
            <h2 className="text-lg font-semibold text-zinc-900">
              No matching products found
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-zinc-500">
              {hasFilters
                ? "Try broadening your search keywords or clearing one of the active category or brand filters."
                : "There are currently no published products in the catalog."}
            </p>
            {hasFilters && (
              <Link
                href="/products"
                className="mt-5 inline-block rounded-lg bg-zinc-950 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-800"
              >
                Clear filters
              </Link>
            )}
          </div>
        )}

        {results.totalPages > 1 && (
          <nav
            aria-label="Catalog pagination"
            className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm"
          >
            {results.page > 1 ? (
              <Link
                href={buildCatalogHref(raw, {
                  page: String(results.page - 1),
                })}
                className="rounded-lg border border-stone-300 px-3.5 py-1.5 font-medium text-zinc-800 hover:bg-stone-50"
              >
                ← Previous
              </Link>
            ) : (
              <span className="px-3.5 py-1.5 text-zinc-400">← Previous</span>
            )}

            <span className="font-mono text-xs text-zinc-600">
              Page {results.page} of {results.totalPages}
            </span>

            {results.page < results.totalPages ? (
              <Link
                href={buildCatalogHref(raw, {
                  page: String(results.page + 1),
                })}
                className="rounded-lg border border-stone-300 px-3.5 py-1.5 font-medium text-zinc-800 hover:bg-stone-50"
              >
                Next →
              </Link>
            ) : (
              <span className="px-3.5 py-1.5 text-zinc-400">Next →</span>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}

export default function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<RawCatalogQuery>;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6">
        <div className="mb-8">
          <p className="font-mono text-xs uppercase tracking-widest text-emerald-700">
            Verified Directory
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-zinc-950">
            Product Catalog
          </h1>
          <p className="mt-2 text-sm text-zinc-600">
            Filter canonical products by category, brand, availability, and live
            offer ranges.
          </p>
        </div>

        <Suspense fallback={<CatalogSkeleton />}>
          <CatalogContent searchParams={searchParams} />
        </Suspense>
      </main>

      <SiteFooter />
    </div>
  );
}
