import { createHash } from "node:crypto";
import type { ExtractedSourceProduct } from "../adapters/types";

export interface NormalizedSupplierProduct {
  externalId: string;
  sourceUrl: string;
  title: string;
  normalizedTitleTokens: string[];
  description: string | null;
  brand: string | null;
  normalizedBrand: string | null;
  category: string | null;
  normalizedCategory: string | null;
  modelCode: string | null;
  price: number | null;
  currency: string;
  availability: "available" | "unavailable" | "unknown";
  attributes: Record<string, string | number | boolean | string[]>;
  imageUrls: string[];
  sourceHash: string;
  rawData: Record<string, unknown>;
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "new",
  "item",
  "album",
  "edition",
  "collection",
  "authentic",
  "high",
  "quality",
]);

export function tokenizeForMatching(input: string): string[] {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

function cleanText(input: string | null | undefined, maxLen: number): string | null {
  if (!input) return null;
  const cleaned = input.replace(/\s+/g, " ").trim().slice(0, maxLen);
  return cleaned || null;
}

function canonicalizeTitleCase(input: string | null): string | null {
  if (!input) return null;
  return input
    .split(/\s+/)
    .map((word) =>
      word.length <= 3 && word === word.toUpperCase()
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    )
    .join(" ");
}

export function normalizeExtractedProduct(
  raw: ExtractedSourceProduct
): NormalizedSupplierProduct {
  const parsedUrl = new URL(raw.sourceUrl);
  parsedUrl.hash = "";
  const sourceUrl = parsedUrl.toString();

  // Strip embedded price tags from clean display title while preserving meaning
  const cleanedTitle =
    cleanText(
      raw.title
        .replace(/(?:¥|￥|CNY|RMB)\s*\d+(?:\.\d{1,2})?/gi, "")
        .replace(/^\s*[-|:/]+\s*|\s*[-|:/]+\s*$/g, ""),
      200
    ) ?? `Product ${raw.externalId}`;

  const brand = canonicalizeTitleCase(cleanText(raw.brand, 100));
  const category = canonicalizeTitleCase(cleanText(raw.category, 100));
  const description = cleanText(raw.description, 5000);

  const currency =
    raw.currency && /^[A-Z]{3}$/.test(raw.currency.toUpperCase())
      ? raw.currency.toUpperCase()
      : "CNY";

  const price =
    raw.price !== null &&
    raw.price !== undefined &&
    Number.isFinite(raw.price) &&
    raw.price >= 0
      ? Math.round(raw.price * 100) / 100
      : null;

  const availability =
    raw.availability === "available" ||
    raw.availability === "unavailable" ||
    raw.availability === "unknown"
      ? raw.availability
      : price !== null
        ? "available"
        : "unknown";

  const attributes: Record<string, string | number | boolean | string[]> = {};
  for (const [k, v] of Object.entries(raw.attributes ?? {})) {
    const cleanKey = k.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 48);
    if (!cleanKey) continue;
    attributes[cleanKey] = v;
  }

  const rawModel =
    typeof attributes.model_code === "string"
      ? attributes.model_code.trim().toUpperCase()
      : typeof attributes.sku === "string"
        ? attributes.sku.trim().toUpperCase()
        : null;

  const imageUrls = Array.from(
    new Set(
      raw.imageUrls
        .map((u) => u.trim())
        .filter((u) => u.startsWith("https://"))
    )
  ).slice(0, 8);

  const hashPayload = JSON.stringify({
    title: cleanedTitle,
    description,
    brand,
    category,
    price,
    currency,
    availability,
    attributes,
    imageUrls,
  });
  const sourceHash = createHash("sha256").update(hashPayload).digest("hex");

  return {
    externalId: raw.externalId.trim(),
    sourceUrl,
    title: cleanedTitle,
    normalizedTitleTokens: tokenizeForMatching(cleanedTitle),
    description,
    brand,
    normalizedBrand: brand ? brand.toLowerCase() : null,
    category,
    normalizedCategory: category ? category.toLowerCase() : null,
    modelCode: rawModel,
    price,
    currency,
    availability,
    attributes,
    imageUrls,
    sourceHash,
    rawData: raw.rawData,
  };
}
