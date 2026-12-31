---
id: 7j678juq
next_action: The version footer is approved and merged (pull request 7); run /plan-close to update the installed Horizon and finish the plan.
blocked_by: []
depends_on: [t4k9w2zb]
related: [1y5gy448, xk8h19n5, p7r4m2qd]
reviewed_commit: a63db129f6fc72580c4f8d7c6620a3ebbee03a38
worktree: app-running-version-footer
case_study: skip
---

# Show which version of Horizon is running, and when it was merged

## Summary

Merged changes now reach the owner's installed Horizon automatically, but nothing on the page says whether that has happened. The owner has to ask.

This plan gives every change to the program a version number and shows it, with a date, in a quiet footer on the page. Numbering starts at 0.1.1 and stays below 1.0.0 while Horizon is in beta. The agent making a change chooses the number, so the owner never has to; only the move to 1.0.0 is the owner's call. An automatic check catches a change that forgot to raise it.

## Goals

- The owner can tell which version is running by looking at the page.
- The number says how large the latest change was: breaking, a feature, or a fix.
- The owner is never asked for a version number, and can overrule one before merging.
- A version below 1.0.0 means beta. 1.0.0 means that the owner considers Horizon ready for production.
- A change to the program cannot pass its checks without a new version, and two changes cannot take the same one.
- A page left open during an update says so and offers to reload.

## Out of scope

- A “What’s new” page, release notes, Git tags and GitHub releases.
- Versions for the Python planner in `horizon/`.
- Recording when the installed copy was updated. The date shown is the merge date.
- Changing how or when the installed copy is updated.

## Terms

| Term | Meaning |
| --- | --- |
| Installed copy | The Horizon that a login item runs on the owner's Mac, with their real tasks |
| Update script | `scripts/update-installed.mjs`, which builds and installs merged code when a merged change is closed |
| Program source | A file that ends up in the program: `cmd/`, `internal/`, `web/`, `go.mod` and `go.sum`, without tests |
| Build stamp | The commit, commit time and “had uncommitted edits” flag that `go build` writes into a program |
| Development build | A program built with uncommitted edits or new files, or without a build stamp |

## Current state

| Area | Today | Where |
| --- | --- | --- |
| Version | None is shown. `web/package.json` says `1.0.0`, which nothing reads | `web/package.json`, `web/package-lock.json` |
| Build stamp | The update script requires the commit and an unedited build. The program does not read its own stamp | `build` in `scripts/update-installed.mjs` |
| When a copy is updated | Only when program source changed. A merge of documents alone leaves the earlier program running | `PROGRAM_SOURCES` in `scripts/update-installed.mjs` |
| API | `GET /api/health` names the service. The update script reads only that name. No address gives a version | `internal/httpapi/server.go` |
| Page footer | None. The only `<footer>` elements are in dialogs | `web/src/App.tsx` |
| Bottom of the screen | On a phone the add box is fixed there. On a desktop it is not. The tabs are at the top on both | `web/src/styles.css` |
| Refreshing | A visible page reloads its data every 30 seconds but keeps running the code it was opened with | `web/src/usePlanner.ts` |
| Agent instructions | The repository has no `AGENTS.md` or `CLAUDE.md` | |

The priority lists and topics plan (`t4k9w2zb`, pull request 5) rebuilt this page and is merged. The page details here were checked against `main` at commit `a63db12`.

## Proposed design

### What the owner sees

```text
 Version 0.1.1 · December 30                            normal
 Now running 0.2.0. [Reload]                            left open during an update
 Development build of 0.1.1                             built with uncommitted edits
```

The date is written out, such as “December 30”, and never as “today” or a weekday. `web/src/labels.ts` already finds the day of an instant in a time zone (`dateIn`); the footer's wording joins it there.

The footer is small text at the right of the page's end, after the list. It is fainter than the page’s other faint text, and needs no icon or box.

| Screen | Where it goes |
| --- | --- |
| Phone | After the last task, reached by scrolling. The space that keeps the list clear of the fixed add box, now the bottom padding of `.board`, moves below the footer, so the box never covers it |
| Desktop | Below the list card, in the same column |
| Dialogs, the topic popup, “Opening Horizon…” and “can’t be reached” | Not shown |

### From a change to the footer

