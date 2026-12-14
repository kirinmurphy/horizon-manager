"""
horizon — the Horizon Manager CLI (the seam).

Every surface (dashboard, Telegram, Hermes agent, cron, scripts) speaks to the
core through this CLI (or the REST API). NO surface ever edits the markdown
files directly — the CLI mutates the canonical DB and re-renders the derived
markdown.

The repo is agnostic to any end user: the data dir comes from the
HORIZON_DATA_DIR env var (or --data-dir), never hardcoded.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

from . import crud
from .store import HorizonStore

DEFAULT_DATA_DIR = os.environ.get("HORIZON_DATA_DIR") or os.path.expanduser("~/.horizon")

EXIT_OK = 0
EXIT_ERROR = 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="horizon",
        description="Deterministic todo CRUD for the Horizon planning files.")
    p.add_argument("--data-dir", default=DEFAULT_DATA_DIR,
                   help=f"horizon data dir (default: $HORIZON_DATA_DIR or {DEFAULT_DATA_DIR})")
    p.add_argument("--dry-run", action="store_true",
                   help="show what would change without writing")
    sub = p.add_subparsers(dest="command", required=True)

    a = sub.add_parser("add", help="add an item to a list")
    a.add_argument("list")
    a.add_argument("text")
    a.add_argument("--due", help="YYYY-MM-DD [HH:MM]")
    a.add_argument("--high", action="store_true")
    a.add_argument("--warn", action="store_true")
    a.add_argument("--icon", help="emoji icon prefix (e.g. 📧)")
    a.add_argument("--section", help="target section (default from list kind)")

    e = sub.add_parser("edit", help="edit an item")
    e.add_argument("list")
    e.add_argument("id")
    e.add_argument("text")
    e.add_argument("--due", nargs="?", const="", help="set/replace @date (empty to clear)")
    e.add_argument("--high", nargs="?", const="true", choices=["true", "false"],
                   help="set/clear 🔴")
    e.add_argument("--icon", nargs="?", const="", help="set/clear icon")

    d = sub.add_parser("done", help="mark an item done (same id, status flips)")
    d.add_argument("list")
    d.add_argument("id")

    m = sub.add_parser("move", help="move an item across lists")
    m.add_argument("from_list")
    m.add_argument("id")
    m.add_argument("to_list")
    m.add_argument("--force", action="store_true")

    r = sub.add_parser("rm", help="remove an item")
    r.add_argument("list")
    r.add_argument("id")
    r.add_argument("--force", action="store_true")

    l = sub.add_parser("list", help="list items")
    l.add_argument("list", nargs="?")
    l.add_argument("--json", action="store_true")

    s = sub.add_parser("show", help="show one item")
    s.add_argument("list")
    s.add_argument("id")

    i = sub.add_parser("ids", help="dump stable ids")
    i.add_argument("list")

    v = sub.add_parser("validate", help="cross-list consistency check")

    imp = sub.add_parser("import", help="import markdown files into the DB (migration)")
    imp.add_argument("--force", action="store_true")

    exp = sub.add_parser("export", help="export the whole DB as JSON (stdout)")
    exp.add_argument("--json", action="store_true", default=True)

    rst = sub.add_parser(
        "restore",
        help="replace DB contents from a snapshot JSON file (produced by export)")
    rst.add_argument("snapshot", help="path to the snapshot .json file")

    rem = sub.add_parser(
        "reminders",
        help="deterministic daily reminder block (birthdays + contacts)")
    rem.add_argument("--json", action="store_true",
                     help="machine-readable payload (stdout, no render)")
    rem.add_argument("--check", action="store_true",
                     help="exit 1 if today/weekly reminders exist, else 0")

    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        store = HorizonStore(args.data_dir, dry_run=args.dry_run)
        cmd = args.command
        if cmd == "add":
            reports, _ = store.add(args.list, args.text, due=args.due,
                                   high=args.high, warn=args.warn,
                                   icon=args.icon, section=args.section)
            _print_reports(f"added to {args.list}", reports)
        elif cmd == "edit":
            high = None if args.high is None else (args.high == "true")
            reports, _ = store.edit(args.list, args.id, args.text,
                                    high=high, icon=args.icon, due=args.due)
            _print_reports(f"edited in {args.list}", reports)
        elif cmd == "done":
            reports, _ = store.done(args.list, args.id)
            _print_reports(f"done in {args.list}", reports)
        elif cmd == "move":
            reports, _ = store.move(args.from_list, args.id, args.to_list,
                                    force=args.force)
            _print_reports(f"moved {args.from_list} → {args.to_list}", reports)
        elif cmd == "rm":
            reports, _ = store.rm(args.list, args.id, force=args.force)
            _print_reports(f"removed from {args.list}", reports)
        elif cmd == "list":
            data = store.list_items(args.list, json_mode=args.json)
            if args.json:
                print(json.dumps(data, ensure_ascii=False, indent=2))
            else:
                _print_human(data, args.list)
        elif cmd == "show":
            item = store.show(args.list, args.id)
            print(f"{item.id}  [{item.list_id}/{item.section}] {item.text}"
                  + (f" @{item.due}" if item.due else "")
                  + (" [done]" if item.done else ""))
        elif cmd == "ids":
            for iid, text in store.ids(args.list):
                print(f"{iid}  {text}")
        elif cmd == "validate":
            findings, ok = store.validate()
            for f in findings:
                print(f"• {f}")
            print("OK — horizon data consistent" if ok else
                  "ISSUES FOUND — see above")
            return EXIT_OK if ok else EXIT_ERROR
        elif cmd == "import":
            from . import migrate
            count = 0
            for lid, entry in store.registry.items():
                path = os.path.join(args.data_dir, entry.get("file", f"{lid}.md"))
                if not os.path.isfile(path):
                    continue
                n = migrate.import_file(store.conn, path, lid,
                                        entry.get("kind", "todo"),
                                        force=args.force)
                count += n
            store._render_changed({})  # regenerate all md from DB
            print(f"imported {count} items into {store.db_path}")
        elif cmd == "export":
            data = {lid: store.list_items(lid, json_mode=True)
                    for lid in store.registry}
            print(json.dumps(data, ensure_ascii=False, indent=2))
        elif cmd == "restore":
            n = store.restore(args.snapshot)
            print(f"restored {n} items from {args.snapshot}")
        elif cmd == "reminders":
            from . import reminders as reminders_mod
            data = reminders_mod.compute(store.repo, store.cfg, store.today)
            if args.json:
                print(json.dumps(data, ensure_ascii=False, indent=2))
            else:
                for line in reminders_mod.render(data):
                    print(line)
            if args.check:
                return EXIT_ERROR if reminders_mod.is_actionable(data) else EXIT_OK
        return EXIT_OK
    except crud.CrudError as exc:
        print(f"horizon: {exc}", file=sys.stderr)
        if isinstance(exc, crud.NotFound):
            for cid, ctext in exc.candidates[:5]:
                print(f"  did you mean {cid}  {ctext}", file=sys.stderr)
        return EXIT_ERROR
    except FileNotFoundError as exc:
        print(f"horizon: data dir not found: {exc.filename}", file=sys.stderr)
        print("  set HORIZON_DATA_DIR or pass --data-dir", file=sys.stderr)
        return EXIT_ERROR


def _print_reports(headline: str, reports: list[str]) -> None:
    if not reports:
        print(headline)
        return
    print(f"{headline} → " + " · ".join(reports))


def _print_human(data, list_id=None) -> None:
    if list_id is not None:
        for iid, text in data:
            print(f"{iid}  {text}")
        return
    for lid, items in data.items():
        print(f"## {lid}")
        for iid, text in items:
            print(f"  {iid}  {text}")


if __name__ == "__main__":
    sys.exit(main())
