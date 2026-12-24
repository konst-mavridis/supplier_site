import "server-only";

import { after } from "next/server";

function getRemoteWorkerConfig(): {
  tickUrl: string;
  secret: string;
} | null {
  const baseUrl = process.env.WORKER_SITE_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.WORKER_TRIGGER_SECRET?.trim();

  if (!baseUrl || !secret) {
    return null;
  }

  try {
    const parsed = new URL(baseUrl);
    if (
      parsed.protocol !== "https:" &&
      parsed.hostname !== "localhost" &&
      parsed.hostname !== "127.0.0.1"
    ) {
      return null;
    }
    return {
      tickUrl: `${parsed.origin}/api/tick`,
      secret,
    };
  } catch {
    return null;
  }
}

export async function dispatchRemoteWorkerTick(): Promise<{
  dispatched: boolean;
  reason?: string;
}> {
  const cfg = getRemoteWorkerConfig();
  if (!cfg) {
    return { dispatched: false, reason: "not_configured" };
  }

  try {
    const res = await fetch(cfg.tickUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.secret}`,
      },
      // Wait long enough for Vercel to start the serverless invocation without blocking UI
      signal: AbortSignal.timeout(55_000),
    });

    if (!res.ok) {
      console.warn(`[WorkerTrigger] Remote worker returned HTTP ${res.status}`);
      return { dispatched: false, reason: `http_${res.status}` };
    }

    return { dispatched: true };
  } catch (err) {
    console.warn(
      "[WorkerTrigger] Remote worker dispatch warning:",
      err instanceof Error ? err.message : "network_error"
    );
    return { dispatched: false, reason: "network_error" };
  }
}

/**
 * Schedules a non-blocking remote worker wakeup via Next.js 16 `after()`
 * so Server Actions redirect immediately while the Vercel worker starts processing.
 */
export function scheduleRemoteWorkerTick(): void {
  if (!getRemoteWorkerConfig()) return;

  after(async () => {
    await dispatchRemoteWorkerTick();
  });
}
