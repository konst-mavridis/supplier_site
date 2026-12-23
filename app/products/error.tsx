"use client";

import Link from "next/link";

export default function CatalogError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <p className="font-mono text-xs uppercase tracking-widest text-red-700">
        Catalog Unavailable
      </p>
      <h1 className="mt-2 text-2xl font-bold text-zinc-950">
        We couldn&apos;t load the product catalog
      </h1>
      <p className="mt-2 text-sm text-zinc-600">
        A temporary connection error occurred while loading products. Please try
        again.
      </p>
      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg bg-zinc-950 px-5 py-2.5 text-sm font-semibold text-white hover:bg-zinc-800"
        >
          Try again
        </button>
        <Link
          href="/"
          className="rounded-lg border border-stone-300 bg-white px-5 py-2.5 text-sm font-medium text-zinc-700 hover:bg-stone-50"
        >
          Return home
        </Link>
      </div>
    </main>
  );
}
