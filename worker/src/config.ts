import "dotenv/config";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw !== undefined && raw !== "" ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

function probabilityThreshold(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw !== undefined && raw !== "" ? Number(raw) : fallback;
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new Error(`${name} must be a number in (0, 1]`);
  }
  return value;
}

const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
const autoMatchThreshold = probabilityThreshold("MATCH_AUTO_THRESHOLD", 0.88);
const reviewMatchThreshold = probabilityThreshold("MATCH_REVIEW_THRESHOLD", 0.55);

if (reviewMatchThreshold >= autoMatchThreshold) {
  throw new Error(
    "MATCH_REVIEW_THRESHOLD must be strictly less than MATCH_AUTO_THRESHOLD"
  );
}

export const config = {
  supabaseUrl: requiredEnv("SUPABASE_URL"),
  serviceRoleKey,
  isPublishableKeyMisconfigured: serviceRoleKey.startsWith("sb_publishable_"),
  workerId: requiredEnv("WORKER_ID"),
  pollIntervalMs: positiveInteger("POLL_INTERVAL_MS", 5000),
  heartbeatIntervalMs: positiveInteger("HEARTBEAT_INTERVAL_MS", 30000),
  recoveryIntervalMs: positiveInteger("RECOVERY_INTERVAL_MS", 60000),
  maxConsecutiveHeartbeatErrors: positiveInteger(
    "MAX_HEARTBEAT_CONSECUTIVE_ERRORS",
    3
  ),
  shutdownGraceMs: positiveInteger("SHUTDOWN_GRACE_MS", 20000),
  adapterRequestDelayMs: positiveInteger("ADAPTER_REQUEST_DELAY_MS", 800),
  adapterTimeoutMs: positiveInteger("ADAPTER_TIMEOUT_MS", 15000),
  adapterMaxItemsPerSync: positiveInteger("ADAPTER_MAX_ITEMS_PER_SYNC", 100),
  matchAutoThreshold: autoMatchThreshold,
  matchReviewThreshold: reviewMatchThreshold,
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL?.trim() || null,
};

export function assertValidServiceRoleKey(): void {
  if (config.isPublishableKeyMisconfigured) {
    throw new Error(
      "Invalid SUPABASE_SERVICE_ROLE_KEY in worker/.env: detected a publishable key (sb_publishable_*). " +
        "The worker requires a Supabase secret/service_role key (sb_secret_*) to execute restricted queue RPCs."
    );
  }
}
