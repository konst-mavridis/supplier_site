"use server";

import { createHash } from "node:crypto";
import { revalidatePath, updateTag } from "next/cache";
import {
  type RawYupooJsonItem,
  normalizeAndSanitizeYupooJsonItem,
} from "@/app/lib/json-import";
import type { ProductStatus } from "@/app/lib/types";
import { isValidUuid, slugify } from "@/app/lib/validation";
import { requireAdmin } from "../../utils/supabase/admin";

export interface JsonImportActionState {
  status: "idle" | "success" | "error";
  message?: string;
  summary?: {
    totalInFile: number;
    importedNew: number;
    updatedExisting: number;
    imagesLinked: number;
    blockedSupplierImages: number;
    itemErrors: number;
    sampleErrors: string[];
  };
}

function makeCleanCanonicalSlug(publicTitle: string, uniqueSeed: string): string {
  const base = slugify(publicTitle) || "item";
  const hashSuffix = createHash("sha256")
    .update(uniqueSeed)
    .digest("hex")
    .slice(0, 6);
  return `${base.slice(0, 96)}-${hashSuffix}`;
}

export async function importYupooJsonAction(
  _prevState: JsonImportActionState,
  formData: FormData
): Promise<JsonImportActionState> {
  const { supabase, user } = await requireAdmin();

  const supplierId = String(formData.get("supplier_id") ?? "").trim();
  if (!isValidUuid(supplierId)) {
    return {
      status: "error",
      message: "Please select a valid supplier to associate this import with.",
    };
  }

  const statusRaw = String(formData.get("product_status") ?? "published").trim();
  const targetStatus: ProductStatus =
    statusRaw === "draft" ? "draft" : "published";

  const defaultBrand =
    String(formData.get("default_brand") ?? "")
      .trim()
      .slice(0, 100) || null;
  const defaultCategory =
    String(formData.get("default_category") ?? "")
      .trim()
      .slice(0, 100) || null;

  const { data: supplier } = await supabase
    .from("suppliers")
    .select("id, name, slug, base_url")
    .eq("id", supplierId)
    .single();

  if (!supplier) {
    return {
      status: "error",
      message: "Selected supplier was not found.",
    };
  }

  // Read JSON from uploaded file or pasted textarea
  let rawJsonText = "";
  const uploadedFile = formData.get("json_file");
  if (uploadedFile instanceof File && uploadedFile.size > 0) {
    if (uploadedFile.size > 20 * 1024 * 1024) {
      return {
        status: "error",
        message: "JSON file exceeds 20 MB limit.",
      };
    }
    rawJsonText = await uploadedFile.text();
  } else {
    rawJsonText = String(formData.get("json_text") ?? "").trim();
  }

  if (!rawJsonText) {
    return {
      status: "error",
      message:
        "Please upload your yupoo_products_r2.json file (or paste the JSON array).",
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJsonText);
  } catch {
    return {
      status: "error",
      message: "Invalid JSON syntax. Please upload a valid .json file.",
    };
  }

  const rawArray: RawYupooJsonItem[] = Array.isArray(parsedJson)
    ? (parsedJson as RawYupooJsonItem[])
    : Array.isArray((parsedJson as { products?: unknown[] })?.products)
      ? ((parsedJson as { products: RawYupooJsonItem[] }).products)
      : [];

  if (rawArray.length === 0) {
    return {
      status: "error",
      message: "The uploaded JSON contains 0 product entries.",
    };
  }

  if (rawArray.length > 1500) {
    return {
      status: "error",
      message:
        "Maximum 1,500 products per upload. Please split larger files into batches.",
    };
  }

  // Build supplier-specific forbidden terms so seller name/subdomain never leaks into public titles/descriptions
  let supplierHostPrefix = "";
  try {
    supplierHostPrefix = new URL(supplier.base_url).hostname.split(".")[0] ?? "";
  } catch {
    supplierHostPrefix = "";
  }
  const forbiddenTerms = [
    supplier.name,
    supplier.slug,
    supplierHostPrefix,
  ].filter((t) => t && t.length >= 3);

  // Preload existing supplier_products for idempotent upserts
  const { data: existingSpRows } = await supabase
    .from("supplier_products")
    .select("id, source_url, canonical_product_id")
    .eq("supplier_id", supplier.id);

  const existingByUrl = new Map(
    (existingSpRows ?? []).map((r) => [r.source_url as string, r])
  );

  let importedNew = 0;
  let updatedExisting = 0;
  let imagesLinked = 0;
  let blockedSupplierImages = 0;
  let itemErrors = 0;
  const sampleErrors: string[] = [];
  const startedAtIso = new Date().toISOString();

  for (let idx = 0; idx < rawArray.length; idx++) {
    const sanitized = normalizeAndSanitizeYupooJsonItem(
      rawArray[idx],
      idx,
      forbiddenTerms
    );

    if ("error" in sanitized) {
      itemErrors++;
      if (sampleErrors.length < 5) sampleErrors.push(sanitized.error);
      continue;
    }

    blockedSupplierImages += sanitized.blockedSupplierImageCount;

    try {
      const existing = existingByUrl.get(sanitized.confidentialAlbumUrl);
      let canonicalProductId =
        (existing?.canonical_product_id as string | null) ?? null;
      const nowIso = new Date().toISOString();

      if (!canonicalProductId) {
        const cleanSlug = makeCleanCanonicalSlug(
          sanitized.publicTitle,
          `${supplier.id}:${sanitized.confidentialAlbumUrl}`
        );

        const { data: newProd, error: prodErr } = await supabase
          .from("products")
          .upsert(
            {
              title: sanitized.publicTitle,
              slug: cleanSlug,
              brand: sanitized.brand ?? defaultBrand,
              category: sanitized.category ?? defaultCategory,
              description: sanitized.publicDescription,
              attributes: sanitized.attributes,
              status: targetStatus,
              published_at: targetStatus === "published" ? nowIso : null,
            },
            { onConflict: "slug" }
          )
          .select("id")
          .single();

        if (prodErr || !newProd) {
          throw new Error(prodErr?.message ?? "Could not create product");
        }
        canonicalProductId = newProd.id;
      } else {
        // Update description/brand/category/status if needed while keeping existing canonical slug stable
        const updatePayload: Record<string, unknown> = {};
        if (sanitized.publicDescription) {
          updatePayload.description = sanitized.publicDescription;
        }
        if (sanitized.brand || defaultBrand) {
          updatePayload.brand = sanitized.brand ?? defaultBrand;
        }
        if (sanitized.category || defaultCategory) {
          updatePayload.category = sanitized.category ?? defaultCategory;
        }
        if (targetStatus === "published") {
          updatePayload.status = "published";
          updatePayload.published_at = nowIso;
        }
        if (Object.keys(updatePayload).length > 0) {
          await supabase
            .from("products")
            .update(updatePayload)
            .eq("id", canonicalProductId);
        }
      }

      const sourceHash = createHash("sha256")
        .update(
          JSON.stringify({
            t: sanitized.confidentialRawTitle,
            d: sanitized.confidentialRawDescription,
            p: sanitized.priceCny,
            l: sanitized.confidentialPurchaseLinks,
            i: sanitized.safePublicImageUrls,
          })
        )
        .digest("hex");

      // Upsert confidential supplier_products (admin-only RLS)
      const { data: spRow, error: spErr } = await supabase
        .from("supplier_products")
        .upsert(
          {
            supplier_id: supplier.id,
            canonical_product_id: canonicalProductId,
            external_id: sanitized.externalId,
            source_url: sanitized.confidentialAlbumUrl,
            source_title: sanitized.confidentialRawTitle,
            source_description: sanitized.confidentialRawDescription,
            source_brand: sanitized.brand ?? defaultBrand,
            source_category: sanitized.category ?? defaultCategory,
            source_attributes: sanitized.attributes,
            source_images: sanitized.safePublicImageUrls,
            source_status: "active",
            match_status: "confirmed",
            source_hash: sourceHash,
            raw_data: {
              import_source: "yupoo_json",
              purchase_links: sanitized.confidentialPurchaseLinks,
            },
            last_seen_at: nowIso,
          },
          { onConflict: "supplier_id,source_url" }
        )
        .select("id")
        .single();

      if (spErr || !spRow) {
        throw new Error(spErr?.message ?? "supplier_products upsert failed");
      }

      // Upsert supplier_offers
      const { error: offerErr } = await supabase
        .from("supplier_offers")
        .upsert(
          {
            supplier_product_id: spRow.id,
            price: sanitized.priceCny,
            currency: "CNY",
            availability:
              sanitized.priceCny !== null ? "available" : "unknown",
            is_visible: true,
            last_checked_at: nowIso,
          },
          { onConflict: "supplier_product_id" }
        );

      if (offerErr) {
        throw new Error(offerErr.message);
      }

      // Upsert customer-safe R2 / non-supplier CDN images in batch
      if (canonicalProductId && sanitized.safePublicImageUrls.length > 0) {
        const imageRows = sanitized.safePublicImageUrls.map((url, imgIdx) => ({
          product_id: canonicalProductId!,
          storage_bucket: "cloudflare-r2",
          storage_path: url,
          alt_text: sanitized.publicTitle,
          sort_order: imgIdx,
          is_public: true,
          license_status: "approved",
          content_hash: createHash("sha256").update(url).digest("hex"),
          mime_type: url.endsWith(".webp") ? "image/webp" : "image/jpeg",
        }));

        const { error: imgErr } = await supabase
          .from("product_images")
          .upsert(imageRows, { onConflict: "storage_bucket,storage_path" });

        if (!imgErr) {
          imagesLinked += imageRows.length;
        }
      }

      if (existing) {
        updatedExisting++;
      } else {
        importedNew++;
        existingByUrl.set(sanitized.confidentialAlbumUrl, {
          id: spRow.id,
          source_url: sanitized.confidentialAlbumUrl,
          canonical_product_id: canonicalProductId,
        });
      }
    } catch (err) {
      itemErrors++;
      if (sampleErrors.length < 5) {
        sampleErrors.push(
          `Item #${idx + 1}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const finishedIso = new Date().toISOString();

  // Record audit entry in sync_runs & update supplier last_synced_at
  await supabase.from("sync_runs").insert({
    supplier_id: supplier.id,
    status: itemErrors > 0 ? "partial" : "succeeded",
    triggered_by: user.id,
    worker_id: "admin-json-import",
    attempts: 1,
    max_attempts: 1,
    total_found: rawArray.length,
    total_imported: importedNew,
    total_updated: updatedExisting,
    total_skipped: 0,
    total_errors: itemErrors,
    started_at: startedAtIso,
    finished_at: finishedIso,
    error_summary:
      itemErrors > 0 ? sampleErrors.join("; ").slice(0, 500) : null,
  });

  await supabase
    .from("suppliers")
    .update({ last_synced_at: finishedIso })
    .eq("id", supplier.id);

  updateTag("public-catalog");
  revalidatePath("/");
  revalidatePath("/products");
  revalidatePath("/admin");
  revalidatePath("/admin/products");
  revalidatePath("/admin/suppliers");
  revalidatePath(`/admin/suppliers/${supplier.id}`);
  revalidatePath("/admin/syncs");

  return {
    status: "success",
    message: `Processed ${rawArray.length} product(s) for ${supplier.name}. All Yupoo, Weidian, Taobao, and supplier identifiers were stripped from public fields.`,
    summary: {
      totalInFile: rawArray.length,
      importedNew,
      updatedExisting,
      imagesLinked,
      blockedSupplierImages,
      itemErrors,
      sampleErrors,
    },
  };
}