```mermaid
flowchart LR
  A[Agent changes the program] -->|adds an entry to| B[CHANGES.md in the pull request]
  B -->|is checked by| C[Version check in CI]
  C -->|allows| D[Owner merges]
  D -->|closes the change, which runs| E[Update script builds the program]
  E -->|carries the version and stamp to| F[GET /api/health]
  F -->|is shown by| G[Footer]
```

### Where the version lives

`internal/version/CHANGES.md` holds one entry per version, newest first, under a line that points to the rules in `AGENTS.md`. The program embeds this file, and its version is the first entry's number.

```markdown
## 0.1.1

Fix: the page shows which version is running and when it was merged. This is the first numbered version, and includes everything merged before it.
```

The file starts with this one entry. The owner chose 0.1.1 both for what is already merged and for this change, so one entry covers both, including pull request 5. Changes merged before it get no numbers of their own. The unused `version` field, which says `1.0.0`, leaves `web/package.json` and its lock file, so there is one version to maintain.

The file is under `internal/`, so it is program source. Raising the version alone would therefore also update the installed copy.

### Who chooses the number, and how

The agent making the change adds the entry in the same pull request, without asking the owner. It judges the level from this table, which goes in a new `AGENTS.md`:

| Level | Number | Use it when |
| --- | --- | --- |
| Breaking | During the beta: second number up, third to 0. From 1.0.0: first number up, others to 0 | Something the owner relies on is removed or works differently enough that they must relearn it, or a setting, command or address they use must change |
| Feature | Second number up, third to 0 | The owner can do or see something considerable that they could not before |
| Fix | Third number up | Anything else that changes the program: fixes, tweaks, small additions, tidying, dependencies |

- When several levels apply, the highest one wins.
- Below 1.0.0, a breaking change and a feature raise the same number. The entry's line still says which it was.
- Only the owner decides that Horizon leaves beta. When they do, the entry is `1.0.0` and its line starts with “Release:”. An agent never chooses it, and never asks for it because of a breaking change.
- A database upgrade is not breaking by itself, because Horizon converts the data. What the owner notices decides the level.
- A change that touches no program source, such as documents or scripts, gets no entry.

The entry's line gives the level and the reason in words the owner would use. The agent repeats that line in the pull request description. The owner can overrule it there before merging, and the agent then changes the entry.

A one-line `CLAUDE.md` imports `AGENTS.md`, because Claude Code reads that name. The rules stay out of `CHANGES.md` because rewording them there would count as a program change and restart the installed copy.

### Catching a forgotten or repeated number

`scripts/check-version.mjs [base]` compares the working tree, including new files that Git does not ignore, with a base: `origin/main` unless one is given. It first checks that every entry in `CHANGES.md` is well formed. It finds changed program source from the point where the branch left the base, and compares versions with the base as it is now.

| Situation | Result |
| --- | --- |
| No program source changed | Pass |
| Only `CHANGES.md` changed, with the same first version | Pass, so wording can be corrected |
| Program source changed and the first version did not | Fail, and point to `AGENTS.md` |
| A new first version, other than `1.0.0` | Pass only if it is exactly one step above the base's version, at the level its line names, with the base's version next below it |
| The first version is `1.0.0` and the base is below it | Pass only if its line starts with “Release:”, with the base's version next below it |
| A line starts with “Release:” on any other version | Fail |
| A merged change is taken back, which would also remove its entry | Fail until the removed entry is restored and a new one is added above it. Numbers never go down or get used again |
| The base has no `CHANGES.md` | Pass once the file is well formed |

CI runs it on pull requests only, as its own step with `HEAD^1` as the base. GitHub checks out a merge of the pull request into `main`, and `HEAD^1` is `main` in that merge. The checkout needs a depth of 2 to contain it. This was tried on the merge GitHub made for pull request 5: fetched at depth 2, its first parent was `main`, and comparing the two listed the changed program source. The step itself has not run on GitHub.

A forgotten version must not hide the other results, so the step does not stop `scripts/check.sh` from running.

**Two open pull requests.** Both add an entry at the same place, so once one merges, Git reports a conflict in the other and GitHub will not merge it. The agent resolving it keeps both entries and raises its own by one step from the new version. This was tried with `git merge-file`: two entries with the same number and different lines conflict.

The check proves that the number was raised correctly for the stated level. It cannot prove that the level is right; that is the agent's judgment, shown to the owner in the pull request.

The list of program source moves from `scripts/update-installed.mjs` to `scripts/program-sources.mjs`, which both scripts import. The check and the update then cannot disagree on what counts.

