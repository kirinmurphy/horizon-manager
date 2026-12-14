"""
horizon.rules — behavioral hooks + validation over the repository.

Pure functions over ItemRepo + config. run_hooks runs after every mutation and
returns report lines. validate runs the cross-list checks on demand
(`horizon validate`). Thresholds/toggles all come from config, never hardcoded.
"""
from __future__ import annotations

import datetime
import re

from .config import auto_include_map, escalation_window
from .model import Item
from .repo import ItemRepo

DATED_RE = re.compile(r"@\d{4}-\d{2}-\d{2}")
BURIED_DATE_RE = re.compile(r"(?<!@)\b\d{4}-\d{2}-\d{2}\b")


def _kind_of(r: ItemRepo, cfg: dict, list_id: str) -> str:
    for l in cfg.get("lists", []):
        if l.get("id") == list_id:
            return l.get("kind", "todo")
    return "todo"


# ─────────────────────────────────────────────────────────────────────────────
# escalation (mutating hook)
# ─────────────────────────────────────────────────────────────────────────────

def escalate(r: ItemRepo, cfg: dict, today: datetime.date,
             window_days: int) -> list[str]:
    """Dated items in rolling lists with due ≤ today+window (or overdue) move
    to today's deadlines section. Registry lists (contacts/birthdays) are
    derived, never escalated. Returns report lines."""
    reports = []
    horizon = today + datetime.timedelta(days=window_days)
    candidates = []
    for it in r.all():
        if it.done or it.due is None:
            continue
        kind = _kind_of(r, cfg, it.list_id)
        if kind == "registry":
            continue
        try:
            due = datetime.date.fromisoformat(it.due[:10])
        except ValueError:
            continue
        if due <= horizon:
            candidates.append(it)
    for it in candidates:
        it.list_id = "today"
        it.section = "deadlines"
        it.sort_order = r.max_sort_order("today", "deadlines") + 1
        r.update(it)
        reports.append(f"escalated to today (deadline {it.due[:10]}, ≤{window_days}d) "
                       f"← {it.source_list or it.list_id}")
    return reports


# ─────────────────────────────────────────────────────────────────────────────
# validation (non-mutating checks)
# ─────────────────────────────────────────────────────────────────────────────

def check_redundancy(r: ItemRepo) -> list[str]:
    """Warn when the SAME normalized item text appears in two different lists.
    Example service exception (same topic, different verb) is naturally allowed since
    the texts differ. Blocking happens at CRUD time; this reports on demand."""
    warnings = []
    by_text: dict[str, list[tuple[str, str]]] = {}  # norm -> [(list, text)]
    for it in r.all():
        if it.done:
            continue
        norm = it.normalized_text()
        by_text.setdefault(norm, []).append((it.list_id, it.text))
    for norm, entries in by_text.items():
        lists = {lid for lid, _ in entries}
        if len(lists) > 1:
            first = entries[0]
            warnings.append(
                f"redundancy: '{first[1]}' appears in {', '.join(sorted(lists))}")
    return warnings


def check_buried_dates(r: ItemRepo) -> list[str]:
    warnings = []
    for it in r.all():
        for m in BURIED_DATE_RE.finditer(it.text):
            if "@" + m.group(0) not in it.text:
                warnings.append(
                    f"date {m.group(0)} buried in prose (no @) in {it.list_id}: "
                    f"'{it.text[:60]}'")
                break
    return warnings


def check_completed_dated(r: ItemRepo) -> list[str]:
    warnings = []
    for it in r.all():
        if it.done and not it.completed_at:
            warnings.append(
                f"completed item missing @date in {it.list_id}: '{it.text[:60]}'")
    return warnings


def check_contacts_auto_include(r: ItemRepo, cfg: dict) -> list[str]:
    """Report which 🔴 contacts auto-include into today's todo (derived, not
    written — consistent with horizon_reminders.py and no-redundancy)."""
    reports = []
    for src, _dst in auto_include_map(cfg).items():
        for it in r.items_in(src):
            if it.high and not it.done:
                reports.append(f"🔴 contact auto-includes into today todo: {it.text}")
    return reports


# ─────────────────────────────────────────────────────────────────────────────
# orchestrators
# ─────────────────────────────────────────────────────────────────────────────

def run_hooks(r: ItemRepo, cfg: dict, today: datetime.date | None = None) -> list[str]:
    """Run all mutation hooks after a CRUD operation. Returns report lines."""
    today = today or datetime.date.today()
    reports = []
    window = escalation_window(cfg)
    reports.extend(escalate(r, cfg, today, window))
    reports.extend(check_redundancy(r))
    reports.extend(check_buried_dates(r))
    reports.extend(check_contacts_auto_include(r, cfg))
    return reports


def validate(r: ItemRepo, cfg: dict) -> tuple[list[str], bool]:
    findings = []
    findings.extend(check_redundancy(r))
    findings.extend(check_buried_dates(r))
    findings.extend(check_completed_dated(r))
    findings.extend(check_contacts_auto_include(r, cfg))
    ok = not any(f.startswith("redundancy") for f in findings)
    return findings, ok
