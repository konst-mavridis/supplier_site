from __future__ import annotations

import argparse
import hashlib
import json
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from .ai_cleaner import clean_single_product_with_free_ai, pick_best_cover_image_index
from .config import WorkerConfig, load_config
from .logger import StructuredLogger
from .sanitizer import (
    sanitize_public_description,
    sanitize_public_title,
    slugify_clean,
)
from .storage import HybridImageStorage, optimize_image_bytes
from .supabase_api import SupabaseServiceClient
from .yupoo_scraper import (
    ComplianceHaltError,
    SyncPipelineError,
    YupooHttpSession,
    discover_all_yupoo_albums,
    parse_album_detail_html,
    polite_sleep,
    validate_yupoo_base_url,
)


@dataclass
class PipelineStats:
    status: str  # "succeeded" | "partial"
    supplier_name: str
    total_found: int
    total_imported: int
    total_updated: int
    total_skipped: int
    total_errors: int
    error_summary: str | None = None


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _compute_source_hash(
    raw_title: str,
    raw_description: str,
    price_cny: float | None,
    purchase_links: list[str],
    image_urls: list[str],
) -> str:
    payload = json.dumps(
        {
            "t": raw_title,
            "d": raw_description,
            "p": price_cny,
            "l": purchase_links,
            "i": image_urls,
        },
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def run_supplier_sync_job(
    cfg: WorkerConfig,
    db: SupabaseServiceClient,
    storage: HybridImageStorage,
    run_id: str,
    supplier_id: str,
    abort_event: threading.Event,
    log: StructuredLogger,
) -> PipelineStats:
    supplier = db.get_supplier(supplier_id)
    if not supplier:
        raise SyncPipelineError(f"Supplier {supplier_id} not found", code="SUPPLIER_NOT_FOUND", retryable=False)

    supplier_name = str(supplier.get("name") or "Supplier")
    if supplier.get("status") != "active":
        return PipelineStats(
            status="succeeded",
            supplier_name=supplier_name,
            total_found=0,
            total_imported=0,
            total_updated=0,
            total_skipped=0,
            total_errors=0,
            error_summary=f"Skipped because supplier status is {supplier.get('status')}",
        )

    platform = str(supplier.get("platform") or "yupoo").lower()
    if platform != "yupoo":
        raise SyncPipelineError(
            f"Python Yupoo worker received unsupported platform '{platform}'",
            code="UNSUPPORTED_PLATFORM",
            retryable=False,
        )

    base_url = str(supplier.get("base_url") or "")
    origin, entry_path = validate_yupoo_base_url(base_url)

    sync_cfg = supplier.get("sync_config") if isinstance(supplier.get("sync_config"), dict) else {}
    default_brand = str(sync_cfg.get("defaultBrand") or "").strip()[:100] or None
    default_category = str(sync_cfg.get("defaultCategory") or "").strip()[:100] or None
    max_items = min(1000, int(sync_cfg.get("maxItems") or cfg.max_items_per_sync))

    host_prefix = (urlparse(origin).hostname or "").split(".")[0]
    forbidden_terms = [
        t for t in [supplier_name, str(supplier.get("slug") or ""), host_prefix] if t and len(t) >= 3
    ]

    session = YupooHttpSession(origin=origin, timeout_seconds=cfg.request_timeout_seconds)
    try:
        log.info("pipeline.discovery_started", origin=origin, entryPath=entry_path)
        album_urls = discover_all_yupoo_albums(
            session=session,
            origin=origin,
            entry_path=entry_path,
            max_pages=cfg.max_pages,
            max_items=max_items,
            delay_seconds=cfg.delay_seconds,
            abort_event=abort_event,
        )

        if abort_event.is_set():
            raise SyncPipelineError("Sync job aborted", code="ABORTED", retryable=False)

        total_found = len(album_urls)
        log.info("pipeline.discovery_completed", totalFound=total_found)

        if total_found == 0:
            return PipelineStats(
                status="succeeded",
                supplier_name=supplier_name,
                total_found=0,
                total_imported=0,
                total_updated=0,
                total_skipped=0,
                total_errors=0,
            )

        existing_by_url = db.list_existing_supplier_products(supplier_id)

        # Process brand-new unseen albums first so new products go live fastest
        prioritized_urls = sorted(album_urls, key=lambda u: 0 if u not in existing_by_url else 1)

        total_imported = 0
        total_updated = 0
        total_skipped = 0
        total_errors = 0

        for idx, album_url in enumerate(prioritized_urls):
            if abort_event.is_set():
                raise SyncPipelineError("Sync job aborted", code="ABORTED", retryable=False)

            if idx > 0 and polite_sleep(cfg.delay_seconds, abort_event):
                raise SyncPipelineError("Sync job aborted", code="ABORTED", retryable=False)

            try:
                html = session.get_html(album_url)
                scraped = parse_album_detail_html(
                    html=html,
                    album_url=album_url,
                    max_images=cfg.max_images_per_product,
                )
            except ComplianceHaltError:
                raise
            except SyncPipelineError as exc:
                if exc.code == "HTTP_429":
                    raise
                total_errors += 1
                db.record_sync_error(
                    sync_run_id=run_id,
                    error_code=exc.code,
                    message=str(exc),
                    details={"albumUrl": album_url},
                )
                continue
            except Exception as exc:
                total_errors += 1
                db.record_sync_error(
                    sync_run_id=run_id,
                    error_code="ALBUM_SCRAPE_ERROR",
                    message=str(exc),
                    details={"albumUrl": album_url},
                )
                continue

            try:
                now_iso = _utc_now_iso()
                source_hash = _compute_source_hash(
                    scraped.raw_title,
                    scraped.raw_description,
                    scraped.price_cny,
                    scraped.purchase_links,
                    scraped.image_urls,
                )

                existing = existing_by_url.get(album_url)
                canonical_id = str(existing.get("canonical_product_id") or "") if existing else ""

                # Fast idempotency: skip re-uploading images if content hash unchanged & images exist
                if (
                    existing
                    and existing.get("source_hash") == source_hash
                    and canonical_id
                    and db.count_product_images(canonical_id) > 0
                ):
                    db.touch_supplier_product_seen(str(existing["id"]), now_iso)
                    total_skipped += 1
                    continue

                # Free AI (Gemini/Groq) + deterministic filter to drop Discord/contact albums & clean text
                ai_verdict = clean_single_product_with_free_ai(
                    external_id=scraped.external_id,
                    raw_title=scraped.raw_title,
                    raw_description=scraped.raw_description,
                    forbidden_terms=forbidden_terms,
                    default_brand=default_brand,
                    default_category=default_category,
                )
                if not ai_verdict.is_real_product:
                    log.info(
                        "pipeline.skipped_non_product",
                        albumUrl=album_url,
                        reason=ai_verdict.rejection_reason,
                    )
                    total_skipped += 1
                    continue

                public_title = ai_verdict.clean_title or sanitize_public_title(
                    scraped.raw_title,
                    fallback_id=scraped.external_id,
                    forbidden_terms=forbidden_terms,
                )
                public_description = ai_verdict.clean_description
                resolved_brand = ai_verdict.brand or default_brand
                resolved_category = ai_verdict.category or default_category

                if not canonical_id:
                    clean_slug = slugify_clean(public_title, f"{supplier_id}:{album_url}")
                    created_prod = db.upsert_canonical_product(
                        {
                            "title": public_title,
                            "slug": clean_slug,
                            "brand": resolved_brand,
                            "category": resolved_category,
                            "description": public_description,
                            "attributes": ai_verdict.attributes,
                            "status": cfg.imported_product_status,
                            "published_at": now_iso if cfg.imported_product_status == "published" else None,
                        }
                    )
                    canonical_id = str(created_prod["id"])
                else:
                    update_fields: dict[str, Any] = {
                        "title": public_title,
                        "description": public_description,
                    }
                    if ai_verdict.attributes:
                        update_fields["attributes"] = ai_verdict.attributes
                    if resolved_brand:
                        update_fields["brand"] = resolved_brand
                    if resolved_category:
                        update_fields["category"] = resolved_category
                    db.update_canonical_product(canonical_id, update_fields)

                # Upsert confidential supplier_products (admin-only RLS)
                sp_row = db.upsert_supplier_product(
                    {
                        "supplier_id": supplier_id,
                        "canonical_product_id": canonical_id,
                        "external_id": scraped.external_id,
                        "source_url": album_url,
                        "source_title": scraped.raw_title[:300],
                        "source_description": scraped.raw_description[:5000] or None,
                        "source_brand": default_brand,
                        "source_category": default_category,
                        "source_status": "active",
                        "match_status": "confirmed",
                        "source_hash": source_hash,
                        "raw_data": {
                            "platform": "yupoo",
                            "album_id": scraped.external_id,
                            "purchase_links": scraped.purchase_links,
                        },
                        "last_seen_at": now_iso,
                    }
                )
                sp_id = str(sp_row["id"])

                # Upsert supplier_offers
                db.upsert_supplier_offer(
                    {
                        "supplier_product_id": sp_id,
                        "price": scraped.price_cny,
                        "currency": "CNY",
                        "availability": "available" if scraped.price_cny is not None else "unknown",
                        "is_visible": True,
                        "last_checked_at": now_iso,
                    }
                )

                # Download & optimize to WebP <= 1000px, pick best cover photo (sort_order = 0), then upload to R2
                prepared_images: list[tuple[str, Any]] = []
                for img_idx, raw_img_url in enumerate(scraped.image_urls[: cfg.max_images_per_product]):
                    if abort_event.is_set():
                        raise SyncPipelineError("Sync job aborted", code="ABORTED", retryable=False)
                    try:
                        raw_bytes = session.get_image_bytes(raw_img_url)
                        optimized = optimize_image_bytes(
                            raw_bytes=raw_bytes,
                            convert_to_webp=cfg.convert_to_webp,
                            max_width=cfg.webp_max_width,
                            webp_quality=cfg.webp_quality,
                        )
                        prepared_images.append((raw_img_url, optimized))
                    except Exception as img_exc:
                        total_errors += 1
                        db.record_sync_error(
                            sync_run_id=run_id,
                            supplier_product_id=sp_id,
                            error_code="IMAGE_PROCESS_ERROR",
                            message=str(img_exc),
                            details={"imageIndex": img_idx},
                        )

                if len(prepared_images) > 1:
                    best_idx = pick_best_cover_image_index(
                        [(opt.data, opt.width, opt.height) for _, opt in prepared_images]
                    )
                    if best_idx > 0:
                        best_item = prepared_images.pop(best_idx)
                        prepared_images.insert(0, best_item)

                for img_idx, (raw_img_url, optimized) in enumerate(prepared_images):
                    try:
                        bucket_name, stored_path = storage.upload_optimized_image(
                            product_id=canonical_id,
                            index=img_idx,
                            optimized=optimized,
                        )
                        db.upsert_product_image_row(
                            {
                                "product_id": canonical_id,
                                "storage_bucket": bucket_name,
                                "storage_path": stored_path,
                                "alt_text": public_title,
                                "sort_order": img_idx,
                                "is_public": True,
                                "source_url": raw_img_url,
                                "license_status": "approved",
                                "content_hash": optimized.content_hash,
                                "mime_type": optimized.content_type,
                                "byte_size": optimized.byte_size,
                                "width": optimized.width,
                                "height": optimized.height,
                            }
                        )
                    except Exception as img_exc:
                        total_errors += 1
                        db.record_sync_error(
                            sync_run_id=run_id,
                            supplier_product_id=sp_id,
                            error_code="IMAGE_PROCESS_ERROR",
                            message=str(img_exc),
                            details={"imageIndex": img_idx},
                        )

                if existing:
                    total_updated += 1
                else:
                    total_imported += 1
                    existing_by_url[album_url] = {
                        "id": sp_id,
                        "source_url": album_url,
                        "source_hash": source_hash,
                        "canonical_product_id": canonical_id,
                    }

                log.info(
                    "pipeline.album_synced",
                    progress=f"{idx + 1}/{total_found}",
                    productId=canonical_id,
                    images=len(scraped.image_urls[: cfg.max_images_per_product]),
                    purchaseLinks=len(scraped.purchase_links),
                )
            except SyncPipelineError:
                raise
            except Exception as item_exc:
                total_errors += 1
                db.record_sync_error(
                    sync_run_id=run_id,
                    error_code="ITEM_UPSERT_ERROR",
                    message=str(item_exc),
                    details={"albumUrl": album_url},
                )

        final_status = "partial" if total_errors > 0 else "succeeded"
        summary = f"Completed with {total_errors} non-fatal item/image error(s)" if total_errors > 0 else None

        return PipelineStats(
            status=final_status,
            supplier_name=supplier_name,
            total_found=total_found,
            total_imported=total_imported,
            total_updated=total_updated,
            total_skipped=total_skipped,
            total_errors=total_errors,
            error_summary=summary,
        )
    finally:
        session.close()


def export_local_json_cli(base_url: str, output_path: str) -> None:
    """Optional standalone CLI mode: scrapes Yupoo + uploads R2 WebP -> saves yupoo_products_r2.json."""
    cfg = load_config()
    log = StructuredLogger({"workerId": "cli-json-export"})
    origin, entry_path = validate_yupoo_base_url(base_url)
    storage = HybridImageStorage(cfg=cfg, supabase_client=None) if cfg.is_r2_configured else None
    abort_event = threading.Event()

    session = YupooHttpSession(origin=origin, timeout_seconds=cfg.request_timeout_seconds)
    try:
        urls = discover_all_yupoo_albums(
            session=session,
            origin=origin,
            entry_path=entry_path,
            max_pages=cfg.max_pages,
            max_items=cfg.max_items_per_sync,
            delay_seconds=cfg.delay_seconds,
            abort_event=abort_event,
        )
        log.info("cli.discovered", count=len(urls))
        results: list[dict[str, Any]] = []

        for idx, album_url in enumerate(urls, start=1):
            if idx > 1:
                polite_sleep(cfg.delay_seconds, abort_event)
            html = session.get_html(album_url)
            scraped = parse_album_detail_html(html, album_url, max_images=cfg.max_images_per_product)

            final_images: list[str] = []
            if storage is not None:
                anon_group = hashlib.sha256(album_url.encode("utf-8")).hexdigest()[:16]
                for i_idx, img_url in enumerate(scraped.image_urls):
                    try:
                        raw_bytes = session.get_image_bytes(img_url)
                        opt = optimize_image_bytes(
                            raw_bytes,
                            convert_to_webp=cfg.convert_to_webp,
                            max_width=cfg.webp_max_width,
                            webp_quality=cfg.webp_quality,
                        )
                        _, pub_url = storage.upload_optimized_image(anon_group, i_idx, opt)
                        final_images.append(pub_url)
                    except Exception as exc:
                        log.warn("cli.image_failed", error=exc)
            else:
                final_images = scraped.image_urls

            results.append(
                {
                    "title": scraped.raw_title,
                    "album_url": scraped.album_url,
                    "price_cny": str(scraped.price_cny) if scraped.price_cny is not None else None,
                    "raw_links": scraped.purchase_links,
                    "description": scraped.raw_description,
                    "cover_image": final_images[0] if final_images else None,
                    "images": final_images,
                }
            )
            if idx % 5 == 0:
                with open(output_path, "w", encoding="utf-8") as fh:
                    json.dump(results, fh, ensure_ascii=False, indent=2)

        with open(output_path, "w", encoding="utf-8") as fh:
            json.dump(results, fh, ensure_ascii=False, indent=2)
        log.info("cli.completed", saved=len(results), output=output_path)
    finally:
        session.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Export Yupoo + R2 JSON locally")
    parser.add_argument("--export-json", required=True, help="Authorized Yupoo store URL")
    parser.add_argument("--output", default="yupoo_products_r2.json", help="Output JSON filename")
    args = parser.parse_args()
    export_local_json_cli(args.export_json, args.output)
