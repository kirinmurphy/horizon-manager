"""
horizon.repo — repository abstraction over the item store.

ItemRepo is an interface so CRUD/rules stay store-agnostic (SQLite in prod,
in-memory in tests). SqliteRepo implements it on the canonical DB.
"""
from __future__ import annotations

import datetime
import json
import secrets

from . import db
from .model import Item


def new_id() -> str:
    """Stable random 8-hex id (collision-retried by the caller on insert)."""
    return secrets.token_hex(4)


class ItemRepo:
    """Minimal interface the CRUD/rules layers depend on."""

    def all(self) -> list[Item]:
        raise NotImplementedError

    def items_in(self, list_id: str) -> list[Item]:
        raise NotImplementedError

    def get(self, list_id: str, item_id: str) -> Item | None:
        raise NotImplementedError

    def insert(self, item: Item) -> None:
        raise NotImplementedError

    def update(self, item: Item) -> None:
        raise NotImplementedError

    def delete(self, item_id: str) -> None:
        raise NotImplementedError

    def max_sort_order(self, list_id: str, section: str) -> int:
        raise NotImplementedError


class SqliteRepo(ItemRepo):
    def __init__(self, conn):
        self.conn = conn

    def _now(self) -> str:
        return datetime.datetime.now().isoformat(timespec="seconds")

    def all(self) -> list[Item]:
        cur = self.conn.execute(
            "SELECT * FROM items ORDER BY list_id, section, sort_order")
        return [db.row_to_item(r) for r in cur.fetchall()]

    def items_in(self, list_id: str) -> list[Item]:
        cur = self.conn.execute(
            "SELECT * FROM items WHERE list_id=? ORDER BY section, sort_order",
            (list_id,))
        return [db.row_to_item(r) for r in cur.fetchall()]

    def get(self, list_id: str, item_id: str) -> Item | None:
        cur = self.conn.execute(
            "SELECT * FROM items WHERE list_id=? AND id=?", (list_id, item_id))
        row = cur.fetchone()
        return db.row_to_item(row) if row else None

    def insert(self, item: Item) -> None:
        item.created_at = item.created_at or self._now()
        item.updated_at = item.updated_at or self._now()
        self.conn.execute(
            "INSERT OR REPLACE INTO items VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (item.id, item.list_id, item.section, item.subheader, item.text,
             item.icon, int(item.high), int(item.warn), item.status, item.due,
             item.completed_at, item.source_list, item.created_at,
             item.updated_at, item.sort_order))
        self.conn.commit()

    def update(self, item: Item) -> None:
        item.updated_at = self._now()
        self.conn.execute(
            "UPDATE items SET list_id=?, section=?, subheader=?, text=?, "
            "icon=?, high=?, warn=?, status=?, due=?, completed_at=?, "
            "source_list=?, updated_at=?, sort_order=? WHERE id=?",
            (item.list_id, item.section, item.subheader, item.text, item.icon,
             int(item.high), int(item.warn), item.status, item.due,
             item.completed_at, item.source_list, item.updated_at,
             item.sort_order, item.id))
        self.conn.commit()

    def delete(self, item_id: str) -> None:
        self.conn.execute("DELETE FROM items WHERE id=?", (item_id,))
        self.conn.commit()

    def max_sort_order(self, list_id: str, section: str) -> int:
        cur = self.conn.execute(
            "SELECT COALESCE(MAX(sort_order),0) FROM items WHERE list_id=? AND section=?",
            (list_id, section))
        return int(cur.fetchone()[0] or 0)


class InMemoryRepo(ItemRepo):
    """Test double: dict-backed, no I/O, no clock deps."""

    def __init__(self, items: list[Item] | None = None):
        self._items: dict[str, Item] = {i.id: i for i in (items or [])}

    def all(self) -> list[Item]:
        return sorted(self._items.values(), key=lambda i: (i.list_id, i.section, i.sort_order))

    def items_in(self, list_id: str) -> list[Item]:
        return [i for i in self._items.values() if i.list_id == list_id]

    def get(self, list_id: str, item_id: str) -> Item | None:
        it = self._items.get(item_id)
        return it if it and it.list_id == list_id else None

    def insert(self, item: Item) -> None:
        self._items[item.id] = item

    def update(self, item: Item) -> None:
        self._items[item.id] = item

    def delete(self, item_id: str) -> None:
        self._items.pop(item_id, None)

    def max_sort_order(self, list_id: str, section: str) -> int:
        return max((i.sort_order for i in self._items.values()
                    if i.list_id == list_id and i.section == section), default=0)


def make_item(list_id: str, text: str, *, section: str = "todo",
              icon: str | None = None, high: bool = False, warn: bool = False,
              due: str | None = None, subheader: str | None = None,
              sort_order: int = 0, item_id: str | None = None) -> Item:
    return Item(id=item_id or new_id(), list_id=list_id, section=section,
                text=text, icon=icon, high=high, warn=warn, due=due,
                subheader=subheader, sort_order=sort_order)


# list_meta helpers (header lines + extra sections per list)
def get_meta(conn, list_id: str) -> dict:
    cur = conn.execute("SELECT header, extras FROM list_meta WHERE list_id=?",
                       (list_id,))
    row = cur.fetchone()
    if not row:
        return {"header": [], "extras": {}}
    return {
        "header": json.loads(row["header"] or "[]"),
        "extras": json.loads(row["extras"] or "{}"),
    }


def set_meta(conn, list_id: str, header: list[str], extras: dict) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO list_meta VALUES (?,?,?)",
        (list_id, json.dumps(header, ensure_ascii=False),
         json.dumps(extras, ensure_ascii=False)))
    conn.commit()
