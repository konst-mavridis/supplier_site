export function rewriteR2DevImageUrl(
  imageUrl: string,
  publicBaseUrl: string
): string {
  const baseUrl = publicBaseUrl.trim().replace(/\/+$/, "");

  try {
    const source = new URL(imageUrl);
    if (
      source.protocol !== "https:" ||
      !source.hostname.endsWith(".r2.dev")
    ) {
      return imageUrl;
    }

    // If a custom non-r2.dev domain is configured, rewrite directly to it
    if (baseUrl) {
      const target = new URL(baseUrl);
      if (
        target.protocol === "https:" &&
        !target.hostname.endsWith(".r2.dev") &&
        !target.username &&
        !target.password
      ) {
        return `${baseUrl}${source.pathname}${source.search}${source.hash}`;
      }
    }

    // Otherwise proxy *.r2.dev product images through our own same-origin route
    // so ISP/DNS/ad-blocker blocks on *.r2.dev never break images for visitors.
    if (source.pathname.startsWith("/products/")) {
      return `/api/images${source.pathname}`;
    }

    return imageUrl;
  } catch {
    return imageUrl;
  }
}
