from __future__ import annotations

import hashlib
import re
import unicodedata
from urllib.parse import parse_qs, unquote, urlparse

# Matches seller price formats: P180, ¥220, 220¥, CNY 150, RMB 200, 180元
PRICE_PATTERN = re.compile(
    r"(?:¥|￥|CNY\s*|RMB\s*|\bP)\s*(\d{1,6}(?:\.\d{1,2})?)|(\d{1,6}(?:\.\d{1,2})?)\s*(?:¥|￥|CNY|RMB|元)",
    re.IGNORECASE,
)

# Matches direct purchase links across Weidian, Taobao, Tmall, and 1688
PURCHASE_LINK_PATTERN = re.compile(
    r"https?://[^\s\"'<>]*(?:weidian\.com|koudai\.com|taobao\.com|tmall\.com|1688\.com)[^\s\"'<>]*",
    re.IGNORECASE,
)

FORBIDDEN_PUBLIC_HOSTS = (
    "yupoo.com",
    "weidian.com",
    "koudai.com",
    "taobao.com",
    "tmall.com",
    "1688.com",
    "alicdn.com",
    "geilicdn.com",
    "findqc.com",
)


def extract_price_cny(text: str) -> float | None:
    if not text:
        return None
    match = PRICE_PATTERN.search(text)
    if not match:
        return None
    raw = match.group(1) or match.group(2)
    try:
        val = round(float(raw), 2)
        return val if 0 <= val <= 1_000_000 else None
    except (TypeError, ValueError):
        return None


def unwrap_yupoo_external_link(href: str) -> str:
    """Decodes Yupoo `/external?url=https%3A%2F%2Fweidian.com...` wrapper links."""
    candidate = href.strip()
    for _ in range(2):
        try:
            parsed = urlparse(candidate)
            if "url" in parse_qs(parsed.query):
                inner = parse_qs(parsed.query)["url"][0]
                candidate = unquote(inner).strip()
            else:
                break
        except Exception:
            break
    return candidate


def extract_purchase_links(text: str, anchor_hrefs: list[str] | None = None) -> list[str]:
    found: set[str] = set()
    for m in PURCHASE_LINK_PATTERN.findall(text or ""):
        found.add(m.strip())

    for href in anchor_hrefs or []:
        unwrapped = unwrap_yupoo_external_link(href)
        for m in PURCHASE_LINK_PATTERN.findall(unwrapped):
            found.add(m.strip())

    return sorted(found)


def is_forbidden_supplier_url(url: str) -> bool:
    try:
        parsed = urlparse(url.strip())
        if parsed.scheme != "https":
            return True
        host = (parsed.hostname or "").lower()
        return any(host == suffix or host.endswith(f".{suffix}") for suffix in FORBIDDEN_PUBLIC_HOSTS)
    except Exception:
        return True


def scrub_confidential_text(raw: str, forbidden_terms: list[str] | None = None) -> str:
    if not raw:
        return ""

    text = raw
    # Remove any URLs
    text = re.sub(r"https?://\S+", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"\bwww\.\S+", " ", text, flags=re.IGNORECASE)

    # Remove bare marketplace domains
    text = re.sub(
        r"\b[a-z0-9.-]*\b(?:yupoo|weidian|koudai|taobao|tmall|1688|findqc)\b[a-z0-9./?=&_-]*",
        " ",
        text,
        flags=re.IGNORECASE,
    )

    # Remove marketplace keywords & link prompts
    text = re.sub(
        r"\b(?:w2c|buy\s*link|purchase\s*link|taobao\s*link|weidian\s*link|yupoo|weidian|taobao|tmall|1688)\b\s*[:：-]*",
        " ",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r"(?:微店|淘宝|天猫|相册|链接)\s*[:：-]*", " ", text)

    # Remove supplier-specific name / slug / subdomain tokens
    for term in forbidden_terms or []:
        cleaned = term.strip()
        if len(cleaned) >= 3:
            text = re.sub(re.escape(cleaned), " ", text, flags=re.IGNORECASE)

    return text


def sanitize_public_title(raw_title: str, fallback_id: str, forbidden_terms: list[str] | None = None) -> str:
    title = scrub_confidential_text(raw_title, forbidden_terms)

    # Strip price tags such as 【P180】, P220, ¥220, 220¥
    title = re.sub(
        r"[\[【(]?\s*(?:(?:¥|￥|CNY\s*|RMB\s*|\bP)\s*\d{1,6}(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?\s*(?:¥|￥|CNY|RMB|元))\s*[\]】)]?",
        " ",
        title,
        flags=re.IGNORECASE,
    )
    title = re.sub(r"\s+", " ", title)
    title = re.sub(r"^[\s\-|:/【】\[\]()]+|[\s\-|:/【】\[\]()]+$", "", title).strip()[:200]

    return title if len(title) >= 2 else f"Catalog Item {fallback_id}"


def sanitize_public_description(raw_desc: str, forbidden_terms: list[str] | None = None) -> str | None:
    if not raw_desc or not raw_desc.strip():
        return None

    clean_lines: list[str] = []
    for line in raw_desc.splitlines():
        scrubbed = scrub_confidential_text(line, forbidden_terms)
        scrubbed = re.sub(r"^\s*(?:link|url|buy|order|shop)\s*[:：-]?\s*$", "", scrubbed, flags=re.IGNORECASE)
        scrubbed = re.sub(r"\s+", " ", scrubbed).strip()
        if len(scrubbed) >= 2:
            clean_lines.append(scrubbed)

    joined = "\n".join(clean_lines).strip()[:5000]
    return joined if joined else None


def slugify_clean(title: str, unique_seed: str) -> str:
    normalized = unicodedata.normalize("NFKD", title.lower())
    ascii_text = "".join(ch for ch in normalized if not unicodedata.combining(ch))
    base = re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")[:92] or "item"
    digest = hashlib.sha256(unique_seed.encode("utf-8")).hexdigest()[:6]
    return f"{base}-{digest}"
