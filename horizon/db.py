"""
horizon.db — SQLite persistence layer.

Canonical store. Two tables:

  items     — one row per todo item; stable id, status (active/done), fields.
  list_meta — per-list rendering metadata (H1/prose header lines, and extra
              non-item sections like this-month's "## 90-day win" block).

WAL mode for concurrent readers + single writer. Single-user; no auth.
"""
from __future__ import annotations

import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id            TEXT PRIMARY KEY,
    list_id       TEXT NOT NULL,
    section       TEXT NOT NULL DEFAULT 'todo',
    subheader     TEXT,
    text          TEXT NOT NULL,
    icon          TEXT,
    high          INTEGER NOT NULL DEFAULT 0,
    warn          INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'active',
    due           TEXT,
    completed_at  TEXT,
    source_list   TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    sort_order    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_items_list ON items(list_id, section, sort_order);
CREATE TABLE IF NOT EXISTS list_meta (
    list_id TEXT PRIMARY KEY,
    header  TEXT,   -- JSON list[str]: H1 + prose before the first section
    extras  TEXT    -- JSON dict {section_header: [line, ...]}
);
"""

ITEM_COLS = ("id", "list_id", "section", "subheader", "text", "icon", "high",
             "warn", "status", "due", "completed_at", "source_list",
             "created_at", "updated_at", "sort_order")


def connect(path: str) -> sqlite3.Connection:
    # check_same_thread=False: the API layer (horizon.api) serializes requests
    # under one lock, so a shared connection is never touched concurrently.
    conn = sqlite3.connect(path, timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    conn.commit()


def row_to_item(row: sqlite3.Row) -> "Item":
    from .model import Item
    return Item(
        id=row["id"], list_id=row["list_id"], section=row["section"],
        subheader=row["subheader"], text=row["text"], icon=row["icon"],
        high=bool(row["high"]), warn=bool(row["warn"]), status=row["status"],
        due=row["due"], completed_at=row["completed_at"],
        source_list=row["source_list"], created_at=row["created_at"],
        updated_at=row["updated_at"], sort_order=row["sort_order"],
    )
