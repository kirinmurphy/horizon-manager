"""
horizon.migrate — one-time import of existing markdown into the canonical DB.

Parses each list's current .md into items (with stable ids), plus rendering
metadata: the H1/prose header (lines before the first `## ` section) and extra
non-item sections (e.g. this-month's "## 90-day win" block). Subheaders
(`### ...`) become item.subheader so the renderer reproduces the grouping.

Idempotent per list: refuses to import a list that already has rows (use
--force to wipe and re-import).
"""
from __future__ import annotations

import os
import re

from . import crud, repo
from .model import Item
from .repo import set_meta
from .serialize_meta import extract_meta_and_items

H2_RE = re.compile(r"^##\s+(.*)$")
H3_RE = re.compile(r"^###\s+(.*)$")


def import_file(conn, path: str, list_id: str, kind: str,
                force: bool = False) -> int:
    """Import one markdown file into the DB. Returns the number of items."""
    if not os.path.isfile(path):
        return 0
    r = repo.SqliteRepo(conn)
    if r.items_in(list_id) and not force:
        raise crud.CrudError(
            f"list {list_id!r} already has items in the DB — refusing to "
            f"re-import (use --force to wipe)")

    if force:
        for it in r.items_in(list_id):
            r.delete(it.id)

    with open(path, encoding="utf-8") as fh:
        md_text = fh.read()
    header, extras, items = extract_meta_and_items(md_text, list_id, kind)
    set_meta(conn, list_id, header, extras)

    by_section: dict[str, int] = {}
    for (text, section, subheader, high, warn, icon, due, done, completed) in items:
        sec = section
        sort_order = by_section.get(sec, 0) + 1
        by_section[sec] = sort_order
        it = Item(
            id=repo.new_id(), list_id=list_id, section=sec, text=text,
            icon=icon, high=high, warn=warn,
            status="done" if done else "active",
            due=due, completed_at=completed,
            source_list=(list_id if done else None),
            subheader=subheader, sort_order=sort_order,
        )
        r.insert(it)
    return len(items)
