"""horizon.api — REST seam tests (Phase 4).

Drives the router through a real HorizonStore on a temp data dir seeded from
fictional test fixtures, plus one end-to-end HTTP test through
ThreadingHTTPServer (urllib client).
"""
import datetime
import json
import os
import shutil
import unittest
import urllib.request

from horizon import crud
from horizon.store import HorizonStore

from horizon.tests.fixtures import make_tmp

D0 = datetime.date(2026, 8, 27)



def make_store(tmp=None):
    tmp = tmp or make_tmp()
    store = HorizonStore(tmp, today=D0)
    from horizon import migrate
    for lid, entry in store.registry.items():
        path = os.path.join(tmp, entry.get("file", f"{lid}.md"))
        if os.path.isfile(path):
            migrate.import_file(store.conn, path, lid, entry.get("kind", "todo"))
    return store


class ApiTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = make_tmp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = make_store(self.tmp)
        from horizon.api import make_router
        self.api = make_router(self.store)

    def dispatch(self, method, path, body=None):
        return self.api.dispatch(method, path, body)

    # ── lists ──────────────────────────────────────────────────────────────
    def test_lists_shape(self):
        status, payload = self.dispatch("GET", "/api/lists")
        self.assertEqual(status, 200)
        ids = {l["id"] for l in payload["lists"]}
        self.assertTrue({"today", "this-week", "this-month",
                         "example-project", "contacts", "birthdays"} <= ids)
        today = next(l for l in payload["lists"] if l["id"] == "today")
        self.assertEqual(today["kind"], "canonical")
        self.assertIn("label", today)
        self.assertIn("counts", today)

    def test_unknown_route_404(self):
        status, payload = self.dispatch("GET", "/api/nope")
        self.assertEqual(status, 404)

    # ── get items ──────────────────────────────────────────────────────────
    def test_list_items(self):
        self.store.add("this-week", "API item one")
        status, payload = self.dispatch("GET", "/api/lists/this-week/items")
        self.assertEqual(status, 200)
        self.assertTrue(any(i["text"] == "API item one" for i in payload))

    def test_get_items_unknown_list_404(self):
        status, payload = self.dispatch("GET", "/api/lists/nope/items")
        self.assertEqual(status, 404)

    # ── add ────────────────────────────────────────────────────────────────
    def test_add_item(self):
        status, payload = self.dispatch(
            "POST", "/api/lists/this-week/items", {"text": "API add me"})
        self.assertEqual(status, 201)
        self.assertEqual(payload["item"]["text"], "API add me")
        self.assertEqual(payload["item"]["list_id"], "this-week")
        self.assertEqual(payload["item"]["section"], "todo")
        self.assertIn("reports", payload)
        # persisted
        self.assertTrue(any(i.text == "API add me"
                            for i in self.store.repo.items_in("this-week")))

    def test_add_with_due_escalates_to_today(self):
        """The smoke-test contract: add with ≤2d due → report shows escalation."""
        due = (D0 + datetime.timedelta(days=1)).isoformat()
        status, payload = self.dispatch(
            "POST", "/api/lists/this-week/items",
            {"text": "Escalate me", "due": due})
        self.assertEqual(status, 201)
        self.assertTrue(any("escalated to today" in r for r in payload["reports"]),
                        f"reports missing escalation: {payload['reports']}")
        # item moved to today's deadlines
        got = next(i for i in self.store.repo.items_in("today")
                   if i.id == payload["item"]["id"])
        self.assertEqual(got.section, "deadlines")

    def test_add_missing_text_400(self):
        status, payload = self.dispatch(
            "POST", "/api/lists/this-week/items", {})
        self.assertEqual(status, 400)
        self.assertIn("error", payload)

    def test_add_unknown_list_404(self):
        status, payload = self.dispatch(
            "POST", "/api/lists/nope/items", {"text": "x"})
        self.assertEqual(status, 404)

    # ── edit (PATCH /api/items/{id}) ───────────────────────────────────────
    def test_patch_edit(self):
        _, added = self.dispatch("POST", "/api/lists/this-week/items",
                                 {"text": "before", "high": True})
        iid = added["item"]["id"]
        status, payload = self.dispatch(
            "PATCH", f"/api/items/{iid}", {"text": "after", "high": False})
        self.assertEqual(status, 200)
        self.assertEqual(payload["item"]["text"], "after")
        self.assertFalse(payload["item"]["high"])
        self.assertIn("reports", payload)

    def test_patch_partial_keeps_text(self):
        _, added = self.dispatch("POST", "/api/lists/this-week/items",
                                 {"text": "keep me"})
        iid = added["item"]["id"]
        status, payload = self.dispatch(
            "PATCH", f"/api/items/{iid}", {"high": True})
        self.assertEqual(status, 200)
        self.assertEqual(payload["item"]["text"], "keep me")
        self.assertTrue(payload["item"]["high"])

    def test_patch_unknown_item_404(self):
        status, payload = self.dispatch("PATCH", "/api/items/deadbeef",
                                        {"text": "x"})
        self.assertEqual(status, 404)

    # ── done ───────────────────────────────────────────────────────────────
    def test_done_cascades_to_today(self):
        _, added = self.dispatch("POST", "/api/lists/this-week/items",
                                 {"text": "API done me"})
        iid = added["item"]["id"]
        status, payload = self.dispatch("POST", f"/api/items/{iid}/done")
        self.assertEqual(status, 200)
        it = payload["item"]
        self.assertTrue(it["status"] == "done")
        self.assertEqual(it["list_id"], "today")
        self.assertEqual(it["section"], "completed")
        self.assertEqual(it["source_list"], "this-week")

    def test_done_unknown_item_404(self):
        status, payload = self.dispatch("POST", "/api/items/deadbeef/done")
        self.assertEqual(status, 404)

    # ── rm ─────────────────────────────────────────────────────────────────
    def test_rm(self):
        _, added = self.dispatch("POST", "/api/lists/this-week/items",
                                 {"text": "delete me"})
        iid = added["item"]["id"]
        status, payload = self.dispatch("DELETE", f"/api/items/{iid}")
        self.assertEqual(status, 200)
        self.assertIsNone(self.store.repo.get("this-week", iid))

    def test_rm_refuses_dated_without_force(self):
        _, added = self.dispatch("POST", "/api/lists/this-week/items",
                                 {"text": "dated", "due": "2099-01-01"})
        iid = added["item"]["id"]
        status, payload = self.dispatch("DELETE", f"/api/items/{iid}")
        self.assertEqual(status, 400)
        self.assertIn("dated deadline", payload["error"])
        # with force → gone
        status, payload = self.dispatch("DELETE", f"/api/items/{iid}?force=1")
        self.assertEqual(status, 200)

    def test_rm_unknown_item_404(self):
        status, payload = self.dispatch("DELETE", "/api/items/deadbeef")
        self.assertEqual(status, 404)

    # ── validate ───────────────────────────────────────────────────────────
    def test_validate_ok(self):
        status, payload = self.dispatch("POST", "/api/validate")
        self.assertEqual(status, 200)
        self.assertIn("ok", payload)
        self.assertIn("findings", payload)

    def test_validate_reports_redundancy(self):
        self.store.add("today", "dup text")
        self.store.add("this-week", "dup text")
        status, payload = self.dispatch("POST", "/api/validate")
        self.assertFalse(payload["ok"])
        self.assertTrue(any("redundancy" in f for f in payload["findings"]))


class HttpApiTestCase(unittest.TestCase):
    """End-to-end over a real ThreadingHTTPServer."""

    def setUp(self):
        self.tmp = make_tmp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = make_store(self.tmp)
        from horizon.api import serve
        import threading
        self.server = serve(self.store, host="127.0.0.1", port=0)
        self.port = self.server.server_address[1]
        self._thread = threading.Thread(target=self.server.serve_forever,
                                        daemon=True)
        self._thread.start()
        self.addCleanup(self.server.shutdown)
        self.addCleanup(self.server.server_close)

    def _req(self, method, path, body=None):
        url = f"http://127.0.0.1:{self.port}{path}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read())

    def test_http_add_and_list(self):
        status, payload = self._req(
            "POST", "/api/lists/this-week/items", {"text": "over the wire"})
        self.assertEqual(status, 201)
        iid = payload["item"]["id"]
        status, items = self._req("GET", "/api/lists/this-week/items")
        self.assertEqual(status, 200)
        self.assertTrue(any(i["id"] == iid for i in items))
        # done over the wire
        status, payload = self._req("POST", f"/api/items/{iid}/done")
        self.assertEqual(status, 200)
        self.assertEqual(payload["item"]["status"], "done")


if __name__ == "__main__":
    unittest.main()
