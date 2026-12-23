"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { isValidUuid, slugify } from "@/app/lib/validation";
import { requireAdmin } from "../../utils/supabase/admin";

export async function reviewMatchCandidateAction(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const matchId = String(formData.get("match_id") ?? "").trim();
  const decision = String(formData.get("decision") ?? "").trim();

  if (
    !isValidUuid(matchId) ||
    !["accept", "reject", "create_new"].includes(decision)
  ) {
    redirect("/admin/reviews?error=invalid_action");
  }

  const { data: matchRow } = await supabase
    .from("supplier_product_matches")
    .select(
      "id, supplier_product_id, product_id, supplier_products(id, source_title, source_description, source_brand, source_category, source_attributes)"
    )
    .eq("id", matchId)
    .single();

  if (!matchRow) {
    redirect("/admin/reviews?error=match_not_found");
  }

  const nowIso = new Date().toISOString();

  if (decision === "accept") {
    await supabase
      .from("supplier_product_matches")
      .update({
        status: "accepted",
        reviewed_by: user.id,
        reviewed_at: nowIso,
      })
      .eq("id", matchRow.id);

    await supabase
      .from("supplier_products")
      .update({
        canonical_product_id: matchRow.product_id,
        match_status: "confirmed",
      })
      .eq("id", matchRow.supplier_product_id);
  } else if (decision === "create_new") {
    const sp = Array.isArray(matchRow.supplier_products)
      ? matchRow.supplier_products[0]
      : matchRow.supplier_products;

    const baseSlug = slugify(sp?.source_title || "imported-product");
    const uniqueSlug = `${baseSlug}-${matchRow.supplier_product_id.slice(0, 6)}`;

    const { data: newProd, error: createErr } = await supabase
      .from("products")
      .insert({
        title: sp?.source_title?.slice(0, 200) || "Imported Product",
        slug: uniqueSlug,
        brand: sp?.source_brand || null,
        category: sp?.source_category || null,
        description: sp?.source_description || null,
        attributes: sp?.source_attributes ?? {},
        status: "draft",
      })
      .select("id")
      .single();

    if (createErr || !newProd) {
      redirect("/admin/reviews?error=create_product_failed");
    }

    await supabase
      .from("supplier_products")
      .update({
        canonical_product_id: newProd.id,
        match_status: "confirmed",
      })
      .eq("id", matchRow.supplier_product_id);

    await supabase
      .from("supplier_product_matches")
      .update({
        status: "rejected",
        reviewed_by: user.id,
        reviewed_at: nowIso,
      })
      .eq("id", matchRow.id);
  } else {
    await supabase
      .from("supplier_product_matches")
      .update({
        status: "rejected",
        reviewed_by: user.id,
        reviewed_at: nowIso,
      })
      .eq("id", matchRow.id);

    await supabase
      .from("supplier_products")
      .update({
        match_status: "rejected",
      })
      .eq("id", matchRow.supplier_product_id)
      .is("canonical_product_id", null);
  }

  updateTag("public-catalog");
  revalidatePath("/admin");
  revalidatePath("/admin/reviews");
  revalidatePath("/admin/products");
  redirect("/admin/reviews?updated=1");
}
