import { createHash } from "node:crypto";
import type {
  ContactMethod,
  ImageLicenseStatus,
  OfferAvailability,
  ProductAttributes,
  ProductStatus,
  RequestStatus,
  SupplierPlatform,
  SupplierStatus,
} from "./types";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CURRENCY_REGEX = /^[A-Z]{3}$/;

export const ALLOWED_PLATFORMS: readonly SupplierPlatform[] = ["yupoo", "findqc"];
export const ALLOWED_SUPPLIER_STATUSES: readonly SupplierStatus[] = [
  "active",
  "paused",
  "disabled",
];
export const ALLOWED_PRODUCT_STATUSES: readonly ProductStatus[] = [
  "draft",
  "published",
  "archived",
];
export const ALLOWED_CONTACT_METHODS: readonly ContactMethod[] = [
  "email",
  "discord",
  "telegram",
  "whatsapp",
];
export const ALLOWED_REQUEST_STATUSES: readonly RequestStatus[] = [
  "pending",
  "processing",
  "completed",
  "rejected",
];
export const ALLOWED_OFFER_AVAILABILITIES: readonly OfferAvailability[] = [
  "available",
  "unavailable",
  "unknown",
];
export const ALLOWED_LICENSE_STATUSES: readonly ImageLicenseStatus[] = [
  "unverified",
  "approved",
  "restricted",
];

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

export function isValidSlug(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.length <= 140 && SLUG_REGEX.test(trimmed);
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export function sanitizeRedirectPath(
  next: string | null | undefined,
  fallback = "/"
): string {
  if (!next || typeof next !== "string") return fallback;
  const trimmed = next.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    /[\r\n\0]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

export function validateSupplierBaseUrl(
  rawUrl: string,
  platform: SupplierPlatform
): { ok: true; normalizedUrl: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) {
    return { ok: false, reason: "invalid_url" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "https_required" };
  }

  if (parsed.username || parsed.password || parsed.port) {
    return { ok: false, reason: "invalid_url_credentials_or_port" };
  }

  const host = parsed.hostname.toLowerCase();

  if (platform === "yupoo") {
    const allowed =
      host === "yupoo.com" ||
      host === "www.yupoo.com" ||
      host.endsWith(".yupoo.com");
    if (!allowed) {
      return { ok: false, reason: "invalid_yupoo_domain" };
    }
  } else if (platform === "findqc") {
    const allowed =
      host === "findqc.com" ||
      host === "www.findqc.com" ||
      host.endsWith(".findqc.com");
    if (!allowed) {
      return { ok: false, reason: "invalid_findqc_domain" };
    }
  } else {
    return { ok: false, reason: "unsupported_platform" };
  }

  parsed.hash = "";
  return { ok: true, normalizedUrl: parsed.toString() };
}

export function parseProductAttributesJson(
  raw: string | null | undefined
): { ok: true; attributes: ProductAttributes } | { ok: false; reason: string } {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: true, attributes: {} };
  }
  if (trimmed.length > 10_000) {
    return { ok: false, reason: "attributes_too_large" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, reason: "invalid_attributes_json" };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "attributes_must_be_object" };
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length > 40) {
    return { ok: false, reason: "too_many_attributes" };
  }

  const clean: ProductAttributes = {};
  for (const [rawKey, val] of entries) {
    const key = rawKey.trim();
    if (!key || key.length > 64) {
      return { ok: false, reason: "invalid_attribute_key" };
    }
    if (
      typeof val === "string" &&
      val.length <= 300
    ) {
      clean[key] = val.trim();
    } else if (typeof val === "number" && Number.isFinite(val)) {
      clean[key] = val;
    } else if (typeof val === "boolean") {
      clean[key] = val;
    } else if (
      Array.isArray(val) &&
      val.length <= 20 &&
      val.every((item) => typeof item === "string" && item.length <= 120)
    ) {
      clean[key] = (val as string[]).map((s) => s.trim()).filter(Boolean);
    } else {
      return { ok: false, reason: "invalid_attribute_value" };
    }
  }

  return { ok: true, attributes: clean };
}

