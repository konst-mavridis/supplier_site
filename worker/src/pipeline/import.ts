import type { SupabaseClient } from "@supabase/supabase-js";
import { getSourceAdapter } from "../adapters";
import {
  AdapterComplianceError,
  type AdapterContext,
  type SupplierRecord,
  SyncRunError,
} from "../adapters/types";
import type { SyncResult } from "../queue/finish";
import { downloadAndStoreProductImage } from "../storage/images";
import { runDiscoveryStage } from "./discover";
import {
  type CanonicalProductCandidate,
  type MatchingThresholds,
  matchAgainstCanonicalCatalog,
} from "./match";
import { normalizeExtractedProduct } from "./normalize";

export interface PipelineExecutionOptions {
  supabase: SupabaseClient;
  runId: string;
  supplierId: string;
  signal: AbortSignal;
  thresholds: MatchingThresholds;
  defaultTimeoutMs: number;
  defaultRequestDelayMs: number;
  defaultMaxItems: number;
  /** Optional wall-clock epoch deadline (e.g. for 60s Vercel Serverless execution). */
  deadlineEpochMs?: number;
  fetchFn?: typeof fetch;
}

export interface PipelineExecutionOutput {
  result: SyncResult;
  supplierName: string;
  platform: string;
  stoppedByTimeBudget: boolean;
  remainingUnseenCount: number;
}

function makeUniqueSlug(baseTitle: string, suffixSeed: string): string {
  const base = baseTitle
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
  const suffix = suffixSeed.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8);
  return `${base || "product"}-${suffix}`;
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(
        new SyncRunError("Sync aborted", { code: "ABORTED", retryable: false })
      );
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new SyncRunError("Sync aborted", { code: "ABORTED", retryable: false })
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function recordSyncError(
  supabase: SupabaseClient,
  params: {
    syncRunId: string;
    supplierProductId?: string | null;
    errorCode: string;
    message: string;
    details?: Record<string, unknown>;
  }
) {
  await supabase.from("sync_errors").insert({
    sync_run_id: params.syncRunId,
    supplier_product_id: params.supplierProductId ?? null,
    error_code: params.errorCode,
    message: params.message.slice(0, 1000),
    details: params.details ?? {},
  });
}

