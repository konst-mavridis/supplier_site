from __future__ import annotations

import json
import os
import re
import urllib.request
from dataclasses import dataclass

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
        '{"isRealProduct":true|false,"rejectionReason":string|null,"cleanTitle":"...","cleanDescription":string|null,"brand":string|null,"category":string|null}. '
        "Set isRealProduct=false if this is a supplier Discord server, WhatsApp/WeChat contact card, store notice, or non-product. "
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
        return CleanedProductVerdict(
            is_real_product=is_real,
            rejection_reason=str(ai_obj.get("rejectionReason") or "Filtered by AI") if not is_real else None,
            clean_title=clean_title,
            clean_description=clean_desc,
            brand=brand,
            category=category,
        )

    return CleanedProductVerdict(
        is_real_product=True,
        rejection_reason=None,
        clean_title=sanitize_public_title(raw_title, external_id, forbidden_terms),
        clean_description=sanitize_public_description(raw_description, forbidden_terms),
        brand=default_brand,
        category=default_category,
    )
