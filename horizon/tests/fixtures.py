"""Entirely fictional data for isolated integration tests.

Dates and labels are synthetic; no file is read from a user's data directory.
"""
from pathlib import Path
import shutil
import tempfile


def make_tmp():
    data_dir = Path(tempfile.mkdtemp(prefix="horizon-test-"))
    template = Path(__file__).resolve().parents[2] / "config.example.yaml"
    shutil.copyfile(template, data_dir / "horizon.config.yaml")
    files = {
        "today.md": """# Today

## Deadlines & events
- Example deadline @2099-12-01

## Todo
### Example group
- Example daily task

## Completed
- ✅ Example completed task @2026-08-26
""",
        "this-week.md": """# This Week

## Todo
- Example weekly task A
- Example weekly task B
- Example weekly task C
""",
        "this-month.md": """# This Month
One-offs and explicit goals for a fictional project.

## Todo
- Example monthly task A
- Example monthly task B
- Example monthly task C

## 90-day win
Finish an example project.
""",
        "example-project.md": """# Example Project

- [ ] Review example project
- [ ] Test example project
""",
        "contacts.md": """# Example Contacts

- 🔴 Example Contact A
- Example Contact B
""",
        "birthdays.md": """# Example Birthdays

- Example Birthday A
- Example Birthday B
""",
    }
    for name, text in files.items():
        (data_dir / name).write_text(text, encoding="utf-8")
    return str(data_dir)
