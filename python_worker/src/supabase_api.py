from __future__ import annotations

from typing import Any
from urllib.parse import quote

import requests

from .config import WorkerConfig


class SupabaseServiceClient:
    """Pooled PostgREST + RPC + Storage client for Supabase Cloud using service_role."""

    def __init__(self, cfg: WorkerConfig) -> None:
        cfg.assert_valid_database_config()
        self._base_url = cfg.supabase_url.rstrip("/")
        self._key = cfg.service_role_key
        self._timeout = cfg.request_timeout_seconds
        self._session = requests.Session()
        self._session.headers.update(
            {
                "apikey": self._key,
                "Authorization": f"Bearer {self._key}",
                "Content-Type": "application/json",
            }
        )

    def _rest(
        self,
        method: str,
        path: str,
        params: dict[str, str] | None = None,
        json_body: Any = None,
        prefer: str | None = None,
    ) -> Any:
        headers: dict[str, str] = {}
        if prefer:
            headers["Prefer"] = prefer

        resp = self._session.request(
            method=method,
            url=f"{self._base_url}/rest/v1/{path.lstrip('/')}",
            params=params,
            json=json_body,
            headers=headers,
            timeout=self._timeout,
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Supabase REST {method} /{path} HTTP {resp.status_code}: {resp.text[:300]}")
        if not resp.text or resp.status_code == 204:
            return None
        return resp.json()

    def rpc(self, fn_name: str, payload: dict[str, Any] | None = None) -> Any:
        return self._rest("POST", f"rpc/{fn_name}", json_body=payload or {})

    # ---------------- Queue RPC Wrappers ----------------

    def claim_sync_run(self, worker_id: str) -> dict[str, Any] | None:
        rows = self.rpc("claim_sync_run", {"p_worker_id": worker_id})
        if isinstance(rows, list) and len(rows) > 0:
            return rows[0]
        return None

    def heartbeat_sync_run(self, run_id: str, worker_id: str) -> bool:
        res = self.rpc("heartbeat_sync_run", {"p_run_id": run_id, "p_worker_id": worker_id})
        return res is True

    def finish_sync_run(
        self,
        run_id: str,
        worker_id: str,
        status: str,
        total_found: int,
        total_imported: int,
        total_updated: int,
        total_skipped: int,
        total_errors: int,
        error_summary: str | None = None,
        retryable: bool = False,
        retry_delay_seconds: int = 45,
    ) -> bool:
        res = self.rpc(
            "finish_sync_run",
            {
                "p_run_id": run_id,
                "p_worker_id": worker_id,
                "p_status": status,
                "p_total_found": total_found,
                "p_total_imported": total_imported,
                "p_total_updated": total_updated,
                "p_total_skipped": total_skipped,
                "p_total_errors": total_errors,
                "p_error_summary": error_summary,
                "p_retryable": retryable,
                "p_retry_delay_seconds": retry_delay_seconds,
            },
        )
        return res is True

    def recover_stale_sync_runs(self) -> int:
        res = self.rpc("recover_stale_sync_runs")
        return int(res or 0)

    # ---------------- Catalog & Sync Persistence ----------------

    def get_supplier(self, supplier_id: str) -> dict[str, Any] | None:
        rows = self._rest(
            "GET",
            "suppliers",
            params={
                "id": f"eq.{supplier_id}",
                "select": "id,name,slug,platform,base_url,status,sync_config",
                "limit": "1",
            },
        )
        return rows[0] if isinstance(rows, list) and rows else None

    def list_existing_supplier_products(self, supplier_id: str) -> dict[str, dict[str, Any]]:
        rows = self._rest(
            "GET",
            "supplier_products",
            params={
                "supplier_id": f"eq.{supplier_id}",
                "select": "id,source_url,source_hash,canonical_product_id,match_status",
            },
        )
        out: dict[str, dict[str, Any]] = {}
        for row in rows or []:
            if isinstance(row, dict) and isinstance(row.get("source_url"), str):
                out[row["source_url"]] = row
        return out

    def upsert_canonical_product(self, payload: dict[str, Any]) -> dict[str, Any]:
        rows = self._rest(
            "POST",
            "products",
            params={"on_conflict": "slug", "select": "id,slug"},
            json_body=payload,
            prefer="resolution=merge-duplicates,return=representation",
        )
        if not isinstance(rows, list) or not rows:
            raise RuntimeError("Canonical product upsert returned no row")
        return rows[0]

    def update_canonical_product(self, product_id: str, payload: dict[str, Any]) -> None:
        self._rest(
            "PATCH",
            "products",
            params={"id": f"eq.{product_id}"},
            json_body=payload,
        )

    def upsert_supplier_product(self, payload: dict[str, Any]) -> dict[str, Any]:
        rows = self._rest(
            "POST",
            "supplier_products",
            params={"on_conflict": "supplier_id,source_url", "select": "id"},
            json_body=payload,
            prefer="resolution=merge-duplicates,return=representation",
        )
        if not isinstance(rows, list) or not rows:
            raise RuntimeError("supplier_products upsert returned no row")
        return rows[0]

    def touch_supplier_product_seen(self, supplier_product_id: str, iso_now: str) -> None:
        self._rest(
            "PATCH",
            "supplier_products",
            params={"id": f"eq.{supplier_product_id}"},
            json_body={"last_seen_at": iso_now},
        )

    def upsert_supplier_offer(self, payload: dict[str, Any]) -> None:
        self._rest(
            "POST",
            "supplier_offers",
            params={"on_conflict": "supplier_product_id"},
            json_body=payload,
            prefer="resolution=merge-duplicates,return=minimal",
        )

    def count_product_images(self, product_id: str) -> int:
        rows = self._rest(
            "GET",
            "product_images",
            params={"product_id": f"eq.{product_id}", "select": "id"},
        )
        return len(rows) if isinstance(rows, list) else 0

    def upsert_product_image_row(self, payload: dict[str, Any]) -> None:
        self._rest(
            "POST",
            "product_images",
            params={"on_conflict": "storage_bucket,storage_path"},
            json_body=payload,
            prefer="resolution=merge-duplicates,return=minimal",
        )

    def upsert_product_image_rows(self, payloads: list[dict[str, Any]]) -> None:
        if not payloads:
            return
        self._rest(
            "POST",
            "product_images",
            params={"on_conflict": "storage_bucket,storage_path"},
            json_body=payloads,
            prefer="resolution=merge-duplicates,return=minimal",
        )

    def record_sync_error(
        self,
        sync_run_id: str,
        error_code: str,
        message: str,
        supplier_product_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        try:
            self._rest(
                "POST",
                "sync_errors",
                json_body={
                    "sync_run_id": sync_run_id,
                    "supplier_product_id": supplier_product_id,
                    "error_code": error_code[:64],
                    "message": message[:1000],
                    "details": details or {},
                },
                prefer="return=minimal",
            )
        except Exception:
            pass

    def upload_storage_object(self, bucket: str, object_path: str, data: bytes, content_type: str) -> None:
        safe_path = "/".join(quote(seg, safe="") for seg in object_path.strip("/").split("/"))
        url = f"{self._base_url}/storage/v1/object/{quote(bucket, safe='')}/{safe_path}"
        resp = self._session.post(
            url,
            data=data,
            headers={
                "Content-Type": content_type,
                "x-upsert": "true",
                "Cache-Control": "max-age=31536000",
            },
            timeout=max(25, self._timeout),
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Supabase Storage upload HTTP {resp.status_code}: {resp.text[:250]}")
