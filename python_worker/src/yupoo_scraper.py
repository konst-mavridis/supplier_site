from __future__ import annotations

import random
import re
import threading
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode, urljoin, urlparse, urlunparse, parse_qsl

import requests as std_requests
from bs4 import BeautifulSoup

from .sanitizer import extract_price_cny, extract_purchase_links

try:
    from curl_cffi import requests as cffi_requests

    HAS_CURL_CFFI = True
except ImportError:
    cffi_requests = None  # type: ignore[assignment]
    HAS_CURL_CFFI = False

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

ANTIBOT_MARKERS = (
    "cf-turnstile",
    "challenges.cloudflare.com",
    "g-recaptcha",
    "hcaptcha.com",
    "verify you are human",
    "attention required! | cloudflare",
)

ALBUM_ID_RE = re.compile(r"/albums/(\d+)", re.IGNORECASE)


class SyncPipelineError(RuntimeError):
    def __init__(self, message: str, code: str, retryable: bool, retry_after_seconds: int = 60) -> None:
        super().__init__(message)
        self.code = code
        self.retryable = retryable
        self.retry_after_seconds = retry_after_seconds


class ComplianceHaltError(SyncPipelineError):
    def __init__(self, message: str, code: str = "COMPLIANCE_HALT") -> None:
        super().__init__(message, code=code, retryable=False)


class TransientUpstreamError(SyncPipelineError):
    def __init__(self, message: str, code: str = "TRANSIENT_UPSTREAM", retry_after_seconds: int = 60) -> None:
        super().__init__(message, code=code, retryable=True, retry_after_seconds=retry_after_seconds)


@dataclass
class ScrapedYupooAlbum:
    external_id: str
    album_url: str
    raw_title: str
    raw_description: str
    price_cny: float | None
    purchase_links: list[str]
    image_urls: list[str]


def validate_yupoo_base_url(base_url: str) -> tuple[str, str]:
    """Returns (origin, list_entry_path) after validating HTTPS *.yupoo.com."""
    parsed = urlparse(base_url.strip())
    host = (parsed.hostname or "").lower()
    if (
        parsed.scheme != "https"
        or parsed.username
        or parsed.password
        or not (host == "yupoo.com" or host.endswith(".yupoo.com"))
    ):
        raise ComplianceHaltError(
            f"Supplier URL must be an authorized HTTPS Yupoo domain: {base_url}",
            code="INVALID_YUPOO_ORIGIN",
        )

    origin = f"https://{host}"
    path = parsed.path.rstrip("/")
    if not path or path == "":
        path = "/albums/"
    elif not path.endswith("/"):
        path = f"{path}/"
    return origin, path


def build_paginated_list_url(origin: str, entry_path: str, page: int) -> str:
    parsed = urlparse(urljoin(origin, entry_path))
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))
    query["page"] = str(page)
    return urlunparse((parsed.scheme, parsed.netloc, parsed.path, "", urlencode(query), ""))


def detect_antibot_challenge(html: str) -> bool:
    sample = (html or "")[:12000].lower()
    return any(marker in sample for marker in ANTIBOT_MARKERS)


def parse_album_links_from_html(html: str, origin: str) -> list[str]:
    soup = BeautifulSoup(html, "html.parser")
    links: list[str] = []
    seen_album_ids: set[str] = set()

    for anchor in soup.select('a.album3__main, a.album__main, a[href*="/albums/"]'):
        href = str(anchor.get("href") or "").strip()
        match = ALBUM_ID_RE.search(href)
        if not match:
            continue
        album_id = match.group(1)
        if album_id in seen_album_ids:
            continue

        full_url = urljoin(origin, href)
        parsed = urlparse(full_url)
        host = (parsed.hostname or "").lower()
        query = dict(parse_qsl(parsed.query))
        if host.endswith(".x.yupoo.com") and "uid" not in query:
            query["uid"] = "1"

        # Keep essential routing param `uid` while dropping noisy referrer tracking params
        clean_query = urlencode({"uid": query["uid"]}) if "uid" in query else ""
        canonical_url = urlunparse((parsed.scheme, parsed.netloc, parsed.path, "", clean_query, ""))

        seen_album_ids.add(album_id)
        links.append(canonical_url)

    return links


