import { tokenizeForMatching, type NormalizedSupplierProduct } from "./normalize";

export interface CanonicalProductCandidate {
  id: string;
  title: string;
  slug: string;
  brand: string | null;
  category: string | null;
  attributes: Record<string, unknown> | null;
}

export interface MatchingThresholds {
  autoMatchThreshold: number; // e.g., 0.88
  reviewThreshold: number; // e.g., 0.55
}

export interface MatchEvaluation {
  decision: "auto_matched" | "review" | "unmatched";
  candidateProductId: string | null;
  confidenceScore: number;
  reason: string;
}

function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function extractCanonicalModelCode(
  attrs: Record<string, unknown> | null
): string | null {
  if (!attrs) return null;
  const val = attrs.model_code ?? attrs.sku ?? attrs.style_code;
  return typeof val === "string" && val.trim().length >= 3
    ? val.trim().toUpperCase()
    : null;
}

function computeAttributeOverlap(
  sourceAttrs: Record<string, unknown>,
  targetAttrs: Record<string, unknown> | null
): { score: number; matchedKeys: string[] } {
  if (!targetAttrs) return { score: 0, matchedKeys: [] };
  const comparableKeys = Object.keys(sourceAttrs).filter(
    (k) => k !== "model_code" && k !== "sku" && k in targetAttrs
  );
  if (comparableKeys.length === 0) return { score: 0, matchedKeys: [] };

  const matchedKeys: string[] = [];
  for (const key of comparableKeys) {
    const sv = String(sourceAttrs[key]).trim().toLowerCase();
    const tv = String(targetAttrs[key]).trim().toLowerCase();
    if (sv && tv && sv === tv) {
      matchedKeys.push(key);
    }
  }

  return {
    score: matchedKeys.length / comparableKeys.length,
    matchedKeys,
  };
}

/**
 * Configurable multi-signal matching engine.
 * SAFETY INVARIANT: Never auto-merges products solely on similar titles.
 * Auto-matching requires confidenceScore >= autoMatchThreshold AND corroborating
 * brand + secondary non-title evidence (model code or category/attribute match).
 */
export function matchAgainstCanonicalCatalog(
  item: NormalizedSupplierProduct,
  candidates: CanonicalProductCandidate[],
  thresholds: MatchingThresholds
): MatchEvaluation {
  if (candidates.length === 0) {
    return {
      decision: "unmatched",
      candidateProductId: null,
      confidenceScore: 0,
      reason: "No canonical products available for matching",
    };
  }

  let bestCandidate: CanonicalProductCandidate | null = null;
  let bestScore = 0;
  let bestSignals: string[] = [];
  let bestHasBrandMatch = false;
  let bestHasNonTitleCorroboration = false;
  let bestBrandConflict = false;

  for (const candidate of candidates) {
    const candidateTokens = tokenizeForMatching(candidate.title);
    const titleSim = jaccardSimilarity(item.normalizedTitleTokens, candidateTokens);

    const candidateBrand = candidate.brand?.trim().toLowerCase() || null;
    const brandConflict =
      Boolean(item.normalizedBrand && candidateBrand) &&
      item.normalizedBrand !== candidateBrand;

    if (brandConflict) {
      // Conflicting explicit brands strongly penalize matching
      continue;
    }

    const exactBrandMatch =
      Boolean(item.normalizedBrand && candidateBrand) &&
      item.normalizedBrand === candidateBrand;

    const candidateModel = extractCanonicalModelCode(candidate.attributes);
    const exactModelMatch =
      Boolean(item.modelCode && candidateModel) &&
      item.modelCode === candidateModel;

    const candidateCategory = candidate.category?.trim().toLowerCase() || null;
    const exactCategoryMatch =
      Boolean(item.normalizedCategory && candidateCategory) &&
      item.normalizedCategory === candidateCategory;

    const attrOverlap = computeAttributeOverlap(
      item.attributes,
      candidate.attributes
    );

    // Weighted multi-signal confidence score in [0, 1]
    let score = 0;
    const reasons: string[] = [];

    if (exactBrandMatch) {
      score += 0.28;
      reasons.push(`brand=${candidate.brand}`);
    }
    if (exactModelMatch) {
      score += 0.34;
      reasons.push(`model_code=${candidateModel}`);
    }
    if (titleSim > 0) {
      // Title contributes at most 0.42 on its own — never enough to reach autoMatchThreshold alone!
      score += Math.min(0.42, titleSim * 0.42);
      reasons.push(`title_sim=${titleSim.toFixed(2)}`);
    }
    if (exactCategoryMatch) {
      score += 0.12;
      reasons.push(`category=${candidate.category}`);
    }
    if (attrOverlap.score > 0) {
      score += Math.min(0.14, attrOverlap.score * 0.14);
      reasons.push(`attrs(${attrOverlap.matchedKeys.join(",")})`);
    }

    const clampedScore = Math.min(1, Math.round(score * 1000) / 1000);
    const hasNonTitleCorroboration =
      exactModelMatch || (exactCategoryMatch && attrOverlap.matchedKeys.length > 0);

    // Also flag high title-only similarity (>= 0.78) for human review even if overall weighted score is modest
    const effectiveScore =
      titleSim >= 0.78 && clampedScore < thresholds.reviewThreshold
        ? thresholds.reviewThreshold
        : clampedScore;

    if (effectiveScore > bestScore) {
      bestScore = effectiveScore;
      bestCandidate = candidate;
      bestSignals = reasons;
      bestHasBrandMatch = exactBrandMatch;
      bestHasNonTitleCorroboration = hasNonTitleCorroboration;
      bestBrandConflict = brandConflict;
    }
  }

  if (!bestCandidate || bestScore < thresholds.reviewThreshold) {
    return {
      decision: "unmatched",
      candidateProductId: null,
      confidenceScore: bestScore,
      reason: "Below review threshold",
    };
  }

  const eligibleForAutoMatch =
    !bestBrandConflict &&
    bestScore >= thresholds.autoMatchThreshold &&
    bestHasBrandMatch &&
    bestHasNonTitleCorroboration;

  if (eligibleForAutoMatch) {
    return {
      decision: "auto_matched",
      candidateProductId: bestCandidate.id,
      confidenceScore: bestScore,
      reason: `Auto-matched on corroborated signals: ${bestSignals.join(", ")}`,
    };
  }

  return {
    decision: "review",
    candidateProductId: bestCandidate.id,
    confidenceScore: bestScore,
    reason: `Queued for admin review (${bestSignals.join(", ") || "title similarity only"})`,
  };
}
