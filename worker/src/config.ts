import "dotenv/config";

function optionalEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const value = raw !== undefined && raw !== "" ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value <= 0) {
    return fallback;
  }
  return value;
}

function probabilityThreshold(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const value = raw !== undefined && raw !== "" ? Number(raw) : fallback;
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    return fallback;
  }
  return value;
}

const supabaseUrl =
  optionalEnv("SUPABASE_URL") || optionalEnv("NEXT_PUBLIC_SUPABASE_URL");
const serviceRoleKey = optionalEnv("SUPABASE_SERVICE_ROLE_KEY");
const autoMatchThreshold = probabilityThreshold("MATCH_AUTO_THRESHOLD", 0.88);
const rawReviewThreshold = probabilityThreshold("MATCH_REVIEW_THRESHOLD", 0.55);
const reviewMatchThreshold =
  rawReviewThreshold < autoMatchThreshold
    ? rawReviewThreshold
    : Math.max(0.1, autoMatchThreshold - 0.2);

export const config = {
  supabaseUrl,
  serviceRoleKey,
  isPublishableKeyMisconfigured: serviceRoleKey.startsWith("sb_publishable_"),
  workerId: optionalEnv("WORKER_ID") || "worker-main",
  port: process.env.PORT ? Number(process.env.PORT) : null,
  isVercelRuntime: Boolean(
    process.env.VERCEL || process.env.VERCEL_ENV || process.env.SERVERLESS_ONLY === "1"
  ),
  pollIntervalMs: positiveInteger("POLL_INTERVAL_MS", 5000),
  heartbeatIntervalMs: positiveInteger("HEARTBEAT_INTERVAL_MS", 30000),
  recoveryIntervalMs: positiveInteger("RECOVERY_INTERVAL_MS", 60000),
  maxConsecutiveHeartbeatErrors: positiveInteger(
    "MAX_HEARTBEAT_CONSECUTIVE_ERRORS",
    3
  ),
  shutdownGraceMs: positiveInteger("SHUTDOWN_GRACE_MS", 20000),
  adapterRequestDelayMs: positiveInteger("ADAPTER_REQUEST_DELAY_MS", 800),
  adapterTimeoutMs: positiveInteger("ADAPTER_TIMEOUT_MS", 25000),
  adapterMaxItemsPerSync: positiveInteger("ADAPTER_MAX_ITEMS_PER_SYNC", 100),
  serverlessTimeBudgetMs: positiveInteger("SERVERLESS_TIME_BUDGET_MS", 44000),
  matchAutoThreshold: autoMatchThreshold,
  matchReviewThreshold: reviewMatchThreshold,
  discordWebhookUrl: optionalEnv("DISCORD_WEBHOOK_URL") || null,
};

export function assertValidServiceRoleKey(): void {
  if (!config.supabaseUrl) {
    throw new Error("Missing environment variable: SUPABASE_URL");
  }
  if (!config.serviceRoleKey) {
    throw new Error("Missing environment variable: SUPABASE_SERVICE_ROLE_KEY");
  }
  if (config.isPublishableKeyMisconfigured) {
    throw new Error(
      "Invalid SUPABASE_SERVICE_ROLE_KEY: detected a publishable key (sb_publishable_*). " +
        "The worker requires a Supabase secret/service_role key (sb_secret_*) to execute restricted queue RPCs."
    );
  }
}
