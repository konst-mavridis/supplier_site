from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from typing import Any

_SENSITIVE_KEY_RE = re.compile(r"secret|key|token|password|webhook|authorization", re.IGNORECASE)


def _sanitize_context(ctx: dict[str, Any]) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    for k, v in ctx.items():
        if _SENSITIVE_KEY_RE.search(str(k)):
            clean[k] = "[REDACTED]"
        elif isinstance(v, BaseException):
            clean[k] = {"type": type(v).__name__, "message": str(v)}
        else:
            clean[k] = v
    return clean


class StructuredLogger:
    def __init__(self, base_context: dict[str, Any] | None = None) -> None:
        self._base = _sanitize_context(base_context or {})

    def child(self, **extra: Any) -> StructuredLogger:
        merged = {**self._base, **_sanitize_context(extra)}
        return StructuredLogger(merged)

    def _emit(self, level: str, event: str, **fields: Any) -> None:
        payload = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": level,
            "event": event,
            **self._base,
            **_sanitize_context(fields),
        }
        stream = sys.stderr if level in ("error", "warn") else sys.stdout
        print(json.dumps(payload, ensure_ascii=False, default=str), file=stream, flush=True)

    def info(self, event: str, **fields: Any) -> None:
        self._emit("info", event, **fields)

    def warn(self, event: str, **fields: Any) -> None:
        self._emit("warn", event, **fields)

    def error(self, event: str, **fields: Any) -> None:
        self._emit("error", event, **fields)
