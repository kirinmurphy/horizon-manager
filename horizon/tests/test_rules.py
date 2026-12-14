"""Rules-engine tests — escalation boundary, redundancy/Example service, buried dates,
contacts auto-include, completed-dated, validate."""
import datetime
import unittest

from horizon import crud, rules
from horizon.repo import InMemoryRepo

D0 = datetime.date(2026, 8, 27)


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
            {"id": "this-month", "kind": "rolling"},
            {"id": "example-project", "kind": "adhoc"},
            {"id": "contacts", "kind": "registry", "auto_include_high_to": "today"},
            {"id": "birthdays", "kind": "registry"},
        ],
    }
    for k, v in overrides.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            base[k].update(v)
        else:
            base[k] = v
    return base


def repo_with(items_spec, config=None):
    """items_spec: list of (list_id, text, kwargs). Builds an InMemoryRepo."""
    r = InMemoryRepo()
    for spec in items_spec:
        lid, text = spec[0], spec[1]
        kw = spec[2] if len(spec) > 2 else {}
        crud.add(r, lid, text, **kw)
    return r


class TestEscalation(unittest.TestCase):
    def test_escalates_at_2d_boundary(self):
        due = (D0 + datetime.timedelta(days=2)).isoformat()
        r = repo_with([("this-week", "dated task", {"due": due})])
        reports = rules.escalate(r, cfg(), D0, window_days=2)
        self.assertTrue(any("escalated to today" in rep for rep in reports))
        items = r.items_in("today")
        self.assertTrue(any(i.section == "deadlines" for i in items))

    def test_not_escalated_at_3d(self):
        due = (D0 + datetime.timedelta(days=3)).isoformat()
        r = repo_with([("this-week", "dated task", {"due": due})])
        reports = rules.escalate(r, cfg(), D0, window_days=2)
        self.assertEqual([rep for rep in reports if "escalated" in rep], [])
        self.assertEqual(len(r.items_in("today")), 0)
        self.assertEqual(len(r.items_in("this-week")), 1)

    def test_overdue_escalates(self):
        due = (D0 - datetime.timedelta(days=1)).isoformat()
        r = repo_with([("this-week", "dated task", {"due": due})])
        reports = rules.escalate(r, cfg(), D0, window_days=2)
        self.assertTrue(any("escalated" in rep for rep in reports))

    def test_registry_never_escalated(self):
        r = repo_with([("contacts", "Example Contact A", {"high": True})])
        reports = rules.escalate(r, cfg(), D0, window_days=2)
        self.assertEqual([rep for rep in reports if "escalated" in rep], [])


class TestRedundancy(unittest.TestCase):
    def test_identical_text_warns(self):
        r = repo_with([("today", "same thing"), ("this-week", "same thing")])
        warns = rules.check_redundancy(r)
        self.assertTrue(any("redundancy" in w for w in warns))

    def test_distinct_actions_allowed(self):
        r = repo_with([("today", "Use Example service"), ("this-week", "Cancel Example service")])
        warns = rules.check_redundancy(r)
        self.assertEqual([w for w in warns if "Example service" in w], [])

    def test_different_items_no_warning(self):
        r = repo_with([("today", "Buy milk"), ("this-week", "Fix shoes")])
        self.assertEqual(rules.check_redundancy(r), [])


class TestBuriedDates(unittest.TestCase):
    def test_buried_date_warns(self):
        r = repo_with([("today", "Submit taxes by 2026-09-15")])
        warns = rules.check_buried_dates(r)
        self.assertTrue(any("buried" in w for w in warns))

    def test_annotated_date_ok(self):
        r = repo_with([("today", "Submit taxes", {"due": "2026-09-15"})])
        self.assertEqual(rules.check_buried_dates(r), [])


class TestContactsAutoInclude(unittest.TestCase):
    def test_high_contact_reported(self):
        r = repo_with([("contacts", "Example Contact A", {"high": True}), ("contacts", "Example Contact B")])
        reports = rules.check_contacts_auto_include(r, cfg())
        self.assertTrue(any("Example Contact A" in rep and "auto-includes" in rep for rep in reports))
        self.assertFalse(any("Example Contact B" in rep for rep in reports))


class TestCompletedDated(unittest.TestCase):
    def test_done_without_date_warns(self):
        r = InMemoryRepo()
        from horizon.model import Item
        it = Item(id="x1", list_id="today", section="completed", text="old",
                  status="done")
        r.insert(it)
        warns = rules.check_completed_dated(r)
        self.assertTrue(any("missing @date" in w for w in warns))


class TestValidate(unittest.TestCase):
    def test_validate_reports_redundancy_failure(self):
        r = repo_with([("today", "dup"), ("this-week", "dup")])
        findings, ok = rules.validate(r, cfg())
        self.assertFalse(ok)
        self.assertTrue(any("redundancy" in f for f in findings))


if __name__ == "__main__":
    unittest.main()
