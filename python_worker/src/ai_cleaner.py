from __future__ import annotations

import base64
import json
import os
import re
import urllib.request
from dataclasses import dataclass, field

from .sanitizer import sanitize_public_description, sanitize_public_title

NON_PRODUCT_TITLE_RE = re.compile(
    r"\b(?:discord|discord\.gg|whatsapp|wechat|telegram|contact\s*us|"
    r"how\s*to\s*(?:buy|order)|shipping\s*(?:guide|notice|info)|"
    r"payment\s*(?:method|guide)|holiday\s*notice|store\s*notice|"
    r"announcement|join\s*(?:our|my)\s*(?:group|server|discord)|"
    r"customer\s*service|after[\s-]?sales|qc\s*group|vip\s*group|wa\.me)\b",
    re.IGNORECASE,
)

PHYSICAL_PRODUCT_HINT_RE = re.compile(
    r"\b(?:hoodie|jacket|coat|tee|t-shirt|shirt|pants|jeans|shorts|sweater|"
    r"knit|cardigan|vest|shoe|sneaker|boot|bag|cap|hat|beanie|belt|scarf|"
    r"sock|zip|fleece|parka|down|tracksuit|polo|sweatshirt|crewneck|denim|trouser)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class CleanedProductVerdict:
    is_real_product: bool
    rejection_reason: str | None
    clean_title: str
    clean_description: str | None
    brand: str | None
    category: str | None
    attributes: dict[str, str] = field(default_factory=dict)


COLOR_RE = re.compile(
    r"\b(washed black|vintage black|jet black|black|off[\s-]?white|cream|ivory|white|"
    r"navy|royal blue|sky blue|blue|olive|forest green|sage|green|charcoal|"
    r"heather grey|grey|gray|beige|sand|khaki|tan|brown|espresso|burgundy|maroon|"
    r"red|pink|purple|orange|yellow|silver|gold|camo)\b",
    re.IGNORECASE,
)
FIT_RE = re.compile(
    r"\b(oversized|boxy|relaxed|loose|baggy|cropped|slim|tailored|regular|wide[\s-]?leg|straight[\s-]?leg)\b",
    re.IGNORECASE,
)
MATERIAL_RE = re.compile(
    r"\b(\d{3}\s*gsm\s*(?:cotton|fleece|terry)?|heavyweight cotton|combed cotton|french terry|"
    r"fleece|denim|wool|cashmere|leather|suede|nylon|gore[\s-]?tex|ripstop|polyester|linen|corduroy|canvas|down|knit)\b",
    re.IGNORECASE,
)
SEASON_RE = re.compile(r"\b(winter|summer|spring|autumn|fall|fw\d{2}|ss\d{2})\b", re.IGNORECASE)


def extract_attributes_by_rules(text: str, existing: dict[str, object] | None = None) -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(existing, dict):
        for k, v in existing.items():
            if isinstance(v, str) and v.strip():
                out[str(k).lower()] = v.strip()[:80]
    for key, regex in (("color", COLOR_RE), ("fit", FIT_RE), ("material", MATERIAL_RE), ("season", SEASON_RE)):
        if key not in out:
            m = regex.search(text)
            if m:
                out[key] = re.sub(r"\s+", " ", m.group(1).strip()).title()
    return out


def pick_best_cover_image_index(images: list[tuple[bytes, int | None, int | None]]) -> int:
    """
    Picks the cleanest front-facing product photo index (0-based) for sort_order = 0.
    Uses free Gemini Vision when GEMINI_API_KEY is configured (comparing up to 4 images),
    falling back to a fast aspect-ratio heuristic that avoids tall/wide size charts.
    """
    if len(images) <= 1:
        return 0

    candidates = images[:4]
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    if gemini_key:
        try:
            model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
            parts: list[dict[str, object]] = [
                {
                    "text": (
                        f"You are given {len(candidates)} product images indexed 0 to {len(candidates) - 1}. "
                        "Pick the SINGLE best main cover photo showing the full front of the product cleanly. "
                        "NEVER pick size charts, measurement tables, text banners, or extreme close-ups. "
                        'Return ONLY JSON: {"bestIndex": 0}'
                    )
                }
            ]
            for raw_bytes, _, _ in candidates:
                parts.append(
                    {
                        "inlineData": {
                            "mimeType": "image/webp",
                            "data": base64.b64encode(raw_bytes).decode("ascii"),
                        }
                    }
                )
            req = urllib.request.Request(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}",
                data=json.dumps(
                    {
                        "contents": [{"role": "user", "parts": parts}],
                        "generationConfig": {"temperature": 0.0, "responseMimeType": "application/json"},
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                if resp.status == 200:
                    data = json.loads(resp.read().decode("utf-8"))
                    text = data["candidates"][0]["content"]["parts"][0]["text"]
                    idx = int(json.loads(text).get("bestIndex", 0))
                    if 0 <= idx < len(candidates):
                        return idx
        except Exception:
            pass

    # Heuristic fallback: prefer clean square/portrait product aspect ratios (0.7 - 1.2)
    best_idx = 0
    best_score = -1.0
    for idx, (_, w, h) in enumerate(candidates):
        if not w or not h:
            continue
        ratio = w / float(h)
        # Penalize extreme tall/wide banners or size charts
        score = 1.0 - abs(ratio - 0.9)
        if score > best_score:
            best_score = score
            best_idx = idx
    return best_idx


def detect_non_product_rules(raw_title: str, raw_description: str) -> tuple[bool, str | None]:
    title = (raw_title or "").strip()
    desc = (raw_description or "").strip()

    if NON_PRODUCT_TITLE_RE.search(title) and not PHYSICAL_PRODUCT_HINT_RE.search(title):
        return True, "Seller Discord/contact/notice album (not a physical product)"

    if (
        re.search(r"discord\.gg/|discord\.com/invite/", f"{title} {desc}", re.IGNORECASE)
        and not PHYSICAL_PRODUCT_HINT_RE.search(title)
        and len(title) < 45
    ):
        return True, "Discord invite album"

    return False, None


def clean_single_product_with_free_ai(
    external_id: str,
    raw_title: str,
    raw_description: str,
    forbidden_terms: list[str],
    default_brand: str | None = None,
    default_category: str | None = None,
) -> CleanedProductVerdict:
    is_non_prod, reason = detect_non_product_rules(raw_title, raw_description)
    if is_non_prod:
        return CleanedProductVerdict(
            is_real_product=False,
            rejection_reason=reason,
            clean_title=sanitize_public_title(raw_title, external_id, forbidden_terms),
            clean_description=None,
            brand=None,
            category=None,
        )

    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    groq_key = os.getenv("GROQ_API_KEY", "").strip()

    prompt = (
        "Return ONLY valid JSON object: "
        '{"isRealProduct":true|false,"rejectionReason":string|null,"cleanTitle":"...","cleanDescription":string|null,"brand":string|null,"category":string|null,"attributes":{"color":string,"material":string,"fit":string,"season":string}}. '
        "Set isRealProduct=false if this is a supplier Discord server, WhatsApp/WeChat contact card, store notice, or non-product. "
        "De-obfuscate censored brand names into real properly spelled English product names (e.g. 'Esse*ential short' -> 'Essential Shorts', 'N*ke' -> 'Nike', 'St*ssy' -> 'Stussy'). "
        "Always infer brand and category (e.g. Shorts, Hoodies, Jackets, T-Shirts, Pants, Sneakers, Accessories). "
        "Remove ALL Weidian, Taobao, Tmall, 1688, Yupoo, Discord, WhatsApp, WeChat links and seller price codes (P180, ¥220). "
        f"INPUT: {json.dumps({'title': raw_title[:240], 'description': raw_description[:800]}, ensure_ascii=False)}"
    )

    ai_obj = None
    if gemini_key:
        try:
            model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
            req = urllib.request.Request(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}",
                data=json.dumps(
                    {
                        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                if resp.status == 200:
                    data = json.loads(resp.read().decode("utf-8"))
                    text = data["candidates"][0]["content"]["parts"][0]["text"]
                    ai_obj = json.loads(text)
        except Exception:
            ai_obj = None

    if ai_obj is None and groq_key:
        try:
            model = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile").strip() or "llama-3.3-70b-versatile"
            req = urllib.request.Request(
                "https://api.groq.com/openai/v1/chat/completions",
                data=json.dumps(
                    {
                        "model": model,
                        "temperature": 0.1,
                        "messages": [{"role": "user", "content": prompt}],
                    }
                ).encode("utf-8"),
                headers={"Authorization": f"Bearer {groq_key}", "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                if resp.status == 200:
                    data = json.loads(resp.read().decode("utf-8"))
                    raw = data["choices"][0]["message"]["content"].strip()
                    raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.IGNORECASE).strip()
                    ai_obj = json.loads(raw)
        except Exception:
            ai_obj = None

    if isinstance(ai_obj, dict):
        is_real = ai_obj.get("isRealProduct") is not False
        clean_title = sanitize_public_title(
            str(ai_obj.get("cleanTitle") or raw_title),
            external_id,
            forbidden_terms,
        )
        clean_desc = sanitize_public_description(
            str(ai_obj.get("cleanDescription") or ""),
            forbidden_terms,
        )
        brand = str(ai_obj.get("brand") or "").strip()[:100] or default_brand
        category = str(ai_obj.get("category") or "").strip()[:100] or default_category
        attrs = extract_attributes_by_rules(f"{clean_title} {clean_desc or ''}", ai_obj.get("attributes"))
        return CleanedProductVerdict(
            is_real_product=is_real,
            rejection_reason=str(ai_obj.get("rejectionReason") or "Filtered by AI") if not is_real else None,
            clean_title=clean_title,
            clean_description=clean_desc,
            brand=brand,
            category=category,
            attributes=attrs,
        )

    fallback_title = sanitize_public_title(raw_title, external_id, forbidden_terms)
    fallback_desc = sanitize_public_description(raw_description, forbidden_terms)
    return CleanedProductVerdict(
        is_real_product=True,
        rejection_reason=None,
        clean_title=fallback_title,
        clean_description=fallback_desc,
        brand=default_brand,
        category=default_category,
        attributes=extract_attributes_by_rules(f"{fallback_title} {fallback_desc or ''}"),
    )
