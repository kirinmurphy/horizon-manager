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
| It requires `main` checked out at `origin/main` in the primary checkout, with no edits to tracked files | The script repeats these checks, because it can also be run by hand |
| It stops a command after 10 minutes, with 5 seconds between the stop request and a forced stop | An update must never be partway through when the limit arrives |
| A failure is reported and does not undo the merge | A nonzero exit is how the owner learns of a problem |

A full build in a worktree on 2026-12-29 took about 25 seconds with an empty Go build cache: 1.4 for `npm ci` with packages already downloaded, 3.1 for the web app and 19.2 for the program.

**The service already provides what a safe update needs.**

| Piece | Where |
| --- | --- |
| `GET /api/health`, `GET /api/data` (task and history counts), `POST /api/backups` | `internal/httpapi/server.go` |
| Refusal to open a database newer than the program, so going back after an upgrade needs the earlier data too | `checkIdentity` in `internal/store/schema.go` |
| The commit a program was built from, read with `go version -m` | Stamped by `go build` |

## Proposed design

### A normal update

Everything slow, or likely to fail, happens first, while the installed copy keeps running. Horizon is then down only for the swap.

```mermaid
flowchart TD
  A[Closing command runs the script] -->|checks| B{Anything to update?}
  B -->|No| Z[Say so and succeed]
  B -->|Yes| C[Build in a temporary clone]
  C -->|asks the running copy for| D[Backup]
  D -->|then| E[Stop Horizon and copy its database]
  E -->|then| F[Install the new program and start it]
  F -->|waits for| G{Healthy, with nothing lost?}
  G -->|Yes| H[Delete the copy and report the new commit]
  G -->|No| I[Go back and report failure]
```

The script is `scripts/update-installed.mjs`, listed as `["node", "scripts/update-installed.mjs"]`. It reads the program path, port and data directory from the login item, falling back to the program's defaults, so it always updates what is actually installed. `HORIZON_UPDATE_LABEL` names another login item for tests; the default is `local.horizon`.

### Checks, in order

| Check | Result |
| --- | --- |
| No `~/Library/LaunchAgents/<login item>.plist` | Succeed: Horizon is not installed as a login item |
| Another update is running | Refuse |
| The state file says an update is `in progress`, but none is running: it was cut off | Refuse, name the kept files, and say how to clear it (below) |
| Not the primary checkout, not on `main`, or `main` differs from `origin/main` | Refuse. Only merged code may be installed |
| A tracked file has edits, or an untracked file sits in a folder that goes into the program | Refuse |
| Horizon does not answer | Refuse. No backup is possible, and the owner may have stopped it on purpose |
| The installed program's `vcs.revision` is the current commit | Succeed: up to date |
| Nothing that goes into the program differs between those commits | Succeed: up to date |
| The state file says this commit `failed` | Refuse, unless run with `--retry` |

A refusal exits nonzero, changes nothing and says what to do. An installed commit that Git does not know counts as something to update.

After a cut-off update, the owner checks Horizon, restores by hand if needed, then runs the script with `--clear-interrupted`. That keeps every copy. It sets the status to `failed` if going back had started, so the same commit still needs `--retry`; otherwise it removes the state file. The refusal prints these steps.

What goes into the program is `cmd/`, `internal/`, `web/`, `go.mod` and `go.sum`, leaving out Go test files, `web/e2e/` and web test files.

### Build and backup

1. Clone the repository locally into a temporary folder at the current commit. The primary checkout's `node_modules` and `web/dist` stay as they are.
2. Run `npm ci`, build the web app, then build `cmd/horizon`.
3. Require the new program to report the current commit with `vcs.modified=false`. Without that stamp, every close would reinstall it.
4. Request a backup through `POST /api/backups`, and stop if it fails.

### The swap

A small state file beside the installed program records the target commit, the backup, the copies and a status. The status is `in progress` from just before the first step below. A successful update removes the file, and going back changes the status to `failed`.

1. Save the current program as `horizon.previous`, replacing one left by an earlier update.
2. Stop the login item with `launchctl bootout`, and wait until its process is gone. This also prevents macOS from restarting it during the swap.
3. Require that no `planner.db-wal` or `planner.db-shm` file remains, then copy `planner.db` to `before-update-<time>/` in the data directory, readable only by the owner. Read the schema version and the task and history counts from that copy.
4. Rename the new program into place.
5. Start the login item with `launchctl bootstrap`, and wait for `/api/health`.
6. Compare the counts from `/api/data` with those from step 3. Fewer tasks or history entries is a failure. More is accepted, because the service records elapsed time and the owner may be adding tasks.
7. Delete `before-update-<time>/` and the state file.

