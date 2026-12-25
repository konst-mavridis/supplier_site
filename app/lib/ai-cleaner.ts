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
  attributes: Record<string, string>;
}

const COLOR_REGEX =
  /\b(washed black|vintage black|jet black|black|off[\s-]?white|cream|ivory|white|navy|royal blue|sky blue|blue|olive|forest green|sage|green|charcoal|heather grey|grey|gray|beige|sand|khaki|tan|brown|espresso|burgundy|maroon|wine|red|pink|purple|lavender|orange|yellow|silver|gold|camo|camouflage)\b/i;

const FIT_REGEX =
  /\b(oversized|boxy|relaxed|loose|baggy|cropped|slim|tailored|regular|wide[\s-]?leg|straight[\s-]?leg|athletic)\b/i;

const MATERIAL_REGEX =
  /\b(\d{3}\s*gsm\s*(?:cotton|fleece|terry)?|heavyweight cotton|combed cotton|french terry|fleece|denim|selvedge|wool|cashmere|leather|suede|nylon|gore[\s-]?tex|ripstop|polyester|linen|silk|velvet|corduroy|canvas|mesh|down|knit)\b/i;

const SEASON_REGEX =
  /\b(winter|summer|spring|autumn|fall|fw\d{2}|ss\d{2}|all[\s-]?season)\b/i;

