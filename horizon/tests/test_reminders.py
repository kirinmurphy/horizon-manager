"""Reminders tests — the deterministic `horizon reminders` command.

Computes what the daily 08:30 no-agent cron delivers to the Today topic:
high-priority 🔴 contacts that auto-include into today's todo, and yearly
birthdays (`@MM-DD`) escalated into today/weekly/upcoming windows.

Seam-compliant: reads canonical SQLite through the store/CLI — never the
derived markdown. Mirrors the old standalone `horizon_reminders.py` behavior
(which read the .md files directly) so it is a drop-in replacement.
"""
import datetime
import json
import os
import shutil
import subprocess
import sys
import unittest

from horizon import reminders
from horizon.repo import InMemoryRepo
from horizon.tests.fixtures import make_tmp

D0 = datetime.date(2026, 8, 31)   # a Monday


def cfg(**overrides):
    base = {
        "transfer": {
            "escalation_window_days": 2,
            "cascade_completed_to_today": True,
            "completed_window_days": 2,
        },
        "lists": [
            {"id": "today", "kind": "canonical"},
            {"id": "this-week", "kind": "rolling"},
            {"id": "contacts", "kind": "registry",
             "auto_include_high_to": "today"},
            {"id": "birthdays", "kind": "registry", "date_kind": "mmdd",
             "escalation": {"today_window": 2, "weekly": True}},
        ],
    }
    for k, v in overrides.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            base[k].update(v)
        else:
            base[k] = v
    return base


def repo_with(items_spec):
    """items_spec: list of (list_id, text, kwargs) → InMemoryRepo via crud.add."""
    r = InMemoryRepo()
    for lid, text, kw in items_spec:
        from horizon import crud
        crud.add(r, lid, text, **kw)
    return r


class TestBirthdayState(unittest.TestCase):
    def test_today_window_2d(self):
        # Sep 1 = 1 day out → 'today'
        self.assertEqual(reminders.birthday_state(9, 1, D0)[0], "today")
        # Sep 2 = 2 days out → 'today' (boundary inclusive)
        self.assertEqual(reminders.birthday_state(9, 2, D0)[0], "today")

    def test_weekly_outside_2d(self):
        # Sep 3 = 3 days out, still this week (Mon..Sun) → 'weekly'
        self.assertEqual(reminders.birthday_state(9, 3, D0)[0], "weekly")

    def test_upcoming_30d(self):
        # Sep 20 = 20 days out → 'upcoming'
        self.assertEqual(reminders.birthday_state(9, 20, D0)[0], "upcoming")

    def test_outside_all_windows(self):
        # Nov 20 = far out → 'none'
        self.assertEqual(reminders.birthday_state(11, 20, D0)[0], "none")

    def test_year_rollover(self):
        # Jan 1 next year → far out → 'none' but computes next-year occurrence
        state, when, days = reminders.birthday_state(1, 1, D0)
        self.assertEqual(state, "none")
        self.assertEqual(days, (datetime.date(2027, 1, 1) - D0).days)