If step 1, 2 or 3 fails, nothing has been replaced. The script starts Horizon again if it was stopped, deletes the partial copy and the state file, and reports failure, so the next close can try again. A failure from step 4 on leads to going back.

### Going back

1. Record in the state file that this commit failed. Stop the login item and wait until its process is gone.
2. Copy the current database and its helper files to `failed-update-<time>/`, readable only by the owner. Read the schema version and counts from that copy.
3. If the copy has a newer schema, has fewer records or cannot be read, put the earlier database back. Copy it into the data directory under a temporary name, remove the helper files, then rename it over `planner.db`. The database file is never missing, because Horizon would create an empty one in its place.
4. Put the previous program back, start the login item, and check health and counts.
5. Delete `before-update-<time>/`, set the status to `failed`, and exit nonzero.

| Database after the failure | Data the owner sees | Set aside |
| --- | --- | --- |
| Same schema, nothing lost | The current database, including any edit made since the restart | Nothing. The copy is deleted |
| Upgraded, fewer records, or unreadable | Exactly what Horizon held when it was stopped | The newer database, in `failed-update-<time>/` |

If going back fails, the script stops, changes nothing more, and leaves the status `in progress`. It names the previous program, the backup and both database copies.

### Time limits and stop requests

| Stage | Limit |
| --- | --- |
| Checks, build and backup | 4 minutes in total. The swap does not start after that |
| Stopping Horizon, each time | 45 seconds. It must exceed the time `launchd` waits before it force-stops a program, which is measured on the Mac first |
| Starting and checking Horizon, each time | 45 seconds |
| Copying files, each step | 15 seconds |

The longest run is under 9 minutes, inside the runner's 10. Before the swap, a stop request ends the script and its child commands. During the swap or while going back, the script ignores stop requests and a closed output pipe, and finishes within these limits. Its child commands run in their own process group, so Ctrl-C in a terminal does not reach them. Only a forced stop or a power loss can cut it off, and the state file covers those.

### Output and `--check`

The script prints step names, commits, counts and file locations. It never prints or logs task content or a response body. The outcome and every kept file fit in the last 10 lines, which is all the runner keeps.

`--check` reports what an update would do and changes nothing: no build, backup, install or restart.

### Decisions

| Decision | Alternative | Reason |
| --- | --- | --- |
| User decision, 2026-12-29: merging the pull request allows the first update of the real copy | A one-time command that turns updates on | It is simpler and leaves no setting to keep |
| User decision, 2026-12-29: restore the data automatically after a failed upgrade | Stop and print recovery commands | Horizon is running again without the owner's help |
| Restore the data in the same way when records are missing without an upgrade | Put back only the program | The previous program would otherwise run on the damaged database |
| Copy the database while Horizon is stopped, and return to that copy | Recover from a backup made by the running service | It holds every edit up to the stop, and gives one way back for every failure |
| Stop and start the login item | `launchctl kickstart -k` | A safe copy needs Horizon stopped |
| A Node script | A shell script like `scripts/check.sh` | It needs time limits on child commands, stop-request handling, JSON and SQLite reads, all built into Node. The build already needs Node |
| Do not retry a failed commit | Try again at every close | Each try would restart Horizon twice for the same result |

## Implementation plan

- [ ] On the Mac, with a throwaway login item, measure how long `launchd` takes to force-stop a program that ignores a stop request, and whether `bootstrap` can fail right after `bootout`. Adjust the limits or add a bounded retry.
- [ ] Add `scripts/update-installed.mjs` with the ordered checks, `--check` and a lock that works on macOS and Linux and does not stay stuck after a stopped run.
- [ ] Add the build in a temporary clone, the commit check on the new program, and the backup.
- [ ] Add the state file and the swap.
- [ ] Add going back, including the data, `--retry` and `--clear-interrupted`.
- [ ] Add the time limits and stop-request handling.
- [ ] Add `scripts/update-installed.test.mjs` with the cases under Validation, and run it as one more parallel job in `scripts/check.sh`.
- [ ] Add `.roborepo/post-merge.json`.
- [ ] Update the README.

