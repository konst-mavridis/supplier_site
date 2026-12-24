export function rewriteR2DevImageUrl(
  imageUrl: string,
  publicBaseUrl: string
): string {
  const baseUrl = publicBaseUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) return imageUrl;

  try {
    const source = new URL(imageUrl);
    const target = new URL(baseUrl);
    if (
      source.protocol !== "https:" ||
      !source.hostname.endsWith(".r2.dev") ||
      target.protocol !== "https:" ||
      target.username ||
      target.password
    ) {
      return imageUrl;
    }

    return `${baseUrl}${source.pathname}${source.search}${source.hash}`;
  } catch {
    return imageUrl;
  }
}
