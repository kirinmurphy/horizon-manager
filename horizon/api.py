"""horizon.api — the REST seam (Phase 4).

A tiny stdlib-only router + ThreadingHTTPServer over HorizonStore. This is the
second half of the seam (the CLI is the first): every surface (dashboard,
Telegram, Hermes agent, cron) may talk to the core through this REST API.

Design:
  - Router: ``make_router(store)`` → ``.dispatch(method, path, body)`` returning
    ``(status, json_payload)``. Pure logic, testable without a socket.
  - Server: ``serve(store, host, port)`` → ThreadingHTTPServer, JSON in/out.
  - Loopback/Tailscale-bound, single-user, no auth. launchd auto-start later.

Single-user concurrency: a per-router lock serializes store access, so the
shared sqlite3 Connection (opened with check_same_thread=False in db.connect)
is never touched by two threads at once. Fine for one user; swap for
per-request connections if that ever becomes a bottleneck.

Endpoints (all JSON):
  GET    /api/lists                 → registry + per-list counts
  GET    /api/lists/{lid}/items     → items in a list
  POST   /api/lists/{lid}/items     → add item            (201)
  PATCH  /api/items/{iid}           → edit item in place
  POST   /api/items/{iid}/done      → mark done (cascade to today)
  DELETE /api/items/{iid}           → remove (dated refuses without ?force=1)
  POST   /api/validate              → cross-list consistency check
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import crud
from .store import HorizonStore

DEFAULT_DATA_DIR = os.environ.get("HORIZON_DATA_DIR") or os.path.expanduser("~/.horizon")
DEFAULT_HOST = os.environ.get("HORIZON_API_HOST") or "127.0.0.1"
DEFAULT_PORT = int(os.environ.get("HORIZON_API_PORT") or "8765")


# ─────────────────────────────────────────────────────────────────────────────
# tiny route matcher
# ─────────────────────────────────────────────────────────────────────────────

def _match(pattern: str, path: str):
    """Match ``/api/lists/{lid}/items`` style patterns. Returns kwargs dict or None."""
    p_parts = pattern.split("/")
    path_parts = path.split("/")
    if len(p_parts) != len(path_parts):
        return None
    kw = {}
    for pt, pp in zip(p_parts, path_parts):
        if pt.startswith("{") and pt.endswith("}"):
            kw[pt[1:-1]] = pp
        elif pt != pp:
            return None
    return kw


# ─────────────────────────────────────────────────────────────────────────────
# router
# ─────────────────────────────────────────────────────────────────────────────

class Router:
    """Pure dispatch over a HorizonStore. ``dispatch`` returns (status, payload)."""

    def __init__(self, store: HorizonStore):
        self.store = store
        self._lock = threading.Lock()
        self.routes = [
            ("GET", "/api/lists", self._lists),
            ("GET", "/api/lists/{lid}/items", self._list_items),
            ("POST", "/api/lists/{lid}/items", self._add),
            ("PATCH", "/api/items/{iid}", self._edit),
            ("POST", "/api/items/{iid}/done", self._done),
            ("DELETE", "/api/items/{iid}", self._rm),
            ("POST", "/api/validate", self._validate),
        ]

    def dispatch(self, method: str, path: str, body=None):
        path_only, _, query = path.partition("?")
        for http_method, pattern, handler in self.routes:
            if http_method != method:
                continue
            kw = _match(pattern, path_only)
            if kw is not None:
                with self._lock:
                    return handler(**kw, query=query, body=body)
        return 404, {"error": "not found"}

    # ── handlers ────────────────────────────────────────────────────────────

    def _lists(self, query="", body=None):
        out = []
        for lid, entry in self.store.registry.items():
            items = self.store.repo.items_in(lid)
            out.append({
                "id": lid,
                "label": entry.get("label", lid),
                "kind": entry.get("kind", "todo"),
                "file": entry.get("file", f"{lid}.md"),
                "counts": {"active": sum(1 for i in items if not i.done),
                           "done": sum(1 for i in items if i.done)},
            })
        return 200, {"lists": out}

    def _list_items(self, lid, query="", body=None):
        if lid not in self.store.registry:
            return 404, {"error": f"unknown list {lid!r}"}
        return 200, [i.to_dict() for i in self.store.repo.items_in(lid)]

    def _add(self, lid, query="", body=None):
        body = body or {}
        if lid not in self.store.registry:
            return 404, {"error": f"unknown list {lid!r}"}
        text = (body.get("text") or "").strip()
        if not text:
            return 400, {"error": "text is required"}
        try:
            reports, item = self.store.add(
                lid, text,
                due=_opt_str(body, "due"),
                high=_opt_bool(body, "high") or False,
                warn=_opt_bool(body, "warn") or False,
                icon=_opt_str(body, "icon"),
                section=_opt_str(body, "section"))
        except crud.CrudError as exc:
            return 400, {"error": str(exc)}
        return 201, {"item": item.to_dict(), "reports": reports}

    def _edit(self, iid, query="", body=None):
        body = body or {}
        item = self._resolve(iid)
        if item is None:
            return 404, {"error": f"unknown item {iid!r}"}
        new_text = body.get("text")
        if new_text is None:
            new_text = item.text
        try:
            reports, edited = self.store.edit(
                item.list_id, iid, new_text,
                high=_opt_bool(body, "high"),
                icon=_opt_str(body, "icon"),
                due=_opt_str(body, "due"),
                section=_opt_str(body, "section"))
        except crud.CrudError as exc:
            return 400, {"error": str(exc)}
        return 200, {"item": edited.to_dict(), "reports": reports}

    def _done(self, iid, query="", body=None):
        item = self._resolve(iid)
        if item is None:
            return 404, {"error": f"unknown item {iid!r}"}
        try:
            reports, done = self.store.done(item.list_id, iid)
        except crud.CrudError as exc:
            return 400, {"error": str(exc)}
        return 200, {"item": done.to_dict(), "reports": reports}

    def _rm(self, iid, query="", body=None):
        item = self._resolve(iid)
        if item is None:
            return 404, {"error": f"unknown item {iid!r}"}
        force = "force" in query or (body or {}).get("force") is True
        try:
            reports, removed = self.store.rm(item.list_id, iid, force=force)
        except crud.CrudError as exc:
            return 400, {"error": str(exc)}
        return 200, {"item": removed.to_dict(), "reports": reports}

    def _validate(self, query="", body=None):
        findings, ok = self.store.validate()
        return 200, {"ok": ok, "findings": findings}

    def _resolve(self, iid):
        """Find an item by its global id (items can live in any list)."""
        for it in self.store.repo.all():
            if it.id == iid:
                return it
        return None


def make_router(store: HorizonStore) -> Router:
    return Router(store)


# ─────────────────────────────────────────────────────────────────────────────
# HTTP layer
# ─────────────────────────────────────────────────────────────────────────────

class ApiHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _handle(self, method: str) -> None:
        try:
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b""
            body = json.loads(raw.decode("utf-8")) if raw else None
        except (ValueError, json.JSONDecodeError):
            body = None
        router = self.server.router
        status, payload = router.dispatch(method, self.path, body)
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if data:
            self.wfile.write(data)

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")

    def log_message(self, format, *args):  # keep the console quiet
        pass


class ApiServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, router: Router, host: str, port: int):
        self.router = router
        super().__init__((host, port), ApiHandler)


def serve(store: HorizonStore, host: str = DEFAULT_HOST, port: int = DEFAULT_PORT):
    """Start the API server. Returns the (already-running) ThreadingHTTPServer."""
    server = ApiServer(make_router(store), host, port)
    return server


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="horizon-api",
                                description="REST seam over the Horizon core.")
    p.add_argument("--data-dir", default=DEFAULT_DATA_DIR,
                   help=f"horizon data dir (default: $HORIZON_DATA_DIR or {DEFAULT_DATA_DIR})")
    p.add_argument("--host", default=DEFAULT_HOST,
                   help=f"bind address (default {DEFAULT_HOST})")
    p.add_argument("--port", type=int, default=DEFAULT_PORT,
                   help=f"port (default {DEFAULT_PORT})")
    args = p.parse_args(argv)

    store = HorizonStore(args.data_dir)
    server = serve(store, host=args.host, port=args.port)
    addr, port = server.server_address
    print(f"horizon-api listening on http://{addr}:{port} "
          f"(data: {args.data_dir})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        store.conn.close()
    return 0


def _opt_str(body: dict, key: str):
    """Return the value if present, else None. Empty string → None (clear)."""
    if key not in body:
        return None
    v = body[key]
    if v is None:
        return None
    return str(v).strip() or None


def _opt_bool(body: dict, key: str):
    if key not in body:
        return None
    v = body[key]
    if isinstance(v, bool):
        return v
    return str(v).strip().lower() in ("1", "true", "yes", "on")


if __name__ == "__main__":
    sys.exit(main())