export function validateProductFields(input: {
  title: string;
  slug: string;
  brand?: string;
  category?: string;
  description?: string;
  status?: string;
  attributesRaw?: string;
}):
  | {
      ok: true;
      data: {
        title: string;
        slug: string;
        brand: string | null;
        category: string | null;
        description: string | null;
        status: ProductStatus;
        attributes: ProductAttributes;
      };
    }
  | { ok: false; reason: string } {
  const title = input.title.trim();
  const slug = input.slug.trim().toLowerCase();
  const brand = (input.brand ?? "").trim();
  const category = (input.category ?? "").trim();
  const description = (input.description ?? "").trim();
  const status = (input.status ?? "draft").trim() as ProductStatus;

  if (title.length < 2 || title.length > 200) {
    return { ok: false, reason: "invalid_title" };
  }
  if (!isValidSlug(slug)) {
    return { ok: false, reason: "invalid_slug" };
  }
  if (brand.length > 100) {
    return { ok: false, reason: "invalid_brand" };
  }
  if (category.length > 100) {
    return { ok: false, reason: "invalid_category" };
  }
  if (description.length > 5000) {
    return { ok: false, reason: "invalid_description" };
  }
  if (!ALLOWED_PRODUCT_STATUSES.includes(status)) {
    return { ok: false, reason: "invalid_status" };
  }

  const attrResult = parseProductAttributesJson(input.attributesRaw);
  if (!attrResult.ok) {
    return attrResult;
  }

  return {
    ok: true,
    data: {
      title,
      slug,
      brand: brand || null,
      category: category || null,
      description: description || null,
      status,
      attributes: attrResult.attributes,
    },
  };
}

export function validateOfferFields(input: {
  priceRaw: string;
  currencyRaw: string;
  availabilityRaw: string;
  isVisible: boolean;
}):
  | {
      ok: true;
      data: {
        price: number | null;
        currency: string;
        availability: OfferAvailability;
        is_visible: boolean;
      };
    }
  | { ok: false; reason: string } {
  const priceTrimmed = input.priceRaw.trim();
  let price: number | null = null;
  if (priceTrimmed !== "") {
    const parsed = Number(priceTrimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000_000) {
      return { ok: false, reason: "invalid_price" };
    }
    price = Math.round(parsed * 100) / 100;
  }

  const currency = (input.currencyRaw.trim().toUpperCase() || "CNY");
  if (!CURRENCY_REGEX.test(currency)) {
    return { ok: false, reason: "invalid_currency" };
  }

  const availability = input.availabilityRaw.trim() as OfferAvailability;
  if (!ALLOWED_OFFER_AVAILABILITIES.includes(availability)) {
    return { ok: false, reason: "invalid_availability" };
  }

  return {
    ok: true,
    data: {
      price,
      currency,
      availability,
      is_visible: input.isVisible,
    },
  };
}

export function validateGuestRequestInput(input: {
  productId: string;
  requesterName: string;
  contactMethod: string;
  contactValue: string;
  note?: string;
  honeypot?: string;
}):
  | {
      ok: true;
      data: {
        productId: string;
        requesterName: string;
        contactMethod: ContactMethod;
        contactValue: string;
        note: string | null;
      };
    }
  | { ok: false; code: string; message: string } {
  // Honeypot field filled => silently reject automated spam bots
  if (input.honeypot && input.honeypot.trim().length > 0) {
    return {
      ok: false,
      code: "spam_detected",
      message: "Request could not be processed.",
    };
  }

  const productId = input.productId.trim();
  if (!isValidUuid(productId)) {
    return {
      ok: false,
      code: "invalid_product",
      message: "Invalid product reference.",
    };
  }

  const requesterName = input.requesterName.trim();
  if (requesterName.length < 2 || requesterName.length > 100) {
    return {
      ok: false,
      code: "invalid_name",
      message: "Please enter your name (2–100 characters).",
    };
  }

  const contactMethod = input.contactMethod.trim().toLowerCase() as ContactMethod;
  if (!ALLOWED_CONTACT_METHODS.includes(contactMethod)) {
    return {
      ok: false,
      code: "invalid_contact_method",
      message: "Please choose a valid contact channel.",
    };
  }

  const contactValue = input.contactValue.trim();
  if (contactValue.length < 3 || contactValue.length > 160) {
    return {
      ok: false,
      code: "invalid_contact_value",
      message: "Please provide valid contact details (3–160 characters).",
    };
  }

  if (contactMethod === "email" && !EMAIL_REGEX.test(contactValue)) {
    return {
      ok: false,
      code: "invalid_email",
      message: "Please enter a valid email address.",
    };
  }

  const note = (input.note ?? "").trim();
  if (note.length > 1000) {
    return {
      ok: false,
      code: "note_too_long",
      message: "Optional message must be 1,000 characters or fewer.",
    };
  }

  return {
    ok: true,
    data: {
      productId,
      requesterName,
      contactMethod,
      contactValue,
      note: note || null,
    },
  };
}

export function hashClientIdentifier(rawValue: string, salt = "supplierhub-v1"): string {
  return createHash("sha256")
    .update(`${salt}:${rawValue.trim().toLowerCase()}`)
    .digest("hex");
}

export function detectImageMimeFromMagicBytes(
  bytes: Uint8Array
): { mime: "image/jpeg" | "image/png" | "image/webp" | "image/avif"; ext: string } | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  // AVIF: .... "ftyp" ("avif" | "avis")
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === "avif" || brand === "avis") {
      return { mime: "image/avif", ext: "avif" };
    }
  }

  return null;
}

export function escapePostgrestSearchTerm(raw: string): string {
  return raw
    .trim()
    .replace(/[%_\\,()."*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}
