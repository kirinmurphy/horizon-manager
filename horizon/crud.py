"""
horizon.crud — deterministic mutations over the repository.

Every operation is deterministic and store-agnostic (works on any ItemRepo).
Mutations are simple field updates on stable-id rows:

  add   → insert a new item
  edit  → update text/priority/icon/due in place (same id)
  done  → SAME row: status='done', completed_at=today, moved to today's
          completed section, source_list preserved (traceable back to origin)
  move  → update list_id/section (same id), redundancy-blocked
  rm    → delete the row (dated deadlines refuse without --force)

The stable id is the contract: it survives edits and state transitions, so a
completed record is provably the same todo that was added — no orphan records.
"""
from __future__ import annotations

import difflib
import re

from . import repo
from .model import DEFAULT_SECTION_BY_KIND, Item
from .repo import ItemRepo

DATE_RE = re.compile(r"@\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?")


class CrudError(Exception):
    """User-facing CRUD refusal (unknown id, redundancy, dated deadline...)."""


class NotFound(CrudError):
    def __init__(self, item_id, candidates):
        self.item_id = item_id
        self.candidates = candidates
        super().__init__(f"unknown id {item_id!r}")


# ─────────────────────────────────────────────────────────────────────────────
# lookup
# ─────────────────────────────────────────────────────────────────────────────

def find_item(r: ItemRepo, list_id: str, item_id: str) -> Item:
    item = r.get(list_id, item_id)
    if item is not None:
        return item
    candidates = []
    for it in r.items_in(list_id):
        for probe in (it.id, it.text):
            ratio = difflib.SequenceMatcher(None, item_id.casefold(),
                                            probe.casefold()).ratio()
            if ratio >= 0.5:
                candidates.append((it.id, it.text))
                break
    raise NotFound(item_id, candidates)


# ─────────────────────────────────────────────────────────────────────────────
# operations
# ─────────────────────────────────────────────────────────────────────────────

def add(r: ItemRepo, list_id: str, text: str, *, section: str = "todo",
        high: bool = False, warn: bool = False, icon: str | None = None,
        due: str | None = None, subheader: str | None = None,
        item_id: str | None = None) -> Item:
    if not list_id:
        raise CrudError("list id is required")
    sort_order = r.max_sort_order(list_id, section) + 1
    item = repo.make_item(list_id, text, section=section, icon=icon, high=high,
                          warn=warn, due=due, subheader=subheader,
                          sort_order=sort_order, item_id=item_id)
    r.insert(item)
    return item


def edit(r: ItemRepo, list_id: str, item_id: str, new_text: str, *,
         high: bool | None = None, icon: str | None = None,
         due: str | None = None, section: str | None = None) -> Item:
    """Edit an item. None params preserve current value; '' clears icon/due."""
    item = find_item(r, list_id, item_id)
    # extract @date inside new_text if --due not given explicitly
    new_due = due
    text_body = new_text
    m = DATE_RE.search(text_body)
    if new_due is None and m:
        new_due = m.group(0).lstrip("@")
        text_body = DATE_RE.sub("", text_body).strip()
    if new_due is None:
        new_due = item.due
    if new_due == "":
        new_due = None

    item.text = text_body
    if high is not None:
        item.high = high
    if icon is not None:
        item.icon = icon or None
    if section is not None:
        item.section = section
    item.due = new_due
    r.update(item)
    return item


def done(r: ItemRepo, list_id: str, item_id: str, *, today: str) -> Item:
    """Mark done: same row, status='done', moved to today's completed section.
    The stable id and source_list make the completion traceable to its origin
    todo — directly answering "how is the todo linked to its completed state"."""
    item = find_item(r, list_id, item_id)
    if item.done:
        raise CrudError("item is already completed")
    origin = item.list_id
    item.status = "done"
    item.completed_at = today
    item.list_id = "today"
    item.section = "completed"
    item.source_list = origin
    item.sort_order = r.max_sort_order("today", "completed") + 1
    r.update(item)
    return item


def move(r: ItemRepo, from_list: str, item_id: str, to_list: str, *,
         section: str = "todo", force: bool = False) -> Item:
    src = r.get(from_list, item_id)
    if src is None:
        raise NotFound(item_id, [])
    # redundancy guard: same normalized text already in the target list?
    for other in r.items_in(to_list):
        if other.normalized_text() == src.normalized_text():
            if not force:
                raise CrudError(
                    f"'{src.text}' already in {to_list} — refusing to duplicate "
                    f"(use --force to override)")
            break
    src.list_id = to_list
    src.section = section
    src.sort_order = r.max_sort_order(to_list, section) + 1
    r.update(src)
    return src


def rm(r: ItemRepo, list_id: str, item_id: str, *, force: bool = False) -> Item:
    item = find_item(r, list_id, item_id)
    if item.due and not force:
        raise CrudError(
            f"'{item.text}' is a dated deadline (@{item.due}) — refusing to delete "
            f"without --force")
    r.delete(item.id)
    return item
