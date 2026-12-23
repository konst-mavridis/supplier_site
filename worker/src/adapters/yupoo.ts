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

    const albumsEntryUrl = originUrl.pathname.includes("/albums")
      ? originUrl.toString()
      : new URL("/albums", originUrl.origin).toString();

    const html = await client.getText(albumsEntryUrl, YUPOO_DOMAINS, ctx);
    const seen = new Map<string, DiscoveredSourceItem>();

    // Match standard authorized Yupoo album anchors: href="/albums/123456..."
    const anchorRegex =
      /<a\b[^>]*href=["']([^"']*\/albums\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;

    let match: RegExpExecArray | null;
    while ((match = anchorRegex.exec(html)) !== null) {
      if (seen.size >= ctx.maxItems) break;

      const rawHref = decodeHtmlEntities(match[1]);
      const albumId = match[2];
      const innerHtml = match[3];

      if (seen.has(albumId)) continue;

      const resolved = new URL(rawHref, originUrl.origin);
      resolved.search = "";
      resolved.hash = "";

      const titleAttrMatch = match[0].match(/\btitle=["']([^"']+)["']/i);
      const textHint = stripHtmlTags(innerHtml);
      const titleHint = titleAttrMatch
        ? decodeHtmlEntities(titleAttrMatch[1])
        : textHint || undefined;

      seen.set(albumId, {
        externalId: albumId,
        sourceUrl: resolved.toString(),
        titleHint,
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

    // Extract album title from standard Yupoo title containers or <title>
    const galleryTitleMatch =
      html.match(
        /class=["'][^"']*showalbumheader__gallerytitle[^"']*["'][^>]*>([\s\S]*?)<\//i
      ) ??
      html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) ??
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

    const rawTitle = galleryTitleMatch
      ? stripHtmlTags(galleryTitleMatch[1]).replace(/\s*\|\s*Yupoo.*$/i, "").trim()
      : item.titleHint ?? `Album ${item.externalId}`;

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

    // Extract SKU / model code token if present (e.g., [ABC-123] or Code: XY99)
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

    // Extract permitted Yupoo photo URLs (data-origin-src or src on photo.yupoo.com)
    const imageSet = new Set<string>();
    const imgRegex =
      /(?:data-origin-src|data-src|src)=["']((?:https?:)?\/\/[a-z0-9.-]*yupoo\.com\/[^"'\s]+?\.(?:jpg|jpeg|png|webp))["']/gi;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRegex.exec(html)) !== null) {
      if (imageSet.size >= 8) break;
      const rawImg = imgMatch[1].startsWith("//")
        ? `https:${imgMatch[1]}`
        : imgMatch[1].replace(/^http:/i, "https:");
      // Skip tiny UI icons/avatars
      if (/avatar|icon|logo|small\./i.test(rawImg)) continue;
      imageSet.add(rawImg);
    }

    return {
      externalId: item.externalId,
      sourceUrl: item.sourceUrl,
      title: rawTitle || `Album ${item.externalId}`,
      description,
      brand: supplier.sync_config?.defaultBrand ?? null,
      category: supplier.sync_config?.defaultCategory ?? null,
      price: priceInfo.price,
      currency:
        supplier.sync_config?.defaultCurrency ?? priceInfo.currency ?? "CNY",
      availability: priceInfo.price !== null ? "available" : "unknown",
      attributes,
      imageUrls: Array.from(imageSet),
      rawData: {
        platform: "yupoo",
        albumId: item.externalId,
        extractedImageCount: imageSet.size,
      },
    };
  }
}
