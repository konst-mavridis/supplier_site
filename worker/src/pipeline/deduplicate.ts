import type { NormalizedSupplierProduct } from "./normalize";

export interface DeduplicationResult {
  unique: NormalizedSupplierProduct[];
  duplicatesRemoved: number;
}

export function deduplicateBatch(
  items: NormalizedSupplierProduct[]
): DeduplicationResult {
  const bySourceUrl = new Map<string, NormalizedSupplierProduct>();
  const seenExternalIds = new Set<string>();
  let duplicatesRemoved = 0;

  for (const item of items) {
    const extKey = item.externalId.toLowerCase();
    if (bySourceUrl.has(item.sourceUrl) || (extKey && seenExternalIds.has(extKey))) {
      duplicatesRemoved++;
      continue;
    }
    bySourceUrl.set(item.sourceUrl, item);
    if (extKey) seenExternalIds.add(extKey);
  }

  return {
    unique: Array.from(bySourceUrl.values()),
    duplicatesRemoved,
  };
}
