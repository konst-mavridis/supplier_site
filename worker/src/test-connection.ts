import { assertValidServiceRoleKey, config } from "./config";
import { supabase } from "./supabase";

async function main() {
  console.log("Validating worker configuration...");
  assertValidServiceRoleKey();

  console.log("Connecting to Supabase and verifying service_role RPC access...");

  // Non-mutating verification: nil UUID heartbeat check returns false (not 42501) ONLY for service_role
  const { data: rpcCheck, error: rpcError } = await supabase.rpc(
    "heartbeat_sync_run",
    {
      p_run_id: "00000000-0000-0000-0000-000000000000",
      p_worker_id: config.workerId,
    }
  );

  if (rpcError) {
    console.error("Queue RPC permission check failed:", rpcError.message);
    process.exitCode = 1;
    return;
  }

  const { count, error } = await supabase
    .from("sync_runs")
    .select("id", { count: "exact", head: true });

  if (error) {
    console.error("Supabase sync_runs query failed:", error.message);
    process.exitCode = 1;
    return;
  }

  console.log("Supabase service_role connection verified.");
  console.log(
    `RPC heartbeat check passed (nil probe=${String(rpcCheck)}). sync_runs rows: ${count ?? 0}`
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
