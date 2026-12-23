export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogContext {
  workerId?: string;
  runId?: string;
  supplierId?: string;
  attempt?: number;
  [key: string]: unknown;
}

const REDACTED_KEYS = new Set([
  "serviceRoleKey",
  "apikey",
  "authorization",
  "password",
  "token",
  "webhookUrl",
  "discordWebhookUrl",
]);

function sanitizeMeta(meta?: LogContext): Record<string, unknown> {
  if (!meta) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (REDACTED_KEYS.has(k) || /secret|key|token|password/i.test(k)) {
      clean[k] = "[REDACTED]";
    } else if (v instanceof Error) {
      clean[k] = { name: v.name, message: v.message };
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export function createLogger(defaultContext: LogContext = {}) {
  function emit(level: LogLevel, event: string, meta?: LogContext) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      event,
      ...sanitizeMeta(defaultContext),
      ...sanitizeMeta(meta),
    };
    const line = JSON.stringify(entry);
    if (level === "error") {
      console.error(line);
    } else if (level === "warn") {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  return {
    debug: (event: string, meta?: LogContext) => emit("debug", event, meta),
    info: (event: string, meta?: LogContext) => emit("info", event, meta),
    warn: (event: string, meta?: LogContext) => emit("warn", event, meta),
    error: (event: string, meta?: LogContext) => emit("error", event, meta),
    child: (extra: LogContext) =>
      createLogger({ ...defaultContext, ...extra }),
  };
}
