function slugifySegment(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface RawYupooJsonItem {
  title?: unknown;
  album_url?: unknown;
  price_cny?: unknown;
  price?: unknown;
  raw_links?: unknown;
  description?: unknown;
  cover_image?: unknown;
  images?: unknown;
  brand?: unknown;
  category?: unknown;
  attributes?: unknown;
}

export interface SanitizedJsonImportItem {
  /** Clean customer-safe product title (no supplier/Yupoo/Weidian names, URLs, or P180 tags) */
  publicTitle: string;
  /** Clean customer-safe description (no Weidian/Taobao/Yupoo links or W2C lines) */
  publicDescription: string | null;
  /** Deterministic album external ID */
  externalId: string;
  /** Confidential admin-only Yupoo album URL */
  confidentialAlbumUrl: string;
  /** Original raw seller title for admin reference */
  confidentialRawTitle: string;
  /** Original raw seller description for admin reference */
  confidentialRawDescription: string | null;
  /** Confidential admin-only Weidian / Taobao / Tmall / 1688 purchase links */
  confidentialPurchaseLinks: string[];
  /** Extracted numeric price in CNY (if present) */
  priceCny: number | null;
  /** Customer-safe R2 / non-supplier CDN image URLs ONLY */
  safePublicImageUrls: string[];
  /** Count of raw Yupoo/supplier image URLs rejected from public display */
  blockedSupplierImageCount: number;
  brand: string | null;
  category: string | null;
  attributes: Record<string, string | number | boolean | string[]>;
}

const FORBIDDEN_PUBLIC_HOST_SUFFIXES = [
  "yupoo.com",
  "weidian.com",
  "koudai.com",
  "taobao.com",
  "tmall.com",
  "1688.com",
  "alicdn.com",
  "geilicdn.com",
  "findqc.com",
];

// Matches user's Python PRICE_PATTERN: P180, ¥220, 220¥, CNY 150, RMB 200
const YUPOO_PRICE_REGEX =
  /(?:¥|￥|CNY\s*|RMB\s*|\bP)\s*(\d{1,6}(?:\.\d{1,2})?)|(\d{1,6}(?:\.\d{1,2})?)\s*(?:¥|￥|CNY|RMB|元)/i;

const PURCHASE_LINK_REGEX =
  /https?:\/\/[^\s"'<>]*(?:weidian\.com|taobao\.com|tmall\.com|1688\.com)[^\s"'<>]*/gi;

export function isForbiddenSupplierUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return true;
    const host = parsed.hostname.toLowerCase();
    return FORBIDDEN_PUBLIC_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return true;
  }
}