class TestCompute(unittest.TestCase):
    def test_high_contacts_only_auto_include(self):
        r = repo_with([
            ("contacts", "Example Contact A", {"high": True}),
            ("contacts", "Example Contact B", {}),
            ("contacts", "Example Contact C", {}),
            ("contacts", "Example Contact D", {}),
        ])
        data = reminders.compute(r, cfg(), D0)
        self.assertEqual(data["high_contacts"], ["Example Contact A"])
        self.assertEqual(data["low_contacts"], ["Example Contact B", "Example Contact C", "Example Contact D"])

    def test_done_contacts_excluded(self):
        from horizon.repo import make_item
        r = repo_with([("contacts", "Example Contact A", {"high": True})])
        done = make_item("contacts", "Done Person", high=True)
        done.status = "done"
        r.insert(done)
        data = reminders.compute(r, cfg(), D0)
        self.assertEqual(data["high_contacts"], ["Example Contact A"])

    def test_birthday_classification(self):
        r = repo_with([
            ("birthdays", "Example Birthday A", {"due": "09-01"}),    # today (1d)
            ("birthdays", "Example Birthday B", {"due": "09-03"}),     # weekly (3d, this wk)
            ("birthdays", "Example Birthday C", {"due": "09-20"}),     # upcoming (20d)
            ("birthdays", "Far", {"due": "12-25"}),     # none
        ])
        data = reminders.compute(r, cfg(), D0)
        self.assertEqual([b[0] for b in data["birthdays_today"]], ["Example Birthday A"])
        self.assertEqual([b[0] for b in data["birthdays_weekly"]], ["Example Birthday B"])
        self.assertEqual([b[0] for b in data["birthdays_upcoming"]], ["Example Birthday C"])

    def test_birthday_missing_due_ignored(self):
        r = repo_with([("birthdays", "No date", {})])
        data = reminders.compute(r, cfg(), D0)
        self.assertEqual(data["birthdays_today"], [])
        self.assertEqual(data["birthdays_weekly"], [])
        self.assertEqual(data["birthdays_upcoming"], [])

    def test_invalid_mmdd_ignored(self):
        r = repo_with([("birthdays", "Garbage", {"due": "99-99"})])
        data = reminders.compute(r, cfg(), D0)
        self.assertEqual(data["birthdays_today"], [])
        self.assertEqual(data["birthdays_weekly"], [])


class TestRender(unittest.TestCase):
    def test_render_ordered_lines(self):
        r = repo_with([
            ("contacts", "Example Contact A", {"high": True}),
            ("birthdays", "Example Birthday A", {"due": "09-01"}),
        ])
        data = reminders.compute(r, cfg(), D0)
        lines = reminders.render(data)
        # high contact line first, then birthdays
        self.assertIn("🔴 Reach out: Example Contact A", lines[0])
        self.assertTrue(any("🎂" in ln and "Example Birthday A" in ln for ln in lines))

    def test_render_empty_when_nothing_actionable(self):
        r = repo_with([
            ("contacts", "Example Contact B", {}),
            ("birthdays", "Far", {"due": "12-25"}),
        ])
        data = reminders.compute(r, cfg(), D0)
        self.assertEqual(reminders.render(data), [])


class TestCliReminders(unittest.TestCase):
    """End-to-end: runs `python -m horizon reminders` against a temp data dir."""

    def setUp(self):
        self.tmp = make_tmp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        from horizon import migrate
        from horizon.store import HorizonStore
        store = HorizonStore(self.tmp)
        for lid, entry in store.registry.items():
            path = os.path.join(self.tmp, entry.get("file", f"{lid}.md"))
            if os.path.isfile(path):
                migrate.import_file(store.conn, path, lid,
                                    entry.get("kind", "todo"))

    def _run(self, *args, expect=0):
        proc = subprocess.run(
            [sys.executable, "-m", "horizon", "--data-dir", self.tmp, *args],
            capture_output=True, text=True)
        if expect is not None:
            self.assertEqual(proc.returncode, expect, f"stderr: {proc.stderr}")
        return proc

    def test_json_roundtrip(self):
        proc = self._run("reminders", "--json")
        data = json.loads(proc.stdout)
        self.assertIn("high_contacts", data)
        self.assertIn("birthdays_today", data)

    def test_check_exit_1_with_high_contact(self):
        # fictional fixture has 🔴 Example Contact A in contacts → actionable
        proc = self._run("reminders", "--check", expect=1)
        self.assertIn("Example Contact A", proc.stdout)

    def test_human_default(self):
        proc = self._run("reminders")
        self.assertIn("Reach out", proc.stdout)

    def test_empty_output_when_nothing_actionable(self):
        # clear the high flag on all contacts → empty human output
        from horizon.store import HorizonStore
        store = HorizonStore(self.tmp)
        for it in store.repo.items_in("contacts"):
            it.high = False
            store.repo.update(it)
        proc = self._run("reminders")
        self.assertEqual(proc.stdout, "")
        proc = self._run("reminders", "--check", expect=0)


if __name__ == "__main__":
    unittest.main()
