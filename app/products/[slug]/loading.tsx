import SiteFooter from "@/app/components/public/site-footer";
import SiteHeader from "@/app/components/public/site-header";

export default function ProductDetailLoading() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6">
        <div className="grid gap-10 lg:grid-cols-2">
          <div className="aspect-square animate-pulse rounded-2xl border border-stone-200 bg-white" />
          <div className="space-y-4">
            <div className="h-4 w-32 animate-pulse rounded bg-stone-200" />
            <div className="h-10 w-3/4 animate-pulse rounded bg-stone-200" />
            <div className="h-40 animate-pulse rounded-2xl border border-stone-200 bg-white" />
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
