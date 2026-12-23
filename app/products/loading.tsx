import SiteFooter from "@/app/components/public/site-footer";
import SiteHeader from "@/app/components/public/site-header";

export default function CatalogLoading() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6">
        <div className="mb-8 space-y-2">
          <div className="h-4 w-32 animate-pulse rounded bg-stone-200" />
          <div className="h-8 w-64 animate-pulse rounded bg-stone-200" />
        </div>
        <div className="grid gap-8 lg:grid-cols-4">
          <div className="h-96 animate-pulse rounded-xl border border-stone-200 bg-white" />
          <div className="grid gap-6 sm:grid-cols-2 lg:col-span-3 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-80 animate-pulse rounded-xl border border-stone-200 bg-white"
              />
            ))}
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
