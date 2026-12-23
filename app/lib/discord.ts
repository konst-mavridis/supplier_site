import "server-only";

import type { ContactMethod } from "./types";

interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

interface DiscordEmbed {
  title: string;
  description?: string;
  color?: number;
  fields?: DiscordEmbedField[];
  timestamp?: string;
  footer?: { text: string };
}

function isAllowedDiscordWebhookUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    const validHost =
      host === "discord.com" ||
      host === "discordapp.com" ||
      host.endsWith(".discord.com");
    return validHost && url.pathname.startsWith("/api/webhooks/");
  } catch {
    return false;
  }
}

export function maskContactPreview(method: ContactMethod, value: string): string {
  const trimmed = value.trim();
  if (method === "email") {
    const at = trimmed.indexOf("@");
    if (at > 1) {
      return `${trimmed.slice(0, 2)}***${trimmed.slice(at)}`;
    }
  }
  if (trimmed.length <= 4) return "****";
  return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
}

async function sendDiscordEmbed(
  embed: DiscordEmbed
): Promise<{ sent: boolean; reason?: string }> {
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    return { sent: false, reason: "not_configured" };
  }

  if (!isAllowedDiscordWebhookUrl(webhookUrl)) {
    console.warn("[Discord] Ignoring invalid DISCORD_WEBHOOK_URL host/path.");
    return { sent: false, reason: "invalid_webhook_url" };
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "SupplierHub Alerts",
        embeds: [
          {
            ...embed,
            timestamp: embed.timestamp ?? new Date().toISOString(),
            footer: embed.footer ?? { text: "SupplierHub Platform" },
          },
        ],
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      console.error(`[Discord] Webhook responded with HTTP ${res.status}`);
      return { sent: false, reason: `http_${res.status}` };
    }

    return { sent: true };
  } catch (err) {
    console.error(
      "[Discord] Notification delivery failed:",
      err instanceof Error ? err.message : "unknown_error"
    );
    return { sent: false, reason: "network_error" };
  }
}

export async function notifyNewProductRequest(params: {
  requestId: string;
  productTitle: string;
  productSlug: string;
  requesterName: string;
  contactMethod: ContactMethod;
  contactValue: string;
  hasNote: boolean;
}) {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    ""
  );

  return sendDiscordEmbed({
    title: "New Guest Product Link Request",
    color: 0x10b981, // emerald-500
    description: `A visitor requested sourcing details for **${params.productTitle.slice(0, 140)}**.`,
    fields: [
      {
        name: "Request ID",
        value: `\`${params.requestId.slice(0, 8)}\``,
        inline: true,
      },
      {
        name: "Requester",
        value: params.requesterName.slice(0, 60),
        inline: true,
      },
      {
        name: "Channel (Masked)",
        value: `${params.contactMethod.toUpperCase()} · \`${maskContactPreview(
          params.contactMethod,
          params.contactValue
        )}\``,
        inline: true,
      },
      {
        name: "Customer Note",
        value: params.hasNote ? "Included (view in Admin)" : "None",
        inline: true,
      },
      {
        name: "Quick Links",
        value: `[Open Admin Requests](${siteUrl}/admin/requests) · [View Public Product](${siteUrl}/products/${encodeURIComponent(
          params.productSlug
        )})`,
        inline: false,
      },
    ],
  });
}

export async function notifyManualSyncQueued(params: {
  runId: string;
  supplierName: string;
  platform: string;
}) {
  return sendDiscordEmbed({
    title: "Supplier Sync Queued",
    color: 0x3b82f6,
    fields: [
      { name: "Supplier", value: params.supplierName.slice(0, 100), inline: true },
      { name: "Platform", value: params.platform.toUpperCase(), inline: true },
      { name: "Job ID", value: `\`${params.runId.slice(0, 8)}\``, inline: true },
    ],
  });
}
