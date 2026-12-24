export type SupplierPlatform = "yupoo" | "findqc";
export type SupplierStatus = "active" | "paused" | "disabled";
export type ProductStatus = "draft" | "published" | "archived";
export type MatchStatus =
  | "unmatched"
  | "auto_matched"
  | "review"
  | "confirmed"
  | "rejected";
export type MatchReviewStatus = "pending" | "accepted" | "rejected";
export type OfferAvailability = "available" | "unavailable" | "unknown";
export type ImageLicenseStatus = "unverified" | "approved" | "restricted";
export type SyncRunStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "partial"
  | "failed"
  | "cancelled";
export type RequestStatus = "pending" | "processing" | "completed" | "rejected";
export type ContactMethod = "email" | "discord" | "telegram" | "whatsapp";

export type ProductAttributes = Record<string, string | number | boolean | string[]>;

/**
 * Strictly anonymized public image representation.
 * Never includes upstream supplier source_url or internal license metadata.
 */
export interface PublicProductImage {
  id: string;
  productId: string;
  url: string;
  altText: string | null;
  sortOrder: number;
}

/**
 * Strictly anonymized offer summary across active verified suppliers.
 * Never includes supplier_id, supplier_product_id, supplier name, or source_url.
 */
export interface PublicOfferSummary {
  productId: string;
  offerCount: number;
  availableCount: number;
  minPrice: number | null;
  maxPrice: number | null;
  currency: string;
  availability: OfferAvailability;
}

export interface PublicCatalogProduct {
  id: string;
  title: string;
  slug: string;
  brand: string | null;
  category: string | null;
  description: string | null;
  attributes: ProductAttributes;
  publishedAt: string | null;
  createdAt: string;
  primaryImage: PublicProductImage | null;
  images: PublicProductImage[];
  offerSummary: PublicOfferSummary | null;
}

export type CatalogSortOption =
  | "newest"
  | "price_asc"
  | "price_desc"
  | "title_asc";

export interface CatalogSearchParams {
  q?: string;
  category?: string;
  brand?: string;
  color?: string;
  fit?: string;
  material?: string;
  availability?: "available" | "all";
  sort?: CatalogSortOption;
  page?: number;
  pageSize?: number;
}

export interface PaginatedCatalogResult {
  items: PublicCatalogProduct[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
