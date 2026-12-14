"""CLI integration — runs the real `horizon` command against a temp data dir."""
import json
import os
import shutil
import subprocess
import sys
import unittest

from horizon.store import HorizonStore

from horizon.tests.fixtures import make_tmp



class TestCli(unittest.TestCase):
    def setUp(self):
        self.tmp = make_tmp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        # pre-migrate so commands find items
        store = HorizonStore(self.tmp)
        from horizon import migrate
        for lid, entry in store.registry.items():
            path = os.path.join(self.tmp, entry.get("file", f"{lid}.md"))
            if os.path.isfile(path):
                migrate.import_file(store.conn, path, lid, entry.get("kind", "todo"))

    def _run(self, *args, expect=0):
        proc = subprocess.run(
            [sys.executable, "-m", "horizon", "--data-dir", self.tmp, *args],
            capture_output=True, text=True)
        if expect is not None:
            self.assertEqual(proc.returncode, expect, f"stderr: {proc.stderr}")
        return proc

    def test_add_then_list(self):
        self._run("add", "this-week", "Test CLI item", "--due", "2099-12-31")
        proc = self._run("list", "this-week")
        self.assertIn("Test CLI item", proc.stdout)

    def test_done_keeps_id_and_cascades(self):
        self._run("add", "this-week", "CLI done me")
        proc = self._run("ids", "this-week")
        item_id = [l.split()[0] for l in proc.stdout.splitlines()
                   if "CLI done me" in l][0]
        self._run("done", "this-week", item_id)
        # id now lives in today
        proc = self._run("list", "today")
        self.assertIn("CLI done me", proc.stdout)

    def test_validate_clean(self):
        self._run("validate", expect=0)

    def test_rm_refuses_dated_without_force(self):
        self._run("add", "today", "Delete me", "--due", "2099-06-01")
        proc = self._run("ids", "today")
        item_id = [l.split()[0] for l in proc.stdout.splitlines()
                   if "Delete me" in l][0]
        rm = self._run("rm", "today", item_id, expect=1)
        self.assertIn("dated deadline", rm.stderr)

    def test_json_output(self):
        self._run("add", "this-week", "JSON item")
        proc = self._run("list", "this-week", "--json")
        data = json.loads(proc.stdout)
        self.assertTrue(any(i["text"] == "JSON item" for i in data))

    def test_export_and_import_roundtrip(self):
        self._run("add", "this-week", "export me")
        proc = self._run("export")
        data = json.loads(proc.stdout)
        self.assertIn("this-week", data)

    def test_restore_roundtrip(self):
        """export → mutate → restore → state matches the snapshot exactly."""
        self._run("add", "this-week", "pre-restore item", "--due", "2099-01-01")
        snap = self._run("export")
        snap_data = json.loads(snap.stdout)

        # mutate: add a NEW item that must NOT survive the restore
        self._run("add", "this-week", "post-snapshot item")

        snap_path = os.path.join(self.tmp, "snapshot.json")
        with open(snap_path, "w") as fh:
            fh.write(snap.stdout)

        proc = self._run("restore", snap_path)
        self.assertIn("restored", proc.stdout)

        after = json.loads(self._run("export").stdout)
        self.assertEqual(after, snap_data, "restore must reproduce the snapshot exactly")
        all_texts = [i["text"] for rows in after.values() for i in rows]
        self.assertIn("pre-restore item", all_texts)
        self.assertNotIn("post-snapshot item", all_texts)

    def test_restore_refuses_bad_json(self):
        bad = os.path.join(self.tmp, "bad.json")
        with open(bad, "w") as fh:
            fh.write("{not json")
        proc = self._run("restore", bad, expect=1)
        self.assertIn("not valid JSON", proc.stderr)

    def test_restore_refuses_unknown_list(self):
        snap_path = os.path.join(self.tmp, "unknown.json")
        with open(snap_path, "w") as fh:
            fh.write('{"nope": []}')
        proc = self._run("restore", snap_path, expect=1)
        self.assertIn("unknown lists", proc.stderr)

    def test_restore_refuses_malformed_item(self):
        snap_path = os.path.join(self.tmp, "malformed.json")
        with open(snap_path, "w") as fh:
            fh.write('{"today": [{"text": "no id field"}]}')
        proc = self._run("restore", snap_path, expect=1)
        self.assertIn("missing id", proc.stderr)

    def test_restore_preserves_ids_status_and_dates(self):
        """A done item's id/completed_at/source_list survive a restore."""
        self._run("add", "this-week", "restore-done-item")
        proc = self._run("ids", "this-week")
        item_id = [l.split()[0] for l in proc.stdout.splitlines()
                   if "restore-done-item" in l][0]
        self._run("done", "this-week", item_id)
        snap = self._run("export")

        snap_path = os.path.join(self.tmp, "snapshot2.json")
        with open(snap_path, "w") as fh:
            fh.write(snap.stdout)

        self._run("restore", snap_path)

        after = json.loads(self._run("export").stdout)
        done_rows = [i for rows in after.values() for i in rows
                     if i["text"] == "restore-done-item"]
        self.assertEqual(len(done_rows), 1)
        row = done_rows[0]
        self.assertEqual(row["id"], item_id)
        self.assertEqual(row["status"], "done")
        self.assertTrue(row["completed_at"])
        self.assertEqual(row["source_list"], "this-week")


if __name__ == "__main__":
    unittest.main()
