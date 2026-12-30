---
id: 1y5gy448
next_action: Every check is settled; run /plan-close to move this plan to completed and remove its worktree.
blocked_by: []
depends_on: []
related: [6259697e, p7r4m2qd]
reviewed_commit: 5621427914ee32de12352631a6dece180617cb6e
worktree: wizardly-boyd-57a39a
case_study: write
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
| State file | A small file beside the installed program, present only during an update or after one that failed. Its status is `in progress` or `failed` |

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
| Both closing commands treat it as safe to run again, and rerun it once if a sandbox refused it | A sandbox refusal must leave nothing half done, and a second run must be harmless |

A full build in a worktree on 2026-12-29 took about 25 seconds with an empty Go build cache: 1.4 for `npm ci` with packages already downloaded, 3.1 for the web app and 19.2 for the program.

**The service already provides what a safe update needs.**

| Piece | Where |
| --- | --- |
| `GET /api/health`, `GET /api/data` (task and history counts), `POST /api/backups` (refused unless sent as `application/json`) | `internal/httpapi/server.go` |
| A clean stop: on a stop request it finishes open requests, for up to 5 seconds, then closes the database, which removes `planner.db-wal` and `planner.db-shm` | `serve` in `cmd/horizon/main.go` |
| Refusal to open a database newer than the program, so going back after an upgrade needs the earlier data too | `checkIdentity` in `internal/store/schema.go` |
| The commit a program was built from, read with `go version -m` | Stamped by `go build` |

## Proposed design

### A normal update

Everything slow, or likely to fail, happens first, while the installed copy keeps running. Horizon is then down only for the swap.

```mermaid
flowchart TD
  A[Closing command runs the script] -->|checks| B{Anything to update?}
  B -->|No, so it stops| Z[Say so and succeed]
  B -->|Yes, so it builds| C[Build in a temporary clone]
  C -->|asks the running copy for| D[Backup]
  D -->|is saved before| E[Stop Horizon and copy its database]
  E -->|makes it safe to| F[Install the new program and start it]
  F -->|waits for| G{Healthy, with nothing lost?}
  G -->|Yes, so it finishes| H[Delete the copy and report the new commit]
  G -->|No, so it undoes the swap| I[Go back and report failure]
```

The script is `scripts/update-installed.mjs`, listed as `["node", "scripts/update-installed.mjs"]`. It reads what to update from the login item, so it always updates what is actually installed:

| Setting | Where in the login item | Otherwise |
| --- | --- | --- |
| Program | First of `ProgramArguments` | Refuse |
| Port | `--port`, then `HORIZON_V1_PORT` | `8790` |
| Data directory | `--data-dir`, then `HORIZON_V1_DATA_DIR` | The program's default |

The script never edits the login item, so other settings in it, such as `--hosts`, are kept. `HORIZON_UPDATE_LABEL` names another login item for tests; the default is `local.horizon`.

### Checks, in order

| Check | Result |
| --- | --- |
| No `~/Library/LaunchAgents/<login item>.plist` | Succeed: Horizon is not installed as a login item |
| Another update is running | Refuse |
| The state file says an update is `in progress`, but none is running: it was cut off | Refuse, name the kept files, and say how to clear it (below) |
| Not the primary checkout, not on `main`, or `main` differs from `origin/main` | Refuse. Only merged code may be installed |
| A tracked file has edits | Refuse, as the runner does. Untracked files do not matter: the build uses a clone of the commit |
| The installed program was built without uncommitted edits (`vcs.modified=false`), and nothing that goes into the program differs between its `vcs.revision` and the current commit | Succeed: up to date |
| The state file says an update `failed`, and nothing that goes into the program differs between that commit and the current one | Refuse, unless run with `--retry` |
| Horizon does not answer | Refuse. No backup is possible, and the owner may have stopped it on purpose |

A refusal exits nonzero, changes nothing and says what to do. An installed commit that Git does not know counts as something to update.

After a cut-off update, the owner checks Horizon, restores by hand if needed, then runs the script with `--clear-interrupted`. That keeps every copy, and renames `horizon.previous` to `horizon.interrupted-<time>` so that a later update cannot replace it. It sets the status to `failed` if the state file says going back had started, so the same commit still needs `--retry`; otherwise it removes the state file. The refusal prints these steps.

What goes into the program is `cmd/`, `internal/`, `web/`, `go.mod` and `go.sum`, leaving out Go test files, `web/e2e/` and web test files.

