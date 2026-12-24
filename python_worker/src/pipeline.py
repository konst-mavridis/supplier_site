from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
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
        stats_lock = threading.Lock()
        fatal_error: list[BaseException] = []

        def _process_single_album(idx: int, album_url: str) -> None:
            nonlocal total_imported, total_updated, total_skipped, total_errors
            if abort_event.is_set() or fatal_error:
                return

            if idx > 0 and polite_sleep(cfg.delay_seconds, abort_event):
                return

            album_session = YupooHttpSession(
                origin=origin, timeout_seconds=cfg.request_timeout_seconds
            )
            try:
                try:
                    html = album_session.get_html(album_url)
                    scraped = parse_album_detail_html(
                        html=html,
                        album_url=album_url,
                        max_images=cfg.max_images_per_product,
                    )
                except ComplianceHaltError as exc:
                    with stats_lock:
                        fatal_error.append(exc)
                    abort_event.set()
                    return
                except SyncPipelineError as exc:
                    if exc.code == "HTTP_429":
                        with stats_lock:
                            fatal_error.append(exc)
                        abort_event.set()
                        return
                    with stats_lock:
                        total_errors += 1
                    db.record_sync_error(
                        sync_run_id=run_id,
                        error_code=exc.code,
                        message=str(exc),
                        details={"albumUrl": album_url},
                    )
                    return
                except Exception as exc:
                    with stats_lock:
                        total_errors += 1
                    db.record_sync_error(
                        sync_run_id=run_id,
                        error_code="ALBUM_SCRAPE_ERROR",
                        message=str(exc),
                        details={"albumUrl": album_url},
                    )
                    return

                try:
                    now_iso = _utc_now_iso()
                    source_hash = _compute_source_hash(
                        scraped.raw_title,
                        scraped.raw_description,
                        scraped.price_cny,
                        scraped.purchase_links,
                        scraped.image_urls,
                    )

                    with stats_lock:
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
                        with stats_lock:
                            total_skipped += 1
                        return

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
                        with stats_lock:
                            total_skipped += 1
                        return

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

                    sp_row = db.upsert_supplier_product(
                        {
                            "supplier_id": supplier_id,
                            "canonical_product_id": canonical_id,
                            "external_id": scraped.external_id,
                            "source_url": album_url,
                            "source_title": scraped.raw_title[:300],
                            "source_description": scraped.raw_description[:5000] or None,
                            "source_brand": resolved_brand,
                            "source_category": resolved_category,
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

                    # Parallel image download + WebP optimization
                    target_urls = scraped.image_urls[: cfg.max_images_per_product]
                    prepared_map: dict[int, tuple[str, Any]] = {}

                    def _download_and_opt(i_idx: int, raw_url: str) -> tuple[int, str, Any]:
                        raw_bytes = album_session.get_image_bytes(raw_url)
                        opt = optimize_image_bytes(
                            raw_bytes=raw_bytes,
                            convert_to_webp=cfg.convert_to_webp,
                            max_width=cfg.webp_max_width,
                            webp_quality=cfg.webp_quality,
                        )
                        return i_idx, raw_url, opt

                    if target_urls:
                        with ThreadPoolExecutor(max_workers=min(cfg.image_concurrency, len(target_urls))) as img_pool:
                            futs = [
                                img_pool.submit(_download_and_opt, i_idx, u)
                                for i_idx, u in enumerate(target_urls)
                            ]
                            for fut in as_completed(futs):
                                try:
                                    i_idx, raw_url, opt = fut.result()
                                    prepared_map[i_idx] = (raw_url, opt)
                                except Exception as img_exc:
                                    with stats_lock:
                                        total_errors += 1
                                    db.record_sync_error(
                                        sync_run_id=run_id,
                                        supplier_product_id=sp_id,
                                        error_code="IMAGE_PROCESS_ERROR",
                                        message=str(img_exc),
                                    )

                    prepared_images = [prepared_map[i] for i in sorted(prepared_map.keys())]

                    if len(prepared_images) > 1:
                        best_idx = pick_best_cover_image_index(
                            [(opt.data, opt.width, opt.height) for _, opt in prepared_images]
                        )
                        if best_idx > 0:
                            best_item = prepared_images.pop(best_idx)
                            prepared_images.insert(0, best_item)

                    # Parallel R2 upload + single batched Supabase product_images upsert
                    image_db_rows: list[dict[str, Any]] = []

                    def _upload_one(sort_idx: int, raw_url: str, opt: Any) -> dict[str, Any]:
                        bucket_name, stored_path = storage.upload_optimized_image(
                            product_id=canonical_id,
                            index=sort_idx,
                            optimized=opt,
                        )
                        return {
                            "product_id": canonical_id,
                            "storage_bucket": bucket_name,
                            "storage_path": stored_path,
                            "alt_text": public_title,
                            "sort_order": sort_idx,
                            "is_public": True,
                            "source_url": raw_url,
                            "license_status": "approved",
                            "content_hash": opt.content_hash,
                            "mime_type": opt.content_type,
                            "byte_size": opt.byte_size,
                            "width": opt.width,
                            "height": opt.height,
                        }

                    if prepared_images:
                        with ThreadPoolExecutor(max_workers=min(cfg.image_concurrency, len(prepared_images))) as up_pool:
                            futs = [
                                up_pool.submit(_upload_one, sort_idx, raw_url, opt)
                                for sort_idx, (raw_url, opt) in enumerate(prepared_images)
                            ]
                            for fut in as_completed(futs):
                                try:
                                    image_db_rows.append(fut.result())
                                except Exception as img_exc:
                                    with stats_lock:
                                        total_errors += 1
                                    db.record_sync_error(
                                        sync_run_id=run_id,
                                        supplier_product_id=sp_id,
                                        error_code="IMAGE_UPLOAD_ERROR",
                                        message=str(img_exc),
                                    )

                    if image_db_rows:
                        db.upsert_product_image_rows(image_db_rows)

                    with stats_lock:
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
                        images=len(image_db_rows),
                        purchaseLinks=len(scraped.purchase_links),
                    )
                except Exception as item_exc:
                    with stats_lock:
                        total_errors += 1
                    db.record_sync_error(
                        sync_run_id=run_id,
                        error_code="ITEM_UPSERT_ERROR",
                        message=str(item_exc),
                        details={"albumUrl": album_url},
                    )
            finally:
                album_session.close()

        with ThreadPoolExecutor(max_workers=cfg.album_concurrency) as album_pool:
            futures = [
                album_pool.submit(_process_single_album, idx, album_url)
                for idx, album_url in enumerate(prioritized_urls)
            ]
            for fut in as_completed(futures):
                fut.result()

        if fatal_error:
            raise fatal_error[0]

        if abort_event.is_set():
            raise SyncPipelineError("Sync job aborted", code="ABORTED", retryable=False)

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