### What the date means

The date is the build stamp's commit time, shown as a day in the owner's planning time zone, with the year only when it is a year or more away, as the page's other dates do (`farYear` in `web/src/labels.ts`). GitHub creates the commit on `main` when a pull request is merged, so this is the day of the merge. It is not the day this Mac's copy was replaced; the two differ when a change is closed on a later day.

If a documents-only change merges between a program change and its close, the date is that later merge, because the program is built from the newest commit.

The stamp already exists and the build command does not change. Tried with Go 1.27: a clean build, also from a linked worktree, carries the commit and its commit time in UTC and is not marked as edited. A new file that Git does not ignore marks it as edited, and `go run` writes no stamp.

### How it reaches the page

A new package, `internal/version`, embeds `CHANGES.md` and reads the build stamp with `debug.ReadBuildInfo`. `cmd/horizon` passes the result to `httpapi.Config`, and `GET /api/health` returns it beside the service name:

```json
{ "service": "horizon", "version": "0.1.1", "commit": "5eef7e5…", "mergedAt": "2026-12-30T06:30:05Z", "development": false }
```

`commit` and `mergedAt` are left out when there is no stamp. The service name stays, because the update script depends on it.

The page loads this address with `useLoaded`, which asks again whenever the board refreshes. It leaves out that function's `holds` option, so saving a task never waits for the version. It remembers the first answer. When a later answer has another version or commit, the footer names the version now running and shows **Reload**. The wording also fits an update that was rolled back.

The page never reloads by itself. Reloading discards text typed in the add box but not yet added, as any reload does today, so the moment is the owner's choice. Changes that could not be saved still bring up the browser's existing warning.

### Which build shows what

| Build | Footer |
| --- | --- |
| Installed copy, or any build of a commit without edits | Version and date |
| Built with uncommitted edits or new files | “Development build of” the version, without a date |
| `go run`, which writes no stamp | The same |

A build of an unmerged commit looks like a release, dated by that commit. The stamp cannot tell them apart, and the update script only installs merged code.

### Decisions

| Decision | Alternative | Reason |
| --- | --- | --- |
| User decision: major.minor.patch | The last merged pull request's number, which needs no upkeep | It shows how large a change was |
| User decision: the agent chooses the number | Ask the owner each time | The owner does not want to decide it |
| User decision: start at 0.1.1, for what is merged and for this change | Start at 1.0.0 for Horizon v1 and count pull request 5 as 2.0.0 | Horizon is in beta. 1.0.0 is kept for when it is ready for production |
| Worked out from that: a breaking change raises the second number during the beta | Let it reach 1.0.0 | 1.0.0 would no longer mean ready for production |
| User decision: the date is the merge date | The day the copy was installed | It is already in the program and cannot drift |
| Worked out while planning: raise it in the pull request | Raise it when the change is closed | The owner sees it before merging, and closing would need another commit on `main` |
| Worked out while planning: a list of entries | A file holding only the number | Two pull requests with the same number would merge without a conflict |

## Implementation plan

### 1. Version and check

- [x] Add `internal/version` with `CHANGES.md`, its first entry, and the code that reads the version and build stamp.
- [x] Move the program source list to `scripts/program-sources.mjs`, and import it in `scripts/update-installed.mjs`. Make the setup in `scripts/update-installed.test.mjs` copy both files into its test repository; today it copies only the update script.
- [x] Add `scripts/check-version.mjs` and `scripts/check-version.test.mjs`. Run the test from `scripts/check.sh`.
- [x] Add the pull request step to the `check` job in `.github/workflows/check.yml`, with a checkout depth of 2. The WebKit job does not need it.
- [x] Remove `version` from `web/package.json` and `web/package-lock.json`.
- [x] Add `AGENTS.md` with the version rules, and `CLAUDE.md`.

### 2. Page

- [x] Add the version to `GET /api/health` in `internal/httpapi/server.go`, and pass it from `cmd/horizon/main.go`. No test covers this address yet, so add one.
- [x] Add the answer's type and a call for it to `web/src/api.ts`, and the footer's date wording to `web/src/labels.ts`.
- [x] Let `web/e2e/clockserver` take a made-up version, commit and date as options, with fixed values when none are given, so that tests do not depend on how they were built. Let the `Horizon` helper in `web/e2e/horizon.ts` choose them, also for a restart on the same port.
- [x] Add the footer to `web/src/App.tsx`, with the reload offer, and its styles for phone and desktop.

