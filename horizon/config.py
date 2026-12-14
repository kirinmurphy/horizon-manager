"""
horizon.config — load horizon.config.yaml (the rules/registry source of truth).

The config is the single registry of lists. The CRUD never hardcodes rules;
everything behavioral comes from here (escalation window, section order, the
list registry, auto-include mapping).
"""
from __future__ import annotations

import os

try:
    import yaml
    _HAS_YAML = True
except Exception:  # pragma: no cover - PyYAML is the declared config dependency
    _HAS_YAML = False


class ConfigError(Exception):
    pass


DEFAULT_SECTION_BY_KIND = {
    "canonical": "todo",
    "rolling": "todo",
    "adhoc": "top",
    "registry": "top",
}


def load_config(path: str) -> dict:
    """Load and validate the horizon config. Returns the raw dict.

    Falls back to a minimal inline YAML subset if pyyaml is unavailable, so
    the core stays dependency-free where possible.
    """
    if not os.path.isfile(path):
        raise ConfigError(f"config not found: {path}")
    if _HAS_YAML:
        import yaml  # noqa: F401  (pyright: guarded by _HAS_YAML)
        with open(path, "r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh)
    else:  # pragma: no cover
        data = _minimal_yaml(path)
    if not isinstance(data, dict):
        raise ConfigError("config must be a mapping")
    if "lists" not in data:
        raise ConfigError("config missing required 'lists' registry")
    return data


def list_registry(cfg: dict) -> dict:
    """id -> {id,label,file,kind,...} for every configured list."""
    out = {}
    for entry in cfg.get("lists", []):
        lid = entry.get("id")
        if not lid:
            continue
        out[lid] = dict(entry)
        out[lid]["id"] = lid
        out[lid].setdefault("kind", "todo")
    return out


def default_section_for(kind: str) -> str:
    return DEFAULT_SECTION_BY_KIND.get(kind, "todo")


def escalation_window(cfg: dict) -> int:
    return int(cfg.get("transfer", {}).get("escalation_window_days", 2))


def cascade_completed_to_today(cfg: dict) -> bool:
    return bool(cfg.get("transfer", {}).get("cascade_completed_to_today", True))


def completed_window_days(cfg: dict) -> int:
    return int(cfg.get("transfer", {}).get("completed_window_days", 2))


def auto_include_map(cfg: dict) -> dict:
    """list_id -> target list_id for 🔴 auto-include (e.g. contacts → today)."""
    out = {}
    for lid, entry in list_registry(cfg).items():
        target = entry.get("auto_include_high_to")
        if target:
            out[lid] = target
    return out


def _minimal_yaml(path: str) -> dict:  # pragma: no cover - fallback only
    """Tiny YAML subset parser (scalars + lists of mappings). Enough for the
    horizon config shape if pyyaml is missing."""
    data = {}
    current = None
    with open(path, "r", encoding="utf-8") as fh:
        for raw in fh:
            line = raw.rstrip("\n")
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if stripped.startswith("- ") and current is not None:
                current.append(dict(_kv(stripped[2:])))
            elif ":" in stripped and not stripped.startswith(" "):
                key, _, val = stripped.partition(":")
                current = None
                data[key.strip()] = _scalar(val.strip())
            elif ":" in stripped:
                key, _, val = stripped.partition(":")
                if current:
                    current[-1][key.strip()] = _scalar(val.strip())
    return data


def _scalar(v: str):
    v = v.strip()
    if v in ("true", "True"):
        return True
    if v in ("false", "False"):
        return False
    if v.isdigit():
        return int(v)
    return v


def _kv(s: str):
    k, _, v = s.partition(":")
    return {k.strip(): _scalar(v)}
