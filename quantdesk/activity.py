"""Persistent paper-trading activity log (plain JSON lines, human readable).

Every automatic or manual paper cycle writes a short trail: what it checked,
what the signal said, whether funding was applied, and whether it traded or
skipped. The dashboard reads the most recent entries; the file is also readable
with any text editor at runtime/paper_activity.jsonl.
"""

from __future__ import annotations

import json
import threading
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import ACTIVITY_LOG_PATH

LEVELS = {"info", "trade", "warn", "error"}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class ActivityLog:
    """Thread-safe append-only activity log with a bounded in-memory tail."""

    def __init__(self, path: Path = ACTIVITY_LOG_PATH, max_entries: int = 800):
        self.path = Path(path)
        self.max_entries = max(10, int(max_entries))
        self._lock = threading.RLock()
        self._entries: deque[dict] = deque(maxlen=self.max_entries)
        self._lines = 0
        self._load()

    def _load(self) -> None:
        try:
            raw = self.path.read_text(encoding="utf-8").splitlines()
        except OSError:
            return
        valid: list[dict] = []
        for line in raw:
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except ValueError:
                continue
            if isinstance(item, dict) and item.get("message") and item.get("at"):
                valid.append(item)
        self._lines = len(valid)
        for item in valid[-self.max_entries :]:
            self._entries.append(item)

    def add(self, level: str, event: str, message: str, **data: Any) -> dict:
        item: dict[str, Any] = {
            "at": _iso_now(),
            "at_ms": int(time.time() * 1000),
            "level": level if level in LEVELS else "info",
            "event": str(event),
            "message": str(message),
        }
        extra = {k: v for k, v in data.items() if v is not None}
        if extra:
            item["data"] = extra
        with self._lock:
            self._entries.append(item)
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with self.path.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(item, ensure_ascii=False) + "\n")
                self._lines += 1
                if self._lines > self.max_entries:
                    self._trim_file()
            except OSError:
                # A log write must never break a paper cycle or a server request.
                pass
        return item

    def _trim_file(self) -> None:
        try:
            keep = list(self._entries)[-self.max_entries :]
            tmp = self.path.with_suffix(self.path.suffix + ".tmp")
            tmp.write_text(
                "\n".join(json.dumps(x, ensure_ascii=False) for x in keep) + "\n",
                encoding="utf-8",
            )
            tmp.replace(self.path)
            self._lines = len(keep)
        except OSError:
            pass

    def recent(self, limit: int = 200) -> list[dict]:
        """Return the newest entries first."""
        limit = max(1, min(int(limit), self.max_entries))
        with self._lock:
            return list(self._entries)[-limit:][::-1]

    def count(self) -> int:
        with self._lock:
            return len(self._entries)
