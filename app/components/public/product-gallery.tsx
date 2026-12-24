"use client";

import Image from "next/image";
import { useState } from "react";
import type { PublicProductImage } from "@/app/lib/types";

export default function ProductGallery({
  images,
  title,
  category,
}: {
  images: PublicProductImage[];
  title: string;
  category: string | null;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const activeImage = images[selectedIndex] ?? images[0] ?? null;

  if (!activeImage) {
    return (
      <div className="flex aspect-square w-full flex-col items-center justify-center rounded-2xl border border-stone-200 bg-stone-100 p-8 text-center">
        <span className="font-mono text-xs uppercase tracking-widest text-stone-400">
          {category || "Verified Catalog Item"}
        </span>
        <p className="mt-2 max-w-xs text-base font-medium text-stone-600">
          {title}
        </p>
        <p className="mt-1 text-xs text-stone-400">
          Reference imagery available upon link request
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-stone-200 bg-white">
        <Image
          src={activeImage.url}
          alt={activeImage.altText || title}
          fill
          priority
          unoptimized
          sizes="(max-width: 1024px) 100vw, 50vw"
          className="object-contain p-2"
        />
      </div>

      {images.length > 1 && (
        <div
          role="list"
          aria-label="Product thumbnails"
          className="grid grid-cols-5 gap-2.5 sm:grid-cols-6"
        >
          {images.map((img, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={img.id}
                type="button"
                onClick={() => setSelectedIndex(idx)}
                aria-label={`View image ${idx + 1} of ${images.length}`}
                aria-pressed={isSelected}
                className={`relative aspect-square overflow-hidden rounded-lg border bg-white transition ${
                  isSelected
                    ? "border-emerald-700 ring-2 ring-emerald-700/20"
                    : "border-stone-200 hover:border-zinc-400"
                }`}
              >
                <Image
                  src={img.url}
                  alt={img.altText || `${title} view ${idx + 1}`}
                  fill
                  unoptimized
                  sizes="96px"
                  className="object-cover"
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