### Build and backup

1. Clone the repository locally into a temporary folder at the current commit. The primary checkout's `node_modules` and `web/dist` stay as they are.
2. Run `npm ci`, build the web app, then build `cmd/horizon`.
3. Require the new program to report the current commit with `vcs.modified=false`. Without that stamp, every close would reinstall it.
4. Copy the new program beside the installed one, under a temporary name. The swap is then a rename within one folder, which cannot stop halfway. A run that ends before the swap deletes this file and the clone.
5. Request a backup through `POST /api/backups`, and stop if it fails.

### The swap

The state file records the target commit, the backup, the copies, whether going back has started, and the status. The status is `in progress` from just before the first step below. A successful update removes the file, and going back changes the status to `failed`.

1. Save the current program as `horizon.previous`, replacing one left by an earlier update.
2. Stop the login item with `launchctl bootout`, and wait until its process is gone. This also prevents macOS from restarting it during the swap.
3. Require that no `planner.db-wal` or `planner.db-shm` file remains, then copy `planner.db` to `before-update-<time>/` in the data directory, readable only by the owner. Check that copy with SQLite's `integrity_check`, then read its schema version and its task and history counts.
4. Rename the new program into place.
5. Start the login item with `launchctl bootstrap`, and wait for `/api/health`.
6. Compare the counts from `/api/data` with those from step 3. Fewer tasks or history entries is a failure. More is accepted, because the service records elapsed time and the owner may be adding tasks.
7. Delete `before-update-<time>/` and the state file.

If step 1, 2 or 3 fails, nothing has been replaced. The script starts Horizon again if it was stopped, deletes the partial copy, puts the state file back as it was before this run (usually absent), and reports failure, so the next close can try again. If Horizon does not start again, the script leaves the status `in progress` and names every kept file, as when going back fails. A failure from step 4 on leads to going back.

### Going back

1. Record in the state file that going back has started. The status stays `in progress` until step 5. Stop the login item and wait until its process is gone.
2. Copy the current database and its helper files to `failed-update-<time>/`, readable only by the owner. Check and read that copy as in step 3 of the swap.
3. If the copy has a newer schema, has fewer records, fails the check or cannot be read, put the earlier database back. Copy it into the data directory under a temporary name, remove the helper files, then rename it over `planner.db`. The database file is never missing, because Horizon would create an empty one in its place.
4. Put the previous program back, start the login item, and check health and counts.
5. Delete `before-update-<time>/`. If the current database was kept, delete `failed-update-<time>/` too. Set the status to `failed`, and exit nonzero.

| Database after the failure | Data the owner sees | Set aside |
| --- | --- | --- |
| Same schema, nothing lost | The current database, including any edit made since the restart | Nothing. The copy is deleted |
| Upgraded, fewer records, damaged or unreadable | Exactly what Horizon held when it was stopped | The newer database, in `failed-update-<time>/` |

If going back fails, the script stops, changes nothing more, and leaves the status `in progress`. It names the previous program, the backup and both database copies.

### Time limits and stop requests

| Stage | Limit |
| --- | --- |
| Checks, build and backup | 4 minutes in total. The swap does not start after that |
| Stopping Horizon, each time | 45 seconds. It must exceed the time `launchd` waits before it force-stops a program, which is measured on the Mac first |
| Starting and checking Horizon, each time | 45 seconds |
| Copying files, each step | 15 seconds |

The longest run is about 8 minutes 15 seconds, inside the runner's 10: 4 minutes before the swap, 2 for a swap that fails at its last step, and 2 minutes 15 seconds to go back. Before the swap, a stop request ends the script and its child commands. During the swap or while going back, the script ignores stop requests and a closed output pipe, and finishes within these limits. Its child commands run in their own process group, so Ctrl-C in a terminal does not reach them. Only a forced stop or a power loss can cut it off, and the state file covers those.

### Output and `--check`

The script prints step names, commits, counts and file locations. It never prints or logs task content or a response body. The outcome and every kept file fit in the last 10 lines, which is all the runner keeps.

`--check` reports what an update would do, with the current task and history counts when Horizon answers. It changes nothing: no build, backup, install or restart.

### Decisions