### 3. Documentation

- [x] Update `README.md` as listed under Documentation impact.

## Validation

Tests use disposable directories, made-up tasks and other ports. None contacts port 8790, which serves the owner's real tasks.

| Behavior | Checked in |
| --- | --- |
| The version is the number of the first entry in `CHANGES.md` | `internal/version` |
| A clean stamp gives a commit and date; an edited or missing one gives a development build | `internal/version` |
| `GET /api/health` returns the configured version and still names the service | `internal/httpapi` |
| Every row of the check's table, plus a new file not yet added to Git, a malformed entry, a skipped number, a level that does not match, a missing older entry, a breaking change below and above 1.0.0, and 1.0.0 with and without “Release:” | `scripts/check-version.test.mjs`, in throwaway repositories |
| The installed copy still updates, and still ignores changes to tests and documents | `scripts/update-installed.test.mjs` |
| The date's wording: the planning time zone near midnight, and the year only for a date a year or more ago | `web/src/labels.test.ts` |
| Every entry in the real `CHANGES.md` can be read | `internal/version` |
| The footer shows the version and the day in the planning time zone, the year for a date a year or more ago, and a development build | `web/e2e` |
| After the service restarts with another version, an open page offers Reload, and reloading clears the offer | `web/e2e` |
| On a phone with a long list, the footer can be scrolled fully clear of the add box | `web/e2e`, in Chromium and WebKit |

This change touches CI, so `scripts/check.sh` runs once in full before delivery, and `node scripts/check-version.mjs` runs on the branch itself.

## Not tested

- [x] The version check's step works on GitHub. — Verified by agent 2026-12-31 at 60af4c7: the step “Check that a changed program has a new version” on pull request 7 → passed, and printed “0.1.1 is the first numbered version.”
- [x] The footer's browser tests pass in WebKit. — Verified by agent 2026-12-31 at 60af4c7: the job “Browser tests in WebKit” on pull request 7 → passed, with all 6 tests in `web/e2e/version.spec.ts`.

- [x] The footer reads quietly, at the right and muted. — Confirmed by the user 2026-12-31 at 2c0e70d, from the test copy and screenshots on desktop and phone: "ok looks good".

## Post-merge checks

- [x] The installed copy reports the new version. After closing the change, run `curl -s http://localhost:8790/api/health`, which returns no task content. Expected: this change's version, the merged commit and `"development":false`. Needs the merge: the update script installs only merged code. — Verified by agent 2026-12-31 at 7258a602ee060205e6cdcc5636ee1f0c1f9881f1: `curl -sS http://localhost:8790/api/health` after the post-merge update → version `0.1.1`, commit `7258a602ee060205e6cdcc5636ee1f0c1f9881f1`, `"development":false`.

## Documentation impact

| Document | Update |
| --- | --- |
| `README.md`, “Start it at login” | The footer shows which version is running, and what its date means |
| `README.md`, “Develop v1” | Point to the version rules, add the check's command, say that GitHub also runs it on pull requests beside `scripts/check.sh`, and add `internal/version` to the folder table and what a development build shows |
| `AGENTS.md`, `CLAUDE.md` | New. `AGENTS.md` holds the version rules, and `CLAUDE.md` imports it |

## Risks

| Risk | Answer |
| --- | --- |
| The agent picks the wrong level | The level and reason are in the pull request before the merge. A wrong number affects only the number |
| Every pair of open program changes conflicts in `CHANGES.md` | Intended: the conflict is what prevents a repeated number. It is one entry to resolve |
| An update that is rolled back leaves the page showing the earlier version | Correct: that is what is running |
| The page takes the first answer as its own version. A page kept on the phone for offline use, which “Add and complete tasks offline on iPhone” (xk8h19n5) plans, could be older than that answer | Not possible today, because the page is fetched again each time it opens. If that plan adds offline opening, the page will need to carry its own version |

## Decision Log

