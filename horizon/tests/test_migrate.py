"""Migration + render + store integration — against fictional test fixtures.

The pivot's guarantees:
  - migration preserves items, prose headers, subheaders, extra sections, flags
  - render(DB) is deterministic and idempotent (run twice → identical output)
  - store mutations write SQLite + re-render md + audit
"""
import datetime
import json
import os
from pathlib import Path
import shutil
import unittest

from horizon import db, migrate, render, rules
from horizon.repo import SqliteRepo
from horizon.store import HorizonStore

from horizon.tests.fixtures import make_tmp



def import_all(data_dir):
    store = HorizonStore(data_dir)
    total = 0
    for lid, entry in store.registry.items():
        path = os.path.join(data_dir, entry.get("file", f"{lid}.md"))
        if os.path.isfile(path):
            total += migrate.import_file(store.conn, path, lid,
                                         entry.get("kind", "todo"))
    return store, total


class TestMigration(unittest.TestCase):
    def setUp(self):
        self.tmp = make_tmp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def test_import_counts(self):
        store, total = import_all(self.tmp)
        # every fixture list imported at least something non-trivial
        self.assertGreaterEqual(total, 12)
        # completed items traced to their source list
        r = store.repo
        done = [i for i in r.items_in("today") if i.done]
        self.assertTrue(all(i.source_list is not None for i in done))
        # contacts registry keeps 🔴 flag
        contacts = r.items_in("contacts")
        self.assertTrue(any(i.high for i in contacts))

    def test_prose_header_preserved(self):
        store, _ = import_all(self.tmp)
        meta = store.meta("this-month")
        self.assertTrue(any("One-offs and explicit goals" in h for h in meta["header"]))
        self.assertTrue(any("90-day win" in k for k in meta["extras"]))

    def test_subheader_preserved(self):
        store, _ = import_all(self.tmp)
        today_todo = [i for i in store.repo.items_in("today")
                      if i.section == "todo"]
        self.assertTrue(any(i.subheader for i in today_todo))

    def test_reimport_refused_without_force(self):
        store, _ = import_all(self.tmp)
        path = os.path.join(self.tmp, "today.md")
        from horizon import crud
        with self.assertRaises(crud.CrudError):
            migrate.import_file(store.conn, path, "today", "canonical")


class TestRender(unittest.TestCase):
    def setUp(self):
        self.tmp = make_tmp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store, self.total = import_all(self.tmp)

    def test_render_is_idempotent(self):
        first = render.render_all(self.store.repo, self.store.cfg)
        second = render.render_all(self.store.repo, self.store.cfg)
        self.assertEqual(first, second)

    def test_render_matches_existing_shapes(self):
        out = render.render_all(self.store.repo, self.store.cfg)
        # today: sectioned with Deadlines → Todo → Completed
        self.assertIn("## Deadlines & events", out["today"])
        self.assertIn("## Todo", out["today"])
        self.assertIn("## Completed", out["today"])
        # contacts: top-level registry bullets, 🔴 preserved
        self.assertIn("- 🔴 Example Contact A", out["contacts"])
        # this-month: extra 90-day section preserved
        self.assertIn("## 90-day win", out["this-month"])
        # example-project: checkbox bullets
        self.assertIn("- [ ] Review example project", out["example-project"])

    def test_done_renders_into_completed_with_date(self):
        wk = self.store.repo.items_in("this-week")
        if not wk:
            self.skipTest("this-week empty")
        self.store.done("this-week", wk[0].id)
        out = render.render_all(self.store.repo, self.store.cfg)
        self.assertIn("- ✅ " + wk[0].text + " @", out["today"])
        self.assertNotIn(wk[0].text, out["this-week"])

    def test_validate_clean_after_import(self):
        findings, ok = self.store.validate()
        self.assertTrue(ok, f"findings: {findings}")


class TestStore(unittest.TestCase):
    def setUp(self):
        self.tmp = make_tmp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store, _ = import_all(self.tmp)

    def test_add_writes_db_audit_and_render(self):
        self.store.add("this-week", "Buy groceries", due="2099-01-01")
        # in DB
        self.assertTrue(any(i.text == "Buy groceries"
                            for i in self.store.repo.items_in("this-week")))
        # rendered to md
        text = (Path(self.tmp) / "this-week.md").read_text(encoding="utf-8")
        self.assertIn("- Buy groceries @2099-01-01", text)
        # audit log
        self.assertTrue(os.path.isfile(os.path.join(self.tmp, "horizon.log")))

    def test_dry_run_does_not_write(self):
        store = HorizonStore(self.tmp, dry_run=True)
        before = (Path(self.tmp) / "this-week.md").read_text(encoding="utf-8")
        store.add("this-week", "Dry run item")
        after = (Path(self.tmp) / "this-week.md").read_text(encoding="utf-8")
        self.assertEqual(before, after)
        self.assertFalse(os.path.isfile(os.path.join(self.tmp, "horizon.log")))
        self.assertFalse(any(i.text == "Dry run item"
                             for i in store.repo.items_in("this-week")))

    def test_unknown_list_rejected(self):
        from horizon import crud
        with self.assertRaises(crud.CrudError):
            self.store.add("nope", "x")

    def test_export_shape(self):
        data = {lid: self.store.list_items(lid, json_mode=True)
                for lid in self.store.registry}
        self.assertIn("today", data)
        item = data["today"][0]
        for key in ("id", "list_id", "text", "high", "status", "due"):
            self.assertIn(key, item)


if __name__ == "__main__":
    unittest.main()