| Decision | Alternative | Reason |
| --- | --- | --- |
| User decision, 2026-12-29: merging the pull request allows the first update of the real copy | A one-time command that turns updates on | It is simpler and leaves no setting to keep |
| User decision, 2026-12-29: restore the data automatically after a failed upgrade | Stop and print recovery commands | Horizon is running again without the owner's help |
| Restore the data in the same way when records are missing without an upgrade | Put back only the program | The previous program would otherwise run on the damaged database |
| Copy the database while Horizon is stopped, and return to that copy | Recover from a backup made by the running service | It holds every edit up to the stop, and gives one way back for every failure |
| Stop and start the login item | `launchctl kickstart -k` | A safe copy needs Horizon stopped |
| A Node script | A shell script like `scripts/check.sh` | It needs time limits on child commands, stop-request handling, JSON and SQLite reads, all built into Node. The build already needs Node |
| Do not retry a failed commit, or a later one with the same program | Try again at every close | Each try would restart Horizon twice for the same result |

## Implementation plan

- [x] On the Mac, with a throwaway login item, measure how long `launchd` takes to force-stop a program that ignores a stop request, whether `bootstrap` can fail right after `bootout`, and whether `launchd` delays a start after several crashes. Adjust the limits or add a bounded retry, keeping the longest run under 9 minutes.
- [x] Add `scripts/update-installed.mjs` with the ordered checks, `--check` and a lock that works on macOS and Linux and does not stay stuck after a stopped run.
- [x] Add the build in a temporary clone, the commit check on the new program, and the backup.
- [x] Add the state file and the swap.
- [x] Add going back, including the data, `--retry` and `--clear-interrupted`.
- [x] Add the time limits and stop-request handling.
- [x] Add `scripts/update-installed.test.mjs` with the cases under Validation, and run it with `node --test` as one more parallel job in `scripts/check.sh`. Extend the pattern in that script's `report` function so the job's summary line shows its test count.
- [x] Add the two real `launchctl` cases to that test file. They run only on a Mac with `HORIZON_TEST_REAL_LAUNCHD=1`, refuse the name `local.horizon`, and remove their login item afterward.
- [x] Add `.roborepo/post-merge.json`.
- [x] Update the README.

## Validation

Tests copy the working-tree script into a throwaway clone, commit it on `main` and point the clone's `origin/main` at that commit. They then run it there against real Horizon programs. The clone needs its own `main` branch and Git author, because GitHub checks out a detached commit and sets no author. Each test uses its own home folder, data directory, made-up tasks, login item name and port from 8796 to 8799. They never contact port 8790 or read the owner's data directory.

CI runs on Linux, so tests put small stand-ins for `launchctl`, `plutil` and `npm` first on `PATH`. The `launchctl` stand-in starts and stops the real program and restarts it after a crash, as the login item does. Tests share the machine's Go caches and build each program variant once, to stay well inside CI's 15-minute job limit.

| Case | Expected result |
| --- | --- |
| Port and data directory set in the login item, as options and as environment variables | The script updates that copy and uses that data |
| Normal update | The new commit is running, tasks and history are intact, a new backup exists, and no database copy is left |
| Run again | Succeeds, and the process was not restarted |
| Not installed, or only docs or tests changed, including while Horizon is stopped | Succeeds and changes nothing |
| Wrong branch, a worktree, unmerged commits, edits to tracked files, or Horizon not answering | Refuses with the reason; nothing built |
| Build fails | Fails; the old process was never restarted |
| Backup fails | Fails; the old process was never restarted |
| Horizon will not stop, or a database helper file remains | Fails; the old program is running, and the next run can update. After an earlier failure, the same commit still needs `--retry` |
| New program will not start | The previous program is running with the same tasks |
| New program upgrades the database, then will not serve | The previous program is running with the same tasks, including one added after the backup; the upgraded database is set aside |
| New program deletes tasks without an upgrade, whether or not it then serves; or damages the database and cannot serve it | The previous program is running and the tasks are back |
| Run again after a failed update | Refuses without a restart, also after a later merge that changes only docs. `--retry` tries again, and so does a commit that changes the program |
| Going back fails | Fails and names every kept file; `planner.db` still exists; the next run refuses. After `--clear-interrupted`, the same commit still needs `--retry` |
| Forced stop during the swap | The next run refuses and names every kept file; `--clear-interrupted` allows the next update |
| Stop request during the swap | The swap finishes and Horizon is running |
| `--check` with an update waiting | Reports it; no file, process or backup changed |
| Any run | Output contains none of the made-up task text |