| Decision | Alternatives | Why |
| --- | --- | --- |
| “Release:” and 1.0.0 belong together in every entry of the file, not only the first | Check the pair only when the version is new | The two rules in the table become one, and an old entry cannot be changed to break it |
| Entries must go down in number, and all of the base's versions must stay below a new one | Check only the entry right below | A badly resolved conflict can neither reorder the list nor drop an old version as a new one is added. A change to the wording alone still passes without this comparison, as the check's table says |
| The version step is the last one in its job and runs even after a failure | Put it first and let the others continue after it fails | One condition on one step, and `scripts/check.sh` cannot be affected |
| A build stamp without a commit time counts as a development build | Show a version without a date | It is not a build the update script would install, and the footer keeps its three forms |
| The footer is its own file, `web/src/VersionFooter.tsx`, shown by `App.tsx` | Write it inside `App.tsx` | Each part of the page has its own file |
| User decision, on seeing it: the footer is at the right and more muted | At the left, in the page's faint color | It should draw less attention. Its contrast is about 2.6, so the readability test makes an exception for it, down to 2.5. The offer to reload keeps the usual contrast |
| User decision: the owner pushes this branch once from their own account | Give the bot account's token the `workflow` permission | GitHub refused the bot's push because the plan edits a workflow file |

## Review

### Findings

- [x] On a phone, the last task could not be scrolled clear of the add box while the version was not loaded — fixed (60af4c7), with a browser test that failed before
- [x] The WebKit entry under Not tested did not say why it cannot run on this Mac — fixed: it needs a download that the owner has to allow
- [x] Judging the footer's look does not need the merge — fixed: moved from Post-merge checks to Not tested

### Verification

- `scripts/check.sh` passed in full at 32fc9d2: Python 85, Go, web client 54, browser 168, update script 29 (2 need the real launchctl), version check 13
- After the fixes of pass 1, at 60af4c7: browser 169, web client 54 and version check 13 passed
- Validation: pass 1 at 32fc9d2 found no blocking and 3 actionable findings; clean on pass 2 at 60af4c7 (fresh-context subagents)
- GitHub's checks passed at 60af4c7 on pull request 7: everything in `scripts/check.sh`, the version check, and the browser tests in WebKit
- After validation, the owner asked for two style changes (ce2f0f4, 2c0e70d): the footer at the right, and fainter, with an exception in the readability test. Browser 169 passed locally at 2c0e70d; no validator has read these two commits
- Review: main's header change (948f271) merged in cleanly at 618662048ee26adff7215861937cbb7ddd86b019. A fresh-context validator read the whole merged result, including ce2f0f4 and 2c0e70d, and found nothing blocking or actionable
- At 6186620: version check 13, web client 67, update script 29 (2 need the real launchctl), `internal/version` and `internal/httpapi` passed locally
- GitHub's checks passed at 618662048ee26adff7215861937cbb7ddd86b019 on pull request 7: everything in `scripts/check.sh`, the version check, and the browser tests in WebKit

- Approval: the owner answered the review of 618662048ee26adff7215861937cbb7ddd86b019 on 2026-12-31 with "i approve", after merging pull request 7 as 7258a60

### Result

- Status: complete
- Reviewed implementation commit: 618662048ee26adff7215861937cbb7ddd86b019
- Base commit: 948f27152be8dcce911877ef961c0446771d5da1

### Approval
- Decision: approved
- Reviewed implementation commit: 618662048ee26adff7215861937cbb7ddd86b019
- Confirmed by: human

## Completion summary

The installed Horizon now shows its version and merge date at the end of the page: 0.1.1, merged on December 31, 2026. A page left open during an update offers to reload. Every later change to the program needs a new version, which the agent chooses by the rules in `AGENTS.md` and GitHub checks on the pull request. No planned work was left out.

## Verification

- Absorbing commit: 7258a602ee060205e6cdcc5636ee1f0c1f9881f1
- Approved commit: 618662048ee26adff7215861937cbb7ddd86b019. The approval was fresh at closing, and the merged files are identical to it
- GitHub's “Check” run passed on `main` at 7258a602ee060205e6cdcc5636ee1f0c1f9881f1: https://github.com/kirinmurphy/horizon-manager/actions/runs/52977258790
- On `main` at the same commit, on 2026-12-31: `node --test scripts/check-version.test.mjs` passed (13), and `go test ./internal/version ./internal/httpapi` passed
- The post-merge command updated the installed copy from 948f271 to 7258a60 and exited 0. The installed copy then reported version 0.1.1, the merged commit and no development build
- `README.md`, `AGENTS.md` and `CLAUDE.md` were read against the merged code and match it
- The review of the merged change at closing found nothing blocking or actionable
- Not checked again at closing: the browser tests, which passed on GitHub in Chromium and WebKit at the merged commit, and the footer on the installed page itself, which holds the owner's tasks
