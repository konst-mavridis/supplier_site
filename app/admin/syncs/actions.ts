"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { notifyManualSyncQueued } from "@/app/lib/discord";
import { isValidUuid } from "@/app/lib/validation";
import { scheduleRemoteWorkerTick } from "@/app/lib/worker-trigger";
import { requireAdmin } from "../../utils/supabase/admin";

export async function startManualSyncAction(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const supplierId = String(formData.get("supplier_id") ?? "").trim();
  if (!isValidUuid(supplierId)) {
    redirect("/admin/syncs?error=invalid_supplier");
  }

  const { data: supplier } = await supabase
    .from("suppliers")
    .select("id, name, platform, status")
    .eq("id", supplierId)
    .single();

  if (!supplier || supplier.status !== "active") {
    redirect("/admin/syncs?error=supplier_not_active");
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
      redirect("/admin/syncs?error=sync_already_active");
    }
    redirect("/admin/syncs?error=queue_failed");
  }

  await notifyManualSyncQueued({
    runId: run.id,
    supplierName: supplier.name,
    platform: supplier.platform,
  });

  scheduleRemoteWorkerTick();

  revalidatePath("/admin");
  revalidatePath("/admin/syncs");
  revalidatePath(`/admin/suppliers/${supplier.id}`);
  redirect("/admin/syncs?queued=1");
}

export async function retrySyncRunAction(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const runId = String(formData.get("run_id") ?? "").trim();
  if (!isValidUuid(runId)) {
    redirect("/admin/syncs?error=invalid_run");
  }

  const { data: existingRun } = await supabase
    .from("sync_runs")
    .select("id, supplier_id, status, suppliers(name, platform, status)")
    .eq("id", runId)
    .single();

  if (
    !existingRun ||
    !["failed", "partial", "cancelled"].includes(existingRun.status)
  ) {
    redirect("/admin/syncs?error=not_retryable");
  }

  const sup = Array.isArray(existingRun.suppliers)
    ? existingRun.suppliers[0]
    : existingRun.suppliers;

  if (!sup || sup.status !== "active") {
    redirect("/admin/syncs?error=supplier_not_active");
  }

  const { data: newRun, error } = await supabase
    .from("sync_runs")
    .insert({
      supplier_id: existingRun.supplier_id,
      status: "queued",
      triggered_by: user.id,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      redirect("/admin/syncs?error=sync_already_active");
    }
    redirect("/admin/syncs?error=queue_failed");
  }

  await notifyManualSyncQueued({
    runId: newRun.id,
    supplierName: sup.name,
    platform: sup.platform,
  });

  scheduleRemoteWorkerTick();

  revalidatePath("/admin");
  revalidatePath("/admin/syncs");
  redirect("/admin/syncs?retried=1");
}

export async function wakeRemoteWorkerAction() {
  await requireAdmin();
  scheduleRemoteWorkerTick();
  revalidatePath("/admin/syncs");
  redirect("/admin/syncs?woken=1");
}

export async function cancelQueuedSyncAction(formData: FormData) {
  const { supabase } = await requireAdmin();

  const runId = String(formData.get("run_id") ?? "").trim();
  if (!isValidUuid(runId)) {
    redirect("/admin/syncs?error=invalid_run");
  }

  await supabase
    .from("sync_runs")
    .update({
      status: "cancelled",
      worker_id: null,
      locked_at: null,
      heartbeat_at: null,
      finished_at: new Date().toISOString(),
      error_summary: "Cancelled manually by administrator",
    })
    .eq("id", runId)
    .in("status", ["queued", "running"]);

  revalidatePath("/admin");
  revalidatePath("/admin/syncs");
  redirect("/admin/syncs?cancelled=1");
}
