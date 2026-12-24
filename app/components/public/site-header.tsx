import Link from "next/link";
import { Suspense } from "react";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/app/utils/supabase/server";
import { logout } from "@/app/logout/actions";

async function HeaderAccountSlot() {
  // Prevent @supabase/auth-js synchronous Date.now() token checks from executing
  // during Next.js 16 Partial Prefetching runtime prerenders after cookies() resolves.
  await io();
  const supabase = createClient(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <Link
        href="/login"
        className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 transition hover:border-zinc-400 hover:bg-stone-50"
      >
        Sign in
      </Link>
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  return (
    <div className="flex items-center gap-2">
      {profile?.role === "admin" && (
        <Link
          href="/admin"
          className="rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-zinc-800"
        >
          Admin Console
        </Link>
      )}
      <form action={logout}>
        <button
          type="submit"
          className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition hover:bg-stone-100"
        >
          Sign out
        </button>
      </form>
    </div>
  );
}

export default function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-8">
          <Link
            href="/"
            className="text-xl font-bold tracking-tight text-zinc-950"
          >
            Supplier<span className="text-emerald-700">Hub</span>
          </Link>

          <nav
            aria-label="Main navigation"
            className="hidden items-center gap-6 text-sm font-medium text-zinc-600 md:flex"
          >
            <Link href="/" className="transition hover:text-zinc-950">
              Discover
            </Link>
            <Link href="/products" className="transition hover:text-zinc-950">
              All Products
            </Link>
            <Link
              href="/products?availability=available"
              className="transition hover:text-zinc-950"
            >
              In Stock
            </Link>
          </nav>
        </div>

        <div className="flex flex-1 items-center justify-end gap-3 sm:max-w-md">
          <form action="/products" method="get" className="relative flex-1">
            <label htmlFor="header-catalog-search" className="sr-only">
              Search products
            </label>
            <input
              id="header-catalog-search"
              type="search"
              name="q"
              placeholder="Search products, brands, categories..."
              className="w-full rounded-lg border border-stone-300 bg-stone-50 py-2 pl-3.5 pr-9 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-emerald-700 focus:bg-white"
            />
            <button
              type="submit"
              aria-label="Submit search"
              className="absolute inset-y-0 right-2 flex items-center px-1.5 text-zinc-500 hover:text-zinc-900"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="h-4 w-4"
              >
                <path
                  fillRule="evenodd"
                  d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
          </form>

          <Suspense
            fallback={
              <span className="inline-block h-8 w-16 rounded-lg bg-stone-100" />
            }
          >
            <HeaderAccountSlot />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