export async function executeSupplierImportPipeline(
  opts: PipelineExecutionOptions
): Promise<PipelineExecutionOutput> {
  const { supabase, runId, supplierId, signal } = opts;

  const { data: supplierRow, error: supplierErr } = await supabase
    .from("suppliers")
    .select("id, name, slug, platform, base_url, status, sync_config")
    .eq("id", supplierId)
    .single();

  if (supplierErr || !supplierRow) {
    throw new SyncRunError(
      `Supplier ${supplierId} not found: ${supplierErr?.message ?? "missing"}`,
      { code: "SUPPLIER_NOT_FOUND", retryable: false }
    );
  }

  const supplier = supplierRow as SupplierRecord;
  if (supplier.status !== "active") {
    return {
      supplierName: supplier.name,
      platform: supplier.platform,
      stoppedByTimeBudget: false,
      remainingUnseenCount: 0,
      result: {
        status: "succeeded",
        totalFound: 0,
        totalImported: 0,
        totalUpdated: 0,
        totalSkipped: 0,
        totalErrors: 0,
        errorSummary: `Skipped because supplier status is ${supplier.status}`,
      },
    };
  }

  const adapter = getSourceAdapter(supplier.platform);
  const ctx: AdapterContext = {
    signal,
    timeoutMs: opts.defaultTimeoutMs,
    requestDelayMs:
      supplier.sync_config?.requestDelayMs ?? opts.defaultRequestDelayMs,
    maxItems: Math.min(
      500,
      supplier.sync_config?.maxItems ?? opts.defaultMaxItems
    ),
    fetchFn: opts.fetchFn,
  };

  // Stage 1: Fast Single-Request Discovery
  const discoveredRaw = await runDiscoveryStage(adapter, supplier, ctx);

  // Deduplicate discovered items by externalId & sourceUrl upfront
  const seenDiscoveredUrls = new Set<string>();
  const seenDiscoveredExtIds = new Set<string>();
  const discovered = [];
  let totalSkipped = 0;

  for (const d of discoveredRaw) {
    const extKey = d.externalId.trim().toLowerCase();
    if (
      seenDiscoveredUrls.has(d.sourceUrl) ||
      (extKey && seenDiscoveredExtIds.has(extKey))
    ) {
      totalSkipped++;
      continue;
    }
    seenDiscoveredUrls.add(d.sourceUrl);
    if (extKey) seenDiscoveredExtIds.add(extKey);
    discovered.push(d);
  }

  const totalFound = discoveredRaw.length;
  if (discovered.length === 0) {
    return {
      supplierName: supplier.name,
      platform: supplier.platform,
      stoppedByTimeBudget: false,
      remainingUnseenCount: 0,
      result: {
        status: "succeeded",
        totalFound,
        totalImported: 0,
        totalUpdated: 0,
        totalSkipped,
        totalErrors: 0,
      },
    };
  }

  // Preload canonical catalog candidates & existing supplier_products BEFORE extraction
  // so we prioritize brand-new unseen items first (critical for 60s serverless time budgets!)
  const [{ data: canonicalRows }, { data: existingSpRows }] = await Promise.all([
    supabase
      .from("products")
      .select("id, title, slug, brand, category, attributes")
      .neq("status", "archived")
      .limit(2000),
    supabase
      .from("supplier_products")
      .select(
        "id, source_url, source_hash, canonical_product_id, match_status, last_seen_at"
      )
      .eq("supplier_id", supplier.id),
  ]);

  const canonicalCandidates: CanonicalProductCandidate[] =
    (canonicalRows as CanonicalProductCandidate[] | null) ?? [];

  const existingByUrl = new Map(
    (existingSpRows ?? []).map((row) => [row.source_url as string, row])
  );

  // Prioritize unseen discovered items first, then oldest last_seen_at items
  const prioritized = [...discovered].sort((a, b) => {
    const exA = existingByUrl.get(a.sourceUrl);
    const exB = existingByUrl.get(b.sourceUrl);
    if (!exA && exB) return -1;
    if (exA && !exB) return 1;
    if (exA && exB) {
      return (
        new Date(exA.last_seen_at as string).getTime() -
        new Date(exB.last_seen_at as string).getTime()
      );
    }
    return 0;
  });

  let totalImported = 0;
  let totalUpdated = 0;
  let totalErrors = 0;
  let stoppedByTimeBudget = false;
  let processedIndex = 0;

  // Incremental per-item Extract -> Normalize -> Match -> Upsert -> Image Upload
  for (let i = 0; i < prioritized.length; i++) {
    if (signal.aborted) {
      throw new SyncRunError("Sync aborted", {
        code: "ABORTED",
        retryable: false,
      });
    }

    if (
      opts.deadlineEpochMs !== undefined &&
      Date.now() >= opts.deadlineEpochMs
    ) {
      stoppedByTimeBudget = true;
      break;
    }

    processedIndex = i + 1;
    const discoveredItem = prioritized[i];

    // In serverless time-budgeted mode, skip refetching items already synced within the last 6 hours
    const existing = existingByUrl.get(discoveredItem.sourceUrl);
    if (
      opts.deadlineEpochMs !== undefined &&
      existing &&
      Date.now() - new Date(existing.last_seen_at as string).getTime() <
        6 * 60 * 60 * 1000
    ) {
      totalSkipped++;
      continue;
    }

    if (i > 0 && ctx.requestDelayMs > 0) {
      await abortableDelay(ctx.requestDelayMs, signal);
    }

    let rawExtracted;
    try {
      rawExtracted = await adapter.extract(discoveredItem, supplier, ctx);
    } catch (extractErr) {
      if (
        extractErr instanceof AdapterComplianceError ||
        (extractErr instanceof SyncRunError &&
          (extractErr.code === "ABORTED" ||
            extractErr.code === "HTTP_429_RATE_LIMITED"))
      ) {
        throw extractErr;
      }

      totalErrors++;
      await recordSyncError(supabase, {
        syncRunId: runId,
        errorCode:
          extractErr instanceof SyncRunError
            ? extractErr.code
            : "EXTRACTION_ERROR",
        message:
          extractErr instanceof Error
            ? extractErr.message
            : String(extractErr),
        details: {
          externalId: discoveredItem.externalId,
          sourceUrl: discoveredItem.sourceUrl,
        },
      });
      continue;
    }

    const item = normalizeExtractedProduct(rawExtracted);

    try {
      if (existing && existing.source_hash === item.sourceHash) {
        await supabase
          .from("supplier_products")
          .update({ last_seen_at: new Date().toISOString() })
          .eq("id", existing.id);
        totalSkipped++;
        continue;
      }

      let canonicalProductId: string | null =
        (existing?.canonical_product_id as string | null) ?? null;
      let matchStatus: string =
        (existing?.match_status as string | undefined) ?? "unmatched";
      let pendingReviewMatch: {
        productId: string;
        confidenceScore: number;
        reason: string;
      } | null = null;

      if (
        !canonicalProductId &&
        matchStatus !== "confirmed" &&
        matchStatus !== "rejected"
      ) {
        const matchEval = matchAgainstCanonicalCatalog(
          item,
          canonicalCandidates,
          opts.thresholds
        );

        if (
          matchEval.decision === "auto_matched" &&
          matchEval.candidateProductId
        ) {
          canonicalProductId = matchEval.candidateProductId;
          matchStatus = "auto_matched";
        } else if (
          matchEval.decision === "review" &&
          matchEval.candidateProductId
        ) {
          matchStatus = "review";
          pendingReviewMatch = {
            productId: matchEval.candidateProductId,
            confidenceScore: matchEval.confidenceScore,
            reason: matchEval.reason,
          };
        } else if (supplier.sync_config?.createDraftForUnmatched) {
          const draftSlug = makeUniqueSlug(
            item.title,
            `${supplier.id.slice(0, 4)}${item.externalId}`
          );
          const { data: createdProduct } = await supabase
            .from("products")
            .insert({
              title: item.title,
              slug: draftSlug,
              brand: item.brand,
              category: item.category,
              description: item.description,
              attributes: item.attributes,
              status: "draft",
            })
            .select("id, title, slug, brand, category, attributes")
            .maybeSingle();

          if (createdProduct) {
            canonicalProductId = createdProduct.id;
            matchStatus = "auto_matched";
            canonicalCandidates.push(
              createdProduct as CanonicalProductCandidate
            );
          }
        }
      }

      const nowIso = new Date().toISOString();
      const { data: upsertedSp, error: spError } = await supabase
        .from("supplier_products")
        .upsert(
          {
            supplier_id: supplier.id,
            canonical_product_id: canonicalProductId,
            external_id: item.externalId,
            source_url: item.sourceUrl,
            source_title: item.title,
            source_description: item.description,
            source_brand: item.brand,
            source_category: item.category,
            source_attributes: item.attributes,
            source_images: item.imageUrls,
            source_status: "active",
            match_status: matchStatus,
            source_hash: item.sourceHash,
            raw_data: item.rawData,
            last_seen_at: nowIso,
          },
          { onConflict: "supplier_id,source_url" }
        )
        .select("id")
        .single();

      if (spError || !upsertedSp) {
        throw new Error(
          `supplier_products upsert failed: ${spError?.message ?? "no row"}`
        );
      }

      const { error: offerError } = await supabase
        .from("supplier_offers")
        .upsert(
          {
            supplier_product_id: upsertedSp.id,
            price: item.price,
            currency: item.currency,
            availability: item.availability,
            is_visible: true,
            last_checked_at: nowIso,
          },
          { onConflict: "supplier_product_id" }
        );

      if (offerError) {
        throw new Error(`supplier_offers upsert failed: ${offerError.message}`);
      }

      if (pendingReviewMatch) {
        await supabase.from("supplier_product_matches").upsert(
          {
            supplier_product_id: upsertedSp.id,
            product_id: pendingReviewMatch.productId,
            confidence_score: pendingReviewMatch.confidenceScore,
            status: "pending",
            reason: pendingReviewMatch.reason,
          },
          { onConflict: "supplier_product_id,product_id" }
        );
      }

      if (canonicalProductId && item.imageUrls.length > 0) {
        const autoApprove = supplier.sync_config?.autoApproveImages === true;
        for (let idx = 0; idx < Math.min(4, item.imageUrls.length); idx++) {
          if (signal.aborted) break;
          if (
            opts.deadlineEpochMs !== undefined &&
            Date.now() >= opts.deadlineEpochMs
          ) {
            break;
          }
          try {
            await downloadAndStoreProductImage({
              supabase,
              productId: canonicalProductId,
              imageUrl: item.imageUrls[idx],
              refererUrl: item.sourceUrl,
              altText: item.title,
              sortOrder: idx,
              autoApproveLicense: autoApprove,
              signal,
              timeoutMs: opts.defaultTimeoutMs,
              fetchFn: opts.fetchFn,
            });
          } catch (imgErr) {
            totalErrors++;
            await recordSyncError(supabase, {
              syncRunId: runId,
              supplierProductId: upsertedSp.id,
              errorCode: "IMAGE_UPLOAD_ERROR",
              message:
                imgErr instanceof Error ? imgErr.message : String(imgErr),
              details: { imageIndex: idx },
            });
          }
        }
      }

      if (existing) {
        totalUpdated++;
      } else {
        totalImported++;
      }
    } catch (itemErr) {
      if (itemErr instanceof SyncRunError && itemErr.code === "ABORTED") {
        throw itemErr;
      }
      totalErrors++;
      await recordSyncError(supabase, {
        syncRunId: runId,
        errorCode: "ITEM_IMPORT_ERROR",
        message: itemErr instanceof Error ? itemErr.message : String(itemErr),
        details: { externalId: item.externalId, sourceUrl: item.sourceUrl },
      });
    }
  }

  const remainingSlice = stoppedByTimeBudget
    ? prioritized.slice(processedIndex)
    : [];
  const remainingUnseenCount = remainingSlice.filter(
    (d) => !existingByUrl.has(d.sourceUrl)
  ).length;

  const finalStatus: "succeeded" | "partial" =
    totalErrors > 0 ? "partial" : "succeeded";

  const notes: string[] = [];
  if (totalErrors > 0) {
    notes.push(`${totalErrors} non-fatal item/image error(s)`);
  }
  if (stoppedByTimeBudget && remainingUnseenCount > 0) {
    notes.push(
      `serverless time budget reached; ${remainingUnseenCount} unseen item(s) queued for continuation`
    );
  }

  return {
    supplierName: supplier.name,
    platform: supplier.platform,
    stoppedByTimeBudget,
    remainingUnseenCount,
    result: {
      status: finalStatus,
      totalFound,
      totalImported,
      totalUpdated,
      totalSkipped,
      totalErrors,
      errorSummary: notes.length > 0 ? `Completed (${notes.join("; ")})` : null,
    },
  };
}
