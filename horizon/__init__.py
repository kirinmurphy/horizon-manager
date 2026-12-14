"""
horizon — deterministic todo CRUD for the Horizon planning files.

A portable, harness-agnostic core (zero Hermes/Telegram/HTTP imports). The
canonical store is SQLite (horizon.db); the markdown files are DERIVED renders.
Surfaces speak to it through the `horizon` CLI or the REST API (the seam); no
surface ever edits the files directly.

The repo is agnostic to any end user: no hardcoded paths, no personal data.
Point it at a data dir with HORIZON_DATA_DIR or --data-dir.
"""
__version__ = "0.2.0"
