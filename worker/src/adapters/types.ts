export type SupportedPlatform = "yupoo" | "findqc";

export interface SupplierSyncConfig {
  authorized?: boolean;
  maxItems?: number;
  requestDelayMs?: number;
  autoApproveImages?: boolean;
  createDraftForUnmatched?: boolean;
  defaultBrand?: string;
  defaultCategory?: string;
  defaultCurrency?: string;
}

export interface SupplierRecord {
  id: string;
  name: string;
  slug: string;
  platform: SupportedPlatform;
  base_url: string;
  status: "active" | "paused" | "disabled";
  sync_config: SupplierSyncConfig | null;
}

export interface DiscoveredSourceItem {
  externalId: string;
  sourceUrl: string;
  titleHint?: string;
  thumbnailHint?: string;
  rawMeta?: Record<string, unknown>;
}

export interface ExtractedSourceProduct {
  externalId: string;
  sourceUrl: string;
  title: string;
  description?: string | null;
  brand?: string | null;
  category?: string | null;
  price?: number | null;
  currency?: string;
  availability?: "available" | "unavailable" | "unknown";
  attributes?: Record<string, string | number | boolean | string[]>;
  imageUrls: string[];
  rawData: Record<string, unknown>;
}

export class SyncRunError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    options: { code: string; retryable: boolean; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = "SyncRunError";
    this.code = options.code;
    this.retryable = options.retryable;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export class AdapterComplianceError extends SyncRunError {
  constructor(message: string, code = "COMPLIANCE_HALT") {
    super(message, { code, retryable: false });
    this.name = "AdapterComplianceError";
  }
}

export class AdapterTransientError extends SyncRunError {
  constructor(
    message: string,
    code = "TRANSIENT_UPSTREAM",
    retryAfterSeconds?: number
  ) {
    super(message, { code, retryable: true, retryAfterSeconds });
    this.name = "AdapterTransientError";
  }
}

export interface AdapterContext {
  signal: AbortSignal;
  timeoutMs: number;
  requestDelayMs: number;
  maxItems: number;
  fetchFn?: typeof fetch;
}

export interface SourceAdapter {
  readonly platform: SupportedPlatform;
  validateOrigin(baseUrl: string): URL;
  discover(
    supplier: SupplierRecord,
    ctx: AdapterContext
  ): Promise<DiscoveredSourceItem[]>;
  extract(
    item: DiscoveredSourceItem,
    supplier: SupplierRecord,
    ctx: AdapterContext
  ): Promise<ExtractedSourceProduct>;
}

export const BOT_USER_AGENT =
  "SupplierHubSyncBot/1.0 (+authorized-supplier-sync)";

const ANTI_BOT_MARKERS = [
  "cf-turnstile",
  "challenges.cloudflare.com",
  "g-recaptcha",
  "hcaptcha.com",
  "verify you are human",
  "attention required! | cloudflare",
  "enable javascript and cookies to continue",
];

export function detectAntiBotChallenge(html: string): boolean {
  const sample = html.slice(0, 12_000).toLowerCase();
  return ANTI_BOT_MARKERS.some((marker) => sample.includes(marker));
}

export function isDisallowedByRobotsTxt(
  robotsTxt: string,
  targetPathname: string,
  botToken = "supplierhubsyncbot"
): boolean {
  const lines = robotsTxt.split(/\r?\n/);
  let matchingGroup = false;
  let sawSpecificGroup = false;
  const wildcardRules: { allow: boolean; path: string }[] = [];
  const specificRules: { allow: boolean; path: string }[] = [];
  let currentAgents: string[] = [];
  let collectingRules = false;

  for (const rawLine of lines) {
    const commentIdx = rawLine.indexOf("#");
    const line = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
    if (!line) continue;

    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const directive = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (directive === "user-agent") {
      if (collectingRules) {
        currentAgents = [];
        collectingRules = false;
      }
      currentAgents.push(value.toLowerCase());
      matchingGroup = currentAgents.some(
        (ua) => ua === "*" || ua.includes(botToken)
      );
      if (currentAgents.some((ua) => ua.includes(botToken))) {
        sawSpecificGroup = true;
      }
    } else if (directive === "disallow" || directive === "allow") {
      collectingRules = true;
      if (!matchingGroup || !value) continue;
      const rule = { allow: directive === "allow", path: value };
      if (currentAgents.some((ua) => ua.includes(botToken))) {
        specificRules.push(rule);
      } else if (currentAgents.includes("*")) {
        wildcardRules.push(rule);
      }
    }
  }

  const rules = sawSpecificGroup ? specificRules : wildcardRules;
  let longestMatchLen = -1;
  let allowed = true;

  for (const rule of rules) {
    if (targetPathname.startsWith(rule.path)) {
      if (rule.path.length > longestMatchLen) {
        longestMatchLen = rule.path.length;
        allowed = rule.allow;
      }
    }
  }

  return !allowed;
}

export class CompliantHttpClient {
  private readonly robotsCache = new Map<string, string>();
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
  }

