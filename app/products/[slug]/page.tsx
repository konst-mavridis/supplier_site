import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import ProductCard from "@/app/components/public/product-card";
import ProductGallery from "@/app/components/public/product-gallery";
import RequestLinkDialog from "@/app/components/public/request-link-dialog";
import SiteFooter from "@/app/components/public/site-footer";
import SiteHeader from "@/app/components/public/site-header";
import { getPublicProductBySlug } from "@/app/lib/catalog";
import { formatAvailabilityLabel, formatPriceRange } from "@/app/lib/format";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicProductBySlug(decodeURIComponent(slug));
  if (!data) {
    return { title: "Product Not Found" };
  }

  const { product } = data;
  const priceText = product.offerSummary
    ? formatPriceRange(
        product.offerSummary.minPrice,
        product.offerSummary.maxPrice,
        product.offerSummary.currency
      )
    : null;

  const title = product.brand
    ? `${product.brand} — ${product.title}`
    : product.title;
  const descParts = [
    priceText ? `Verified offer: ${priceText}.` : null,
    product.description?.slice(0, 140) ||
      "Discover verified product details and request sourcing links securely.",
  ].filter(Boolean);
  const description = descParts.join(" ");
  const coverImage = product.primaryImage?.url;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      ...(coverImage
        ? {
            images: [
              {
                url: coverImage,
                alt: product.title,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: coverImage ? "summary_large_image" : "summary",
      title,
      description,
      ...(coverImage ? { images: [coverImage] } : {}),
    },
  };
}

function ProductDetailSkeleton() {
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <div className="aspect-square animate-pulse rounded-2xl border border-stone-200 bg-white" />
      <div className="space-y-4">
        <div className="h-4 w-32 animate-pulse rounded bg-stone-200" />
        <div className="h-10 w-3/4 animate-pulse rounded bg-stone-200" />
        <div className="h-32 animate-pulse rounded-xl bg-white" />
      </div>
    </div>
  );
}

async function ProductDetailBody({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await getPublicProductBySlug(decodeURIComponent(slug));

  if (!data) {
    notFound();
  }

  const { product, related } = data;
  const offer = product.offerSummary;
  const availability = formatAvailabilityLabel(
    offer?.availability ?? "unknown"
  );
  const attrEntries = Object.entries(product.attributes ?? {});

  return (
    <div className="space-y-16">
      {/* Breadcrumbs */}
      <nav aria-label="Breadcrumb" className="text-xs text-zinc-500">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li>
            <Link href="/" className="hover:text-zinc-900">
              Home
            </Link>
          </li>
          <li>/</li>
          <li>
            <Link href="/products" className="hover:text-zinc-900">
              Catalog
            </Link>
          </li>
          {product.category && (
            <>
              <li>/</li>
              <li>
                <Link
                  href={`/products?category=${encodeURIComponent(
                    product.category
                  )}`}
                  className="hover:text-zinc-900"
                >
                  {product.category}
                </Link>
              </li>
            </>
          )}
          <li>/</li>
          <li className="line-clamp-1 font-medium text-zinc-900">
            {product.title}
          </li>
        </ol>
      </nav>

      {/* Main Product Grid */}
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <ProductGallery
            images={product.images}
            title={product.title}
            category={product.category}
          />
        </div>

        <div className="space-y-6 lg:col-span-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {product.brand && (
                <Link
                  href={`/products?brand=${encodeURIComponent(product.brand)}`}
                  className="font-mono text-xs font-semibold uppercase tracking-wider text-emerald-700 hover:underline"
                >
                  {product.brand}
                </Link>
              )}
              {product.category && (
                <span className="rounded-full bg-stone-200/70 px-2.5 py-0.5 text-xs font-medium text-zinc-700">
                  {product.category}
                </span>
              )}
            </div>

            <h1 className="mt-2 text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl">
              {product.title}
            </h1>
          </div>

          {/* Anonymized Verified Offer Summary Card */}
          <div className="rounded-2xl border border-stone-200 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Verified Offer Guidance
                </p>
                <p className="mt-1 text-2xl font-bold text-zinc-950">
                  {offer
                    ? formatPriceRange(
                        offer.minPrice,
                        offer.maxPrice,
                        offer.currency
                      )
                    : "Price upon inquiry"}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {offer && offer.offerCount > 0
                    ? `Aggregated across ${offer.offerCount} verified ${
                        offer.offerCount === 1 ? "offer" : "offers"
                      } (${offer.availableCount} currently in stock)`
                    : "Sourced on demand through our authorized supplier network"}
                </p>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  availability.tone === "emerald"
                    ? "bg-emerald-50 text-emerald-800"
                    : availability.tone === "amber"
                      ? "bg-amber-50 text-amber-800"
                      : "bg-stone-100 text-zinc-700"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    availability.tone === "emerald"
                      ? "bg-emerald-600"
                      : availability.tone === "amber"
                        ? "bg-amber-500"
                        : "bg-zinc-400"
                  }`}
                />
                {availability.label}
              </span>
            </div>

            <div className="mt-6">
              <RequestLinkDialog
                productId={product.id}
                productTitle={product.title}
                productSlug={product.slug}
              />
              <p className="mt-2.5 text-center text-xs text-zinc-500">
                No account required · Our team verifies availability and sends the
                direct order link via Email, Discord, Telegram, or WhatsApp.
              </p>
            </div>
          </div>

          {/* Description */}
          {product.description && (
            <div className="space-y-2">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-900">
                Product Overview
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-600">
                {product.description}
              </p>
            </div>
          )}

          {/* Structured Attributes */}
          {attrEntries.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-900">
                Specifications
              </h2>
              <dl className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white text-sm">
                {attrEntries.map(([key, val]) => (
                  <div
                    key={key}
                    className="grid grid-cols-3 gap-4 px-4 py-3"
                  >
                    <dt className="font-medium capitalize text-zinc-500">
                      {key.replace(/_/g, " ")}
                    </dt>
                    <dd className="col-span-2 font-medium text-zinc-900">
                      {Array.isArray(val) ? val.join(", ") : String(val)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>

      {/* Related Products */}
      {related.length > 0 && (
        <section className="border-t border-stone-200 pt-12">
          <div className="flex items-end justify-between">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-emerald-700">
                Similar Items
              </p>
              <h2 className="mt-1 text-xl font-bold text-zinc-950">
                Related Products
              </h2>
            </div>
            <Link
              href="/products"
              className="text-sm font-medium text-emerald-800 hover:underline"
            >
              View catalog →
            </Link>
          </div>

          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {related.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export default function ProductDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6">
        <Suspense fallback={<ProductDetailSkeleton />}>
          <ProductDetailBody params={params} />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}