- [x] `scripts/check.sh` and both GitHub checks pass.
- [x] `roborepo` accepts `.roborepo/post-merge.json`: its `validatePostMergeFile` reports no errors.
- [x] On the Mac, `HORIZON_TEST_REAL_LAUNCHD=1 node --test scripts/update-installed.test.mjs` passes: one normal update and one failed upgrade against the real `launchctl`, with a throwaway login item name, home folder and port.

## Post-merge checks

- [x] The first real update works. Run `roborepo delivery update-main`, then `node scripts/update-installed.mjs --check` in the primary checkout, and note the counts it reports. Then run `/plan-close`, which runs the script. Expected: the post-merge step succeeds, `go version -m ~/.local/bin/horizon` shows the current `main` commit or one with no program changes since, and task and history counts are not lower. Needs the merge: the closing command reads its list from `origin/main`. — Verified by agent 2026-12-30 at 5eef7e57d34cf90d94da60c6e9b2100d7610cab5: `roborepo delivery post-merge --plan 1y5gy448`, with `--check` and `go version -m` before and after → updated from 0929396 to 5eef7e5, built without uncommitted edits; 18 tasks and 38 history entries both before and after; Horizon answers its health check and no database copy was left behind
- [x] Horizon looks right to the owner after that update. Open `http://localhost:8790`. Expected: the same tasks as before. Needs the merge: the installed copy is updated only after landing. Needs a person: only the owner can recognize their real tasks. — Confirmed by the user 2026-12-30: "They look the same"

## Documentation impact

| Section of `README.md` | Change |
| --- | --- |
| "Start it at login" | The "Use a new build" row names `scripts/update-installed.mjs`, says closing a merged change runs it, and mentions `--check` |
| "Back up and recover" | Says what `failed-update-<time>/` and `before-update-<time>/` are, that the owner can delete them once Horizon looks right, how to clear a cut-off update, and that this keeps the earlier program as `horizon.interrupted-<time>` |
| "Privacy" | Adds both folders to the places where a permanently deleted task can remain. Horizon does not remove them |
| "Develop v1" | Adds the new tests to the table of checks |

## Risks

| Risk | Response |
| --- | --- |
| Going back damages real data | The newer database is always copied before `planner.db` is replaced, in one rename |
| The owner permanently deletes a task, or clears history, in the seconds between the restart and the count check | It can look like lost data and trigger going back, which brings those records back. The newer database is set aside |
| A page left open during a failed update saves over a restored task | Possible only for an edit made on the new version before going back. The failure message says to reload open pages |
| A new build loses only birthdays, contacts or links between tasks, or damages the database while still answering with full counts | Not detected: a successful start is judged by health and by the task and history counts. The backup made before the update still holds them |
| A new build works but has a defect the checks cannot see | Not covered. `horizon.previous` and the backup allow a return by hand |
| Closing takes longer | About 25 seconds plus a short restart when the program changed. Otherwise only the checks run |

## Related plans

| Plan | Relationship |
| --- | --- |
| Horizon v1 on phone and desktop (6259697e) | Completed and merged. This plan builds on its health, data and backup addresses and its login item |
| Use Horizon from your phone over a private connection (p7r4m2qd) | Not started, and neither plan waits for the other. It adds the Mac's Tailscale name to the login item, which this script reads and never changes |

## Open questions

None.

## Decision Log

Measured on the Mac on 2026-12-29 with a throwaway login item:

| Question | Result | Effect |
| --- | --- | --- |
| How long before `launchd` force-stops a program that ignores a stop request? | 5.0 seconds by default. A login item with `ExitTimeOut` of 30 waited 30.0 | The 45-second limit stays |
| Can `bootstrap` fail right after `bootout`? | Yes, with error 5, in all 13 tries made before the old process had ended, clearing within 150 ms. Never in 12 tries made after it had ended | The script waits for the process, and also tries again within the start limit |
| Is a start delayed after several crashes? | `launchd` leaves 10 seconds between restarts. Unloading and loading again clears that: the next start took 46 ms | The 45-second limit stays |
| Does `launchctl print` stop listing an item before its process has ended? | No, in 3 of 3 stops of a program that took 5 seconds to end | "Not found" proves that Horizon has stopped. Any other failed answer is asked again |

The longest run stays at 8 minutes 15 seconds.

