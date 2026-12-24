import "server-only";

import { createHash, createHmac } from "node:crypto";

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicBaseUrl: string;
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? "";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
  const bucketName = process.env.R2_BUCKET_NAME?.trim() ?? "";
  const publicBaseUrl = (
    process.env.R2_PUBLIC_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_R2_PUBLIC_BASE_URL?.trim() ||
    ""
  ).replace(/\/+$/, "");

  if (
    !accountId ||
    !accessKeyId ||
    !secretAccessKey ||
    !bucketName ||
    !publicBaseUrl
  ) {
    return null;
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicBaseUrl,
  };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function buildSigV4Headers(params: {
  method: "PUT" | "DELETE";
  host: string;
  canonicalUri: string;
  payloadHash: string;
  extraHeaders?: Record<string, string>;
  accessKeyId: string;
  secretAccessKey: string;
}): Record<string, string> {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";

  const headersToSign: Record<string, string> = {
    host: params.host,
    "x-amz-content-sha256": params.payloadHash,
    "x-amz-date": amzDate,
    ...(params.extraHeaders ?? {}),
  };

  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k.toLowerCase()}:${headersToSign[k].trim()}\n`)
    .join("");
  const signedHeaders = sortedKeys.map((k) => k.toLowerCase()).join(";");

  const canonicalRequest = [
    params.method,
    params.canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    params.payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  return {
    ...headersToSign,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export async function uploadBytesToCloudflareR2(params: {
  objectKey: string;
  bytes: Uint8Array;
  contentType: string;
}): Promise<{ publicUrl: string; bucket: "cloudflare-r2" }> {
  const cfg = getR2Config();
  if (!cfg) {
    throw new Error("Cloudflare R2 is not configured");
  }

  const cleanKey = params.objectKey.replace(/^\/+/, "");
  const encodedKey = cleanKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");

  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeURIComponent(cfg.bucketName)}/${encodedKey}`;
  const payloadHash = sha256Hex(params.bytes);
  const cacheControl = "public, max-age=31536000, immutable";

  const signedHeaders = buildSigV4Headers({
    method: "PUT",
    host,
    canonicalUri,
    payloadHash,
    extraHeaders: {
      "cache-control": cacheControl,
      "content-type": params.contentType,
    },
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
  });

  const res = await fetch(`https://${host}${canonicalUri}`, {
    method: "PUT",
    headers: signedHeaders,
    body: Buffer.from(params.bytes),
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    throw new Error(`Cloudflare R2 upload failed with HTTP ${res.status}`);
  }

  return {
    bucket: "cloudflare-r2",
    publicUrl: `${cfg.publicBaseUrl}/${cleanKey}`,
  };
}

export async function deleteFromCloudflareR2(
  publicUrlOrKey: string
): Promise<void> {
  const cfg = getR2Config();
  if (!cfg) return;

  let objectKey = publicUrlOrKey;
  if (publicUrlOrKey.startsWith(cfg.publicBaseUrl)) {
    objectKey = publicUrlOrKey.slice(cfg.publicBaseUrl.length).replace(/^\/+/, "");
  } else if (publicUrlOrKey.startsWith("https://")) {
    try {
      objectKey = new URL(publicUrlOrKey).pathname.replace(/^\/+/, "");
    } catch {
      return;
    }
  }

  if (!objectKey) return;

  const encodedKey = objectKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeURIComponent(cfg.bucketName)}/${encodedKey}`;
  const emptyHash = sha256Hex("");

  const signedHeaders = buildSigV4Headers({
    method: "DELETE",
    host,
    canonicalUri,
    payloadHash: emptyHash,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
  });

  await fetch(`https://${host}${canonicalUri}`, {
    method: "DELETE",
    headers: signedHeaders,
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    // Non-fatal cleanup
  });
}
