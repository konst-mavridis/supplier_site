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

const FINDQC_DOMAINS = ["findqc.com"];

export class FindQcAdapter implements SourceAdapter {
  readonly platform = "findqc" as const;

  validateOrigin(baseUrl: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new AdapterComplianceError("Invalid FindQC base URL", "INVALID_URL");
    }

    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      !(host === "findqc.com" || host.endsWith(".findqc.com"))
    ) {
      throw new AdapterComplianceError(
        "Supplier URL must be an authorized HTTPS FindQC domain",
        "INVALID_FINDQC_ORIGIN"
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
    const body = await client.getText(originUrl.toString(), FINDQC_DOMAINS, ctx);

    const seen = new Map<string, DiscoveredSourceItem>();

    // Support authorized JSON catalog responses if endpoint serves JSON
    const trimmed = body.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsedJson = JSON.parse(trimmed) as unknown;
        const list = Array.isArray(parsedJson)
          ? parsedJson
          : Array.isArray((parsedJson as { items?: unknown[] })?.items)
            ? ((parsedJson as { items: unknown[] }).items)
            : Array.isArray((parsedJson as { data?: unknown[] })?.data)
              ? ((parsedJson as { data: unknown[] }).data)
              : [];

        for (const entry of list) {
          if (seen.size >= ctx.maxItems) break;
          if (!entry || typeof entry !== "object") continue;
          const rec = entry as Record<string, unknown>;
          const id = String(rec.id ?? rec.itemId ?? rec.external_id ?? "").trim();
          if (!id || seen.has(id)) continue;
          const itemUrl =
            typeof rec.url === "string" && rec.url.startsWith("https://")
              ? rec.url
              : new URL(`/detail/${encodeURIComponent(id)}`, originUrl.origin).toString();
          seen.set(id, {
            externalId: id,
            sourceUrl: itemUrl,
            titleHint: typeof rec.title === "string" ? rec.title : undefined,
            rawMeta: rec,
          });
        }

        if (seen.size > 0) {
          return Array.from(seen.values());
        }
      } catch {
        // Fall through to HTML link discovery
      }
    }

    // Standard HTML item link discovery (/detail/<id>, /item/<id>, or /product/<id>)
    const linkRegex =
      /<a\b[^>]*href=["']([^"']*\/(?:detail|item|product)\/([a-zA-Z0-9_-]+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;

    let match: RegExpExecArray | null;
    while ((match = linkRegex.exec(body)) !== null) {
      if (seen.size >= ctx.maxItems) break;
      const rawHref = decodeHtmlEntities(match[1]);
      const itemId = match[2];
      if (seen.has(itemId)) continue;

      const resolved = new URL(rawHref, originUrl.origin);
      resolved.hash = "";

      seen.set(itemId, {
        externalId: itemId,
        sourceUrl: resolved.toString(),
        titleHint: stripHtmlTags(match[3]) || undefined,
      });
    }

    return Array.from(seen.values());
  }

  async extract(
    item: DiscoveredSourceItem,
    supplier: SupplierRecord,
    ctx: AdapterContext
  ): Promise<ExtractedSourceProduct> {
    // If discovery already yielded a rich authorized JSON item record, normalize directly
    if (item.rawMeta && typeof item.rawMeta.title === "string") {
      const rec = item.rawMeta;
      const rawPrice = Number(rec.price);
      const images = Array.isArray(rec.images)
        ? rec.images.filter((u): u is string => typeof u === "string" && u.startsWith("https://"))
        : [];
      return {
        externalId: item.externalId,
        sourceUrl: item.sourceUrl,
        title: String(rec.title),
        description:
          typeof rec.description === "string" ? rec.description : null,
        brand:
          typeof rec.brand === "string"
            ? rec.brand
            : supplier.sync_config?.defaultBrand ?? null,
        category:
          typeof rec.category === "string"
            ? rec.category
            : supplier.sync_config?.defaultCategory ?? null,
        price: Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null,
        currency:
          typeof rec.currency === "string" && /^[A-Z]{3}$/.test(rec.currency)
            ? rec.currency
            : supplier.sync_config?.defaultCurrency ?? "CNY",
        availability:
          rec.availability === "available" || rec.availability === "unavailable"
            ? rec.availability
            : "available",
        attributes:
          rec.attributes &&
          typeof rec.attributes === "object" &&
          !Array.isArray(rec.attributes)
            ? (rec.attributes as Record<string, string | number | boolean | string[]>)
            : {},
        imageUrls: images.slice(0, 8),
        rawData: { platform: "findqc", itemId: item.externalId },
      };
    }

    const client = new CompliantHttpClient(ctx.fetchFn);
    const html = await client.getText(item.sourceUrl, FINDQC_DOMAINS, ctx);

    // Check JSON-LD Product block if present
    let ldProduct: Record<string, unknown> | null = null;
    const ldMatch = html.match(
      /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i
    );
    if (ldMatch) {
      try {
        const parsed = JSON.parse(ldMatch[1].trim()) as Record<string, unknown>;
        if (parsed && parsed["@type"] === "Product") {
          ldProduct = parsed;
        }
      } catch {
        ldProduct = null;
      }
    }

    const h1Match =
      html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ??
      html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i);

    const title =
      (typeof ldProduct?.name === "string" && ldProduct.name.trim()) ||
      (h1Match ? stripHtmlTags(h1Match[1]) : "") ||
      item.titleHint ||
      `FindQC Item ${item.externalId}`;

    const descMatch = html.match(
      /<meta\s+(?:name|property)=["'](?:og:)?description["']\s+content=["']([^"']+)["']/i
    );
    const description =
      (typeof ldProduct?.description === "string" && ldProduct.description.trim()) ||
      (descMatch ? decodeHtmlEntities(descMatch[1]) : null);

    const offersObj =
      ldProduct?.offers && typeof ldProduct.offers === "object"
        ? (ldProduct.offers as Record<string, unknown>)
        : null;

    const ldPrice = offersObj ? Number(offersObj.price) : Number.NaN;
    const fallbackPrice = extractPriceFromText(`${title} ${description ?? ""} ${html.slice(0, 6000)}`);

    const price =
      Number.isFinite(ldPrice) && ldPrice >= 0 ? ldPrice : fallbackPrice.price;
    const currency =
      offersObj &&
      typeof offersObj.priceCurrency === "string" &&
      /^[A-Z]{3}$/.test(offersObj.priceCurrency)
        ? offersObj.priceCurrency
        : supplier.sync_config?.defaultCurrency ?? fallbackPrice.currency;

    const brandObj = ldProduct?.brand;
    const ldBrand =
      typeof brandObj === "string"
        ? brandObj
        : brandObj && typeof brandObj === "object" && typeof (brandObj as { name?: unknown }).name === "string"
          ? ((brandObj as { name: string }).name)
          : null;

    const imageSet = new Set<string>();
    if (typeof ldProduct?.image === "string" && ldProduct.image.startsWith("https://")) {
      imageSet.add(ldProduct.image);
    } else if (Array.isArray(ldProduct?.image)) {
      for (const img of ldProduct.image) {
        if (typeof img === "string" && img.startsWith("https://")) {
          imageSet.add(img);
        }
      }
    }

    const ogImgMatch = html.match(
      /<meta\s+property=["']og:image["']\s+content=["'](https:\/\/[^"']+)["']/i
    );
    if (ogImgMatch) {
      imageSet.add(decodeHtmlEntities(ogImgMatch[1]));
    }

    return {
      externalId: item.externalId,
      sourceUrl: item.sourceUrl,
      title,
      description,
      brand: ldBrand ?? supplier.sync_config?.defaultBrand ?? null,
      category:
        (typeof ldProduct?.category === "string" ? ldProduct.category : null) ??
        supplier.sync_config?.defaultCategory ??
        null,
      price,
      currency,
      availability: price !== null ? "available" : "unknown",
      attributes: typeof ldProduct?.sku === "string" ? { model_code: ldProduct.sku } : {},
      imageUrls: Array.from(imageSet).slice(0, 8),
      rawData: {
        platform: "findqc",
        itemId: item.externalId,
      },
    };
  }
}
