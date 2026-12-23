import type {
  AdapterContext,
  DiscoveredSourceItem,
  SourceAdapter,
  SupplierRecord,
} from "../adapters/types";

export async function runDiscoveryStage(
  adapter: SourceAdapter,
  supplier: SupplierRecord,
  ctx: AdapterContext
): Promise<DiscoveredSourceItem[]> {
  return adapter.discover(supplier, ctx);
}
