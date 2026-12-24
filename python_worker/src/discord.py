from __future__ import annotations

from datetime import datetime, timezone
from urllib.parse import urlparse

import requests

from .logger import StructuredLogger


def _is_valid_discord_webhook(url: str) -> bool:
    if not url:
        return False
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        return (
            parsed.scheme == "https"
            and (host in ("discord.com", "discordapp.com") or host.endswith(".discord.com"))
            and parsed.path.startswith("/api/webhooks/")
        )
    except Exception:
        return False


class DiscordNotifier:
    def __init__(self, webhook_url: str, worker_id: str, log: StructuredLogger) -> None:
        self._webhook_url = webhook_url.strip()
        self._worker_id = worker_id
        self._log = log

    def _send(self, title: str, color: int, fields: list[dict[str, object]], description: str | None = None) -> bool:
        if not self._webhook_url:
            return False
        if not _is_valid_discord_webhook(self._webhook_url):
            self._log.warn("discord.invalid_webhook_url")
            return False

        embed: dict[str, object] = {
            "title": title,
            "color": color,
            "fields": fields,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "footer": {"text": f"Python Worker · {self._worker_id}"},
        }
        if description:
            embed["description"] = description[:500]

        try:
            resp = requests.post(
                self._webhook_url,
                json={"username": "SupplierHub Sync", "embeds": [embed]},
                timeout=5,
            )
            return 200 <= resp.status_code < 300
        except requests.RequestException as exc:
            self._log.warn("discord.delivery_failed", error=exc)
            return False

    def notify_started(self, run_id: str, supplier_name: str, attempt: int, max_attempts: int) -> None:
        self._send(
            title="Supplier Sync Started",
            color=0x3B82F6,
            fields=[
                {"name": "Supplier", "value": supplier_name[:100], "inline": True},
                {"name": "Attempt", "value": f"{attempt}/{max_attempts}", "inline": True},
                {"name": "Run ID", "value": f"`{run_id[:8]}`", "inline": True},
            ],
        )

    def notify_completed(
        self,
        run_id: str,
        supplier_name: str,
        status: str,
        found: int,
        imported: int,
        updated: int,
        skipped: int,
        errors: int,
    ) -> None:
        self._send(
            title="Supplier Sync Completed" if status == "succeeded" else "Supplier Sync Completed With Warnings",
            color=0x10B981 if status == "succeeded" else 0xF59E0B,
            fields=[
                {"name": "Supplier", "value": supplier_name[:100], "inline": True},
                {"name": "Run ID", "value": f"`{run_id[:8]}`", "inline": True},
                {
                    "name": "Summary",
                    "value": (
                        f"Found: **{found}** · Imported: **{imported}** · "
                        f"Updated: **{updated}** · Skipped: **{skipped}** · Errors: **{errors}**"
                    ),
                    "inline": False,
                },
            ],
        )

    def notify_failed(
        self,
        run_id: str,
        supplier_name: str,
        attempt: int,
        max_attempts: int,
        will_retry: bool,
        error_message: str,
    ) -> None:
        self._send(
            title="Supplier Sync Failed (Retrying)" if will_retry else "Supplier Sync Failed Permanently",
            color=0xF59E0B if will_retry else 0xEF4444,
            fields=[
                {"name": "Supplier", "value": supplier_name[:100], "inline": True},
                {"name": "Attempt", "value": f"{attempt}/{max_attempts}", "inline": True},
                {"name": "Run ID", "value": f"`{run_id[:8]}`", "inline": True},
                {"name": "Reason", "value": (error_message or "Unknown error")[:400], "inline": False},
            ],
        )
