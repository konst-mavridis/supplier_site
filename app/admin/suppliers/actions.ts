"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { notifyManualSyncQueued } from "@/app/lib/discord";
import { scheduleRemoteWorkerTick } from "@/app/lib/worker-trigger";
import type { SupplierPlatform, SupplierStatus } from "@/app/lib/types";
import {
  ALLOWED_PLATFORMS,
  ALLOWED_SUPPLIER_STATUSES,
  isValidSlug,
  isValidUuid,
  slugify,
  validateSupplierBaseUrl,
} from "@/app/lib/validation";
import { requireAdmin } from "../../utils/supabase/admin";

function parseSupplierSyncConfig(formData: FormData) {
  const defaultBrand = String(formData.get("default_brand") ?? "")
    .trim()
    .slice(0, 100);
  const defaultCategory = String(formData.get("default_category") ?? "")
    .trim()
    .slice(0, 100);
  const autoApproveImages = formData.get("auto_approve_images") === "on";
  const createDraftForUnmatched =
    formData.get("create_draft_unmatched") === "on";

  return {
    authorized: true,
    defaultBrand: defaultBrand || undefined,
    defaultCategory: defaultCategory || undefined,
    autoApproveImages,
    createDraftForUnmatched,
  };
}

export async function createSupplier(formData: FormData) {
  const { supabase } = await requireAdmin();

  const name = String(formData.get("name") ?? "").trim();
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const platform = (String(formData.get("platform") ?? "yupoo")
    .trim()
    .toLowerCase() || "yupoo") as SupplierPlatform;
  const baseUrl = String(formData.get("base_url") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 1000);

  if (!name || !slug || !baseUrl || name.length > 100) {
    redirect("/admin/suppliers/new?error=missing_fields");
  }

  if (!isValidSlug(slug)) {
    redirect("/admin/suppliers/new?error=invalid_slug");
  }

  if (!ALLOWED_PLATFORMS.includes(platform)) {
    redirect("/admin/suppliers/new?error=invalid_platform");
  }

  const urlCheck = validateSupplierBaseUrl(baseUrl, platform);
  if (!urlCheck.ok) {
    redirect("/admin/suppliers/new?error=invalid_url");
  }

  const { error } = await supabase.from("suppliers").insert({
    name,
    slug,
    platform,
    base_url: urlCheck.normalizedUrl,
    status: "active",
    notes: notes || null,
    sync_config: parseSupplierSyncConfig(formData),
  });

  if (error) {
    if (error.code === "23505") {
      redirect("/admin/suppliers/new?error=duplicate_slug");
    }
    redirect("/admin/suppliers/new?error=database_error");
  }

  revalidatePath("/admin");
  revalidatePath("/admin/suppliers");

  redirect("/admin/suppliers?created=1");
}

export async function updateSupplierStatus(formData: FormData) {
  const { supabase } = await requireAdmin();

  const id = String(formData.get("id") ?? "").trim();
  const status = String(formData.get("status") ?? "").trim() as SupplierStatus;

  if (!isValidUuid(id) || !ALLOWED_SUPPLIER_STATUSES.includes(status)) {
    redirect("/admin/suppliers?error=invalid_status");
  }

  const { error } = await supabase
    .from("suppliers")
    .update({ status })
    .eq("id", id);

  if (error) {
    redirect("/admin/suppliers?error=update_failed");
  }

  revalidatePath("/admin");
  revalidatePath("/admin/suppliers");
  revalidatePath(`/admin/suppliers/${id}`);

  redirect("/admin/suppliers?updated=1");
}

