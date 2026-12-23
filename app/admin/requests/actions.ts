"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RequestStatus } from "@/app/lib/types";
import { ALLOWED_REQUEST_STATUSES, isValidUuid } from "@/app/lib/validation";
import { requireAdmin } from "../../utils/supabase/admin";

export async function updateProductRequestAction(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const requestId = String(formData.get("request_id") ?? "").trim();
  const status = String(formData.get("status") ?? "").trim() as RequestStatus;
  const adminNotes = String(formData.get("admin_notes") ?? "")
    .trim()
    .slice(0, 2000);

  if (
    !isValidUuid(requestId) ||
    !ALLOWED_REQUEST_STATUSES.includes(status)
  ) {
    redirect("/admin/requests?error=invalid_fields");
  }

  const { error } = await supabase
    .from("product_requests")
    .update({
      status,
      admin_notes: adminNotes || null,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", requestId);

  if (error) {
    redirect(`/admin/requests/${requestId}?error=update_failed`);
  }

  revalidatePath("/admin");
  revalidatePath("/admin/requests");
  revalidatePath(`/admin/requests/${requestId}`);
  redirect(`/admin/requests/${requestId}?saved=1`);
}
