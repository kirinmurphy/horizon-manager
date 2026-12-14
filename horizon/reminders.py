"""horizon.reminders — the deterministic daily reminder block (birthdays +
contacts).

Pure functions over ItemRepo + config, so they are store-agnostic and
unit-testable with InMemoryRepo (same pattern as rules.py). This is the
engine behind the `horizon reminders` CLI command — the seam-compliant
replacement for the old standalone `horizon_reminders.py`, which read the
derived markdown directly. It reads the canonical SQLite store instead.

Escalation windows come from config (never hardcoded):
  birthdays list (`date_kind: mmdd`) → `escalation.today_window` (days) and
  `escalation.weekly` (bool). Contacts auto-include via `auto_include_high_to`
  on the registry list. No LLM, no inference — deterministic given today.
"""
from __future__ import annotations

import datetime

from .config import auto_include_map
from .model import Item
from .repo import ItemRepo

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _escalation(cfg: dict, list_id: str) -> tuple[int, bool]:
    """(today_window_days, weekly_enabled) for a birthday list from config."""
    for entry in cfg.get("lists", []):
        if entry.get("id") != list_id:
            continue
        if entry.get("kind") != "registry" or entry.get("date_kind") != "mmdd":
            break
        esc = entry.get("escalation") or {}
        return int(esc.get("today_window", 2)), bool(esc.get("weekly", True))
    return 2, True


def _parse_mmdd(s: str | None) -> tuple[int, int] | None:
    """'MM-DD' → (mm, dd). None for anything else (e.g. full dates)."""
    if not s:
        return None
    parts = s.split("-")
    if len(parts) != 2:
        return None
    try:
        mm, dd = int(parts[0]), int(parts[1])
    except ValueError:
        return None
    if not (1 <= mm <= 12 and 1 <= dd <= 31):
        return None
    return mm, dd


def birthday_state(mm: int, dd: int, today: datetime.date,
                   today_window: int = 2, weekly: bool = True) -> tuple[str, str, int]:
    """Classify a birthday against today.

    Returns (state, when, days_left):
      'today'    — within today_window days (the daily deadline)
      'weekly'   — later this week but past the today window
      'upcoming' — within the next 30 days (context only)
      'none'     — outside every window
    """
    # next occurrence of this MM-DD (this year or next)
    try:
        cand = datetime.date(today.year, mm, dd)
    except ValueError:  # e.g. 02-30 — invalid
        return "none", "", 0
    if cand < today:
        cand = datetime.date(today.year + 1, mm, dd)
    days = (cand - today).days
    when = f"{MONTHS[cand.month - 1]} {cand.day}"
    if days <= today_window:
        return "today", when, days
    if weekly:
        # current week: Monday..Sunday containing today
        mon = today - datetime.timedelta(days=today.weekday())
        sun = mon + datetime.timedelta(days=6)
        if mon <= cand <= sun:
            return "weekly", when, days
    if days <= 30:
        return "upcoming", when, days
    return "none", when, days


def _contact_items(r: ItemRepo, cfg: dict) -> list[Item]:
    """Active items from registry lists whose 🔴 auto-includes into today."""
    sources = set(auto_include_map(cfg).keys())
    return [it for it in r.all()
            if it.list_id in sources and it.status == "active"]


def _birthday_items(r: ItemRepo, cfg: dict) -> list[tuple[str, str, int, int]]:
    """[(list_id, text, mm, dd)] for items in mmdd registry lists."""
    mmdd_lists = {e["id"] for e in cfg.get("lists", [])
                  if e.get("kind") == "registry" and e.get("date_kind") == "mmdd"}
    out = []
    for it in r.all():
        if it.list_id not in mmdd_lists:
            continue
        parsed = _parse_mmdd(it.due)
        if parsed:
            out.append((it.list_id, it.text, parsed[0], parsed[1]))
    return out


def compute(r: ItemRepo, cfg: dict, today: datetime.date | None = None) -> dict:
    """The full deterministic reminder payload (same shape as old script)."""
    today = today or datetime.date.today()

    contacts = _contact_items(r, cfg)
    high_contacts = [it.text for it in contacts if it.high]
    low_contacts = [it.text for it in contacts if not it.high]

    today_bdays: list[tuple[str, str, int]] = []
    weekly_bdays: list[tuple[str, str, int]] = []
    upcoming_bdays: list[tuple[str, str, int]] = []
    for list_id, text, mm, dd in _birthday_items(r, cfg):
        # each list's own escalation window from config
        win, wk = _escalation(cfg, list_id)
        state, when, days = birthday_state(mm, dd, today, win, wk)
        if state == "today":
            today_bdays.append((text, when, days))
        elif state == "weekly":
            weekly_bdays.append((text, when, days))
        elif state == "upcoming":
            upcoming_bdays.append((text, when, days))

    return {
        "date": today.isoformat(),
        "high_contacts": high_contacts,
        "low_contacts": low_contacts,
        "birthdays_today": today_bdays,
        "birthdays_weekly": weekly_bdays,
        "birthdays_upcoming": upcoming_bdays,
    }


def render(data: dict) -> list[str]:
    """Human-readable lines (empty when nothing actionable)."""
    lines = []
    if data.get("high_contacts"):
        lines.append("🔴 Reach out: " + ", ".join(data["high_contacts"]))
    for name, when, days in data.get("birthdays_today", []):
        lines.append(f"🎂 Birthday {days}d away: {name} ({when})")
    for name, when, _days in data.get("birthdays_weekly", []):
        lines.append(f"🎂 Birthday this week: {name} ({when})")
    for name, when, _days in data.get("birthdays_upcoming", []):
        lines.append(f"🎂 Upcoming: {name} ({when})")
    return lines


def is_actionable(data: dict) -> bool:
    """True if the daily cron should deliver (today/weekly reminders)."""
    return bool(data.get("high_contacts")
                or data.get("birthdays_today")
                or data.get("birthdays_weekly"))
