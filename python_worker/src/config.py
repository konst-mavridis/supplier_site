from __future__ import annotations

import os
from dataclasses import dataclass

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass


def _env_str(name: str, default: str = "") -> str:
    val = os.getenv(name, default)
    return val.strip() if val else default


def _env_int(name: str, default: int, minimum: int = 0) -> int:
    raw = _env_str(name)
    if not raw:
        return default
    try:
        parsed = int(raw)
        return parsed if parsed >= minimum else default
    except ValueError:
        return default


def _env_float(name: str, default: float, minimum: float = 0.0) -> float:
    raw = _env_str(name)
    if not raw:
        return default
    try:
        parsed = float(raw)
        return parsed if parsed >= minimum else default
    except ValueError:
        return default


def _env_bool(name: str, default: bool) -> bool:
    raw = _env_str(name).lower()
    if not raw:
        return default
    if raw in ("1", "true", "yes", "on"):
        return True
    if raw in ("0", "false", "no", "off"):
        return False
    return default


@dataclass(frozen=True)
class WorkerConfig:
    supabase_url: str
    service_role_key: str
    worker_id: str
    port: int
    trigger_secret: str
    poll_interval_seconds: float
    heartbeat_interval_seconds: float
    recovery_interval_seconds: float

    # Cloudflare R2 (optional; falls back to Supabase Storage when unset)
    r2_account_id: str
    r2_access_key_id: str
    r2_secret_access_key: str
    r2_bucket_name: str
    r2_public_base_url: str

    # Scraping & Catalog Ingestion
    imported_product_status: str
    delay_seconds: float
    album_concurrency: int
    image_concurrency: int
    max_pages: int | None
    max_items_per_sync: int
    max_images_per_product: int
    request_timeout_seconds: int

    # Image Optimization
    convert_to_webp: bool
    webp_max_width: int
    webp_quality: int

    # Notifications
    discord_webhook_url: str

    @property
    def is_r2_configured(self) -> bool:
        return bool(
            self.r2_account_id
            and self.r2_access_key_id
            and self.r2_secret_access_key
            and self.r2_bucket_name
            and self.r2_public_base_url
        )

    @property
    def is_supabase_configured(self) -> bool:
        return bool(
            self.supabase_url
            and self.service_role_key
            and not self.service_role_key.startswith("sb_publishable_")
        )

    def assert_valid_database_config(self) -> None:
        if not self.supabase_url:
            raise RuntimeError("Missing SUPABASE_URL environment variable.")
        if not self.service_role_key:
            raise RuntimeError("Missing SUPABASE_SERVICE_ROLE_KEY environment variable.")
        if self.service_role_key.startswith("sb_publishable_"):
            raise RuntimeError(
                "Invalid SUPABASE_SERVICE_ROLE_KEY: detected a publishable key "
                "(sb_publishable_*). Use your Supabase sb_secret_* service role key."
            )


def load_config() -> WorkerConfig:
    max_pages_raw = _env_int("MAX_PAGES", 0, minimum=0)
    status_raw = _env_str("IMPORTED_PRODUCT_STATUS", "published").lower()
    product_status = status_raw if status_raw in ("draft", "published") else "published"

    return WorkerConfig(
        supabase_url=_env_str("SUPABASE_URL").rstrip("/"),
        service_role_key=_env_str("SUPABASE_SERVICE_ROLE_KEY"),
        worker_id=_env_str("WORKER_ID", "render-py-worker-01"),
        port=_env_int("PORT", 10000, minimum=1),
        trigger_secret=_env_str("WORKER_TRIGGER_SECRET") or _env_str("CRON_SECRET"),
        poll_interval_seconds=_env_float("POLL_INTERVAL_SECONDS", 8.0, minimum=1.0),
        heartbeat_interval_seconds=_env_float("HEARTBEAT_INTERVAL_SECONDS", 25.0, minimum=5.0),
        recovery_interval_seconds=_env_float("RECOVERY_INTERVAL_SECONDS", 60.0, minimum=15.0),
        r2_account_id=_env_str("R2_ACCOUNT_ID"),
        r2_access_key_id=_env_str("R2_ACCESS_KEY_ID"),
        r2_secret_access_key=_env_str("R2_SECRET_ACCESS_KEY"),
        r2_bucket_name=_env_str("R2_BUCKET_NAME", "yupoo-images"),
        r2_public_base_url=_env_str("R2_PUBLIC_BASE_URL").rstrip("/"),
        imported_product_status=product_status,
        delay_seconds=_env_float("DELAY_SECONDS", 0.35, minimum=0.1),
        album_concurrency=max(1, min(6, _env_int("YUPOO_CONCURRENCY", 3, minimum=1))),
        image_concurrency=max(1, min(10, _env_int("IMAGE_CONCURRENCY", 6, minimum=1))),
        max_pages=max_pages_raw if max_pages_raw > 0 else None,
        max_items_per_sync=_env_int("MAX_ITEMS_PER_SYNC", 250, minimum=1),
        max_images_per_product=_env_int("MAX_IMAGES_PER_PRODUCT", 8, minimum=1),
        request_timeout_seconds=_env_int("REQUEST_TIMEOUT_SECONDS", 20, minimum=5),
        convert_to_webp=_env_bool("CONVERT_TO_WEBP", True),
        webp_max_width=_env_int("WEBP_MAX_WIDTH", 1000, minimum=200),
        webp_quality=min(100, _env_int("WEBP_QUALITY", 82, minimum=30)),
        discord_webhook_url=_env_str("DISCORD_WEBHOOK_URL"),
    )
