"""Keeps recent log records in memory so the dashboard can show job activity."""
import logging
import threading
import uuid
from collections import deque
from datetime import datetime
from typing import Any, Dict, List

MAX_ENTRIES = 1000


class LogBuffer(logging.Handler):
    """
    Root-logger handler holding the last MAX_ENTRIES records.

    Uvicorn's own loggers do not propagate to the root logger, so HTTP access
    lines (including the dashboard's polling) never reach this buffer.
    """

    def __init__(self, max_entries: int = MAX_ENTRIES):
        super().__init__(level=logging.INFO)
        # Changes on every start, so a client can tell its cursor is stale.
        self.session = uuid.uuid4().hex
        self._entries: deque = deque(maxlen=max_entries)
        self._entries_lock = threading.Lock()
        self._next_id = 1

    def emit(self, record: logging.LogRecord) -> None:
        try:
            message = record.getMessage()
            if record.exc_info:
                message += "\n" + logging.Formatter().formatException(record.exc_info)
            entry = {
                "time": datetime.fromtimestamp(record.created).astimezone().isoformat(),
                "level": record.levelname,
                "logger": record.name,
                "message": message,
            }
            with self._entries_lock:
                entry["id"] = self._next_id
                self._next_id += 1
                self._entries.append(entry)
        except Exception:
            self.handleError(record)

    def since(self, after: int = 0) -> List[Dict[str, Any]]:
        """Returns the buffered entries with an id greater than `after`."""
        with self._entries_lock:
            return [e for e in self._entries if e["id"] > after]


log_buffer = LogBuffer()


def install() -> None:
    """Attaches the buffer to the root logger; safe to call more than once."""
    root = logging.getLogger()
    if log_buffer not in root.handlers:
        root.addHandler(log_buffer)