export async function updateSupplier(formData: FormData) {
  const { supabase } = await requireAdmin();

  const id = String(formData.get("id") ?? "").trim();
  if (!isValidUuid(id)) {
    redirect("/admin/suppliers?error=invalid_fields");
  }

  const name = String(formData.get("name") ?? "").trim();
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const platform = (String(formData.get("platform") ?? "yupoo")
    .trim()
    .toLowerCase() || "yupoo") as SupplierPlatform;
  const baseUrl = String(formData.get("base_url") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 1000);

  if (!name || !slug || !baseUrl || name.length > 100) {
    redirect(`/admin/suppliers/${id}/edit?error=missing_fields`);
  }

  if (!isValidSlug(slug)) {
    redirect(`/admin/suppliers/${id}/edit?error=invalid_slug`);
  }

  if (!ALLOWED_PLATFORMS.includes(platform)) {
    redirect(`/admin/suppliers/${id}/edit?error=invalid_platform`);
  }

  const urlCheck = validateSupplierBaseUrl(baseUrl, platform);
  if (!urlCheck.ok) {
    redirect(`/admin/suppliers/${id}/edit?error=invalid_url`);
  }

  const { error } = await supabase
    .from("suppliers")
    .update({
      name,
      slug,
      platform,
      base_url: urlCheck.normalizedUrl,
      notes: notes || null,
      sync_config: parseSupplierSyncConfig(formData),
    })
    .eq("id", id);

  if (error) {
    if (error.code === "23505") {
      redirect(`/admin/suppliers/${id}/edit?error=duplicate_slug`);
    }
    redirect(`/admin/suppliers/${id}/edit?error=update_failed`);
  }

  revalidatePath("/admin");
  revalidatePath("/admin/suppliers");
  revalidatePath(`/admin/suppliers/${id}`);
  revalidatePath(`/admin/suppliers/${id}/edit`);

  redirect("/admin/suppliers?edited=1");
}

export async function queueSupplierSyncFromSuppliers(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const supplierId = String(formData.get("supplier_id") ?? "").trim();
  if (!isValidUuid(supplierId)) {
    redirect("/admin/suppliers?error=invalid_fields");
  }

  const { data: supplier } = await supabase
    .from("suppliers")
    .select("id, name, platform, status")
    .eq("id", supplierId)
    .single();

  if (!supplier || supplier.status !== "active") {
    redirect("/admin/suppliers?error=supplier_not_active");
  }

  const { data: run, error } = await supabase
    .from("sync_runs")
    .insert({
      supplier_id: supplier.id,
      status: "queued",
      triggered_by: user.id,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      redirect("/admin/suppliers?error=sync_already_active");
    }
    redirect("/admin/suppliers?error=sync_queue_failed");
  }

  await notifyManualSyncQueued({
    runId: run.id,
    supplierName: supplier.name,
    platform: supplier.platform,
  });

  scheduleRemoteWorkerTick();

  revalidatePath("/admin");
  revalidatePath("/admin/suppliers");
  revalidatePath(`/admin/suppliers/${supplier.id}`);
  revalidatePath("/admin/syncs");

  redirect(`/admin/syncs?queued=1`);
}

export async function promoteUnmatchedSupplierProductsAction(
  formData: FormData
) {
  const { supabase } = await requireAdmin();

  const supplierId = String(formData.get("supplier_id") ?? "").trim();
  const singleSpId = String(formData.get("supplier_product_id") ?? "").trim();

  if (!isValidUuid(supplierId)) {
    redirect("/admin/suppliers?error=invalid_fields");
  }

  let query = supabase
    .from("supplier_products")
    .select(
      "id, source_title, source_description, source_brand, source_category, source_attributes"
    )
    .eq("supplier_id", supplierId)
    .is("canonical_product_id", null)
    .limit(200);

  if (singleSpId) {
    if (!isValidUuid(singleSpId)) {
      redirect(`/admin/suppliers/${supplierId}`);
    }
    query = query.eq("id", singleSpId);
  }

  const { data: unmatched } = await query;

  for (const sp of unmatched ?? []) {
    const baseSlug = slugify(sp.source_title || "product") || "product";
    const uniqueSlug = `${baseSlug}-${sp.id.slice(0, 6)}`;

    const { data: created } = await supabase
      .from("products")
      .insert({
        title: (sp.source_title || "Imported Product").slice(0, 200),
        slug: uniqueSlug,
        brand: sp.source_brand || null,
        category: sp.source_category || null,
        description: sp.source_description || null,
        attributes: sp.source_attributes ?? {},
        status: "draft",
      })
      .select("id")
      .maybeSingle();

    if (created) {
      await supabase
        .from("supplier_products")
        .update({
          canonical_product_id: created.id,
          match_status: "confirmed",
        })
        .eq("id", sp.id);
    }
  }

  updateTag("public-catalog");
  revalidatePath("/admin");
  revalidatePath("/admin/products");
  revalidatePath(`/admin/suppliers/${supplierId}`);
  redirect(`/admin/suppliers/${supplierId}?promoted=1`);
}
