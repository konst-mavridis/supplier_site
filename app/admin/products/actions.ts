"use server";

import { createHash } from "node:crypto";
import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import {
  analyzeProductWithFreeVisionAi,
  categorizeProductsWithFreeAi,
  cleanProductsWithFreeAi,
  getConfiguredAiProvider,
  type AiCleanCandidate,
} from "@/app/lib/ai-cleaner";
import {
  deleteFromCloudflareR2,
  getR2Config,
  uploadBytesToCloudflareR2,
} from "@/app/lib/r2-storage";
import type {
  ImageLicenseStatus,
  ProductStatus,
  SupplierPlatform,
} from "@/app/lib/types";
import {
  ALLOWED_LICENSE_STATUSES,
  ALLOWED_PRODUCT_STATUSES,
  MAX_IMAGE_BYTES,
  detectImageMimeFromMagicBytes,
  isValidUuid,
  validateOfferFields,
  validateProductFields,
  validateSupplierBaseUrl,
} from "@/app/lib/validation";
import { requireAdmin } from "../../utils/supabase/admin";

function getField(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

function invalidateCatalogCache(slug?: string) {
  updateTag("public-catalog");
  if (slug) {
    updateTag(`product:${slug}`);
  }
  revalidatePath("/");
  revalidatePath("/products");
  if (slug) {
    revalidatePath(`/products/${slug}`);
  }
  revalidatePath("/admin");
  revalidatePath("/admin/products");
}

export async function createProduct(formData: FormData) {
  const { supabase } = await requireAdmin();

  const checked = validateProductFields({
    title: getField(formData, "title"),
    slug: getField(formData, "slug"),
    brand: getField(formData, "brand"),
    category: getField(formData, "category"),
    description: getField(formData, "description"),
    status: getField(formData, "status") || "draft",
    attributesRaw: getField(formData, "attributes"),
  });

  if (!checked.ok) {
    redirect(`/admin/products/new?error=${encodeURIComponent(checked.reason)}`);
  }

  const { data: created, error } = await supabase
    .from("products")
    .insert({
      ...checked.data,
      published_at:
        checked.data.status === "published" ? new Date().toISOString() : null,
    })
    .select("id, slug")
    .single();

  if (error || !created) {
    if (error?.code === "23505") {
      redirect("/admin/products/new?error=duplicate");
    }
    redirect("/admin/products/new?error=database");
  }

  invalidateCatalogCache(created.slug);
  redirect(`/admin/products/${created.id}/edit?created=1`);
}

export async function updateProduct(formData: FormData) {
  const { supabase } = await requireAdmin();

  const id = getField(formData, "id");
  if (!isValidUuid(id)) {
    redirect("/admin/products?error=invalid_id");
  }

  const checked = validateProductFields({
    title: getField(formData, "title"),
    slug: getField(formData, "slug"),
    brand: getField(formData, "brand"),
    category: getField(formData, "category"),
    description: getField(formData, "description"),
    status: getField(formData, "status"),
    attributesRaw: getField(formData, "attributes"),
  });

  if (!checked.ok) {
    redirect(
      `/admin/products/${id}/edit?error=${encodeURIComponent(checked.reason)}`
    );
  }

  const { data: existing } = await supabase
    .from("products")
    .select("slug, published_at")
    .eq("id", id)
    .maybeSingle();

  const publishedAt =
    checked.data.status === "published"
      ? existing?.published_at ?? new Date().toISOString()
      : existing?.published_at ?? null;

  const { error } = await supabase
    .from("products")
    .update({
      ...checked.data,
      published_at: publishedAt,
    })
    .eq("id", id);

  if (error) {
    if (error.code === "23505") {
      redirect(`/admin/products/${id}/edit?error=duplicate`);
    }
    redirect(`/admin/products/${id}/edit?error=database`);
  }

  invalidateCatalogCache(checked.data.slug);
  if (existing?.slug && existing.slug !== checked.data.slug) {
    updateTag(`product:${existing.slug}`);
  }
  revalidatePath(`/admin/products/${id}/edit`);

  redirect(`/admin/products/${id}/edit?saved=1`);
}

export async function updateProductStatusQuick(formData: FormData) {
  const { supabase } = await requireAdmin();

  const id = getField(formData, "id");
  const status = getField(formData, "status") as ProductStatus;

  if (!isValidUuid(id) || !ALLOWED_PRODUCT_STATUSES.includes(status)) {
    redirect("/admin/products?error=invalid_status");
  }

  const { data: current } = await supabase
    .from("products")
    .select("slug, published_at")
    .eq("id", id)
    .maybeSingle();

  const { error } = await supabase
    .from("products")
    .update({
      status,
      published_at:
        status === "published"
          ? current?.published_at ?? new Date().toISOString()
          : current?.published_at ?? null,
    })
    .eq("id", id);

  if (error) {
    redirect("/admin/products?error=update_failed");
  }

  invalidateCatalogCache(current?.slug);
  redirect("/admin/products?updated=1");
}

export async function uploadProductImageAction(formData: FormData) {
  const { supabase } = await requireAdmin();

  const productId = getField(formData, "product_id");
  if (!isValidUuid(productId)) {
    redirect("/admin/products?error=invalid_id");
  }

  const file = formData.get("image_file");
  if (!(file instanceof File) || file.size === 0) {
    redirect(`/admin/products/${productId}/edit?error=missing_image`);
  }

  if (file.size > MAX_IMAGE_BYTES) {
    redirect(`/admin/products/${productId}/edit?error=image_too_large`);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectImageMimeFromMagicBytes(bytes);
  if (!detected) {
    redirect(`/admin/products/${productId}/edit?error=invalid_image_type`);
  }

  const contentHash = createHash("sha256").update(bytes).digest("hex");
  const objectKey = `products/${productId}/${contentHash.slice(0, 28)}.${
    detected.ext
  }`;
  const altText = getField(formData, "alt_text").slice(0, 200) || null;
  const sortOrder = Math.max(
    0,
    Number.parseInt(getField(formData, "sort_order") || "0", 10) || 0
  );
  const licenseRaw = getField(formData, "license_status") as ImageLicenseStatus;
  const licenseStatus: ImageLicenseStatus = ALLOWED_LICENSE_STATUSES.includes(
    licenseRaw
  )
    ? licenseRaw
    : "approved";

  let storageBucket = "product-images";
  let storagePath = objectKey;

  if (getR2Config()) {
    try {
      const r2Res = await uploadBytesToCloudflareR2({
        objectKey,
        bytes,
        contentType: detected.mime,
      });
      storageBucket = r2Res.bucket;
      storagePath = r2Res.publicUrl;
    } catch {
      redirect(`/admin/products/${productId}/edit?error=r2_upload_failed`);
    }
  } else {
    const { error: uploadErr } = await supabase.storage
      .from("product-images")
      .upload(objectKey, bytes, {
        contentType: detected.mime,
        upsert: true,
      });

    if (uploadErr) {
      redirect(`/admin/products/${productId}/edit?error=storage_upload_failed`);
    }
  }

  const { error: dbErr } = await supabase.from("product_images").upsert(
    {
      product_id: productId,
      storage_bucket: storageBucket,
      storage_path: storagePath,
      alt_text: altText,
      sort_order: sortOrder,
      is_public: true,
      license_status: licenseStatus,
      content_hash: contentHash,
      mime_type: detected.mime,
      byte_size: bytes.byteLength,
    },
    { onConflict: "storage_bucket,storage_path" }
  );

  if (dbErr) {
    redirect(`/admin/products/${productId}/edit?error=image_db_failed`);
  }

  const { data: prod } = await supabase
    .from("products")
    .select("slug")
    .eq("id", productId)
    .maybeSingle();

  invalidateCatalogCache(prod?.slug);
  revalidatePath(`/admin/products/${productId}/edit`);
  redirect(`/admin/products/${productId}/edit?image_added=1`);
}

export async function updateProductImageMetaAction(formData: FormData) {
  const { supabase } = await requireAdmin();

  const productId = getField(formData, "product_id");
  const imageId = getField(formData, "image_id");
  const licenseStatus = getField(
    formData,
    "license_status"
  ) as ImageLicenseStatus;
  const sortOrder = Math.max(
    0,
    Number.parseInt(getField(formData, "sort_order") || "0", 10) || 0
  );

  if (
    !isValidUuid(productId) ||
    !isValidUuid(imageId) ||
    !ALLOWED_LICENSE_STATUSES.includes(licenseStatus)
  ) {
    redirect(`/admin/products?error=invalid_fields`);
  }

  await supabase
    .from("product_images")
    .update({
      license_status: licenseStatus,
      sort_order: sortOrder,
    })
    .eq("id", imageId)
    .eq("product_id", productId);

  const { data: prod } = await supabase
    .from("products")
    .select("slug")
    .eq("id", productId)
    .maybeSingle();

  invalidateCatalogCache(prod?.slug);
  revalidatePath(`/admin/products/${productId}/edit`);
  redirect(`/admin/products/${productId}/edit?saved=1`);
}

export async function deleteProductImageAction(formData: FormData) {
  const { supabase } = await requireAdmin();

  const productId = getField(formData, "product_id");
  const imageId = getField(formData, "image_id");

  if (!isValidUuid(productId) || !isValidUuid(imageId)) {
    redirect("/admin/products?error=invalid_fields");
  }

  const { data: img } = await supabase
    .from("product_images")
    .select("storage_bucket, storage_path")
    .eq("id", imageId)
    .eq("product_id", productId)
    .maybeSingle();

  if (img) {
    if (img.storage_bucket === "cloudflare-r2") {
      await deleteFromCloudflareR2(img.storage_path);
    } else {
      await supabase.storage.from(img.storage_bucket).remove([img.storage_path]);
    }
    await supabase.from("product_images").delete().eq("id", imageId);
  }

  const { data: prod } = await supabase
    .from("products")
    .select("slug")
    .eq("id", productId)
    .maybeSingle();

  invalidateCatalogCache(prod?.slug);
  revalidatePath(`/admin/products/${productId}/edit`);
  redirect(`/admin/products/${productId}/edit?image_deleted=1`);
}

export async function linkSupplierOfferAction(formData: FormData) {
  const { supabase } = await requireAdmin();

  const productId = getField(formData, "product_id");
  const supplierId = getField(formData, "supplier_id");
  const sourceUrl = getField(formData, "source_url");
  const sourceTitle = getField(formData, "source_title").slice(0, 200);

  if (!isValidUuid(productId) || !isValidUuid(supplierId) || !sourceTitle) {
    redirect(`/admin/products/${productId}/edit?error=invalid_offer_link`);
  }

  const { data: supplier } = await supabase
    .from("suppliers")
    .select("id, platform")
    .eq("id", supplierId)
    .maybeSingle();

  if (!supplier) {
    redirect(`/admin/products/${productId}/edit?error=supplier_not_found`);
  }

  const urlCheck = validateSupplierBaseUrl(
    sourceUrl,
    supplier.platform as SupplierPlatform
  );
  if (!urlCheck.ok) {
    redirect(`/admin/products/${productId}/edit?error=invalid_source_url`);
  }

  const offerValidation = validateOfferFields({
    priceRaw: getField(formData, "price"),
    currencyRaw: getField(formData, "currency") || "CNY",
    availabilityRaw: getField(formData, "availability") || "available",
    isVisible: formData.get("is_visible") !== "off",
  });

  if (!offerValidation.ok) {
    redirect(
      `/admin/products/${productId}/edit?error=${encodeURIComponent(
        offerValidation.reason
      )}`
    );
  }

  const { data: sp, error: spErr } = await supabase
    .from("supplier_products")
    .upsert(
      {
        supplier_id: supplierId,
        canonical_product_id: productId,
        source_url: urlCheck.normalizedUrl,
        source_title: sourceTitle,
        match_status: "confirmed",
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "supplier_id,source_url" }
    )
    .select("id")
    .single();

  if (spErr || !sp) {
    redirect(`/admin/products/${productId}/edit?error=offer_link_failed`);
  }

  await supabase.from("supplier_offers").upsert(
    {
      supplier_product_id: sp.id,
      ...offerValidation.data,
      last_checked_at: new Date().toISOString(),
    },
    { onConflict: "supplier_product_id" }
  );

  const { data: prod } = await supabase
    .from("products")
    .select("slug")
    .eq("id", productId)
    .maybeSingle();

  invalidateCatalogCache(prod?.slug);
  revalidatePath(`/admin/products/${productId}/edit`);
  redirect(`/admin/products/${productId}/edit?offer_saved=1`);
}

export async function updateExistingOfferAction(formData: FormData) {
  const { supabase } = await requireAdmin();

  const productId = getField(formData, "product_id");
  const supplierProductId = getField(formData, "supplier_product_id");

  if (!isValidUuid(productId) || !isValidUuid(supplierProductId)) {
    redirect("/admin/products?error=invalid_fields");
  }

  const offerValidation = validateOfferFields({
    priceRaw: getField(formData, "price"),
    currencyRaw: getField(formData, "currency"),
    availabilityRaw: getField(formData, "availability"),
    isVisible: formData.get("is_visible") === "on",
  });

  if (!offerValidation.ok) {
    redirect(
      `/admin/products/${productId}/edit?error=${encodeURIComponent(
        offerValidation.reason
      )}`
    );
  }

  await supabase.from("supplier_offers").upsert(
    {
      supplier_product_id: supplierProductId,
      ...offerValidation.data,
      last_checked_at: new Date().toISOString(),
    },
    { onConflict: "supplier_product_id" }
  );

  const { data: prod } = await supabase
    .from("products")
    .select("slug")
    .eq("id", productId)
    .maybeSingle();

  invalidateCatalogCache(prod?.slug);
  revalidatePath(`/admin/products/${productId}/edit`);
  redirect(`/admin/products/${productId}/edit?offer_saved=1`);
}

export async function unlinkSupplierProductAction(formData: FormData) {
  const { supabase } = await requireAdmin();

  const productId = getField(formData, "product_id");
  const supplierProductId = getField(formData, "supplier_product_id");

  if (!isValidUuid(productId) || !isValidUuid(supplierProductId)) {
    redirect("/admin/products?error=invalid_fields");
  }

  await supabase
    .from("supplier_products")
    .update({
      canonical_product_id: null,
      match_status: "unmatched",
    })
    .eq("id", supplierProductId)
    .eq("canonical_product_id", productId);

  const { data: prod } = await supabase
    .from("products")
    .select("slug")
    .eq("id", productId)
    .maybeSingle();

  invalidateCatalogCache(prod?.slug);
  revalidatePath(`/admin/products/${productId}/edit`);
  redirect(`/admin/products/${productId}/edit?offer_saved=1`);
}

export async function cleanExistingCatalogWithAiAction() {
  const { supabase } = await requireAdmin();

  const { data: products, error } = await supabase
    .from("products")
    .select("id, title, description, brand, category, attributes, status")
    .in("status", ["published", "draft"])
    .order("created_at", { ascending: false })
    .limit(150);

  if (error || !products || products.length === 0) {
    redirect("/admin/products?ai_cleaned=1&removed=0&updated=0");
  }

  const inputs: AiCleanCandidate[] = products.map((p) => ({
    id: p.id,
    rawTitle: p.title,
    rawDescription: p.description ?? "",
    brand: p.brand,
    category: p.category,
  }));

  const provider = getConfiguredAiProvider();
  const verdicts = await cleanProductsWithFreeAi(inputs, []);

  let removedCount = 0;
  let updatedCount = 0;

  for (const product of products) {
    const verdict = verdicts.get(product.id);
    if (!verdict) continue;

    if (!verdict.isRealProduct) {
      await supabase
        .from("products")
        .update({ status: "archived" })
        .eq("id", product.id);
      removedCount++;
      continue;
    }

    const nextTitle = verdict.cleanTitle || product.title;
    const nextDescription = verdict.cleanDescription;
    const nextBrand = verdict.brand ?? product.brand;
    const nextCategory = verdict.category ?? product.category;
    const mergedAttributes = {
      ...((product.attributes as Record<string, unknown> | null) ?? {}),
      ...(verdict.attributes ?? {}),
    };
    const attrsChanged =
      JSON.stringify(mergedAttributes) !==
      JSON.stringify(product.attributes ?? {});

    const changed =
      nextTitle !== product.title ||
      nextDescription !== (product.description ?? null) ||
      nextBrand !== product.brand ||
      nextCategory !== product.category ||
      attrsChanged;

    if (changed) {
      await supabase
        .from("products")
        .update({
          title: nextTitle,
          description: nextDescription,
          brand: nextBrand,
          category: nextCategory,
          attributes: mergedAttributes,
        })
        .eq("id", product.id);
      updatedCount++;
    }
  }

  invalidateCatalogCache();
  redirect(
    `/admin/products?ai_cleaned=1&removed=${removedCount}&updated=${updatedCount}&provider=${encodeURIComponent(provider)}`
  );
}

function resolveUpstreamImageUrl(bucket: string, storagePath: string): string | null {
  if (storagePath.startsWith("https://") || storagePath.startsWith("http://")) {
    return storagePath;
  }
  if (bucket === "cloudflare-r2") {
    const base = (
      process.env.R2_PUBLIC_BASE_URL?.trim() ||
      process.env.NEXT_PUBLIC_R2_PUBLIC_BASE_URL?.trim() ||
      "https://pub-b4c60fb9d48444db81f149ad37b30ca4.r2.dev"
    ).replace(/\/+$/, "");
    return `${base}/${storagePath.replace(/^\/+/, "")}`;
  }
  const supaUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  if (!supaUrl) return null;
  return `${supaUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${storagePath}`;
}

export async function visionOptimizeSingleProductAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const productId = getField(formData, "product_id");
  if (!isValidUuid(productId)) {
    redirect("/admin/products?error=invalid_id");
  }

  const [{ data: product }, { data: images }] = await Promise.all([
    supabase
      .from("products")
      .select("id, title, slug, description, brand, category, attributes, status")
      .eq("id", productId)
      .single(),
    supabase
      .from("product_images")
      .select("id, storage_bucket, storage_path, sort_order")
      .eq("product_id", productId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
  ]);

  if (!product) {
    redirect("/admin/products?error=invalid_id");
  }

  const imgList = images ?? [];
  const imageUrls = imgList
    .map((img) => resolveUpstreamImageUrl(img.storage_bucket, img.storage_path))
    .filter((u): u is string => Boolean(u));

  const result = await analyzeProductWithFreeVisionAi({
    id: product.id,
    rawTitle: product.title,
    rawDescription: product.description ?? "",
    imageUrls,
    brand: product.brand,
    category: product.category,
  });

  if (!result.isRealProduct) {
    await supabase
      .from("products")
      .update({ status: "archived" })
      .eq("id", product.id);
    invalidateCatalogCache(product.slug);
    redirect(`/admin/products/${product.id}/edit?saved=1`);
  }

  const mergedAttrs = {
    ...((product.attributes as Record<string, unknown> | null) ?? {}),
    ...(result.attributes ?? {}),
  };

  await supabase
    .from("products")
    .update({
      title: result.cleanTitle || product.title,
      description: result.cleanDescription,
      brand: result.brand ?? product.brand,
      category: result.category ?? product.category,
      attributes: mergedAttrs,
    })
    .eq("id", product.id);

  // Reorder product_images so AI-selected best cover photo is sort_order = 0
  if (result.bestImageIndex > 0 && result.bestImageIndex < imgList.length) {
    const reordered = [...imgList];
    const [best] = reordered.splice(result.bestImageIndex, 1);
    reordered.unshift(best);
    await Promise.all(
      reordered.map((img, idx) =>
        supabase
          .from("product_images")
          .update({ sort_order: idx })
          .eq("id", img.id)
      )
    );
  }

  invalidateCatalogCache(product.slug);
  revalidatePath(`/admin/products/${product.id}/edit`);
  redirect(`/admin/products/${product.id}/edit?saved=1`);
}

export async function visionOptimizeExistingCatalogAction() {
  const { supabase } = await requireAdmin();

  const { data: products, error } = await supabase
    .from("products")
    .select("id, title, slug, description, brand, category, attributes, status")
    .in("status", ["published", "draft"])
    .order("created_at", { ascending: false })
    .limit(25);

  if (error || !products || products.length === 0) {
    redirect("/admin/products?vision_done=1&renamed=0&covers=0&removed=0");
  }

  const productIds = products.map((p) => p.id);
  const { data: allImages } = await supabase
    .from("product_images")
    .select("id, product_id, storage_bucket, storage_path, sort_order")
    .in("product_id", productIds)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  const imagesByProduct = new Map<
    string,
    { id: string; storage_bucket: string; storage_path: string; sort_order: number }[]
  >();
  for (const img of allImages ?? []) {
    const list = imagesByProduct.get(img.product_id) ?? [];
    list.push(img);
    imagesByProduct.set(img.product_id, list);
  }

  let renamedCount = 0;
  let coversReordered = 0;
  let removedCount = 0;

  for (const product of products) {
    const imgList = imagesByProduct.get(product.id) ?? [];
    const imageUrls = imgList
      .map((img) => resolveUpstreamImageUrl(img.storage_bucket, img.storage_path))
      .filter((u): u is string => Boolean(u));

    const result = await analyzeProductWithFreeVisionAi({
      id: product.id,
      rawTitle: product.title,
      rawDescription: product.description ?? "",
      imageUrls,
      brand: product.brand,
      category: product.category,
    });

    if (!result.isRealProduct) {
      await supabase
        .from("products")
        .update({ status: "archived" })
        .eq("id", product.id);
      removedCount++;
      continue;
    }

    const mergedAttrs = {
      ...((product.attributes as Record<string, unknown> | null) ?? {}),
      ...(result.attributes ?? {}),
    };

    await supabase
      .from("products")
      .update({
        title: result.cleanTitle || product.title,
        description: result.cleanDescription,
        brand: result.brand ?? product.brand,
        category: result.category ?? product.category,
        attributes: mergedAttrs,
      })
      .eq("id", product.id);
    renamedCount++;

    if (result.bestImageIndex > 0 && result.bestImageIndex < imgList.length) {
      const reordered = [...imgList];
      const [best] = reordered.splice(result.bestImageIndex, 1);
      reordered.unshift(best);
      await Promise.all(
        reordered.map((img, idx) =>
          supabase
            .from("product_images")
            .update({ sort_order: idx })
            .eq("id", img.id)
        )
      );
      coversReordered++;
    }
  }

  invalidateCatalogCache();
  redirect(
    `/admin/products?vision_done=1&renamed=${renamedCount}&covers=${coversReordered}&removed=${removedCount}`
  );
}

export async function autoCategorizeAllProductsAction() {
  const { supabase } = await requireAdmin();

  // 1. Instant SQL categorization across ALL products (no 1,000-row limit, English + Chinese keywords)
  const { data: sqlResult } = await supabase.rpc("bulk_auto_categorize_products");
  const sqlStats = (sqlResult ?? {}) as { updated?: number; categories?: number };
  let updatedCount = Number(sqlStats.updated ?? 0);

  // 2. Optional AI pass on up to 90 remaining uncategorized products (if GEMINI_API_KEY / GROQ_API_KEY set)
  if (getConfiguredAiProvider() !== "rules-only") {
    const { data: remaining } = await supabase
      .from("products")
      .select("id, title, description")
      .in("status", ["published", "draft"])
      .is("category", null)
      .order("created_at", { ascending: false })
      .limit(90);

    if (remaining && remaining.length > 0) {
      const assigned = await categorizeProductsWithFreeAi(remaining);
      for (const product of remaining) {
        const nextCategory = assigned.get(product.id);
        if (!nextCategory) continue;
        await supabase
          .from("products")
          .update({ category: nextCategory })
          .eq("id", product.id);
        updatedCount++;
      }
    }
  }

  const { data: facets } = await supabase.rpc("get_public_catalog_facets");
  const totalCategories = Array.isArray(
    (facets as { categories?: unknown[] } | null)?.categories
  )
    ? ((facets as { categories: unknown[] }).categories).length
    : Number(sqlStats.categories ?? 0);

  invalidateCatalogCache();
  redirect(
    `/admin/products?categorized=1&updated=${updatedCount}&categories=${totalCategories}`
  );
}
