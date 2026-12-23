import {
  AdapterComplianceError,
  type AdapterContext,
  type DiscoveredSourceItem,
  type ExtractedSourceProduct,
  type SourceAdapter,
  type SupplierRecord,
  SyncRunError,
} from "../adapters/types";

export interface ItemExtractionFailure {
  sourceUrl: string;
  externalId: string;
  code: string;
  message: string;
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new SyncRunError("Sync aborted", { code: "ABORTED", retryable: false }));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new SyncRunError("Sync aborted", { code: "ABORTED", retryable: false }));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runExtractionStage(
  adapter: SourceAdapter,
  items: DiscoveredSourceItem[],
  supplier: SupplierRecord,
  ctx: AdapterContext
): Promise<{
  extracted: ExtractedSourceProduct[];
  failures: ItemExtractionFailure[];
}> {
  const extracted: ExtractedSourceProduct[] = [];
  const failures: ItemExtractionFailure[] = [];

  for (let i = 0; i < items.length; i++) {
    if (ctx.signal.aborted) {
      throw new SyncRunError("Sync aborted", { code: "ABORTED", retryable: false });
    }

    if (i > 0 && ctx.requestDelayMs > 0) {
      await abortableDelay(ctx.requestDelayMs, ctx.signal);
    }

    const item = items[i];
    try {
      const product = await adapter.extract(item, supplier, ctx);
      extracted.push(product);
    } catch (error) {
      // Compliance halts, rate limits, and abort signals bubble up immediately
      if (
        error instanceof AdapterComplianceError ||
        (error instanceof SyncRunError &&
          (error.code === "ABORTED" || error.code === "HTTP_429_RATE_LIMITED"))
      ) {
        throw error;
      }

      failures.push({
        sourceUrl: item.sourceUrl,
        externalId: item.externalId,
        code: error instanceof SyncRunError ? error.code : "EXTRACTION_ERROR",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { extracted, failures };
}
