import type { NextConfig } from "next";

const remotePatterns: NonNullable<NextConfig["images"]>["remotePatterns"] = [
  {
    protocol: "https",
    hostname: "*.supabase.co",
    pathname: "/storage/v1/object/public/product-images/**",
  },
  {
    protocol: "https",
    hostname: "*.r2.dev",
    pathname: "/**",
  },
];

// Dynamically allow custom Cloudflare R2 domain if configured (e.g. cdn.yourdomain.com)
const customR2Base =
  process.env.R2_PUBLIC_BASE_URL?.trim() ||
  process.env.NEXT_PUBLIC_R2_PUBLIC_BASE_URL?.trim();

if (customR2Base) {
  try {
    const parsed = new URL(customR2Base);
    if (parsed.protocol === "https:") {
      remotePatterns.push({
        protocol: "https",
        hostname: parsed.hostname,
        pathname: "/**",
      });
    }
  } catch {
    // ignore malformed optional env url at config parse time
  }
}

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
    serverActions: {
      bodySizeLimit: "25mb",
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    remotePatterns,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
