import type { OfferAvailability } from "./types";

const CUSTOMER_PRICE_MULTIPLIER = 1.2;

export function formatCurrencyPrice(
  price: number | null,
  currency: string
): string {
  if (price === null || !Number.isFinite(price)) {
    return "Price on request";
  }
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "CNY",
      maximumFractionDigits: price % 1 === 0 ? 0 : 2,
    }).format(price);
  } catch {
    return `${currency || "CNY"} ${price.toFixed(2)}`;
  }
}

export function formatPriceRange(
  minPrice: number | null,
  maxPrice: number | null,
  currency: string
): string {
  if (minPrice === null && maxPrice === null) {
    return "Price upon inquiry";
  }
  if (minPrice !== null && maxPrice !== null && minPrice !== maxPrice) {
    return `${formatCurrencyPrice(
      minPrice * CUSTOMER_PRICE_MULTIPLIER,
      currency
    )} – ${formatCurrencyPrice(
      maxPrice * CUSTOMER_PRICE_MULTIPLIER,
      currency
    )}`;
  }
  const price = minPrice ?? maxPrice;
  return formatCurrencyPrice(
    price === null ? null : price * CUSTOMER_PRICE_MULTIPLIER,
    currency
  );
}

export function formatAvailabilityLabel(availability: OfferAvailability): {
  label: string;
  tone: "emerald" | "amber" | "zinc";
} {
  switch (availability) {
    case "available":
      return { label: "In Stock", tone: "emerald" };
    case "unavailable":
      return { label: "Out of Stock", tone: "zinc" };
    default:
      return { label: "Check Availability", tone: "amber" };
  }
}
