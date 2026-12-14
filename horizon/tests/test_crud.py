"""CRUD + repo unit tests — pure logic on InMemoryRepo, plus SQLite integration.

The pivot's core assertions:
  - items have STABLE ids that survive edit and done (no orphan records)
  - done flips the same row: status='done', completed_at, source_list preserved
  - edit preserves 🔴/icon/due unless changed
"""
import datetime
import os
import shutil
import tempfile
import unittest

from horizon import crud, db
from horizon.model import Item
from horizon.repo import InMemoryRepo, SqliteRepo, new_id

TODAY = "2026-08-27"


def mem(items=None):
    return InMemoryRepo(items)


def add_item(repo, list_id, text, **kw):
    return crud.add(repo, list_id, text, **kw)


class TestAdd(unittest.TestCase):
    def test_add_stable_id_and_section(self):
        r = mem()
        it = add_item(r, "today", "Buy milk", due="2099-01-01", high=True)
        self.assertEqual(it.section, "todo")
        self.assertTrue(it.high)
        got = r.get("today", it.id)
        assert got is not None
        self.assertEqual(got.id, it.id)

    def test_unknown_list(self):
        r = mem()
        with self.assertRaises(crud.CrudError):
            crud.add(r, "", "x")  # empty list rejected at CRUD layer

    def test_add_icon(self):
        r = mem()
        it = add_item(r, "today", "Email Example Contact E", high=True, icon="📧")
        self.assertEqual(it.icon, "📧")


class TestDone(unittest.TestCase):
    def test_done_keeps_same_id_and_traces_source(self):
        """THE core assertion: done is a state transition on the same row."""
        r = mem()
        it = add_item(r, "this-week", "Finish report")
        r_id = it.id
        done = crud.done(r, "this-week", r_id, today=TODAY)
        self.assertEqual(done.id, r_id)          # same record
        self.assertTrue(done.done)
        self.assertEqual(done.completed_at, TODAY)
        self.assertEqual(done.list_id, "today")  # cascaded to today
        self.assertEqual(done.section, "completed")
        self.assertEqual(done.source_list, "this-week")  # traceable origin
        # no orphan: original item row is the completed row, not a new one
        self.assertEqual(len(r.items_in("this-week")), 0)
        self.assertEqual(len(r.items_in("today")), 1)

    def test_done_already_done_refuses(self):
        r = mem()
        it = add_item(r, "today", "x")
        crud.done(r, "today", it.id, today=TODAY)
        with self.assertRaises(crud.CrudError):
            crud.done(r, "today", it.id, today=TODAY)

    def test_done_self_move_today(self):
        r = mem()
        it = add_item(r, "today", "move me")
        done = crud.done(r, "today", it.id, today=TODAY)
        self.assertEqual(done.list_id, "today")
        self.assertEqual(done.section, "completed")


class TestEdit(unittest.TestCase):
    def test_edit_preserves_high_icon_due_and_id(self):
        r = mem()
        it = add_item(r, "today", "Email Example Contact E", high=True, icon="📧",
                      due="2026-08-28")
        edited = crud.edit(r, "today", it.id, "Email Example Contact E and Example Contact C")
        self.assertEqual(edited.id, it.id)
        self.assertTrue(edited.high)
        self.assertEqual(edited.icon, "📧")
        self.assertEqual(edited.due, "2026-08-28")
        self.assertEqual(edited.text, "Email Example Contact E and Example Contact C")

    def test_edit_clears_high(self):
        r = mem()
        it = add_item(r, "today", "Urgent thing", high=True)
        edited = crud.edit(r, "today", it.id, "Urgent thing", high=False)
        self.assertFalse(edited.high)

    def test_edit_due_from_text(self):
        r = mem()
        it = add_item(r, "today", "plain")
        edited = crud.edit(r, "today", it.id, "Submit @2026-09-15")
        self.assertEqual(edited.due, "2026-09-15")
        self.assertNotIn("@2026-09-15", edited.text)


class TestMove(unittest.TestCase):
    def test_move_changes_list_keeps_id(self):
        r = mem()
        it = add_item(r, "this-week", "thing")
        moved = crud.move(r, "this-week", it.id, "today")
        self.assertEqual(moved.id, it.id)
        self.assertEqual(moved.list_id, "today")
        self.assertEqual(len(r.items_in("this-week")), 0)

    def test_move_redundancy_blocked_without_force(self):
        r = mem()
        add_item(r, "today", "same text")
        it = add_item(r, "this-week", "same text")
        with self.assertRaises(crud.CrudError):
            crud.move(r, "this-week", it.id, "today")
        moved = crud.move(r, "this-week", it.id, "today", force=True)
        self.assertEqual(moved.list_id, "today")


class TestRm(unittest.TestCase):
    def test_rm_removes(self):
        r = mem()
        it = add_item(r, "today", "a")
        crud.rm(r, "today", it.id)
        self.assertIsNone(r.get("today", it.id))

    def test_rm_refuses_dated_deadline_without_force(self):
        r = mem()
        it = add_item(r, "today", "Pay rent", due="2099-09-01")
        with self.assertRaises(crud.CrudError):
            crud.rm(r, "today", it.id)
        crud.rm(r, "today", it.id, force=True)
        self.assertIsNone(r.get("today", it.id))


class TestLookup(unittest.TestCase):
    def test_unknown_id_suggests(self):
        r = mem()
        it = add_item(r, "today", "Alpha thing")
        with self.assertRaises(crud.NotFound) as ctx:
            crud.find_item(r, "today", "alpha thin")  # near-match text
        self.assertIn(it.id, [c[0] for c in ctx.exception.candidates])


class TestSqliteRepo(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="horizon-sqlite-")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.conn = db.connect(os.path.join(self.tmp, "test.db"))
        db.init_db(self.conn)

    def tearDown(self):
        self.conn.close()

    def test_roundtrip(self):
        r = SqliteRepo(self.conn)
        it = add_item(r, "today", "persisted", high=True)
        got = r.get("today", it.id)
        assert got is not None
        self.assertEqual(got.text, "persisted")
        self.assertTrue(got.high)
        crud.done(r, "today", it.id, today=TODAY)
        all_items = r.all()
        self.assertEqual(len(all_items), 1)
        self.assertTrue(all_items[0].done)
        self.assertEqual(all_items[0].source_list, "today")


if __name__ == "__main__":
    unittest.main()
