import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { scheduleRemoteWorkerTick } from "@/app/lib/worker-trigger";

function isAuthorizedCronRequest(request: Request): boolean {
  const expected =
    process.env.CRON_SECRET?.trim() ||
    process.env.WORKER_TRIGGER_SECRET?.trim() ||
    "";
  if (!expected) return false;

  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!token || token.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

export async function POST(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json(
      {
        error:
          "SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL must be configured for scheduled auto-syncs.",
      },
      { status: 503 }
    );
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: activeSuppliers, error: supErr } = await supabase
    .from("suppliers")
    .select("id, name")
    .eq("status", "active");

  if (supErr) {
    return NextResponse.json({ error: supErr.message }, { status: 500 });
  }

  const { data: activeRuns } = await supabase
    .from("sync_runs")
    .select("supplier_id")
    .in("status", ["queued", "running"]);

  const busySupplierIds = new Set(
    (activeRuns ?? []).map((r) => r.supplier_id as string)
  );

  let queued = 0;
  let skippedBusy = 0;

  for (const sup of activeSuppliers ?? []) {
    if (busySupplierIds.has(sup.id)) {
      skippedBusy++;
      continue;
    }

    const { error: insertErr } = await supabase.from("sync_runs").insert({
      supplier_id: sup.id,
      status: "queued",
      max_attempts: 3,
    });

    if (!insertErr) {
      queued++;
    }
  }

  if (queued > 0) {
    scheduleRemoteWorkerTick();
  }

  return NextResponse.json({
    ok: true,
    activeSuppliers: activeSuppliers?.length ?? 0,
    queued,
    skippedBusy,
  });
}