def parse_album_detail_html(html: str, album_url: str, max_images: int = 8) -> ScrapedYupooAlbum:
    soup = BeautifulSoup(html, "html.parser")

    id_match = ALBUM_ID_RE.search(album_url)
    external_id = id_match.group(1) if id_match else "unknown"

    title_el = (
        soup.select_one(".showalbumheader__gallerytitle span[data-name]")
        or soup.select_one(".showalbumheader__gallerytitle span")
        or soup.select_one(".showalbumheader__gallerytitle")
    )
    raw_title = ""
    if title_el:
        raw_title = str(title_el.get("data-name") or "").strip() or title_el.get_text(" ", strip=True)

    if not raw_title:
        og_title = soup.select_one('meta[property="og:title"]')
        if og_title and og_title.get("content"):
            raw_title = re.sub(r"\s*\|\s*Yupoo.*$", "", str(og_title["content"]), flags=re.IGNORECASE).strip()

    if not raw_title:
        raw_title = f"Album {external_id}"

    desc_el = soup.select_one(".showalbumheader__gallerysubtitle")
    raw_description = desc_el.get_text("\n", strip=True) if desc_el else ""

    anchor_hrefs: list[str] = []
    if desc_el:
        for a_tag in desc_el.select("a[href]"):
            href_val = a_tag.get("href")
            if isinstance(href_val, str) and href_val.strip():
                anchor_hrefs.append(href_val.strip())

    purchase_links = extract_purchase_links(raw_description, anchor_hrefs)
    price_cny = extract_price_cny(raw_title)
    if price_cny is None:
        price_cny = extract_price_cny(raw_description)

    images: list[str] = []
    seen_photo_keys: set[str] = set()

    for img in soup.select(".showalbum__children img"):
        src = img.get("data-origin-src") or img.get("data-src") or img.get("src")
        if not isinstance(src, str) or not src.strip():
            continue
        clean_src = src.strip()
        if clean_src.startswith("//"):
            clean_src = "https:" + clean_src
        elif clean_src.startswith("http://"):
            clean_src = "https://" + clean_src[len("http://") :]

        if "photo.yupoo.com" not in clean_src.lower():
            continue
        if re.search(r"/small\.|avatar|qrcode|logo", clean_src, re.IGNORECASE):
            continue

        # Deduplicate multiple resolutions of the same Yupoo photo hash folder
        path_parts = [p for p in urlparse(clean_src).path.split("/") if p]
        dedupe_key = f"{path_parts[0]}/{path_parts[1]}".lower() if len(path_parts) >= 3 else clean_src.lower()
        if dedupe_key in seen_photo_keys:
            continue

        seen_photo_keys.add(dedupe_key)
        images.append(clean_src)
        if len(images) >= max_images:
            break

    return ScrapedYupooAlbum(
        external_id=external_id,
        album_url=album_url,
        raw_title=raw_title,
        raw_description=raw_description,
        price_cny=price_cny,
        purchase_links=purchase_links,
        image_urls=images,
    )


class YupooHttpSession:
    """HTTP session using curl_cffi Chrome TLS impersonation when available."""

    def __init__(self, origin: str, timeout_seconds: int = 20) -> None:
        self.origin = origin
        self.timeout_seconds = timeout_seconds
        headers = {
            "User-Agent": BROWSER_USER_AGENT,
            "Referer": f"{origin}/",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        }
        if HAS_CURL_CFFI and cffi_requests is not None:
            self._session: Any = cffi_requests.Session(impersonate="chrome")
            self._session.headers.update(headers)
        else:
            self._session = std_requests.Session()
            self._session.headers.update(headers)

    def close(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def get_html(self, url: str) -> str:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if parsed.scheme != "https" or not (host == "yupoo.com" or host.endswith(".yupoo.com")):
            raise ComplianceHaltError(f"Refusing non-Yupoo URL: {url}", code="UNAUTHORIZED_HOST")

        try:
            res = self._session.get(url, timeout=self.timeout_seconds)
        except Exception as exc:
            raise TransientUpstreamError(f"Network error fetching {url}: {exc}") from exc

        status = int(res.status_code)
        if status in (401, 403):
            raise ComplianceHaltError(
                f"Upstream returned HTTP {status}; halting per compliance rules.",
                code=f"HTTP_{status}_RESTRICTED",
            )
        if status == 429:
            retry_hdr = str(res.headers.get("Retry-After") or "").strip()
            retry_secs = int(retry_hdr) if retry_hdr.isdigit() and int(retry_hdr) > 0 else 120
            raise TransientUpstreamError("Upstream rate limit (HTTP 429)", code="HTTP_429", retry_after_seconds=retry_secs)
        if status >= 500:
            raise TransientUpstreamError(f"Upstream server error HTTP {status}", code=f"HTTP_{status}")
        if status != 200:
            raise SyncPipelineError(f"Upstream returned HTTP {status}", code=f"HTTP_{status}", retryable=False)

        text = str(res.text or "")
        if detect_antibot_challenge(text):
            raise ComplianceHaltError(
                "Anti-bot or CAPTCHA challenge detected; halting immediately.",
                code="ANTIBOT_CHALLENGE",
            )
        return text

    def get_image_bytes(self, image_url: str, max_bytes: int = 20 * 1024 * 1024) -> bytes:
        parsed = urlparse(image_url)
        if parsed.scheme != "https":
            raise ValueError("Non-HTTPS image URL refused")

        res = self._session.get(
            image_url,
            headers={"Referer": "https://x.yupoo.com/"},
            timeout=self.timeout_seconds,
        )
        if int(res.status_code) != 200:
            raise RuntimeError(f"Image download HTTP {res.status_code}")

        content: bytes = bytes(res.content)
        if not content:
            raise RuntimeError("Empty image payload")
        if len(content) > max_bytes:
            raise RuntimeError(f"Image exceeds {max_bytes} byte download cap")
        return content


def polite_sleep(base_delay: float, abort_event: threading.Event) -> bool:
    """Sleeps politely with small jitter. Returns True if aborted during sleep."""
    jittered = max(0.1, base_delay + random.uniform(0.05, 0.35))
    return abort_event.wait(timeout=jittered)


def discover_all_yupoo_albums(
    session: YupooHttpSession,
    origin: str,
    entry_path: str,
    max_pages: int | None,
    max_items: int,
    delay_seconds: float,
    abort_event: threading.Event,
) -> list[str]:
    all_urls: list[str] = []
    seen: set[str] = set()
    page = 1

    while not abort_event.is_set():
        if max_pages is not None and page > max_pages:
            break
        if len(all_urls) >= max_items:
            break

        page_url = build_paginated_list_url(origin, entry_path, page)
        html = session.get_html(page_url)
        page_links = parse_album_links_from_html(html, origin)
        if not page_links:
            break

        new_count = 0
        for link in page_links:
            if link not in seen:
                seen.add(link)
                all_urls.append(link)
                new_count += 1
                if len(all_urls) >= max_items:
                    break

        if new_count == 0:
            break

        page += 1
        if polite_sleep(delay_seconds, abort_event):
            break

    return all_urls
