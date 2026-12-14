# Horizon Manager

Deterministic todo CRUD for the Horizon planning system. A portable,
harness-agnostic Python 3.11 core that is the ONLY writer of the planning data.
The task engine uses the standard library; YAML configuration uses PyYAML.

## Architecture — three layers, one contract

```
┌─ LAYER 3 · SURFACES ───────────────────────────────┐
│  Dashboard · Telegram · Hermes agent · cron · ...  │
├─ THE SEAM · the contract every surface speaks ─────┤
│  A. `horizon` CLI   B. REST API (horizon-api)      │
│  → the ONLY ways to read/write horizon data        │
├─ LAYER 1 · CORE (this repo) ───────────────────────┤
│  CRUD · rules/hooks · render · validate            │
│  ZERO Hermes, ZERO Telegram, ZERO HTTP             │
└────────────────────────────────────────────────────┘
```

**The seam rule:** *No surface writes data directly. Every mutation goes
through the CLI or REST API.*

## Storage model

- **Canonical store:** SQLite (`horizon.db`) — stable item ids that survive
  edits and state transitions, typed fields, WAL concurrency.
- **Markdown files are DERIVED renders** — regenerated after every mutation so
  existing consumers (dashboard, briefings, reminders) keep working. They are
  never parsed back in.
- **Config:** `horizon.config.yaml` in the data dir is the behavior/registry
  source of truth (see `config.example.yaml`).

## State transitions (the "done" answer)

An item is ONE row with a stable `id`. `done` flips the SAME row:
`status='done'`, `completed_at=<date>`, `list_id='today'`,
`section='completed'`, and `source_list` records where it came from. A
completed record is provably the same todo that was added — no orphan records,
fully traceable.

## Usage

```bash
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt

# Keep your personal configuration and data outside the code checkout.
export HORIZON_DATA_DIR=$HOME/.horizon
mkdir -p "$HORIZON_DATA_DIR"
# First setup only: do not overwrite an existing personal configuration.
cp -n config.example.yaml "$HORIZON_DATA_DIR/horizon.config.yaml"
python -m horizon add this-week "Example task" --high
python -m horizon list this-week --json
python -m horizon validate
```

Complete or move an item using its ID from the list output:

```bash
python -m horizon done this-week <id>
python -m horizon move this-week <id> today
```

The public repository contains the platform, a generic configuration template,
and fictional test fixtures. Your SQLite database, personal configuration,
rendered lists, logs, exports, and backups belong in a private data directory
outside this repository. Keep backup destinations private too. The ignore rules
provide an additional safeguard for common local data and backup paths.

## Development

```bash
# With the virtual environment above activated:
python -m unittest discover -s horizon/tests -t .
```

Tests create disposable data directories from entirely fictional fixtures.
They never load a user's existing planning files.