  private async ensureRobotsAllowed(
    targetUrl: URL,
    ctx: AdapterContext
  ): Promise<void> {
    const origin = targetUrl.origin;
    let robotsBody = this.robotsCache.get(origin);

    if (robotsBody === undefined) {
      const robotsUrl = new URL("/robots.txt", origin).toString();
      try {
        const res = await this.fetchImpl(robotsUrl, {
          method: "GET",
          headers: { "User-Agent": BOT_USER_AGENT },
          signal: AbortSignal.any([
            ctx.signal,
            AbortSignal.timeout(Math.min(ctx.timeoutMs, 8000)),
          ]),
        });
        robotsBody = res.ok ? await res.text() : "";
      } catch {
        robotsBody = "";
      }
      this.robotsCache.set(origin, robotsBody);
    }

    if (robotsBody && isDisallowedByRobotsTxt(robotsBody, targetUrl.pathname)) {
      throw new AdapterComplianceError(
        `Access to ${targetUrl.pathname} is disallowed by robots.txt`,
        "ROBOTS_DISALLOWED"
      );
    }
  }

  async getText(
    urlString: string,
    allowedDomainSuffixes: string[],
    ctx: AdapterContext
  ): Promise<string> {
    if (ctx.signal.aborted) {
      throw new SyncRunError("Sync aborted", {
        code: "ABORTED",
        retryable: false,
      });
    }

    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:") {
      throw new AdapterComplianceError(
        "Only HTTPS source URLs are permitted",
        "INSECURE_PROTOCOL"
      );
    }

    const host = parsed.hostname.toLowerCase();
    const hostAllowed = allowedDomainSuffixes.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
    if (!hostAllowed) {
      throw new AdapterComplianceError(
        `Host ${host} is outside authorized adapter domain allowlist`,
        "UNAUTHORIZED_HOST"
      );
    }

    await this.ensureRobotsAllowed(parsed, ctx);

    let res: Response;
    try {
      res = await this.fetchImpl(parsed.toString(), {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": BOT_USER_AGENT,
          Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
        },
        signal: AbortSignal.any([
          ctx.signal,
          AbortSignal.timeout(ctx.timeoutMs),
        ]),
      });
    } catch (err) {
      if (ctx.signal.aborted) {
        throw new SyncRunError("Sync aborted", {
          code: "ABORTED",
          retryable: false,
        });
      }
      throw new AdapterTransientError(
        `Network request failed: ${err instanceof Error ? err.message : String(err)}`,
        "NETWORK_ERROR"
      );
    }

    // Verify post-redirect hostname remains within allowlist
    if (res.url) {
      const finalHost = new URL(res.url).hostname.toLowerCase();
      const finalAllowed = allowedDomainSuffixes.some(
        (suffix) => finalHost === suffix || finalHost.endsWith(`.${suffix}`)
      );
      if (!finalAllowed) {
        throw new AdapterComplianceError(
          `Redirected outside authorized domain allowlist to ${finalHost}`,
          "UNAUTHORIZED_REDIRECT"
        );
      }
    }

    if (res.status === 401 || res.status === 403) {
      throw new AdapterComplianceError(
        `Source returned HTTP ${res.status}; halting without bypassing access restriction`,
        `HTTP_${res.status}_RESTRICTED`
      );
    }

    if (res.status === 429) {
      const retryHeader = Number(res.headers.get("retry-after") ?? "");
      const retrySecs =
        Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 120;
      throw new AdapterTransientError(
        `Rate limited by upstream (HTTP 429)`,
        "HTTP_429_RATE_LIMITED",
        retrySecs
      );
    }

    if (res.status >= 500) {
      throw new AdapterTransientError(
        `Upstream server error (HTTP ${res.status})`,
        `HTTP_${res.status}`
      );
    }

    if (!res.ok) {
      throw new SyncRunError(`Upstream returned HTTP ${res.status}`, {
        code: `HTTP_${res.status}`,
        retryable: false,
      });
    }

    const body = await res.text();
    if (detectAntiBotChallenge(body)) {
      throw new AdapterComplianceError(
        "Anti-bot or CAPTCHA challenge detected; halting immediately per compliance policy",
        "ANTIBOT_CHALLENGE_DETECTED"
      );
    }

    return body;
  }
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, " "));
}

export function extractPriceFromText(text: string): {
  price: number | null;
  currency: string;
} {
  const cnyMatch =
    text.match(/(?:¥|￥|CNY|RMB)\s*(\d{1,6}(?:\.\d{1,2})?)/i) ??
    text.match(/(\d{1,6}(?:\.\d{1,2})?)\s*(?:元|RMB|CNY)/i);
  if (cnyMatch) {
    return { price: Number(cnyMatch[1]), currency: "CNY" };
  }
  const usdMatch = text.match(/(?:\$|USD)\s*(\d{1,6}(?:\.\d{1,2})?)/i);
  if (usdMatch) {
    return { price: Number(usdMatch[1]), currency: "USD" };
  }
  const eurMatch = text.match(/(?:€|EUR)\s*(\d{1,6}(?:\.\d{1,2})?)/i);
  if (eurMatch) {
    return { price: Number(eurMatch[1]), currency: "EUR" };
  }
  return { price: null, currency: "CNY" };
}
