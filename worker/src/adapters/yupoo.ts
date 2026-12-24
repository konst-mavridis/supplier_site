import {
  AdapterComplianceError,
  type AdapterContext,
  CompliantHttpClient,
  type DiscoveredSourceItem,
  type ExtractedSourceProduct,
  type SourceAdapter,
  type SupplierRecord,
  decodeHtmlEntities,
  extractPriceFromText,
  stripHtmlTags,
} from "./types";

const YUPOO_DOMAINS = ["yupoo.com"];

/**
 * Normalizes a Yupoo album URL while preserving the mandatory `uid` query parameter
 * required by `*.x.yupoo.com` multi-tenant album routes (without `?uid=1`,
 * `*.x.yupoo.com/albums/<id>` returns HTTP 404).
 */
export function buildCanonicalYupooAlbumUrl(
  rawHref: string,
  originUrl: URL
): string {
  const resolved = new URL(rawHref, originUrl.origin);
  const uid =
    resolved.searchParams.get("uid") ??
    (resolved.hostname.toLowerCase().endsWith(".x.yupoo.com") ? "1" : null);

  resolved.search = "";
  resolved.hash = "";

  if (uid) {
    resolved.searchParams.set("uid", uid);
  }

  return resolved.toString();
}

function normalizeYupooImageUrl(raw: string): string {
  const trimmed = decodeHtmlEntities(raw.trim());
  if (trimmed.startsWith("//")) {
    return `https:${trimmed}`;
  }
  return trimmed.replace(/^http:/i, "https:");
}

function extractPhotoDedupeKey(imageUrl: string): string {
  // photo.yupoo.com/<store>/<photoHash>/<size>.jpg -> deduplicate by <store>/<photoHash>
  try {
    const u = new URL(imageUrl);
    const parts = u.pathname.split("/").filter(Boolean);
    if (u.hostname.toLowerCase().includes("yupoo.com") && parts.length >= 3) {
      return `${parts[0]}/${parts[1]}`.toLowerCase();
    }
  } catch {
    // ignore
  }
  return imageUrl.toLowerCase();
}

export class YupooAdapter implements SourceAdapter {
  readonly platform = "yupoo" as const;

