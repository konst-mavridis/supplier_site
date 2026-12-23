import { cacheLife } from "next/cache";
import Link from "next/link";

export default async function SiteFooter() {
  "use cache";
  cacheLife("days");

  const year = new Date().getFullYear();

  return (
    <footer className="mt-auto border-t border-stone-200 bg-white text-zinc-600">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-4">
        <div className="md:col-span-2">
          <Link
            href="/"
            className="text-lg font-bold tracking-tight text-zinc-950"
          >
            Supplier<span className="text-emerald-700">Hub</span>
          </Link>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-zinc-500">
            International product discovery &amp; verified multi-supplier catalog.
            Browse canonical specifications, compare live offer ranges, and request
            verified sourcing links without creating an account.
          </p>
        </div>

        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-900">
            Catalog
          </h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li>
              <Link href="/products" className="hover:text-zinc-950">
                Browse All Products
              </Link>
            </li>
            <li>
              <Link
                href="/products?availability=available"
                className="hover:text-zinc-950"
              >
                Available Offers
              </Link>
            </li>
            <li>
              <Link
                href="/products?sort=newest"
                className="hover:text-zinc-950"
              >
                New Arrivals
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-900">
            Platform
          </h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li>
              <Link href="/login" className="hover:text-zinc-950">
                Account Sign In
              </Link>
            </li>
            <li>
              <span className="text-zinc-500">Guest Link Requests Enabled</span>
            </li>
            <li>
              <span className="text-zinc-500">Authorized Sources Only</span>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-stone-200">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-zinc-500 sm:px-6">
          <p>© {year} SupplierHub. All rights reserved.</p>
          <p>Verified Sourcing &amp; Confidential Supplier Network</p>
        </div>
      </div>
    </footer>
  );
}
