---
id: 1y5gy448
next_action: Run /plan-promote to recheck this plan against main and prepare it for building the script that updates the installed Horizon after a merge.
blocked_by: []
depends_on: []
related: [6259697e, p7r4m2qd]
reviewed_commit: 5621427914ee32de12352631a6dece180617cb6e
worktree:
---

# Update the installed Horizon automatically after a merge

## Summary

The owner uses an installed copy of Horizon on their Mac. Merging a change does not reach that copy, so today the owner must remember to rebuild and reinstall it by hand.

This plan adds a script that updates the installed copy safely, and lists it as a post-merge command. Closing any merged change with `/plan-close` or `/quick-change-close` then also brings the installed copy up to date.

## Goals

- After a merged change is closed, the installed Horizon runs that change without the owner doing anything.
- Real tasks and history survive every update, including one that fails.
- A failed update leaves the previous Horizon running and says what happened.
- A close that has nothing to update succeeds without touching the running copy.

## Out of scope

- Installing Horizon for the first time, or creating the login item. The README covers both.
- Any change to Tailscale, or to the Python planner in `horizon/`.
- Updating between closes, or on a schedule.

## Terms

| Term | Meaning |
| --- | --- |
| Installed copy | The program at `~/.local/bin/horizon`, serving the owner's real tasks at `http://localhost:8790` |
| Login item | The macOS `launchd` entry `local.horizon` that starts the installed copy at login and again after a crash |
| Primary checkout | The repository's main folder, on `main`, as opposed to a worktree |
| Post-merge command | A command listed in `.roborepo/post-merge.json`, which both closing commands run after proving a merge |
| Database upgrade | A schema change that a new build applies the first time it opens the database |

## Current state

**Updating is manual.** The README's "Use a new build" row says to back up in Settings, reinstall the program and restart the login item.

**The closing commands can already run repository commands.** Both run `roborepo delivery post-merge`. This repository has no `.roborepo/post-merge.json`, so nothing runs. The runner behaves as follows:

| Behavior | Consequence for the script |
| --- | --- |
| It reads the list from `origin/main` | Merging the file is what turns updates on |
| It runs on every close, without asking | The script must be safe to repeat |
| It requires a clean primary checkout with `main` checked out at `origin/main` | The script repeats the checks it needs, because it can also be run by hand |
| It stops a command after 10 minutes, with 5 seconds between the stop request and a forced stop | An update must never be partway through when the limit arrives |
| A failure is reported and does not undo the merge | A nonzero exit is how the owner learns of a problem |

A full build in a worktree on 2026-12-29 took about 25 seconds with an empty Go build cache: 1.4 for `npm ci` with packages already downloaded, 3.1 for the web app and 19.2 for the program.

**The service already provides what a safe update needs.**

| Piece | Where |
| --- | --- |
| `GET /api/health`, `GET /api/data` (task and history counts), `POST /api/backups` | `internal/httpapi/server.go` |
| A backup of kind `migration`, made at startup just before a database upgrade | `prepare` in `internal/store/store.go` |
| Refusal to open a database newer than the program | `checkIdentity` in `internal/store/schema.go` |
| `horizon restore --backup <file> --to <directory>`, which checks a backup and recovers it into an unused directory | `cmd/horizon/main.go` |
| The commit a program was built from, read with `go version -m` | Stamped by `go build` |

## Proposed design

### A normal update

Everything that can fail without risk happens first, while the installed copy keeps running.

```mermaid
flowchart TD
  A[Closing command runs the script] -->|checks| B{Anything to update?}
  B -->|No| Z[Say so and succeed]
  B -->|Yes| C[Build web app and program in a temporary folder]
  C -->|asks the running copy for| D[Backup]
  D -->|then reads| E[Task and history counts]
  E -->|then swaps| F[Keep old program, install new one, restart]
  F -->|waits for| G{Healthy, with nothing lost?}
  G -->|Yes| H[Report the new commit]
  G -->|No| I[Go back and report failure]
```

### When there is nothing to do

The script succeeds and changes nothing when any of these holds:

- There is no `~/Library/LaunchAgents/local.horizon.plist`, so Horizon is not installed as a login item.
- The installed program's `vcs.revision` is the current commit.
- No file that goes into the program differs between those two commits: `cmd/`, `internal/`, `web/`, `go.mod` and `go.sum`, leaving out Go test files, `web/e2e/` and web test files.

An installed commit that Git does not know counts as something to update.

### When it refuses

The script exits nonzero before building, and says what to do, in these cases:

- It is not in the primary checkout on `main`.
- A tracked file has edits, or an untracked file sits in a folder that goes into the program.
- Another update is running.
- The login item exists but Horizon does not answer. The script cannot take a backup, and the owner may have stopped it on purpose.

### The swap

The script reads the program path, port and data directory from the login item, falling back to the program's defaults, so it always updates what is actually installed.

1. Copy the current program to `horizon.previous` beside it.
2. Place the new program beside it too, then rename it into place. A rename avoids overwriting a running program.
3. Restart with `launchctl kickstart -k gui/$(id -u)/local.horizon`.
4. Wait up to 60 seconds for the old process to be gone and `/api/health` to answer.
5. Compare `/api/data` with the counts read just before the restart. Fewer tasks or history entries is a failure. More is accepted, because the service records elapsed time and the owner may be adding tasks.

The swap starts only within 5 minutes of the script starting. Together with bounded waits, this keeps the swap and any return inside the runner's 10 minutes. A stop request during the swap triggers going back.

### Going back

The database version (`PRAGMA user_version`, read with `sqlite3` while the service is stopped) decides which path applies.

