import Image from "next/image";
import Link from "next/link";
import {
  formatAvailabilityLabel,
  formatPriceRange,
} from "@/app/lib/format";
import type { PublicCatalogProduct } from "@/app/lib/types";

export default function ProductCard({
  product,
}: {
  product: PublicCatalogProduct;
}) {
  const offer = product.offerSummary;
  const availability = formatAvailabilityLabel(
    offer?.availability ?? "unknown"
  );

  return (
    <Link
      href={`/products/${encodeURIComponent(product.slug)}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-white transition hover:border-zinc-400 hover:shadow-sm"
    >
      <div className="relative aspect-square w-full overflow-hidden bg-stone-100">
        {product.primaryImage ? (
          <Image
            src={product.primaryImage.url}
            alt={product.primaryImage.altText || product.title}
            fill
            unoptimized
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
            className="object-cover transition duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
            <span className="font-mono text-xs uppercase tracking-widest text-stone-400">
              {product.category || "Catalog"}
            </span>
            <span className="mt-1.5 line-clamp-2 text-sm font-medium text-stone-500">
              {product.brand || product.title}
            </span>
          </div>
        )}

        {product.category && (
          <span className="absolute left-3 top-3 rounded-md bg-white/90 px-2.5 py-1 text-[11px] font-medium text-zinc-700 backdrop-blur">
            {product.category}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          {product.brand && (
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              {product.brand}
            </p>
          )}
          <h3 className="mt-1 line-clamp-2 text-sm font-semibold text-zinc-900 group-hover:text-emerald-800">
            {product.title}
          </h3>
        </div>

        <div className="mt-4 flex items-end justify-between gap-2 border-t border-stone-100 pt-3">
          <div>
            <p className="text-sm font-semibold text-zinc-950">
              {offer
                ? formatPriceRange(offer.minPrice, offer.maxPrice, offer.currency)
                : "Price upon inquiry"}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">
              {offer && offer.offerCount > 0
                ? `${offer.offerCount} verified ${
                    offer.offerCount === 1 ? "offer" : "offers"
                  }`
                : "Direct sourcing request"}
            </p>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              availability.tone === "emerald"
                ? "bg-emerald-50 text-emerald-800"
                : availability.tone === "amber"
                  ? "bg-amber-50 text-amber-800"
                  : "bg-stone-100 text-zinc-600"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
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
      </div>
    </Link>
  );
}
