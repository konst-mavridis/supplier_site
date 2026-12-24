import {
  sanitizePublicDescription,
  sanitizePublicTitle,
} from "./json-import";

export interface AiCleanCandidate {
  id: string;
  rawTitle: string;
  rawDescription: string;
  brand?: string | null;
  category?: string | null;
}

export interface AiCleanedProductResult {
  id: string;
  isRealProduct: boolean;
  rejectionReason: string | null;
  cleanTitle: string;
  cleanDescription: string | null;
  brand: string | null;
  category: string | null;
}

// Fast deterministic filter for obvious non-product seller albums (Discord, Contact, Notices)
const NON_PRODUCT_TITLE_REGEX =
  /\b(?:discord|discord\.gg|whatsapp|wechat|telegram|contact\s*us|how\s*to\s*(?:buy|order)|shipping\s*(?:guide|notice|info)|payment\s*(?:method|guide)|holiday\s*notice|store\s*notice|announcement|join\s*(?:our|my)\s*(?:group|server|discord)|customer\s*service|after[\s-]?sales|qc\s*group|vip\s*group|wechat\s*id|wa\.me)\b/i;

const PHYSICAL_PRODUCT_HINT_REGEX =
  /\b(?:hoodie|jacket|coat|tee|t-shirt|shirt|pants|jeans|shorts|sweater|knit|cardigan|vest|shoe|sneaker|boot|bag|cap|hat|beanie|belt|scarf|sock|zip|fleece|parka|down|tracksuit|polo|sweatshirt|crewneck|denim|trouser|sneakers|loafers|slides)\b/i;

export function detectNonProductByRules(
  rawTitle: string,
  rawDescription: string
): { isNonProduct: boolean; reason: string | null } {
  const title = (rawTitle || "").trim();
  const desc = (rawDescription || "").trim();

  if (NON_PRODUCT_TITLE_REGEX.test(title) && !PHYSICAL_PRODUCT_HINT_REGEX.test(title)) {
    return {
      isNonProduct: true,
      reason: "Seller contact/Discord/notice album (not a physical product)",
    };
  }

  // If description is ONLY a Discord invite link with a short generic title
  if (
    /discord\.gg\/|discord\.com\/invite\//i.test(`${title} ${desc}`) &&
    !PHYSICAL_PRODUCT_HINT_REGEX.test(title) &&
    title.length < 45
  ) {
    return {
      isNonProduct: true,
      reason: "Discord invite album",
    };
  }

  return { isNonProduct: false, reason: null };
}

function buildSystemPrompt(): string {
  return [
    "You are an e-commerce catalog data cleaner.",
    "For each input item (JSON array), return a JSON array of objects with the exact schema:",
    '[{"id":"...","isRealProduct":true|false,"rejectionReason":string|null,"cleanTitle":"...","cleanDescription":string|null,"brand":string|null,"category":string|null}]',
    "Rules:",
    "1. Set isRealProduct=false if the item is NOT a physical product (for example: supplier Discord server invite, WhatsApp/WeChat contact info, 'How to order', shipping notice, holiday announcement, payment guide, or QC group).",
    "2. Remove ALL Weidian, Taobao, Tmall, 1688, Yupoo, Discord, WhatsApp, WeChat, Telegram links, W2C prompts, seller names, and price codes (like P180, ¥220) from cleanTitle and cleanDescription.",
    "3. Keep cleanTitle concise and natural for a customer-facing store. Keep only real product details (fabric, weight, fit, sizes, color) in cleanDescription, or null if none remain.",
    "4. Infer clean brand (e.g. Nike, Stussy, Carhartt, or null) and category (e.g. Hoodies, Jackets, T-Shirts, Pants, Shorts, Knitwear, Footwear, Bags, Accessories) when clear.",
    "5. Output ONLY valid JSON array, no markdown fences.",
  ].join("\n");
}

async function callGeminiFreeBatch(
  apiKey: string,
  batch: AiCleanCandidate[]
): Promise<AiCleanedProductResult[] | null> {
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload = {
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `${buildSystemPrompt()}\n\nINPUT_JSON:\n${JSON.stringify(
              batch.map((b) => ({
                id: b.id,
                title: b.rawTitle.slice(0, 240),
                description: b.rawDescription.slice(0, 800),
              }))
            )}`,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
    },
  };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25_000),
  });

  if (!res.ok) return null;
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) return null;

  const parsed = JSON.parse(rawText);
  return Array.isArray(parsed) ? (parsed as AiCleanedProductResult[]) : null;
}

