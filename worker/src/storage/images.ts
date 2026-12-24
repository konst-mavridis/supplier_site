import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOT_USER_AGENT } from "../adapters/types";

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const PRODUCT_IMAGES_BUCKET = "product-images";

export interface ValidatedImagePayload {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  extension: "jpg" | "png" | "webp" | "avif";
  contentHash: string;
  byteSize: number;
  width: number | null;
  height: number | null;
}

export function detectMimeAndDimensions(bytes: Uint8Array): {
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  extension: "jpg" | "png" | "webp" | "avif";
  width: number | null;
  height: number | null;
} | null {
  if (bytes.length < 16) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR width/height at offsets 16..24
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
    const width = bytes.length >= 24 ? view.getUint32(16, false) : null;
    const height = bytes.length >= 24 ? view.getUint32(20, false) : null;
    return {
      mimeType: "image/png",
      extension: "png",
      width: width && width > 0 ? width : null,
      height: height && height > 0 ? height : null,
    };
  }

  // JPEG: FF D8 FF; scan SOF markers for dimensions
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let offset = 2;
    let width: number | null = null;
    let height: number | null = null;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const segLen = view.getUint16(offset + 2, false);
      if (segLen < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 8 < bytes.length) {
        height = view.getUint16(offset + 5, false);
        width = view.getUint16(offset + 7, false);
        break;
      }
      offset += 2 + segLen;
    }
    return { mimeType: "image/jpeg", extension: "jpg", width, height };
  }

  // WebP: RIFF....WEBP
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
    return { mimeType: "image/webp", extension: "webp", width: null, height: null };
  }

  // AVIF: ....ftypavif / ftypavis
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === "avif" || brand === "avis") {
      return {
        mimeType: "image/avif",
        extension: "avif",
        width: null,
        height: null,
      };
    }
  }

  return null;
}

export function validateImageBuffer(bytes: Uint8Array): ValidatedImagePayload {
  if (bytes.byteLength === 0) {
    throw new Error("Empty image payload");
  }
  if (bytes.byteLength > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(`Image exceeds 5 MB limit (${bytes.byteLength} bytes)`);
  }

  const detected = detectMimeAndDimensions(bytes);
  if (!detected) {
    throw new Error("Unsupported or corrupted image binary signature");
  }

  const contentHash = createHash("sha256").update(bytes).digest("hex");

  return {
    bytes,
    mimeType: detected.mimeType,
    extension: detected.extension,
    contentHash,
    byteSize: bytes.byteLength,
    width: detected.width,
    height: detected.height,
  };
}

export function buildConfidentialStoragePath(
  productId: string,
  contentHash: string,
  extension: string
): string {
  // Never include supplier slug, album ID, or source filename in public storage paths
  return `products/${productId}/${contentHash.slice(0, 28)}.${extension}`;
}

export async function downloadAndStoreProductImage(params: {
  supabase: SupabaseClient;
  productId: string;
  imageUrl: string;
  refererUrl?: string;
  altText: string | null;
  sortOrder: number;
  autoApproveLicense: boolean;
  signal: AbortSignal;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}): Promise<{ stored: boolean; deduplicated: boolean; storagePath?: string }> {
  const fetchImpl = params.fetchFn ?? fetch;
  const parsed = new URL(params.imageUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("Refusing non-HTTPS image URL");
  }

  const headers: Record<string, string> = {
    "User-Agent": BOT_USER_AGENT,
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  };

  if (params.refererUrl) {
    try {
      headers.Referer = `${new URL(params.refererUrl).origin}/`;
    } catch {
      // ignore malformed referer
    }
  }

  const res = await fetchImpl(parsed.toString(), {
    method: "GET",
    headers,
    signal: AbortSignal.any([
      params.signal,
      AbortSignal.timeout(params.timeoutMs ?? 20_000),
    ]),
  });

  if (!res.ok) {
    throw new Error(`Image fetch HTTP ${res.status}`);
  }

  const contentLength = Number(res.headers.get("content-length") ?? "0");
  if (contentLength > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(`Image content-length ${contentLength} exceeds 5 MB limit`);
  }

  const arrayBuffer = await res.arrayBuffer();
  const validated = validateImageBuffer(new Uint8Array(arrayBuffer));
  const storagePath = buildConfidentialStoragePath(
    params.productId,
    validated.contentHash,
    validated.extension
  );

  // Check if identical content_hash or storage_path already exists for this canonical product
  const { data: existing } = await params.supabase
    .from("product_images")
    .select("id, storage_path")
    .eq("product_id", params.productId)
    .or(`content_hash.eq.${validated.contentHash},storage_path.eq.${storagePath}`)
    .maybeSingle();

  if (existing) {
    return {
      stored: false,
      deduplicated: true,
      storagePath: existing.storage_path,
    };
  }

  const { error: uploadError } = await params.supabase.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .upload(storagePath, validated.bytes, {
      contentType: validated.mimeType,
      upsert: true,
    });

  if (uploadError) {
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  const { error: insertError } = await params.supabase
    .from("product_images")
    .upsert(
      {
        product_id: params.productId,
        storage_bucket: PRODUCT_IMAGES_BUCKET,
        storage_path: storagePath,
        alt_text: params.altText?.slice(0, 200) ?? null,
        sort_order: params.sortOrder,
        is_public: true,
        source_url: params.imageUrl,
        license_status: params.autoApproveLicense ? "approved" : "unverified",
        content_hash: validated.contentHash,
        mime_type: validated.mimeType,
        byte_size: validated.byteSize,
        width: validated.width,
        height: validated.height,
      },
      { onConflict: "storage_bucket,storage_path" }
    );

  if (insertError) {
    throw new Error(`product_images metadata insert failed: ${insertError.message}`);
  }

  return {
    stored: true,
    deduplicated: false,
    storagePath,
  };
}
