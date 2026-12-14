"""
horizon.store — orchestration: config + DB + CRUD + hooks + render + audit.

The Store is the only entry point surfaces use. It opens the canonical SQLite
DB, runs a CRUD operation, executes the hooks engine, re-renders the derived
markdown files (only the changed ones), and appends an audit line.

Concurrency: SQLite WAL handles concurrent readers + single writer; mutations
are atomic transactions. No hand-rolled lock file needed.
"""
from __future__ import annotations

import datetime
import json
import os

from . import config as config_mod
from . import crud, render, rules
from .db import connect, init_db
from .repo import SqliteRepo, get_meta, set_meta


class HorizonStore:
    def __init__(self, data_dir: str, *, today: datetime.date | None = None,
                 dry_run: bool = False):
        self.data_dir = data_dir
        self.dry_run = dry_run
        self.today = today or datetime.date.today()
        self.config_path = os.path.join(data_dir, "horizon.config.yaml")
        self.cfg = config_mod.load_config(self.config_path)
        self.registry = config_mod.list_registry(self.cfg)
        self.db_path = os.path.join(data_dir, "horizon.db")
        self.log_path = os.path.join(data_dir, "horizon.log")
        self.conn = connect(self.db_path)
        init_db(self.conn)
        self.repo = SqliteRepo(self.conn)

    # ── reads ────────────────────────────────────────────────────────────────
    def list_items(self, list_id=None, json_mode=False):
        if list_id is not None:
            if list_id not in self.registry:
                raise crud.CrudError(f"unknown list {list_id!r}")
            items = self.repo.items_in(list_id)
            return _render_json(items) if json_mode else [
                (it.id, it.text) for it in items]
        out = {}
        for lid in self.registry:
            items = self.repo.items_in(lid)
            out[lid] = _render_json(items) if json_mode else [
                (it.id, it.text) for it in items]
        return out

    def show(self, list_id, item_id):
        return crud.find_item(self.repo, list_id, item_id)

    def ids(self, list_id):
        return [(it.id, it.text) for it in self.repo.items_in(list_id)]

    def validate(self):
        findings, ok = rules.validate(self.repo, self.cfg)
        return findings, ok

    # ── mutations ────────────────────────────────────────────────────────────
    def _apply(self, fn, *args, **kwargs):
        """Run a pure CRUD op + hooks, render changed md, audit. Honors dry_run."""
        if self.dry_run:
            # operate on a throwaway copy so the live repo is untouched
            import sqlite3 as _sq
            mem = _sq.connect(":memory:")
            self.conn.backup(mem)
            mem.row_factory = self.conn.row_factory
            init_db(mem)
            from .repo import SqliteRepo as _SR
            repo2 = _SR(mem)
            result = fn(repo2, *args, **kwargs)
            reports = rules.run_hooks(repo2, self.cfg, self.today)
            mem.close()
            return reports, result
        before = render.render_all(self.repo, self.cfg)
        result = fn(self.repo, *args, **kwargs)
        reports = rules.run_hooks(self.repo, self.cfg, self.today)
        self._render_changed(before)
        self._audit(fn.__name__, args, kwargs, reports)
        return reports, result

    def _render_changed(self, before: dict[str, str]) -> None:
        after = render.render_all(self.repo, self.cfg)
        for lid, text in after.items():
            if before.get(lid) == text:
                continue
            entry = self.registry.get(lid, {})
            path = os.path.join(self.data_dir, entry.get("file", f"{lid}.md"))
            _atomic_write(path, text)

    def _audit(self, op, args, kwargs, reports) -> None:
        ts = datetime.datetime.now().isoformat(timespec="seconds")
        entry = {"ts": ts, "op": op,
                 "args": [str(a) for a in args],
                 "kwargs": {k: str(v) for k, v in kwargs.items() if k != "today"},
                 "reports": reports}
        with open(self.log_path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def add(self, list_id, text, **kw):
        if list_id not in self.registry:
            raise crud.CrudError(f"unknown list {list_id!r}")
        entry = self.registry[list_id]
        section = kw.pop("section", None) or _default_section(entry)
        return self._apply(crud.add, list_id, text, section=section, **kw)

    def edit(self, list_id, item_id, new_text, **kw):
        return self._apply(crud.edit, list_id, item_id, new_text, **kw)

    def done(self, list_id, item_id, **kw):
        return self._apply(crud.done, list_id, item_id,
                           today=self.today.isoformat(), **kw)

    def move(self, from_list, item_id, to_list, **kw):
        entry = self.registry.get(to_list, {})
        section = kw.pop("section", None) or _default_section(entry)
        return self._apply(crud.move, from_list, item_id, to_list,
                           section=section, **kw)

    def rm(self, list_id, item_id, **kw):
        return self._apply(crud.rm, list_id, item_id, **kw)

    def meta(self, list_id):
        return get_meta(self.conn, list_id)

    # ── restore ─────────────────────────────────────────────────────────────
    def restore(self, snapshot_path: str) -> int:
        """Replace the DB contents with a snapshot produced by `export`.

        The snapshot is the canonical JSON export (dict of list_id -> items,
        in the exact `Item.to_dict()` shape). This wipes current items and
        re-inserts the snapshot rows — ids, statuses, due/completed dates and
        sort orders are preserved byte-for-byte.

        Safety: the pre-restore DB is backed up next to the live one
        (``horizon.db.bak-<ts>``) before anything is deleted. Snapshot files
        must parse as JSON and match the registry's list ids, else nothing is
        touched. Returns the number of items restored.
        """
        import shutil
        import datetime as _dt
        from .model import Item

        with open(snapshot_path, encoding="utf-8") as fh:
            try:
                data = json.load(fh)
            except json.JSONDecodeError as exc:
                raise crud.CrudError(f"snapshot is not valid JSON: {exc}") from exc

        if not isinstance(data, dict):
            raise crud.CrudError("snapshot must be a JSON object (list_id -> items)")
        unknown = [lid for lid in data if lid not in self.registry]
        if unknown:
            raise crud.CrudError(
                f"snapshot contains unknown lists: {', '.join(sorted(unknown))}")

        items = []
        for lid, rows in data.items():
            if not isinstance(rows, list):
                raise crud.CrudError(
                    f"snapshot list {lid!r} must be an array of items")
            for row in rows:
                if not isinstance(row, dict) or "id" not in row:
                    raise crud.CrudError(
                        f"snapshot list {lid!r} has a malformed item (missing id)")
                items.append(Item.from_dict({**row, "list_id": lid}))

        # safety backup of the pre-restore DB
        if os.path.exists(self.db_path):
            ts = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
            bak = f"{self.db_path}.bak-{ts}"
            shutil.copy2(self.db_path, bak)

        for it in self.repo.all():
            self.repo.delete(it.id)
        for it in items:
            self.repo.insert(it)
        self._render_changed({})
        self._audit("restore", (snapshot_path,), {}, [f"{len(items)} items"])
        return len(items)


def _default_section(entry: dict) -> str:
    from .model import DEFAULT_SECTION_BY_KIND
    return entry.get("default_section") or DEFAULT_SECTION_BY_KIND.get(
        entry.get("kind", "todo"), "todo")


def _render_json(items):
    return [it.to_dict() for it in items]


def _atomic_write(path: str, text: str) -> None:
    import tempfile
    d = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".horizon-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
