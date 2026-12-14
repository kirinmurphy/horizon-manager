"""
horizon.render — derive markdown files from the canonical DB.

The .md files are now DERIVED OUTPUT, not source of truth. Existing consumers
(dashboard build_hq.py, horizon_reminders.py, the cron LLM, Telegram) still read
them, so the renderer must reproduce the exact file shapes they expect:
sectioned lists (`## Deadlines & events` → `## Todo` → `## Completed`) for
canonical/rolling lists, top-level bullets for registry/adhoc lists, with
prose headers and extra sections preserved from list_meta.
"""
from __future__ import annotations

import re

from .repo import get_meta, ItemRepo

SECTION_HEADERS = {
    "deadlines": "## Deadlines & events",
    "todo": "## Todo",
    "completed": "## Completed",
}

# list kinds that render as top-level bullets (no `## ` sections)
TOP_LEVEL_KINDS = {"adhoc", "registry"}

SECTIONED_ORDER = ("deadlines", "todo", "completed")

EMPTY_PLACEHOLDER = "(none)"


def _render_item_line(it, *, checkbox: bool) -> str:
    """One item → its markdown bullet line (no trailing newline)."""
    prefix = ("🔴" if it.high else "") + ("⚠️" if it.warn else "")
    if it.icon:
        prefix += it.icon + " "
    elif prefix:
        prefix += " "  # flag then text: "- 🔴 Example Contact A"
    if it.done:
        marker = "- [x] " if checkbox else "- ✅ "
        return f"{marker}{prefix}{it.text} @{it.completed_at}" if it.completed_at \
            else f"{marker}{prefix}{it.text}"
    if checkbox:
        return f"- [ ] {prefix}{it.text}" + (f" @{it.due}" if it.due else "")
    return f"- {prefix}{it.text}" + (f" @{it.due}" if it.due else "")


def _sort_items(items):
    """Deadlines: undated watch items first, then by date; completed newest first."""
    def key(it):
        if it.done:
            return (2, -(it.sort_order), it.completed_at or "")
        if it.due:
            return (0, it.due, it.sort_order)
        return (1, "", it.sort_order)
    return sorted(items, key=key)


def _render_sectioned(items, cfg_entry, meta) -> str:
    """canonical/rolling lists: `## sections` with subheader grouping + extras."""
    lines = list(meta.get("header", []))
    track_completed = bool(cfg_entry.get("track_completed")
                           or cfg_entry.get("show_completed")
                           or cfg_entry.get("kind") == "canonical")
    # normalize header trailing blanks → exactly one separator blank
    while lines and lines[-1] == "":
        lines.pop()
    if lines:
        lines.append("")

    sections: dict[str, list] = {"deadlines": [], "todo": [], "completed": []}
    for it in items:
        sections.setdefault(it.section, []).append(it)

    for key in SECTIONED_ORDER:
        group = sections.get(key, [])
        if key == "completed" and not track_completed:
            continue
        lines.append(SECTION_HEADERS[key])
        if not group:
            lines.append(EMPTY_PLACEHOLDER)
        elif key in ("deadlines", "completed"):
            for it in _sort_items(group):
                lines.append(_render_item_line(it, checkbox=False))
        else:  # todo: subheader-grouped, insertion order
            current_sub = None
            for it in sorted(group, key=lambda i: i.sort_order):
                if it.subheader and it.subheader != current_sub:
                    lines.append(f"### {it.subheader}")
                    current_sub = it.subheader
                lines.append(_render_item_line(it, checkbox=False))
        lines.append("")

    # extra non-item sections (e.g. this-month's "## 90-day win")
    for title, body_lines in meta.get("extras", {}).items():
        lines.append(f"## {title}")
        lines.extend(body_lines)
        lines.append("")

    # drop trailing blank(s)
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines) + "\n"


def _render_top_level(items, meta, *, checkbox: bool) -> str:
    """registry/adhoc lists: top-level bullets, prose header preserved."""
    lines = list(meta.get("header", []))
    while lines and lines[-1] == "":
        lines.pop()
    if lines:
        lines.append("")
    for it in _sort_items(items):
        lines.append(_render_item_line(it, checkbox=checkbox))
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines) + "\n"


def render_list(r: ItemRepo, cfg_entry: dict, list_id: str, meta: dict | None = None) -> str:
    """Render one list's markdown from the DB. Returns the full file text."""
    if meta is None:
        meta = get_meta(r.conn, list_id) if hasattr(r, "conn") else {"header": [], "extras": {}}
    items = r.items_in(list_id)
    kind = cfg_entry.get("kind", "todo")
    if kind in TOP_LEVEL_KINDS:
        return _render_top_level(items, meta, checkbox=(kind == "adhoc"))
    return _render_sectioned(items, cfg_entry, meta)


def render_all(r: ItemRepo, cfg: dict) -> dict[str, str]:
    """Render every configured list. Returns {list_id: markdown_text}."""
    out = {}
    for entry in cfg.get("lists", []):
        lid = entry.get("id")
        if not lid:
            continue
        out[lid] = render_list(r, entry, lid)
    return out
