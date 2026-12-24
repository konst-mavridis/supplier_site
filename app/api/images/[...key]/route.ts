import { NextResponse } from "next/server";

const SAFE_KEY_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const DEFAULT_R2_PUBLIC_BASE =
  "https://pub-b4c60fb9d48444db81f149ad37b30ca4.r2.dev";

export async function GET(
  _request: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  const { key } = await context.params;
  if (!Array.isArray(key) || key.length < 2 || key.length > 6) {
    return new NextResponse("Invalid image path", { status: 400 });
  }

  // Strictly restrict proxy to product image keys only (no SSRF or path traversal)
  if (key[0] !== "products") {
    return new NextResponse("Forbidden", { status: 403 });
  }

  for (const segment of key) {
    if (!SAFE_KEY_SEGMENT_RE.test(segment) || segment === "." || segment === "..") {
      return new NextResponse("Invalid path segment", { status: 400 });
    }
  }

  const r2Base = (
    process.env.R2_PUBLIC_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_R2_PUBLIC_BASE_URL?.trim() ||
    DEFAULT_R2_PUBLIC_BASE
  ).replace(/\/+$/, "");

  const upstreamUrl = `${r2Base}/${key.map(encodeURIComponent).join("/")}`;

  try {
    const upstream = await fetch(upstreamUrl, {
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(15_000),
    });

    if (!upstream.ok) {
      return new NextResponse("Image not found", {
        status: upstream.status === 404 ? 404 : 502,
      });
    }

    const contentType =
      upstream.headers.get("content-type") ||
      (key[key.length - 1].endsWith(".webp") ? "image/webp" : "image/jpeg");

    const bytes = await upstream.arrayBuffer();

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse("Upstream image fetch failed", { status: 502 });
  }
}
