"""
horizon.model — the item record model.

SQLite is the canonical store. Each item is a row with a STABLE id that
survives edits and state transitions (active → done keeps the same id, stamps
completed_at, and records source_list so the completed record is traceable
back to its origin todo).

Markdown files are DERIVED renders of this model (see render.py); they are not
parsed back in.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

# section keys used across the system
SECTIONS = ("deadlines", "todo", "completed", "contacts", "top")

DEFAULT_SECTION_BY_KIND = {
    "canonical": "todo",
    "rolling": "todo",
    "adhoc": "top",
    "registry": "top",
}

DUE_RE = re.compile(r"@(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)")


@dataclass
class Item:
    id: str
    list_id: str
    section: str = "todo"      # deadlines|todo|completed|contacts|top
    text: str = ""
    icon: str | None = None
    high: bool = False         # 🔴
    warn: bool = False         # ⚠️
    status: str = "active"     # active | done
    due: str | None = None     # YYYY-MM-DD or YYYY-MM-DD HH:MM
    completed_at: str | None = None  # YYYY-MM-DD
    source_list: str | None = None   # list the item was completed from
    subheader: str | None = None     # `### ...` group it renders under
    created_at: str = ""
    updated_at: str = ""
    sort_order: int = 0

    @property
    def done(self) -> bool:
        return self.status == "done"

    def normalized_text(self) -> str:
        """Text used for no-redundancy comparison (case/whitespace stripped)."""
        s = self.text.strip().casefold()
        return re.sub(r"\s+", " ", s)

    def to_dict(self) -> dict:
        return {
            "id": self.id, "list_id": self.list_id, "section": self.section,
            "text": self.text, "icon": self.icon, "high": self.high,
            "warn": self.warn, "status": self.status, "due": self.due,
            "completed_at": self.completed_at, "source_list": self.source_list,
            "subheader": self.subheader, "created_at": self.created_at,
            "updated_at": self.updated_at, "sort_order": self.sort_order,
        }

    @classmethod
    def from_dict(cls, d: dict) -> "Item":
        return cls(
            id=d["id"], list_id=d["list_id"], section=d.get("section", "todo"),
            text=d.get("text", ""), icon=d.get("icon"),
            high=bool(d.get("high")), warn=bool(d.get("warn")),
            status=d.get("status", "active"), due=d.get("due"),
            completed_at=d.get("completed_at"), source_list=d.get("source_list"),
            subheader=d.get("subheader"), created_at=d.get("created_at", ""),
            updated_at=d.get("updated_at", ""),
            sort_order=int(d.get("sort_order", 0)),
        )

    def __post_init__(self):
        # bool fields are schema invariants — never None (breaks int() in SQLite)
        self.high = bool(self.high)
        self.warn = bool(self.warn)