| Database after the failure | What the script does | What is kept |
| --- | --- | --- |
| Not upgraded | Puts the previous program back and restarts it | Everything, including edits made since the backup |
| Upgraded | Also restores the data, as below | Everything up to the moment the new program started. The upgraded database is set aside |

Restoring the data:

1. Stop the login item with `launchctl bootout`, so it cannot restart during the change.
2. Use the previous program's `restore` command to recover the `migration` backup into a new temporary directory. This checks the backup before anything is replaced. That backup is made after the old program stopped, so it includes edits made after the script's own backup. The script's own backup is used only if no newer `migration` backup exists.
3. Copy the upgraded database and its helper files to `failed-update-<time>/` in the data directory, readable only by the owner.
4. Remove the helper files, then rename the recovered database over `planner.db`. The database file is never missing, because Horizon would create an empty one in its place.
5. Put the previous program back, start the login item and check health and counts again.

If going back fails too, the script stops, changes nothing more, and prints where the previous program, the backup and the set-aside database are.

### Output and `--check`

The script prints step names, commits, counts and file locations. It never prints or logs task content or a response body. `--check` reports what an update would do and changes nothing: no build, backup, install or restart.

### Decisions

| Decision | Alternative | Reason |
| --- | --- | --- |
| User decision, 2026-12-29: merging the pull request allows the first update of the real copy | A one-time command that turns updates on | It is simpler and leaves no setting to keep |
| User decision, 2026-12-29: restore the data automatically after a failed upgrade | Stop and print recovery commands | Horizon is running again without the owner's help |
| A shell script, with `node` reading JSON | A Go or Node program | It mostly runs other commands, matches `scripts/check.sh`, and Node is already needed for the build |
| Run `npm ci` before every build | Detect whether packages changed | It takes seconds and cannot be wrong |

## Implementation plan

- [ ] Add `scripts/update-installed.sh` with the checks, `--check`, the nothing-to-do cases and a lock that a stopped run cannot leave stuck.
- [ ] Add the build into a temporary folder, the backup and the counts, all before the swap.
- [ ] Add the swap, the health and count check, and going back without a database upgrade.
- [ ] Add going back with a database upgrade.
- [ ] Add the stop-request handling and the 5-minute limit on starting a swap.
- [ ] Add `scripts/update_installed_test.go` covering the cases under Validation. `go test ./...` in `scripts/check.sh` then runs it in CI.
- [ ] Add `.roborepo/post-merge.json` listing `scripts/update-installed.sh`.
- [ ] Update the README.

## Validation

Tests run the real script against real Horizon programs built from a throwaway clone. Each uses its own home folder, data directory, made-up tasks, login item name and port from 8796 to 8799. They never contact port 8790 or read the owner's data directory.

CI runs on Linux, so tests put small stand-ins for `launchctl`, `plutil` and `npm` first on `PATH`. The `launchctl` stand-in starts and stops the real program and restarts it after a crash, as the login item does.

| Case | Expected result |
| --- | --- |
| Normal update | The new commit is running, tasks and history are intact, a new backup exists |
| Run again | Succeeds, and the process was not restarted |
| Not installed, or only docs or tests changed | Succeeds and changes nothing |
| Wrong branch, a worktree, a dirty tree, or Horizon not answering | Refuses with the reason; nothing built |
| Build fails | Fails; the old process was never restarted |
| Backup fails | Fails; the old process was never restarted |
| New program will not start | The previous program is running with the same tasks |
| New program upgrades the database, then will not serve | The previous program is running with the same tasks, including one added after the script's backup; the upgraded database is set aside |
| New program comes up with fewer tasks | Goes back |
| Going back fails | Fails and names every kept file; `planner.db` still exists |
| Stop request during the swap | The previous program is running |
| `--check` with an update waiting | Reports it; no file, process or backup changed |
| Any run | Output contains none of the made-up task text |

- [ ] `scripts/check.sh` and both GitHub checks pass.
- [ ] `roborepo` accepts `.roborepo/post-merge.json`: its `validatePostMergeFile` reports no errors.
- [ ] On the Mac, one normal update and one failed upgrade pass against the real `launchctl`, using a throwaway login item name, home folder and port. The throwaway login item is removed afterward.

## Post-merge checks

- [ ] The first real update works. Before closing, run `scripts/update-installed.sh --check` in the primary checkout and note the counts it reports. Then run `/plan-close`, which runs the script. Expected: the post-merge step succeeds, `go version -m ~/.local/bin/horizon` shows the merged commit or one with no program changes since, and task and history counts are not lower. Needs the merge: the closing command reads its list from `origin/main`.
- [ ] Horizon looks right to the owner after that update. Open `http://localhost:8790`. Expected: the same tasks as before. Needs the merge: the installed copy is updated only after landing. Needs a person: only the owner can recognize their real tasks.

## Documentation impact

| Document | Change |
| --- | --- |
| `README.md`, "Start it at login" | The "Use a new build" row names `scripts/update-installed.sh`, says closing a merged change runs it, and mentions `--check` |
| `README.md`, "Back up and recover" | Says that a failed update can leave `failed-update-<time>/` in the data directory, that it holds private data, and that the owner can delete it once Horizon looks right |

## Risks

| Risk | Response |
| --- | --- |
| Going back damages real data | The backup is checked before use, the upgraded database is kept, and `planner.db` is replaced in one step |
| The computer stops during a swap | The previous program and the backup stay on disk. The next run finds Horizon not answering and names both |
| A new build works but has a defect the checks cannot see | Not covered. `horizon.previous` and the backup allow a return by hand |
| Closing takes longer | About 25 seconds for a full build, and nothing when the program did not change |

## Open questions

None.