export function extractYupooPriceCny(
  explicitPrice: unknown,
  title: string,
  description: string
): number | null {
  if (
    explicitPrice !== null &&
    explicitPrice !== undefined &&
    String(explicitPrice).trim() !== ""
  ) {
    const num = Number(String(explicitPrice).trim());
    if (Number.isFinite(num) && num >= 0 && num <= 1_000_000) {
      return Math.round(num * 100) / 100;
    }
  }

  const combined = `${title}\n${description}`;
  const match = combined.match(YUPOO_PRICE_REGEX);
  if (!match) return null;
  const rawNum = Number(match[1] ?? match[2]);
  return Number.isFinite(rawNum) && rawNum >= 0
    ? Math.round(rawNum * 100) / 100
    : null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scrubs ALL URLs, marketplace names (Yupoo, Weidian, Taobao, Tmall, 1688),
 * W2C prompts, and supplier names/slugs so public customers see ONLY clean product info.
 */
export function scrubConfidentialTextForPublic(
  rawText: string,
  extraForbiddenTerms: string[] = []
): string {
  let text = rawText;

  // 1. Remove any http(s):// or www. URLs
  text = text.replace(/https?:\/\/\S+/gi, " ");
  text = text.replace(/\bwww\.\S+/gi, " ");

  // 2. Remove bare domain mentions of supplier/marketplace platforms
  text = text.replace(
    /\b[a-z0-9.-]*\b(?:yupoo|weidian|taobao|tmall|1688|findqc)\b[a-z0-9./?=&_-]*/gi,
    " "
  );

  // 3. Remove marketplace keywords & W2C / link labels in English & Chinese
  text = text.replace(
    /\b(?:w2c|buy\s*link|purchase\s*link|taobao\s*link|weidian\s*link|yupoo|weidian|taobao|tmall|1688)\b\s*[:：-]*/gi,
    " "
  );
  text = text.replace(/(?:微店|淘宝|天猫|相册|链接)\s*[:：-]*/g, " ");

  // 4. Remove supplier-specific name / slug tokens (e.g. "firerep", "fire-0001")
  for (const term of extraForbiddenTerms) {
    const cleanedTerm = term.trim();
    if (cleanedTerm.length >= 3) {
      text = text.replace(new RegExp(escapeRegExp(cleanedTerm), "gi"), " ");
    }
  }

  return text;
}

export function sanitizePublicTitle(
  rawTitle: string,
  fallbackId: string,
  extraForbiddenTerms: string[] = []
): string {
  let title = scrubConfidentialTextForPublic(rawTitle, extraForbiddenTerms);

  // Strip seller shorthand price tokens from public title (e.g. "P180", "¥220", "220¥", "【P260】")
  title = title.replace(
    /[\[【(]?\s*(?:(?:¥|￥|CNY\s*|RMB\s*|\bP)\s*\d{1,6}(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?\s*(?:¥|￥|CNY|RMB|元))\s*[\]】)]?/gi,
    " "
  );

  title = title
    .replace(/\s+/g, " ")
    .replace(/^[\s\-|:/【】[\]()]+|[\s\-|:/【】[\]()]+$/g, "")
    .trim()
    .slice(0, 200);

  return title.length >= 2 ? title : `Catalog Item ${fallbackId}`;
}

export function sanitizePublicDescription(
  rawDescription: string,
  extraForbiddenTerms: string[] = []
): string | null {
  if (!rawDescription || !rawDescription.trim()) return null;

  const lines = rawDescription
    .split(/\r?\n/)
    .map((line) => {
      const scrubbed = scrubConfidentialTextForPublic(
        line,
        extraForbiddenTerms
      )
        .replace(/^\s*(?:link|url|buy|order|shop)\s*[:：-]\s*$/i, "")
        .replace(/\s+/g, " ")
        .trim();
      return scrubbed;
    })
    .filter((line) => line.length >= 2);

  const joined = lines.join("\n").trim().slice(0, 5000);
  return joined.length > 0 ? joined : null;
}

export function extractAlbumIdFromUrl(
  albumUrl: string,
  fallbackIndex: number
): string {
  const match = albumUrl.match(/\/albums\/(\d+)/i);
  if (match) return match[1];
  const slug = slugifySegment(albumUrl).slice(-16);
  return slug || `item-${fallbackIndex}`;
}

export function normalizeAndSanitizeYupooJsonItem(
  raw: RawYupooJsonItem,
  index: number,
  supplierForbiddenTerms: string[] = []
): SanitizedJsonImportItem | { error: string } {
  const albumUrl =
    typeof raw.album_url === "string" ? raw.album_url.trim() : "";
  if (!albumUrl || !albumUrl.startsWith("https://")) {
    return {
      error: `Item #${index + 1}: missing or non-HTTPS "album_url"`,
    };
  }

  const rawTitle = typeof raw.title === "string" ? raw.title.trim() : "";
  const rawDescription =
    typeof raw.description === "string" ? raw.description.trim() : "";

  const externalId = extractAlbumIdFromUrl(albumUrl, index + 1);
  const priceCny = extractYupooPriceCny(
    raw.price_cny ?? raw.price,
    rawTitle,
    rawDescription
  );

  // Collect confidential purchase links from raw_links array AND any embedded links in description
  const linkSet = new Set<string>();
  if (Array.isArray(raw.raw_links)) {
    for (const l of raw.raw_links) {
      if (typeof l === "string" && l.trim().startsWith("http")) {
        linkSet.add(l.trim());
      }
    }
  }
  for (const matchedLink of rawDescription.match(PURCHASE_LINK_REGEX) ?? []) {
    linkSet.add(matchedLink.trim());
  }

  // Filter images: ONLY allow customer-safe R2 / non-supplier HTTPS URLs into public catalog!
  const candidateImages: string[] = [];
  if (typeof raw.cover_image === "string" && raw.cover_image.trim()) {
    candidateImages.push(raw.cover_image.trim());
  }
  if (Array.isArray(raw.images)) {
    for (const img of raw.images) {
      if (typeof img === "string" && img.trim()) {
        candidateImages.push(img.trim());
      }
    }
  }

  const safeImageSet = new Set<string>();
  let blockedSupplierImageCount = 0;

  for (const imgUrl of candidateImages) {
    if (isForbiddenSupplierUrl(imgUrl)) {
      blockedSupplierImageCount++;
      continue;
    }
    safeImageSet.add(imgUrl);
  }

  const publicTitle = sanitizePublicTitle(
    rawTitle,
    externalId,
    supplierForbiddenTerms
  );
  const publicDescription = sanitizePublicDescription(
    rawDescription,
    supplierForbiddenTerms
  );

  const brand =
    typeof raw.brand === "string" && raw.brand.trim()
      ? scrubConfidentialTextForPublic(
          raw.brand.trim(),
          supplierForbiddenTerms
        )
          .trim()
          .slice(0, 100) || null
      : null;

  const category =
    typeof raw.category === "string" && raw.category.trim()
      ? raw.category.trim().slice(0, 100)
      : null;

  const attributes: Record<string, string | number | boolean | string[]> = {};
  if (
    raw.attributes &&
    typeof raw.attributes === "object" &&
    !Array.isArray(raw.attributes)
  ) {
    for (const [k, v] of Object.entries(
      raw.attributes as Record<string, unknown>
    )) {
      if (typeof v === "string" && !isForbiddenSupplierUrl(v)) {
        attributes[k.slice(0, 48)] = scrubConfidentialTextForPublic(
          v,
          supplierForbiddenTerms
        )
          .trim()
          .slice(0, 200);
      } else if (typeof v === "number" || typeof v === "boolean") {
        attributes[k.slice(0, 48)] = v;
      }
    }
  }

  return {
    publicTitle,
    publicDescription,
    externalId,
    confidentialAlbumUrl: albumUrl,
    confidentialRawTitle: rawTitle || publicTitle,
    confidentialRawDescription: rawDescription || null,
    confidentialPurchaseLinks: Array.from(linkSet),
    priceCny,
    safePublicImageUrls: Array.from(safeImageSet).slice(0, 16),
    blockedSupplierImageCount,
    brand,
    category,
    attributes,
  };
}