export function extractAttributesByRules(
  text: string,
  existing?: Record<string, unknown> | null
): Record<string, string> {
  const out: Record<string, string> = {};
  if (existing && typeof existing === "object") {
    for (const [k, v] of Object.entries(existing)) {
      if (typeof v === "string" && v.trim()) {
        out[k.toLowerCase()] = v.trim().slice(0, 80);
      }
    }
  }
  const titleCase = (s: string) =>
    s
      .trim()
      .replace(/\s+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

  if (!out.color) {
    const m = text.match(COLOR_REGEX);
    if (m?.[1]) out.color = titleCase(m[1]);
  }
  if (!out.fit) {
    const m = text.match(FIT_REGEX);
    if (m?.[1]) out.fit = titleCase(m[1]);
  }
  if (!out.material) {
    const m = text.match(MATERIAL_REGEX);
    if (m?.[1]) out.material = titleCase(m[1]);
  }
  if (!out.season) {
    const m = text.match(SEASON_REGEX);
    if (m?.[1]) out.season = titleCase(m[1]);
  }
  return out;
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

export interface VisionAnalysisInput {
  id: string;
  rawTitle: string;
  rawDescription: string;
  imageUrls: string[];
  brand?: string | null;
  category?: string | null;
}

export interface VisionAnalysisResult extends AiCleanedProductResult {
  bestImageIndex: number;
  usedVision: boolean;
}

/**
 * Deterministic de-obfuscation for censored supplier titles (e.g. "Esse*ential" -> "Essential")
 * used as fallback when GEMINI_API_KEY is not configured.
 */
export function deobfuscateTitleSpelling(title: string): string {
  return title
    .replace(/([a-zA-Z])\*+([a-zA-Z])/g, "$1$2")
    .replace(/\*+/g, "")
    .replace(/\bess+e?nt[ia]+l\b/gi, "Essential")
    .replace(/\bess+e?nt[ia]+ls\b/gi, "Essentials")
    .replace(/\bshort\b/gi, "Shorts")
    .replace(/\s{2,}/g, " ")
    .trim();
}

async function fetchImageAsBase64(
  url: string
): Promise<{ mimeType: string; data: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "image/webp";
    if (!contentType.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) return null;
    return {
      mimeType: contentType.split(";")[0].trim(),
      data: buf.toString("base64"),
    };
  } catch {
    return null;
  }
}

/**
 * Uses free Google Gemini Vision (gemini-2.5-flash) to inspect up to 4 product photos:
 * - De-obfuscates censored seller titles (e.g. "Esse*ential short" -> "Essential Shorts")
 * - Identifies exact Brand, Category, and Attributes (color, fit, material, season)
 * - Selects the best front-facing cover image index (avoiding size charts/banners)
 * - Detects non-product Discord/WhatsApp/notice albums
 */
export async function analyzeProductWithFreeVisionAi(
  input: VisionAnalysisInput,
  forbiddenTerms: string[] = []
): Promise<VisionAnalysisResult> {
  const ruleCheck = detectNonProductByRules(
    input.rawTitle,
    input.rawDescription
  );
  if (ruleCheck.isNonProduct) {
    return {
      id: input.id,
      isRealProduct: false,
      rejectionReason: ruleCheck.reason,
      cleanTitle: sanitizePublicTitle(input.rawTitle, input.id, forbiddenTerms),
      cleanDescription: null,
      brand: null,
      category: null,
      attributes: {},
      bestImageIndex: 0,
      usedVision: false,
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const candidateUrls = input.imageUrls.slice(0, 4);

  if (geminiKey) {
    try {
      const encodedImages = (
        await Promise.all(candidateUrls.map((u) => fetchImageAsBase64(u)))
      ).filter((x): x is { mimeType: string; data: string } => x !== null);

      const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(geminiKey)}`;

      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [
        {
          text: [
            "You are an expert e-commerce fashion catalog curator.",
            "Inspect the product photos (indexed 0 to " +
              Math.max(0, encodedImages.length - 1) +
              ") and the raw supplier listing below.",
            "Tasks:",
            "1. Set isRealProduct=false if this is a supplier Discord/WhatsApp/WeChat contact card, store notice, or non-product.",
            "2. Rename the product to its REAL, clean, properly spelled English product title based on the photos and title. De-obfuscate censored brand names (e.g. 'Esse*ential short' -> 'Essential Shorts', 'N*ke' -> 'Nike', 'St*ssy' -> 'Stussy'). Remove price codes (P180, ¥220), seller names, and URLs.",
            "3. Set brand (e.g. 'Essentials', 'Nike', 'Stussy', 'Carhartt', 'Corteiz', 'Balenciaga') and category (e.g. 'Shorts', 'Hoodies', 'T-Shirts', 'Jackets', 'Pants', 'Sneakers', 'Accessories').",
            "4. Write a concise 1-2 sentence cleanDescription with NO Weidian/Taobao/Yupoo/Discord/WhatsApp links.",
            "5. Extract attributes: { color, fit, material, season }.",
            "6. Set bestImageIndex (0-based integer) to the SINGLE cleanest full front-facing product photo. NEVER pick a size chart, measurement table, text banner, or extreme close-up.",
            'Return ONLY valid JSON: {"isRealProduct":true,"rejectionReason":null,"cleanTitle":"...","cleanDescription":"...","brand":"...","category":"...","attributes":{"color":"...","fit":"...","material":"...","season":"..."},"bestImageIndex":0}',
            `RAW INPUT: ${JSON.stringify({
              title: input.rawTitle.slice(0, 240),
              description: input.rawDescription.slice(0, 800),
            })}`,
          ].join("\n"),
        },
        ...encodedImages.map((img) => ({ inlineData: img })),
      ];

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (rawText) {
          const parsed = JSON.parse(rawText) as Partial<VisionAnalysisResult>;
          const cleanTitle = sanitizePublicTitle(
            deobfuscateTitleSpelling(parsed.cleanTitle || input.rawTitle),
            input.id,
            forbiddenTerms
          );
          const cleanDescription = sanitizePublicDescription(
            parsed.cleanDescription ?? "",
            forbiddenTerms
          );
          const bestIdx =
            typeof parsed.bestImageIndex === "number" &&
            parsed.bestImageIndex >= 0 &&
            parsed.bestImageIndex < candidateUrls.length
              ? Math.floor(parsed.bestImageIndex)
              : 0;

          return {
            id: input.id,
            isRealProduct: parsed.isRealProduct !== false,
            rejectionReason:
              parsed.isRealProduct === false
                ? parsed.rejectionReason || "Filtered by Vision AI"
                : null,
            cleanTitle,
            cleanDescription,
            brand:
              typeof parsed.brand === "string" && parsed.brand.trim()
                ? parsed.brand.trim().slice(0, 100)
                : input.brand ?? null,
            category:
              typeof parsed.category === "string" && parsed.category.trim()
                ? parsed.category.trim().slice(0, 100)
                : input.category ?? null,
            attributes: extractAttributesByRules(
              `${cleanTitle} ${cleanDescription ?? ""}`,
              parsed.attributes
            ),
            bestImageIndex: bestIdx,
            usedVision: encodedImages.length > 0,
          };
        }
      }
    } catch {
      // Fall through to deterministic de-obfuscation
    }
  }

  const fallbackTitle = sanitizePublicTitle(
    deobfuscateTitleSpelling(input.rawTitle),
    input.id,
    forbiddenTerms
  );
  const fallbackDesc = sanitizePublicDescription(
    input.rawDescription,
    forbiddenTerms
  );

  return {
    id: input.id,
    isRealProduct: true,
    rejectionReason: null,
    cleanTitle: fallbackTitle,
    cleanDescription: fallbackDesc,
    brand: input.brand ?? null,
    category: input.category ?? null,
    attributes: extractAttributesByRules(
      `${fallbackTitle} ${fallbackDesc ?? ""}`
    ),
    bestImageIndex: 0,
    usedVision: false,
  };
}

export const STANDARD_CATEGORIES = [
  "Hoodies",
  "T-Shirts",
  "Jackets",
  "Shorts",
  "Pants",
  "Sneakers",
  "Sweaters & Knitwear",
  "Tracksuits",
  "Shirts & Polos",
  "Bags",
  "Headwear",
  "Accessories",
] as const;

const CATEGORY_RULES: Array<{ category: (typeof STANDARD_CATEGORIES)[number]; regex: RegExp }> = [
  { category: "Tracksuits", regex: /\b(?:tracksuit|track\s*set|sweatsuit|jogger\s*set|full\s*set)\b/i },
  { category: "Hoodies", regex: /\b(?:hoodie|zip[\s-]?up|zip\s*hoodie|pullover|sweatshirt|crewneck)\b/i },
  { category: "Jackets", regex: /\b(?:jacket|coat|parka|puffer|down|windbreaker|bomber|trench|vest|gilet|fleece|anorak|blazer|overshirt|shell)\b/i },
  { category: "Shorts", regex: /\b(?:shorts?|swim\s*trunk|bermuda|mesh\s*short)\b/i },
  { category: "Pants", regex: /\b(?:pants?|jeans?|denim|trousers?|joggers?|sweatpants?|cargo|chinos?|leggings?|track\s*pant)\b/i },
  { category: "Sneakers", regex: /\b(?:sneakers?|shoes?|boots?|loafers?|slides?|sandals?|slippers?|runners?|dunk|jordan|air\s*force|yeezy|trainer)\b/i },
  { category: "Sweaters & Knitwear", regex: /\b(?:sweater|knit|knitwear|cardigan|jumper|turtleneck|cashmere|wool\s*top)\b/i },
  { category: "Shirts & Polos", regex: /\b(?:polo|button[\s-]?up|flannel|oxford|dress\s*shirt|long[\s-]?sleeve\s*shirt|jersey)\b/i },
  { category: "T-Shirts", regex: /\b(?:t[\s-]?shirt|tee|tank\s*top|singlet|long[\s-]?sleeve\s*tee|top)\b/i },
  { category: "Bags", regex: /\b(?:bag|backpack|tote|crossbody|duffle|duffel|messenger|pouch|wallet|cardholder|clutch|satchel)\b/i },
  { category: "Headwear", regex: /\b(?:cap|hat|beanie|bucket\s*hat|balaclava|trucker|fitted|snapback)\b/i },
  { category: "Accessories", regex: /\b(?:belt|scarf|gloves?|socks?|sunglasses|glasses|eyewear|watch|bracelet|necklace|ring|chain|keychain|earring|jewelry)\b/i },
];

export function inferCategoryByRules(
  title: string,
  description: string = ""
): string | null {
  const titleText = (title || "").trim();
  for (const rule of CATEGORY_RULES) {
    if (rule.regex.test(titleText)) return rule.category;
  }
  const descText = (description || "").trim();
  if (descText) {
    for (const rule of CATEGORY_RULES) {
      if (rule.regex.test(descText)) return rule.category;
    }
  }
  return null;
}

/**
 * Classifies all products into clean standardized categories using fast deterministic
 * rules first, then free Gemini/Groq AI in batches of 30 for any remaining items.
 */
export async function categorizeProductsWithFreeAi(
  items: { id: string; title: string; description: string | null }[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unresolved: { id: string; title: string; description: string }[] = [];

  for (const item of items) {
    const inferred = inferCategoryByRules(item.title, item.description ?? "");
    if (inferred) {
      result.set(item.id, inferred);
    } else {
      unresolved.push({
        id: item.id,
        title: item.title.slice(0, 200),
        description: (item.description ?? "").slice(0, 300),
      });
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const allowedList = STANDARD_CATEGORIES.join(", ");

  const BATCH_SIZE = 30;
  for (let i = 0; i < unresolved.length; i += BATCH_SIZE) {
    const chunk = unresolved.slice(i, i + BATCH_SIZE);
    const prompt = [
      `Assign each product to EXACTLY ONE category from this list: [${allowedList}].`,
      'Return ONLY a JSON array: [{"id":"...","category":"..."}]',
      `INPUT: ${JSON.stringify(chunk)}`,
    ].join("\n");

    let aiPairs: { id?: string; category?: string }[] | null = null;

    if (geminiKey) {
      try {
        const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
          )}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.0,
                responseMimeType: "application/json",
              },
            }),
            signal: AbortSignal.timeout(20_000),
          }
        );
        if (res.ok) {
          const json = (await res.json()) as {
            candidates?: { content?: { parts?: { text?: string }[] } }[];
          };
          const txt = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (txt) {
            const parsed = JSON.parse(txt);
            if (Array.isArray(parsed)) aiPairs = parsed;
          }
        }
      } catch {
        aiPairs = null;
      }
    }

    if (!aiPairs && groqKey) {
      try {
        const model = process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile";
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            temperature: 0.0,
            messages: [{ role: "user", content: prompt }],
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            choices?: { message?: { content?: string } }[];
          };
          const txt = json.choices?.[0]?.message?.content
            ?.trim()
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();
          if (txt) {
            const parsed = JSON.parse(txt);
            if (Array.isArray(parsed)) aiPairs = parsed;
          }
        }
      } catch {
        aiPairs = null;
      }
    }

    for (const pair of aiPairs ?? []) {
      if (
        typeof pair?.id === "string" &&
        typeof pair?.category === "string" &&
        pair.category.trim()
      ) {
        result.set(pair.id, pair.category.trim().slice(0, 100));
      }
    }
  }

  return result;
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
        attributes: {},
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
        const cleanTitle = sanitizePublicTitle(
          ai.cleanTitle || item.rawTitle,
          item.id,
          forbiddenTerms
        );
        const cleanDescription = sanitizePublicDescription(
          ai.cleanDescription ?? "",
          forbiddenTerms
        );
        const mergedAttrs = extractAttributesByRules(
          `${cleanTitle} ${cleanDescription ?? ""}`,
          ai.attributes
        );
        // Always pass AI output through our deterministic scrubber as defense-in-depth
        results.set(item.id, {
          id: item.id,
          isRealProduct: ai.isRealProduct !== false,
          rejectionReason:
            ai.isRealProduct === false
              ? ai.rejectionReason || "Filtered by AI as non-product"
              : null,
          cleanTitle,
          cleanDescription,
          brand:
            typeof ai.brand === "string" && ai.brand.trim()
              ? ai.brand.trim().slice(0, 100)
              : item.brand ?? null,
          category:
            typeof ai.category === "string" && ai.category.trim()
              ? ai.category.trim().slice(0, 100)
              : item.category ?? null,
          attributes: mergedAttrs,
        });
      } else {
        // Deterministic fallback if no API key configured or rate-limited
        const cleanTitle = sanitizePublicTitle(
          item.rawTitle,
          item.id,
          forbiddenTerms
        );
        const cleanDescription = sanitizePublicDescription(
          item.rawDescription,
          forbiddenTerms
        );
        results.set(item.id, {
          id: item.id,
          isRealProduct: true,
          rejectionReason: null,
          cleanTitle,
          cleanDescription,
          brand: item.brand ?? null,
          category: item.category ?? null,
          attributes: extractAttributesByRules(
            `${cleanTitle} ${cleanDescription ?? ""}`
          ),
        });
      }
    }
  }

  return results;
}
