import Link from "next/link";
import { Suspense } from "react";
import ProductCard from "./components/public/product-card";
import SiteFooter from "./components/public/site-footer";
import SiteHeader from "./components/public/site-header";
import { getHomepageData } from "./lib/catalog";

async function HomepageDynamicSections() {
  const {
    featuredProducts,
    recentProducts,
    categories,
    brands,
    totalPublished,
  } = await getHomepageData();

  return (
    <>
      {/* Popular Categories */}
      <section className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-emerald-700">
              Browse by Department
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-zinc-950">
              Popular Categories
            </h2>
          </div>
          <Link
            href="/products"
            className="text-sm font-medium text-emerald-800 hover:underline"
          >
            View full directory →
          </Link>
        </div>

        {categories.length > 0 ? (
          <div className="mt-6 grid gap-3 sm:grid-cols-2 md:grid-cols-4">
            {categories.map((cat) => (
              <Link
                key={cat.name}
                href={`/products?category=${encodeURIComponent(cat.name)}`}
                className="group flex items-center justify-between rounded-xl border border-stone-200 bg-white px-5 py-4 transition hover:border-zinc-400"
              >
                <div>
                  <p className="text-sm font-semibold text-zinc-900 group-hover:text-emerald-800">
                    {cat.name}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {cat.count} {cat.count === 1 ? "item" : "items"}
                  </p>
                </div>
                <span className="text-zinc-400 transition group-hover:translate-x-0.5 group-hover:text-zinc-900">
                  →
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <div className="mt-6 rounded-xl border border-dashed border-stone-300 bg-white p-6 text-sm text-zinc-500">
            Categories appear automatically as canonical products are published to the catalog.
          </div>
        )}

        {brands.length > 0 && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-medium text-zinc-500">
              Featured Brands:
            </span>
            {brands.map((brand) => (
              <Link
                key={brand.name}
                href={`/products?brand=${encodeURIComponent(brand.name)}`}
                className="rounded-full border border-stone-200 bg-white px-3 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:text-zinc-950"
              >
                {brand.name}
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Featured Products */}
      <section className="border-y border-stone-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-emerald-700">
                Curated Selection
              </p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-zinc-950">
                Featured Products
              </h2>
            </div>
            <span className="font-mono text-xs text-zinc-500">
              {totalPublished} published {totalPublished === 1 ? "product" : "products"}
            </span>
          </div>

          {featuredProducts.length > 0 ? (
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {featuredProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <div className="mt-8 rounded-2xl border border-stone-200 bg-stone-50 p-10 text-center">
              <p className="text-base font-semibold text-zinc-900">
                Catalog is being prepared
              </p>
              <p className="mt-1 text-sm text-zinc-500">
                New verified items will appear here as soon as they are published.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Recently Added Products */}
      {recentProducts.length > 0 && (
        <section className="mx-auto w-full max-w-7xl px-4 py-14 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-emerald-700">
                Latest Synchronizations
              </p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-zinc-950">
                Recently Added
              </h2>
            </div>
            <Link
              href="/products?sort=newest"
              className="text-sm font-medium text-emerald-800 hover:underline"
            >
              Browse all arrivals →
            </Link>
          </div>

          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {recentProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />

      <main className="flex-1">
        {/* Editorial Hero */}
        <section className="border-b border-stone-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-20">
            <div className="max-w-3xl">
              <p className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-stone-50 px-3 py-1 font-mono text-xs font-medium text-zinc-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                Multi-Supplier Product Discovery Platform
              </p>

              <h1 className="mt-5 text-4xl font-bold tracking-tight text-zinc-950 sm:text-5xl">
                Verified global sourcing, organized into one clean catalog.
              </h1>

              <p className="mt-4 max-w-2xl text-base leading-relaxed text-zinc-600 sm:text-lg">
                Explore canonical product specifications aggregated from authorized
                international suppliers. Compare live price ranges and request
                verified purchase links directly—no account registration required.
              </p>

              <form
                action="/products"
                method="get"
                className="mt-8 flex flex-col gap-3 sm:max-w-xl sm:flex-row"
              >
                <label htmlFor="hero-search" className="sr-only">
                  Search catalog
                </label>
                <input
                  id="hero-search"
                  type="search"
                  name="q"
                  placeholder="Search by product name, brand, or category..."
                  className="flex-1 rounded-xl border border-stone-300 bg-stone-50 px-4 py-3.5 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-emerald-700 focus:bg-white"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-zinc-950 px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-zinc-800"
                >
                  Search Catalog
                </button>
              </form>

              <div className="mt-6 flex flex-wrap gap-6 text-xs text-zinc-500">
                <span>1. Browse canonical items</span>
                <span>2. Review verified offer availability</span>
                <span>3. Request direct sourcing link as a guest</span>
              </div>
            </div>
          </div>
        </section>

        <Suspense
          fallback={
            <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-80 animate-pulse rounded-xl border border-stone-200 bg-white"
                  />
                ))}
              </div>
            </div>
          }
        >
          <HomepageDynamicSections />
        </Suspense>
      </main>

      <SiteFooter />
    </div>
  );
}
