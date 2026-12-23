import { config } from "../config";
import { createLogger } from "../logger";

const log = createLogger({ workerId: config.workerId });

interface WorkerDiscordEmbed {
  title: string;
  description?: string;
  color: number;
  fields?: { name: string; value: string; inline?: boolean }[];
}

function isValidDiscordWebhook(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      (host === "discord.com" ||
        host === "discordapp.com" ||
        host.endsWith(".discord.com")) &&
      parsed.pathname.startsWith("/api/webhooks/")
    );
  } catch {
    return false;
  }
}

async function postDiscordEmbed(
  embed: WorkerDiscordEmbed,
  webhookOverride?: string | null
): Promise<boolean> {
  const url = (webhookOverride ?? config.discordWebhookUrl)?.trim();
  if (!url) return false;

  if (!isValidDiscordWebhook(url)) {
    log.warn("discord.invalid_webhook_url");
    return false;
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "SupplierHub Worker",
        embeds: [
          {
            ...embed,
            timestamp: new Date().toISOString(),
            footer: { text: `Worker ${config.workerId}` },
          },
        ],
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      log.warn("discord.http_error", { status: res.status });
      return false;
    }
    return true;
  } catch (error) {
    log.warn("discord.network_error", { error });
    return false;
  }
}

export async function notifySyncStarted(params: {
  runId: string;
  supplierName: string;
  platform: string;
  attempt: number;
  maxAttempts: number;
}) {
  return postDiscordEmbed({
    title: "Supplier Sync Started",
    color: 0x3b82f6,
    fields: [
      { name: "Supplier", value: params.supplierName.slice(0, 100), inline: true },
      { name: "Platform", value: params.platform.toUpperCase(), inline: true },
      {
        name: "Attempt",
        value: `${params.attempt} / ${params.maxAttempts}`,
        inline: true,
      },
      { name: "Run ID", value: `\`${params.runId.slice(0, 8)}\``, inline: true },
    ],
  });
}

export async function notifySyncCompleted(params: {
  runId: string;
  supplierName: string;
  status: "succeeded" | "partial";
  totalFound: number;
  totalImported: number;
  totalUpdated: number;
  totalSkipped: number;
  totalErrors: number;
}) {
  return postDiscordEmbed({
    title:
      params.status === "succeeded"
        ? "Supplier Sync Completed"
        : "Supplier Sync Completed With Warnings",
    color: params.status === "succeeded" ? 0x10b981 : 0xf59e0b,
    fields: [
      { name: "Supplier", value: params.supplierName.slice(0, 100), inline: true },
      { name: "Run ID", value: `\`${params.runId.slice(0, 8)}\``, inline: true },
      {
        name: "Statistics",
        value: `Found: **${params.totalFound}** · Imported: **${params.totalImported}** · Updated: **${params.totalUpdated}** · Skipped: **${params.totalSkipped}** · Errors: **${params.totalErrors}**`,
        inline: false,
      },
    ],
  });
}

export async function notifySyncFailed(params: {
  runId: string;
  supplierName: string;
  attempt: number;
  maxAttempts: number;
  willRetry: boolean;
  errorSummary: string;
}) {
  return postDiscordEmbed({
    title: params.willRetry
      ? "Supplier Sync Failed (Scheduled for Retry)"
      : "Supplier Sync Failed Permanently",
    color: params.willRetry ? 0xf59e0b : 0xef4444,
    fields: [
      { name: "Supplier", value: params.supplierName.slice(0, 100), inline: true },
      {
        name: "Attempt",
        value: `${params.attempt} / ${params.maxAttempts}`,
        inline: true,
      },
      { name: "Run ID", value: `\`${params.runId.slice(0, 8)}\``, inline: true },
      {
        name: "Error",
        value: params.errorSummary.slice(0, 400) || "Unknown error",
        inline: false,
      },
    ],
  });
}

export async function notifyCriticalWorkerError(message: string) {
  return postDiscordEmbed({
    title: "Critical Worker Error",
    color: 0xdc2626,
    description: message.slice(0, 500),
  });
}