  validateOrigin(baseUrl: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new AdapterComplianceError("Invalid Yupoo base URL", "INVALID_URL");
    }

    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      !(host === "yupoo.com" || host.endsWith(".yupoo.com"))
    ) {
      throw new AdapterComplianceError(
        "Supplier URL must be an authorized HTTPS Yupoo domain",
        "INVALID_YUPOO_ORIGIN"
      );
    }

    return parsed;
  }

  async discover(
    supplier: SupplierRecord,
    ctx: AdapterContext
  ): Promise<DiscoveredSourceItem[]> {
    const originUrl = this.validateOrigin(supplier.base_url);
    const client = new CompliantHttpClient(ctx.fetchFn);

    const albumsEntryUrl =
      originUrl.pathname.includes("/albums") ||
      originUrl.pathname.includes("/categories")
        ? originUrl.toString()
        : new URL("/albums", originUrl.origin).toString();

    const html = await client.getText(albumsEntryUrl, YUPOO_DOMAINS, ctx);
    const seen = new Map<string, DiscoveredSourceItem>();

    // Match standard authorized Yupoo album anchors: href="/albums/123456?uid=1..."
    const anchorRegex =
      /<a\b[^>]*href=["']([^"']*\/albums\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;

    let match: RegExpExecArray | null;
    while ((match = anchorRegex.exec(html)) !== null) {
      if (seen.size >= ctx.maxItems) break;

      const rawHref = decodeHtmlEntities(match[1]);
      const albumId = match[2];
      const innerHtml = match[3];

      if (seen.has(albumId)) continue;

      const canonicalAlbumUrl = buildCanonicalYupooAlbumUrl(rawHref, originUrl);

      const titleAttrMatch = match[0].match(/\btitle=["']([^"']+)["']/i);
      const textHint = stripHtmlTags(innerHtml);
      const titleHint = titleAttrMatch
        ? decodeHtmlEntities(titleAttrMatch[1])
        : textHint || undefined;

      // Capture album cover thumbnail if present inside the album card anchor
      const coverMatch = innerHtml.match(
        /(?:data-origin-src|data-src|src)=["']((?:https?:)?\/\/[a-z0-9.-]*yupoo\.com\/[^"'\s]+)["']/i
      );
      const thumbnailHint = coverMatch
        ? normalizeYupooImageUrl(coverMatch[1])
        : undefined;

      seen.set(albumId, {
        externalId: albumId,
        sourceUrl: canonicalAlbumUrl,
        titleHint,
        thumbnailHint,
      });
    }

    return Array.from(seen.values());
  }

  async extract(
    item: DiscoveredSourceItem,
    supplier: SupplierRecord,
    ctx: AdapterContext
  ): Promise<ExtractedSourceProduct> {
    const client = new CompliantHttpClient(ctx.fetchFn);
    const html = await client.getText(item.sourceUrl, YUPOO_DOMAINS, ctx);

    // Extract album title reliably across nested <span data-name="...">, <h2>, og:title, or <title>
    const dataNameMatch = html.match(
      /showalbumheader__gallerytitle[\s\S]{0,300}?\bdata-name=["']([^"']+)["']/i
    );
    const h2GalleryMatch = html.match(
      /<h[12][^>]*class=["'][^"']*showalbumheader__gallerytitle[^"']*["'][^>]*>([\s\S]*?)<\/h[12]>/i
    );
    const spanGalleryMatch = html.match(
      /class=["'][^"']*showalbumheader__gallerytitle[^"']*["'][^>]*>([^<]+)</i
    );
    const ogTitleMatch = html.match(
      /<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i
    );
    const docTitleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

    const candidateTitles = [
      dataNameMatch ? decodeHtmlEntities(dataNameMatch[1]) : "",
      h2GalleryMatch ? stripHtmlTags(h2GalleryMatch[1]) : "",
      spanGalleryMatch ? decodeHtmlEntities(spanGalleryMatch[1]) : "",
      ogTitleMatch ? decodeHtmlEntities(ogTitleMatch[1]) : "",
      docTitleMatch ? stripHtmlTags(docTitleMatch[1]) : "",
    ]
      .map((t) => t.replace(/\s*\|\s*Yupoo.*$/i, "").trim())
      .filter((t) => t.length > 0 && t.toLowerCase() !== "yupoo");

    const rawTitle =
      candidateTitles[0] || item.titleHint || `Album ${item.externalId}`;

    const subtitleMatch =
      html.match(
        /class=["'][^"']*showalbumheader__gallerysubtitle[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
      ) ??
      html.match(
        /<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i
      );

    const description = subtitleMatch
      ? stripHtmlTags(subtitleMatch[1]) || null
      : null;

    const combinedText = `${rawTitle} ${description ?? ""}`;
    const priceInfo = extractPriceFromText(combinedText);

    const attributes: Record<string, string | number | boolean | string[]> = {};
    const codeMatch = combinedText.match(
      /\b(?:code|sku|style|item|model)\s*[:#-]?\s*([A-Z0-9][A-Z0-9_-]{2,24})\b/i
    );
    if (codeMatch) {
      attributes.model_code = codeMatch[1].toUpperCase();
    }

    const sizeMatch = combinedText.match(
      /\b(?:sizes?|sz)\s*[:#-]?\s*([A-Z0-9,\s/-]{2,30})/i
    );
    if (sizeMatch) {
      attributes.sizes = sizeMatch[1].trim();
    }

    // Prioritize highest-resolution `data-origin-src`, then `data-src`, then `src`,
    // deduplicating by Yupoo photo hash folder so we don't grab small+big of the same photo.
    const photosByKey = new Map<string, string>();
    const attrPriority = ["data-origin-src", "data-src", "src"];

    for (const attr of attrPriority) {
      const regex = new RegExp(
        `${attr}=["']((?:https?:)?\\/\\/[a-z0-9.-]*yupoo\\.com\\/[^"'\\s]+?\\.(?:jpg|jpeg|png|webp)(?:\\?[^"'\\s]*)?)["']`,
        "gi"
      );
      let imgMatch: RegExpExecArray | null;
      while ((imgMatch = regex.exec(html)) !== null) {
        if (photosByKey.size >= 8) break;
        const normalizedImg = normalizeYupooImageUrl(imgMatch[1]);
        if (/avatar|icon|logo|qrcode|\/small\./i.test(normalizedImg)) continue;
        const key = extractPhotoDedupeKey(normalizedImg);
        if (!photosByKey.has(key)) {
          photosByKey.set(key, normalizedImg);
        }
      }
    }

    if (
      photosByKey.size === 0 &&
      item.thumbnailHint &&
      !/avatar|icon|logo/i.test(item.thumbnailHint)
    ) {
      photosByKey.set(
        extractPhotoDedupeKey(item.thumbnailHint),
        item.thumbnailHint
      );
    }

    const imageUrls = Array.from(photosByKey.values()).slice(0, 8);

    return {
      externalId: item.externalId,
      sourceUrl: item.sourceUrl,
      title: rawTitle,
      description,
      brand: supplier.sync_config?.defaultBrand ?? null,
      category: supplier.sync_config?.defaultCategory ?? null,
      price: priceInfo.price,
      currency:
        supplier.sync_config?.defaultCurrency ?? priceInfo.currency ?? "CNY",
      availability: priceInfo.price !== null ? "available" : "unknown",
      attributes,
      imageUrls,
      rawData: {
        platform: "yupoo",
        albumId: item.externalId,
        extractedImageCount: imageUrls.length,
      },
    };
  }
}