async function callGroqFreeBatch(
  apiKey: string,
  batch: AiCleanCandidate[]
): Promise<AiCleanedProductResult[] | null> {
  const model = process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile";
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages: [
        { role: "system", content: buildSystemPrompt() },
        {
          role: "user",
          content: JSON.stringify(
            batch.map((b) => ({
              id: b.id,
              title: b.rawTitle.slice(0, 240),
              description: b.rawDescription.slice(0, 800),
            }))
          ),
        },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  });

  if (!res.ok) return null;
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const rawText = json.choices?.[0]?.message?.content?.trim();
  if (!rawText) return null;

  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned);
  return Array.isArray(parsed) ? (parsed as AiCleanedProductResult[]) : null;
}

export function getConfiguredAiProvider(): "gemini" | "groq" | "rules-only" {
  if (process.env.GEMINI_API_KEY?.trim()) return "gemini";
  if (process.env.GROQ_API_KEY?.trim()) return "groq";
  return "rules-only";
}

/**
 * Cleans a batch of products using free AI (Google Gemini Free Tier or Groq Free Tier)
 * with deterministic rule-based Discord/contact filtering and strict post-sanitization.
 */
export async function cleanProductsWithFreeAi(
  candidates: AiCleanCandidate[],
  forbiddenTerms: string[] = []
): Promise<Map<string, AiCleanedProductResult>> {
  const results = new Map<string, AiCleanedProductResult>();
  const toSendToAi: AiCleanCandidate[] = [];

  for (const item of candidates) {
    const ruleCheck = detectNonProductByRules(item.rawTitle, item.rawDescription);
    if (ruleCheck.isNonProduct) {
      results.set(item.id, {
        id: item.id,
        isRealProduct: false,
        rejectionReason: ruleCheck.reason,
        cleanTitle: sanitizePublicTitle(item.rawTitle, item.id, forbiddenTerms),
        cleanDescription: null,
        brand: null,
        category: null,
      });
    } else {
      toSendToAi.push(item);
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();

  // Batch 15 items per free AI call to stay well within free-tier rate limits
  const BATCH_SIZE = 15;
  for (let i = 0; i < toSendToAi.length; i += BATCH_SIZE) {
    const chunk = toSendToAi.slice(i, i + BATCH_SIZE);
    let aiRows: AiCleanedProductResult[] | null = null;

    if (geminiKey) {
      try {
        aiRows = await callGeminiFreeBatch(geminiKey, chunk);
      } catch {
        aiRows = null;
      }
    }
    if (!aiRows && groqKey) {
      try {
        aiRows = await callGroqFreeBatch(groqKey, chunk);
      } catch {
        aiRows = null;
      }
    }

    const aiById = new Map<string, AiCleanedProductResult>();
    for (const row of aiRows ?? []) {
      if (row && typeof row.id === "string") {
        aiById.set(row.id, row);
      }
    }

    for (const item of chunk) {
      const ai = aiById.get(item.id);
      if (ai) {
        // Always pass AI output through our deterministic scrubber as defense-in-depth
        results.set(item.id, {
          id: item.id,
          isRealProduct: ai.isRealProduct !== false,
          rejectionReason:
            ai.isRealProduct === false
              ? ai.rejectionReason || "Filtered by AI as non-product"
              : null,
          cleanTitle: sanitizePublicTitle(
            ai.cleanTitle || item.rawTitle,
            item.id,
            forbiddenTerms
          ),
          cleanDescription: sanitizePublicDescription(
            ai.cleanDescription ?? "",
            forbiddenTerms
          ),
          brand:
            typeof ai.brand === "string" && ai.brand.trim()
              ? ai.brand.trim().slice(0, 100)
              : item.brand ?? null,
          category:
            typeof ai.category === "string" && ai.category.trim()
              ? ai.category.trim().slice(0, 100)
              : item.category ?? null,
        });
      } else {
        // Deterministic fallback if no API key configured or rate-limited
        results.set(item.id, {
          id: item.id,
          isRealProduct: true,
          rejectionReason: null,
          cleanTitle: sanitizePublicTitle(item.rawTitle, item.id, forbiddenTerms),
          cleanDescription: sanitizePublicDescription(
            item.rawDescription,
            forbiddenTerms
          ),
          brand: item.brand ?? null,
          category: item.category ?? null,
        });
      }
    }
  }

  return results;
}