| Decision | Alternatives | Why |
| --- | --- | --- |
| Hold the lock as an open SQLite transaction on a file beside the program | A file holding a process number; a lock folder | Node has no file lock of its own. The system drops this one however the process ends, so it never sticks |
| Give up on a new program once it has stopped by itself twice | Always wait the full 45 seconds | It cuts the outage from 45 seconds to about 20, and a third try gives the same result |
| Refuse when the login item's program is not a Horizon build, names a second program, has no fixed port, or would not start by itself | Follow the login item as written | Otherwise the script could overwrite a wrapper script, or stop Horizon and be unable to start it |
| Require the new backup to be in the login item's data directory before stopping Horizon | Trust the login item | It proves that the database about to be copied is the one in use |
| Put the data back when the schema version or the table structure differs at all, not only when the version is newer | Only when newer; or start the previous program and try the earlier data if it fails | The previous program expects exactly the schema it left. A second try would take the longest run past 9 minutes |
| Build with `-trimpath` | A plain build | The temporary folder's name stays out of the program, and builds reuse the cache |

## Completion summary

Closing a merged Horizon change now also updates the copy the owner uses every day. `scripts/update-installed.mjs` backs up, swaps the program, checks the result, and goes back with the earlier data if the new program does not work. `.roborepo/post-merge.json` makes both closing commands run it. The first real update ran on 2026-12-30 and kept every task and history entry.

## Verification

- Absorbing commit: 5eef7e57d34cf90d94da60c6e9b2100d7610cab5
- Approved commit: db3ab035b8a68836b109ee6e661bc5bcdddacee8. The merged files are identical to it
- Tests: both GitHub checks, "Everything in scripts/check.sh" and "Browser tests in WebKit", passed on the absorbing commit. The two real `launchctl` cases run only on a Mac; they last passed at the approved commit
- First real update: went from 0929396 to 5eef7e5, with 18 tasks and 38 history entries before and after. This was also the first run of the real web build inside the updater
- Docs: the four `README.md` sections under Documentation impact were read against the landed script, with no drift found
- Closing review: the landed script was read against this plan, with no new findings
- Not exercised on the real copy: going back after a failed update. Only the tests cover it

## Review

### Findings

- [x] README recovery steps dead-end when the interrupted update had upgraded the database — fixed (d0b6993)
- [x] An unfinished `planner.db.returning` copy of the tasks could stay behind, unnamed — fixed (d0b6993)
- [x] A failed `launchctl print` could be taken for an answer while stopping Horizon — fixed (d0b6993)
- [x] No test for Horizon not starting again after a swap that failed before anything was replaced — fixed (d0b6993)
- [x] README recovery steps could put the data back while leaving the faulty new program in place — fixed (4703c72)
- [x] A sandbox refusal at the lock file was reported as "unable to open database file", which the closing commands would not rerun — fixed (e963722)
- [x] An unfinished copy of the database could be offered for recovery when Horizon also would not start again — fixed (f28070d)
- [x] README recovery used a plain copy over the installed program, which macOS can refuse to run — fixed (e8c199b)

### Verification

- CI: both GitHub checks passed at e8c199b. At e963722 one update test failed: the time limit could end during a `launchctl` call, which was then reported instead. Fixed in 40f67d4
- On the Mac at db3ab03: 31 of 31 update tests passed, including both real `launchctl` cases
- Validation: passes 1, 2, 3, 5 and 6 had findings, all fixed. Pass 4 was clean, but the fix for the CI failure came after it. Pass 7 at e8c199b was clean, with one optional note: four refusals (a login item that would not start by itself, names a second program or has no fixed port, and a backup outside its data directory) were read but had no test of their own. The user asked for them: db3ab03 adds two tests, which fail when any one of those refusals is removed. It changes only the test file and came after the last validation pass
- Agent checks during plan review at db3ab03, 2026-12-30: both GitHub checks passed there; 31 of 31 update tests passed on the Mac, including both real `launchctl` cases; base already up to date. A fresh validation pass over the whole change was clean, with two optional notes left as they are: README recovery step 2 does not say that `horizon.previous` can be from an older update if the run was cut off before that file was replaced; and if the newer database cannot be copied at all while going back, the script stops for repair by hand instead of restoring. Neither loses data
- CodeRabbit reviewed db3ab03 on 2026-12-30 and left no actionable comments
- Approval given by the user in the review chat, 2026-12-30: "I approve db3ab03"

### Result

- Status: complete
- Reviewed implementation commit: db3ab035b8a68836b109ee6e661bc5bcdddacee8
- Base commit: 5621427914ee32de12352631a6dece180617cb6e

### Approval
- Decision: approved
- Reviewed implementation commit: db3ab035b8a68836b109ee6e661bc5bcdddacee8
- Confirmed by: human
