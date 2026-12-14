"""
horizon.serialize_meta — parse existing markdown into structured records.

Used ONLY by the one-time migration (md → canonical DB). Extracts, per file:
  header   — H1 + prose lines before the first `## ` section (preserved verbatim)
  extras   — non-item `## ` sections (e.g. this-month's "## 90-day win" block)
  items    — (text, section, subheader, high, warn, icon, due, done, completed)

Section keys come from the config/AGENTS schema:
  ## Deadlines & events → 'deadlines' · ## Todo → 'todo' · ## Completed → 'completed'
  Top-level bullets (no section) → 'top' (registry/adhoc lists)
"""
from __future__ import annotations

import re

H2_RE = re.compile(r"^##\s+(.*)$")
H3_RE = re.compile(r"^###\s+(.*)$")
BULLET_RE = re.compile(r"^-\s+(?:\[([ xX])\]\s+)?(.*)$", re.S)
FLAG_RE = re.compile(r"^([🔴⚠️✅]+)")
ICON_RE = re.compile(r"^([^\w@\s\-—–]+)")
DUE_RE = re.compile(r"@(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)")

SECTION_KEY_BY_HEADER = {
    "deadlines": "deadlines",
    "todo": "todo",
    "completed": "completed",
    "contact": "contacts",
}

KNOWN_SECTIONS = ("deadlines", "todo", "completed", "contacts", "top")


def _section_key(header: str) -> str:
    low = header.strip().lower()
    for needle, key in SECTION_KEY_BY_HEADER.items():
        if needle in low:
            return key
    return "section"


def extract_meta_and_items(text: str, list_id: str, kind: str):
    """Parse a markdown file's text into (header, extras, items)."""
    lines = text.splitlines()
    header: list[str] = []
    extras: dict[str, list[str]] = {}
    items: list[tuple] = []

    # Where does the body start? First `## ` section wins. Otherwise, for
    # top-level lists: an adhoc list's bullets are all items (example-project);
    # a registry's bullets may be part of the prose EXPLANATION (birthdays.md
    # documents its own rule with `- birthday in the current week → …`), so only
    # bullets that trail the prose (a real item list at the end) are items.
    first_h2 = next((i for i, l in enumerate(lines) if H2_RE.match(l)), len(lines))
    if first_h2 < len(lines):
        body_start = first_h2
    else:
        first_bullet = next((i for i, l in enumerate(lines) if BULLET_RE.match(l)),
                            len(lines))
        if kind == "adhoc":
            body_start = first_bullet
        else:
            # registry (default): body = the trailing run of bullets with
            # nothing but blanks after them (real item list). Prose-explanation
            # bullets are followed by more prose → stay in the header.
            body_start = len(lines)
            i = first_bullet
            while i < len(lines):
                line = lines[i]
                if not line.strip():
                    i += 1
                    continue
                if not BULLET_RE.match(line):
                    break  # prose after this bullet → it's explanation, not items
                # this bullet is followed by more bullets/blanks: candidate body
                j = i
                while j < len(lines) and (not lines[j].strip()
                                          or BULLET_RE.match(lines[j])):
                    j += 1
                if j == len(lines):  # only blanks/bullets to EOF → real items
                    body_start = i
                    break
                i = j
    header = lines[:body_start]

    # Phase 2: walk body sections
    cur_section = "top"
    cur_sub = None
    cur_extra_title = None
    cur_extra_lines: list[str] = []
    pending_blank = False

    def flush_extra():
        nonlocal cur_extra_lines, cur_extra_title
        if cur_extra_title is not None:
            extras[cur_extra_title] = cur_extra_lines
        cur_extra_title = None
        cur_extra_lines = []

    for line in lines[body_start:]:
        m2 = H2_RE.match(line)
        if m2:
            flush_extra()
            key = _section_key(m2.group(1))
            if key in KNOWN_SECTIONS:
                cur_section = key
                cur_sub = None
            else:
                cur_section = "section"
                cur_extra_title = m2.group(1).strip()
                cur_extra_lines = []
                cur_sub = None
            continue
        m3 = H3_RE.match(line)
        if m3:
            cur_sub = m3.group(1).strip()
            continue
        if cur_section == "section":
            # prose inside an extra section (non-bullet)
            if line.strip():
                cur_extra_lines.append(line.rstrip())
            continue
        bm = BULLET_RE.match(line)
        if not bm:
            continue
        checkbox = bm.group(1)
        body = bm.group(2)
        if not body.strip():
            continue
        done = bool(checkbox and checkbox.strip().lower() == "x")
        high = warn = False
        mf = FLAG_RE.match(body)
        if mf:
            flags = mf.group(1)
            high = "🔴" in flags
            warn = "⚠️" in flags
            done = done or "✅" in flags
            body = body[mf.end():]
        icon = None
        mi = ICON_RE.match(body)
        if mi:
            icon = mi.group(1)
            body = body[mi.end():]
        body = body.strip()
        due = None
        completed = None
        dm = DUE_RE.search(body)
        if dm:
            due = dm.group(1)
            if done:
                completed = dm.group(1)
        text = DUE_RE.sub("", body, count=1).strip()
        items.append((text, cur_section, cur_sub, high, warn, icon, due,
                      done, completed))
    flush_extra()
    return header, extras, items
