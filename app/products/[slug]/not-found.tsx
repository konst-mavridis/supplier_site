import Link from "next/link";
import SiteFooter from "@/app/components/public/site-footer";
import SiteHeader from "@/app/components/public/site-header";

export default function ProductNotFound() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="mx-auto flex max-w-lg flex-1 flex-col items-center justify-center px-4 py-20 text-center">
        <p className="font-mono text-xs uppercase tracking-widest text-emerald-700">
          404 · Not Found
        </p>
        <h1 className="mt-2 text-2xl font-bold text-zinc-950">
          Product not found
        </h1>
        <p className="mt-2 text-sm text-zinc-600">
          This product may have been archived or its URL may have changed.
        </p>
        <Link
          href="/products"
          className="mt-6 rounded-xl bg-zinc-950 px-6 py-3 text-sm font-semibold text-white hover:bg-zinc-800"
        >
          Browse Active Catalog
        </Link>
      </main>
      <SiteFooter />
    </div>
  );
}