## Validation

Tests copy the working-tree script into a throwaway clone, commit it on `main` and point the clone's `origin/main` at that commit. They then run it there against real Horizon programs. Each test uses its own home folder, data directory, made-up tasks, login item name and port from 8796 to 8799. They never contact port 8790 or read the owner's data directory.

CI runs on Linux, so tests put small stand-ins for `launchctl`, `plutil` and `npm` first on `PATH`. The `launchctl` stand-in starts and stops the real program and restarts it after a crash, as the login item does. Tests share the machine's Go caches and build each program variant once, to stay well inside CI's 15-minute job limit.

| Case | Expected result |
| --- | --- |
| Normal update | The new commit is running, tasks and history are intact, a new backup exists, and no database copy is left |
| Run again | Succeeds, and the process was not restarted |
| Not installed, or only docs or tests changed | Succeeds and changes nothing |
| Wrong branch, a worktree, unmerged commits, edits, or Horizon not answering | Refuses with the reason; nothing built |
| Build fails | Fails; the old process was never restarted |
| Backup fails | Fails; the old process was never restarted |
| Horizon will not stop, or a database helper file remains | Fails; the old program is running, and the next run can update |
| New program will not start | The previous program is running with the same tasks |
| New program upgrades the database, then will not serve | The previous program is running with the same tasks, including one added after the backup; the upgraded database is set aside |
| New program deletes tasks without an upgrade, or damages the database, whether or not it then serves | The previous program is running and the tasks are back |
| Run again after a failed update | Refuses without a restart; `--retry` tries again, and so does a newer commit |
| Going back fails | Fails and names every kept file; `planner.db` still exists; the next run refuses. After `--clear-interrupted`, the same commit still needs `--retry` |
| Forced stop during the swap | The next run refuses and names every kept file; `--clear-interrupted` allows the next update |
| Stop request during the swap | The swap finishes and Horizon is running |
| `--check` with an update waiting | Reports it; no file, process or backup changed |
| Any run | Output contains none of the made-up task text |

- [ ] `scripts/check.sh` and both GitHub checks pass.
- [ ] `roborepo` accepts `.roborepo/post-merge.json`: its `validatePostMergeFile` reports no errors.
- [ ] On the Mac, one normal update and one failed upgrade pass against the real `launchctl`, using a throwaway login item name, home folder and port. The check refuses to run with the name `local.horizon`, and removes its login item afterward.

## Post-merge checks

- [ ] The first real update works. Run `roborepo delivery update-main`, then `node scripts/update-installed.mjs --check` in the primary checkout, and note the counts it reports. Then run `/plan-close`, which runs the script. Expected: the post-merge step succeeds, `go version -m ~/.local/bin/horizon` shows the current `main` commit or one with no program changes since, and task and history counts are not lower. Needs the merge: the closing command reads its list from `origin/main`.
- [ ] Horizon looks right to the owner after that update. Open `http://localhost:8790`. Expected: the same tasks as before. Needs the merge: the installed copy is updated only after landing. Needs a person: only the owner can recognize their real tasks.

## Documentation impact

| Section of `README.md` | Change |
| --- | --- |
| "Start it at login" | The "Use a new build" row names `scripts/update-installed.mjs`, says closing a merged change runs it, and mentions `--check` |
| "Back up and recover" | Says what `failed-update-<time>/` and `before-update-<time>/` are, that the owner can delete them once Horizon looks right, and how to clear a cut-off update |
| "Privacy" | Adds both folders to the places where a permanently deleted task can remain. Horizon does not remove them |
| "Develop v1" | Adds the new tests to the table of checks |

## Risks

| Risk | Response |
| --- | --- |
| Going back damages real data | The newer database is always copied before `planner.db` is replaced, in one rename |
| The owner permanently deletes a task in the seconds between the restart and the count check | It can look like lost data and trigger going back, which brings that task back. The newer database is set aside |
| A page left open during a failed update saves over a restored task | Possible only for an edit made on the new version before going back. The failure message says to reload open pages |
| A new build works but has a defect the checks cannot see | Not covered. `horizon.previous` and the backup allow a return by hand |
| Closing takes longer | About 25 seconds plus a short restart when the program changed. Otherwise only the checks run |

## Open questions

None.
