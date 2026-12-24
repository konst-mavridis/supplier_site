import "server-only";

import { createClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";
import type {
  CatalogSearchParams,
  CatalogSortOption,
  OfferAvailability,
  PaginatedCatalogResult,
  ProductAttributes,
  PublicCatalogProduct,
  PublicOfferSummary,
  PublicProductImage,
} from "./types";
import { isForbiddenSupplierUrl } from "./json-import";
import { rewriteR2DevImageUrl } from "./image-url";
import { escapePostgrestSearchTerm } from "./validation";

function createPublicClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function buildPublicImageUrl(bucket: string, storagePath: string): string {
  const r2Base = (
    process.env.R2_PUBLIC_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_R2_PUBLIC_BASE_URL?.trim() ||
    ""
  ).replace(/\/+$/, "");

  // Support Cloudflare R2 direct HTTPS URLs or relative R2 keys while strictly
  // blocking any supplier/marketplace domain from ever leaking to public pages.
  if (storagePath.startsWith("https://") || storagePath.startsWith("http://")) {
    if (isForbiddenSupplierUrl(storagePath)) {
      return "";
    }
    return rewriteR2DevImageUrl(storagePath, r2Base);
  }

  if (bucket === "cloudflare-r2") {
    if (!r2Base) return "";
    const cleanKey = storagePath
      .replace(/^\/+/, "")
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    return `${r2Base}/${cleanKey}`;
  }

  const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const cleanPath = storagePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${baseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${cleanPath}`;
}

interface RawProductRow {
  id: string;
  title: string;
  slug: string;
  brand: string | null;
  category: string | null;
  description: string | null;
  attributes: ProductAttributes | null;
  published_at: string | null;
  created_at: string;
}

interface RawPublicImageRow {
  id: string;
  product_id: string;
  storage_bucket: string;
  storage_path: string;
  alt_text: string | null;
  sort_order: number;
}

interface RawOfferSummaryRow {
  product_id: string;
  offer_count: number;
  available_count: number;
  min_price: number | string | null;
  max_price: number | string | null;
  currency: string;
  availability: OfferAvailability;
}

async function hydratePublicProducts(
  rows: RawProductRow[]
): Promise<PublicCatalogProduct[]> {
  if (rows.length === 0) return [];

  const supabase = createPublicClient();
  const ids = rows.map((r) => r.id);

  const [imagesRes, offersRes] = await Promise.all([
    supabase.rpc("get_public_product_images", { p_product_ids: ids }),
    supabase.rpc("get_public_product_offer_summaries", { p_product_ids: ids }),
  ]);

  const imagesByProduct = new Map<string, PublicProductImage[]>();
  for (const img of (imagesRes.data as RawPublicImageRow[] | null) ?? []) {
    const resolvedUrl = buildPublicImageUrl(
      img.storage_bucket,
      img.storage_path
    );
    if (!resolvedUrl) continue;
    const list = imagesByProduct.get(img.product_id) ?? [];
    list.push({
      id: img.id,
      productId: img.product_id,
      url: resolvedUrl,
      altText: img.alt_text,
      sortOrder: img.sort_order,
    });
    imagesByProduct.set(img.product_id, list);
  }

  const offersByProduct = new Map<string, PublicOfferSummary>();
  for (const off of (offersRes.data as RawOfferSummaryRow[] | null) ?? []) {
    offersByProduct.set(off.product_id, {
      productId: off.product_id,
      offerCount: Number(off.offer_count ?? 0),
      availableCount: Number(off.available_count ?? 0),
      minPrice: off.min_price !== null ? Number(off.min_price) : null,
      maxPrice: off.max_price !== null ? Number(off.max_price) : null,
      currency: off.currency || "CNY",
      availability: off.availability || "unknown",
    });
  }

  return rows.map((row) => {
    const images = imagesByProduct.get(row.id) ?? [];
    return {
      id: row.id,
      title: row.title,
      slug: row.slug,
      brand: row.brand,
      category: row.category,
      description: row.description,
      attributes:
        row.attributes && typeof row.attributes === "object" && !Array.isArray(row.attributes)
          ? row.attributes
          : {},
      publishedAt: row.published_at,
      createdAt: row.created_at,
      primaryImage: images[0] ?? null,
      images,
      offerSummary: offersByProduct.get(row.id) ?? null,
    };
  });
}

export async function getPublicCatalogFacets(): Promise<{
  categories: { name: string; count: number }[];
  brands: { name: string; count: number }[];
  colors: { name: string; count: number }[];
  fits: { name: string; count: number }[];
  materials: { name: string; count: number }[];
  totalPublished: number;
}> {
  "use cache";
  cacheLife("minutes");
  cacheTag("public-catalog");

  const supabase = createPublicClient();
  const { data, count } = await supabase
    .from("products")
    .select("category, brand, attributes", { count: "exact" })
    .eq("status", "published")
    .limit(1000);

  const categoryCounts = new Map<string, number>();
  const brandCounts = new Map<string, number>();
  const colorCounts = new Map<string, number>();
  const fitCounts = new Map<string, number>();
  const materialCounts = new Map<string, number>();

  for (const row of data ?? []) {
    if (row.category) {
      categoryCounts.set(row.category, (categoryCounts.get(row.category) ?? 0) + 1);
    }
    if (row.brand) {
      brandCounts.set(row.brand, (brandCounts.get(row.brand) ?? 0) + 1);
    }
    const attrs = row.attributes as Record<string, unknown> | null;
    if (attrs && typeof attrs === "object") {
      if (typeof attrs.color === "string" && attrs.color.trim()) {
        const v = attrs.color.trim();
        colorCounts.set(v, (colorCounts.get(v) ?? 0) + 1);
      }
      if (typeof attrs.fit === "string" && attrs.fit.trim()) {
        const v = attrs.fit.trim();
        fitCounts.set(v, (fitCounts.get(v) ?? 0) + 1);
      }
      if (typeof attrs.material === "string" && attrs.material.trim()) {
        const v = attrs.material.trim();
        materialCounts.set(v, (materialCounts.get(v) ?? 0) + 1);
      }
    }
  }

  const sortFacets = (m: Map<string, number>) =>
    Array.from(m.entries())
      .map(([name, c]) => ({ name, count: c }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    categories: sortFacets(categoryCounts),
    brands: sortFacets(brandCounts),
    colors: sortFacets(colorCounts),
    fits: sortFacets(fitCounts),
    materials: sortFacets(materialCounts),
    totalPublished: count ?? 0,
  };
}

export async function getHomepageData(): Promise<{
  featuredProducts: PublicCatalogProduct[];
  recentProducts: PublicCatalogProduct[];
  categories: { name: string; count: number }[];
  brands: { name: string; count: number }[];
  totalPublished: number;
}> {
  "use cache";
  cacheLife("minutes");
  cacheTag("public-catalog");

  const supabase = createPublicClient();

  const [{ data: recentRows }, facets] = await Promise.all([
    supabase
      .from("products")
      .select(
        "id, title, slug, brand, category, description, attributes, published_at, created_at"
      )
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(12),
    getPublicCatalogFacets(),
  ]);

  const hydrated = await hydratePublicProducts((recentRows as RawProductRow[]) ?? []);

  // Featured products prioritize items with active offers or images, falling back to recent items
  const featuredProducts = [...hydrated]
    .sort((a, b) => {
      const aScore =
        (a.primaryImage ? 2 : 0) + ((a.offerSummary?.offerCount ?? 0) > 0 ? 3 : 0);
      const bScore =
        (b.primaryImage ? 2 : 0) + ((b.offerSummary?.offerCount ?? 0) > 0 ? 3 : 0);
      return bScore - aScore;
    })
    .slice(0, 4);

  return {
    featuredProducts,
    recentProducts: hydrated.slice(0, 8),
    categories: facets.categories.slice(0, 8),
    brands: facets.brands.slice(0, 12),
    totalPublished: facets.totalPublished,
  };
}

export async function searchPublicCatalog(
  params: CatalogSearchParams
): Promise<PaginatedCatalogResult> {
  "use cache";
  cacheLife("minutes");
  cacheTag("public-catalog");

  const supabase = createPublicClient();
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.min(48, Math.max(1, Math.floor(params.pageSize ?? 12)));
  const sort: CatalogSortOption = params.sort ?? "newest";
  const safeQuery = params.q ? escapePostgrestSearchTerm(params.q) : "";
  const category = params.category?.trim() || "";
  const brand = params.brand?.trim() || "";
  const color = params.color?.trim() || "";
  const fit = params.fit?.trim() || "";
  const material = params.material?.trim() || "";
  const needsClientOfferSortOrFilter =
    sort === "price_asc" ||
    sort === "price_desc" ||
    params.availability === "available";

  let query = supabase
    .from("products")
    .select(
      "id, title, slug, brand, category, description, attributes, published_at, created_at",
      { count: "exact" }
    )
    .eq("status", "published");

  if (category) {
    query = query.eq("category", category);
  }
  if (brand) {
    query = query.eq("brand", brand);
  }
  if (color) {
    query = query.contains("attributes", { color });
  }
  if (fit) {
    query = query.contains("attributes", { fit });
  }
  if (material) {
    query = query.contains("attributes", { material });
  }
  if (safeQuery) {
    const pattern = `%${safeQuery}%`;
    query = query.or(
      `title.ilike.${pattern},brand.ilike.${pattern},category.ilike.${pattern},description.ilike.${pattern}`
    );
  }

  if (sort === "title_asc") {
    query = query.order("title", { ascending: true });
  } else {
    query = query.order("created_at", { ascending: false });
  }

  if (!needsClientOfferSortOrFilter) {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, count, error } = await query.range(from, to);

    if (error) {
      throw new Error(`Catalog query failed: ${error.message}`);
    }

    const total = count ?? 0;
    const items = await hydratePublicProducts((data as RawProductRow[]) ?? []);
    return {
      items,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  // Price sort or availability filter requires anonymized offer summaries
  const { data, error } = await query.limit(500);
  if (error) {
    throw new Error(`Catalog query failed: ${error.message}`);
  }

  let hydrated = await hydratePublicProducts((data as RawProductRow[]) ?? []);

  if (params.availability === "available") {
    hydrated = hydrated.filter(
      (item) => (item.offerSummary?.availableCount ?? 0) > 0
    );
  }

  if (sort === "price_asc") {
    hydrated.sort((a, b) => {
      const pa = a.offerSummary?.minPrice ?? Number.POSITIVE_INFINITY;
      const pb = b.offerSummary?.minPrice ?? Number.POSITIVE_INFINITY;
      return pa - pb;
    });
  } else if (sort === "price_desc") {
    hydrated.sort((a, b) => {
      const pa = a.offerSummary?.minPrice ?? Number.NEGATIVE_INFINITY;
      const pb = b.offerSummary?.minPrice ?? Number.NEGATIVE_INFINITY;
      return pb - pa;
    });
  }

  const total = hydrated.length;
  const start = (page - 1) * pageSize;
  return {
    items: hydrated.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getPublicProductBySlug(slug: string): Promise<{
  product: PublicCatalogProduct;
  related: PublicCatalogProduct[];
} | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("public-catalog");
  cacheTag(`product:${slug}`);

  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return null;

  const supabase = createPublicClient();
  const { data: row, error } = await supabase
    .from("products")
    .select(
      "id, title, slug, brand, category, description, attributes, published_at, created_at"
    )
    .eq("status", "published")
    .eq("slug", cleanSlug)
    .maybeSingle();

  if (error || !row) {
    return null;
  }

  const [product] = await hydratePublicProducts([row as RawProductRow]);

  let relatedQuery = supabase
    .from("products")
    .select(
      "id, title, slug, brand, category, description, attributes, published_at, created_at"
    )
    .eq("status", "published")
    .neq("id", product.id)
    .order("created_at", { ascending: false })
    .limit(4);

  if (product.category) {
    relatedQuery = relatedQuery.eq("category", product.category);
  }

  const { data: relatedRows } = await relatedQuery;
  const related = await hydratePublicProducts(
    (relatedRows as RawProductRow[]) ?? []
  );

  return { product, related };
}
