---
id: 6259697e
next_action: The finished planner is approved; merge its pull request on GitHub, then run /plan-close.
blocked_by: []
depends_on: []
related: [xk8h19n5, p7r4m2qd]
reviewed_commit: 98fe5704b8b6c0b8a882dd5c7699f1176238a13d
worktree: horizon-v1
case_study: write
---

# Horizon v1 on phone and desktop

## Summary

Horizon replaces a running paper list with private digital notecards on the owner's Mac. The interface also fits a phone, but opening Horizon from a phone or any other device is separate work, in “Use Horizon from your phone over a private connection” (p7r4m2qd). The first release must work end to end without AI. Fixed rules handle dates, priorities, dependencies and reminders. Revisit intelligence only after the owner has used the working planner.

## Goals

- Organize work by when the owner intends to do it. Capture a task with just its text and the current card.
- Keep daily use quick. Support the same actions at phone and desktop sizes.
- Preserve manual priorities, dependencies, deadlines and reminders across devices.
- Record behavior from the first use, even before any predictive features exist.

## Agreed product direction

| Area | Decision |
| --- | --- |
| Cards | Today, Tomorrow, any future date, weekly and monthly cards, and a permanent Someday list. Each open task lives on one card. |
| Moving work | Move the same task between cards. A former card can show where it went, without another checkbox. |
| Priority | Reorder freely and highlight high-priority items. Highlighted items come first, and a close deadline highlights a task by itself. Keep the intended day separate from the deadline. |
| Projects | Entirely optional. Neither capture nor planning requires a project. |
| Unfinished work | Carry forward automatically twice. At the third carryover, ask whether the task is still a priority and offer deferral or removal. |
| Dependencies | Create a follow-up from a task or drag an existing task onto its prerequisite. |
| People | Keep a birthday list with advance reminders and prompts to contact people on the day. Support separate follow-ups. |
| Privacy | Keep a private history of task decisions from first use. All v1 workflows work without a model, provider account, Telegram or WhatsApp. |
| Architecture | Rebuild from scratch with a Go backend, a React and TypeScript interface, and private SQLite storage. |
| Access | Install one progressive web app (PWA) on the desktop. It opens only on the Mac, with no separate Horizon login. Reaching it from other devices is a separate plan (p7r4m2qd). |
| Portability | Use private SQLite storage outside the repository. Preserve the option of a future virtual private server (VPS) deployment and native iPhone client. |

## Current state

This section describes the repository before v1 was built. What v1 does now is under Proposed design.

The Python core owns writes to SQLite and renders Markdown for readers. The command line and HTTP API expose task operations. The API in `horizon/api.py` defaults to localhost and has no built-in authentication.

| Existing behavior | Consequence for v1 |
| --- | --- |
| `horizon/rules.py` moves approaching deadlines into Today, skipping registries such as birthdays. | A dated project task can leave its project list. |
| `horizon/crud.py` records the current list on completion and keeps the task ID. | A previous move can obscure the original project. |
| `horizon/reminders.py` computes birthday and contact reminders from private records. | Keep the stored dates, contact flags and adjustable lead time. Replace the daily, this-week and 30-day tiers with the two reminders under Birthdays and follow-ups, and fix February 29 handling. On February 27, 2027 the Python function skips that birthday. On March 1, 2028 it raises a date error when looking ahead. |
| `horizon/db.py` keeps current task fields and list metadata. `horizon/store.py` writes a separate operation log. | The app needs a durable, ordered history of each task’s changes. |
| The store captures the date at initialization. The API reuses the store. | A running server must recognize a new day without a restart. |

The command line in `horizon/cli.py` supports moving tasks. The HTTP routes allow basic edits but lack move and reorder actions. This checkout has no Go module, frontend or phone walkthrough. Use the scenario below as the walkthrough.

| Existing contract | What the rebuild must account for |
| --- | --- |
| `horizon/repo.py` commits individual changes before the store finishes its rules, Markdown rendering and audit. | Go must save the effects of one action together, including automatic changes to other tasks. |
| `horizon/crud.py` moves completed items to Today and deletes removed rows. | V1 shows completion on the intended card and archives ordinary removals. Preserve the original ID in both cases. |
| `horizon/migrate.py` imports Markdown with fresh IDs. The CLI exports items grouped by configured list, omitting `list_meta`. | Neither path supplies a complete migration snapshot. Read a consistent copy of the original SQLite database with the matching list configuration. |
| `README.md` and `horizon/render.py` describe external readers of rendered lists. | The tracked code does not establish which are still in use. Inventory them before any switch. |
| `.gitignore` ignores every `data/`, `backups/`, `exports/` and `snapshots/` folder at any depth, plus `*.db`. | New source folders with those names, such as `internal/backups/`, and committed SQLite fixtures would silently stay out of Git. It does not ignore `node_modules/` or frontend build output. |

The repository had no continuous integration (CI) workflow; `.github/workflows/check.yml` now runs every check on each pull request. The Python baseline passes in full with Python 3.11 and the dependency in `requirements.txt`. One API test opens a local port, so run the baseline where that is allowed.

## Proposed design

The task rules below define v1. The notebook look, exact gestures and screen layout can evolve once the planner works. Defer subtasks and general recurring tasks until a concrete use case arises. Annual birthdays remain in scope.

### A running list on two screens

| Action | iPhone | Desktop |
| --- | --- | --- |
| Review | One card at a time, with tabs at the bottom | One card at a time, with tabs at the top |
| Look back | Step to an earlier day, week or month from its card | Same, with the keyboard or pointer |
| Capture | Type at the bottom of the card | Same, with the keyboard |
| Complete | Tap a large checkbox, with Undo | Click or use the keyboard |
| Prioritize | Drag the handle to reorder, highlight from a menu | Drag the row, or use the menu or keyboard |
| Move or link | Drag the handle to a tab to move, or use the menu; link from the menu | Drag to a tab to move, onto a task to link, or use the menu |
| Schedule | Pick any future date | Choose a date or move between cards |

Keep each task to a flat row with few labels. Short details, such as the deadline or project, share the task's line until it has to wrap. A copy of a dragged row follows the pointer, and the tab under it lights up. Dropping it there moves the task once and offers Undo, which puts back its card, place, deadline and pending review. Escape cancels a drag.

This Week also lists the tasks of the week's days after today, each with its day. They still live on those days' cards and can be completed, opened or moved from either place. Their order follows their days, below any highlighted tasks.

Use this walkthrough with fictional records, in two browser sessions: one at phone size, one at desktop size.

1. On the phone, add “Measure the office” to Today using only the text. Highlight it.
2. On desktop, refresh and create “Order a desk” on Today as its follow-up.
3. On the phone, refresh and confirm only the measurement counts as actionable. Complete it to release the order.
4. On desktop, refresh and undo the completion. The order waits behind the measurement again. Check the history for one completion and one undo.

Keep basic actions available without precise gestures. Cross off completed work and move it to the bottom of the card, without a heading. Preserve it in history when the period ends. Let the owner step back to past daily, weekly and monthly cards to see completed work and reopen it. Reopening returns the task to active status, subject to its prerequisites. If its period has ended, it goes to the current card of the same kind: Today, This Week or This Month. Its carryover count starts at zero.

### One task, one active card

On Monday, the owner plans to service the car this month. Moving it forward signals intent. Only an explicit deadline says when it must be finished.

```mermaid
flowchart LR
  M[This Month] -->|Prioritize for this week| W[This Week]
  W -->|Schedule for Tuesday| T[Tomorrow]
  T -->|Open on Tuesday| D[Today]
  D -->|Check off on phone| C[Tuesday completed items]
```

Show a muted “Prioritized to This Week” note on the monthly card when the task moves. Treat it as a past action and link to the current task. Exclude it from open totals. A task can carry an optional project label throughout.

Store daily cards by planning date. Today and Tomorrow are labels relative to that date. When Tuesday arrives, Monday’s Tomorrow becomes Today without a move, event or carryover. Identify weeks by their Monday and months by their first date. Keep the intended period, project and deadline independent.

Someday holds unscheduled work indefinitely. It has no rollover or review pressure. It can hold a task with a deadline too, and stays silent about it until the deadline rules below call for it. The owner can pick a specific date directly, including dates beyond Tomorrow.

### Priority and deadlines

The owner can highlight any task, which fills its row with color. A task that is overdue, due today or due within 12 hours is highlighted by itself. Highlighted tasks always come first, and each group keeps the owner's order. Dragging a task in among the highlighted ones highlights it, and dragging it out removes the highlight. A task highlighted by its deadline cannot be dragged out. Carry highlights and order forward until the owner changes them. Tasks are not numbered. A number stored by an earlier version of Horizon is kept and not shown.

Show a deadline as the time left, such as “Due in 6h”, “Due tomorrow” or “Due Friday”. The exact deadline appears in the task's details and when pointing at the text.

| Time remaining | Default rule for a dated task |
| --- | --- |
| Seven days | Bring longer-term work to This Week. |
| Two days | Bring it to Today. |
| Due today, or within 12 hours | Highlight the task. |
| Overdue | Keep a visible overdue warning until resolved. |

Apply the most urgent applicable rule without pushing an earlier plan back. Explain automatic moves and record them in history. Allow configurable thresholds. A future day explicitly chosen by the owner suppresses automatic moves through that day. For example, keep Thursday’s plan for a Friday deadline. If Thursday passes unfinished, resume the rules. Always show due and overdue warnings.

The rules bring dated work forward from Someday as from any other card. Moving dated work to Someday asks first only when a rule would already call for it, seven days ahead by default. Scheduling beyond the deadline always asks. Show the conflicting dates and offer **Move anyway**, **Change deadline** (or **Remove deadline** for Someday) or **Cancel**. Honor the override without changing the deadline unless the owner edits it. Keep the warning visible on Today. If the owner manually defers a task to Week, Month or Someday inside the automatic move window, keep it there until the owner reschedules or changes the deadline. Continue showing the warning on Today. Blocked work follows the rules under Conditional work.

### Carryover and review

| Morning | Example for “Research a laptop” |
| --- | --- |
| Monday | Add it to Today. |
| Tuesday | Carry it forward once, silently. |
| Wednesday | Carry it forward a second time, silently. |
| Thursday | Show it once on Today with “Is this still a priority?” |

The review offers choices that suit the card. Every review also offers **Choose another card** and **Remove**.

| Card under review | Keep | Defer |
| --- | --- | --- |
| Today | **Keep today** | **Defer to This Week** |
| This Week | **Keep this week** | **Defer to This Month** |
| This Month | **Keep this month** | **Defer to Someday** |

Preserve relative order, marks and deadlines through rollover. Never roll completed tasks forward or remove work without an explicit choice. For weekly and monthly cards, carry unfinished work forward silently twice and prompt on the third carryover. Let the owner review each week or month voluntarily without waiting for the third rollover.

The carryover count belongs to the task's stay on one kind of card: daily, weekly or monthly. It starts again at zero when the owner or a deadline rule moves the task to another kind of card, and when the owner picks a new day, week or month. Such a move also clears a pending review. A former count never carries over to the new card. Keep or Defer also resets it. If the owner ignores the prompt, keep the task available with a quiet review indicator. Carry it forward without prompting again while that review is pending.

Use one configurable planning time zone for both devices, initially the Mac’s zone. Days start at local midnight and weeks on Monday. Traveling with the phone does not change the planning zone. Count elapsed calendar boundaries in the owner’s planning time zone, including periods the app was closed. Count only eligible periods on the relevant card. Process each transition once even when both devices open together. After ten days away, present one consolidated review of outstanding decisions with each task listed once. Skip completed and archived work and pause counting while blocked.

Go reconciles elapsed time on startup, on wake or the next request, and while the service runs. Process missed deadlines, delay expirations and period boundaries in time order using the same rules as a continuously running service. Save progress with the changes so a restart can resume safely. Recheck the planning date on screen refresh and resume.

### Conditional work

“Measure the office” must finish before “Order a desk” and “Order shelves.” Creating a dependent from the measurement task and dropping an existing order onto it create the same relationship. Preview “Order a desk waits for Measure the office” to make the direction clear.

Support several prerequisites per task and several dependents per prerequisite. Prevent self-links and cycles. A blocked task stays on its intended card. The task it waits for shows how many wait behind it, as in “Home office (2 wtg)”. Pressing that lists the whole queue, including tasks that wait indirectly or live on other cards. When a card does not show what a task waits for, one line at the end of its open work leads to it. Exclude blocked work from actionable counts and pause its rollover counter. When its deadline approaches, keep the task in place and surface a linked warning on Today. Show the blocker and offer follow-up, resolution or deadline editing. The warning adds no second task and cannot bypass prerequisites.

| Condition or action | Behavior |
| --- | --- |
| Task prerequisite | Require completion of every prerequisite. Each link can have a delay, defaulting to zero. |
| Delayed follow-up | Tomorrow means the next local date. Count three days or two weeks as three or fourteen calendar days. Release calendar delays at midnight at the start of the target date. A 24-hour delay requires 24 elapsed hours, even across a clock change. |
| External condition | Record “Waiting for the estimate” or “Waiting for delivery.” The owner resolves it manually. An optional Friday check-in reminds the owner without resolving the condition. |
| All conditions satisfied | Respect future dates. Make current work actionable immediately. Offer scheduling for undated work without forcing it onto Today. |
| Intended date already passed | Offer Today, Tomorrow, This Week or a later date. Until scheduled, show a single link under Newly available on Today, with the original date. Preserve the original card and avoid duplicate tasks or retroactive carryovers. |
| Prerequisite reopened | Block unfinished dependents again. Restart the link’s full delay from the next completion. Leave completed dependents complete. |
| Prerequisite removed | Show affected tasks and ask whether to release them from this link, remove them too or assign a replacement. Preserve other conditions and allow cancellation. |

For example, “Compare quotes” can wait for a supplier’s estimate and a completed site visit. A Friday reminder to contact the supplier leaves both conditions intact. Only receipt of the estimate and completion of the visit allow comparison.

### Birthdays and follow-ups

Keep birthdays in an annual list. Observe February 29 birthdays on February 28 in non-leap years, preserving the original birthday. Show each birthday on exactly two days: an advance reminder two days before and a contact prompt on the day. The lead time is configurable. For a January 2 birthday, that means December 31 and January 2, with nothing on January 1. Birthdays and flagged contacts have a checkbox, like tasks. Ticking it clears that occurrence and preserves next year’s birthday. The person stays with Today's completed work, where the tick can be undone that day. Show flagged follow-ups separately. Start with in-app reminders and leave lock-screen details off.

### Private behavioral history

Keep the current task and a small history table in the same private SQLite database. The current task drives the cards. History answers questions such as “How often did I choose to put this off?” Distinguish automatic carryovers from deliberate deferrals.

| Record | Example or purpose |
| --- | --- |
| Stable task ID, event ID and order | Follow one task through moves and distinguish retries from new actions. |
| Time and planning date | Associate an event with the correct local day. |
| Action and source | Distinguish a deliberate owner action from a rule that ran automatically. |
| Relevant old and new values | Preserve card dates, priority, highlight, deadline, dependency or status changes. |
| Review outcome | Distinguish Keep, Defer and Remove from simply seeing a prompt. |

Record creation, edits, moves, reordering, marking, linking, unlocking, rollover, explicit review choices, completion, undo and removal. Record external resolution, check-ins and delay expiry. Store only the fields needed to explain the action. Avoid duplicating task text or contact details in history. Record no inferred past actions for imported tasks.

Save the change and its history together or neither. Retrying a request must never create an extra change or event. Keep history indefinitely by default. Store current operational facts such as the rollover count and outstanding delays independently so clearing history leaves the planner working.

| Owner action | Result |
| --- | --- |
| Remove | Archive the task, stop its reminders and rollover, preserve its history and support immediate Undo or later restoration. |
| Delete permanently | Require explicit confirmation in task details. Erase the task, its history and former-card references from active storage. Resolve dependent links before deleting. |
| Inspect or export | Show a task’s full retained history and allow private data export outside the repository. |
| Clear history | Allow clearing one task’s events or all behavioral history. Show the scope before confirmation. Keep current tasks and their rules intact. |

Back up tasks and history together in private storage daily, on demand and before each database migration. Retain managed backups for 30 days. Restore only after confirmation, and refuse while another program has the database open, because leftover log files would damage the restored copy. Disclose backup expiry before permanent erasure. Explain that older backups and separate exports can still contain removed data. Show the backup date and warn before restoring an older copy that could bring erased records back.

### Private access on the Mac

Keep one copy of the data on the owner's Mac. Horizon answers only on the Mac itself.

Serve the app and API from one origin. Keep the server bound to loopback. Reject unexpected hosts and cross-origin writes. Extra address names can be allowed with `--hosts`; none is by default. Anyone with access to the service can read and change all records, including local processes that can reach the API. Use a trusted single-user host. Revisit authentication before widening access.

Saving requires a reachable service. Offline capture, completion and automatic replay are a separate follow-up. If the service cannot be reached, show a connection warning on the next failed request. Hold unsaved text in memory while the page stays open. Keep personal API responses out of persistent browser caches. Mark unconfirmed changes as unsaved and offer manual retry.

If another window or device has changed a task since it was opened, reject the stale edit and preserve the draft. Show the latest version and let the owner reconcile before reapplying. Never silently overwrite newer work.

### Saving from two devices

Give each intended action a unique identifier. Keep it through a manual retry. Send the revision the owner saw for each edited task or ordered card. Go checks the following conditions inside the write transaction.

| Situation | Outcome |
| --- | --- |
| Same action already committed, even if the response was lost | Recognize it before checking revisions. Acknowledge the prior save and refresh current state without repeating the action. |
| New action against outdated information | Return a conflict without applying any part of the action. Reapplying after review is a new action against the latest revision. |
| New valid action | Commit the affected records, revisions, history and a minimal acknowledgement together. Report success only after commit. |
| Failed transaction | Roll back all effects. A retry can still succeed. |

Account for changes from automatic moves and dependency releases when checking revisions. Keep retry detection independent of clearable history. Avoid retaining personal payloads in acknowledgements. A stale retry must neither recreate erased data nor reveal its previous contents.

**Related work.** “Add and complete tasks offline on iPhone” is a backlog follow-up that depends on this release and on phone access (p7r4m2qd). V1 provides safe manual retries while the page is open. Durable phone storage, automatic replay and decisions about offline dates belong to that follow-up.

### Architecture and scope

Build Horizon anew in this repository. Go owns planning rules, scheduled work and writes to SQLite. Both devices use the same React and TypeScript PWA. A single service keeps behavior consistent across devices and simplifies hosting on the Mac. The tradeoff is maintaining an API contract across two languages.

| Component | Responsibility |
| --- | --- |
| React and TypeScript | Display cards, collect input and show pending, saved and failed actions. Refresh from the service after changes. |
| Go | Validate requests, apply planning rules, reconcile missed time boundaries and save each change with its history. |
| SQLite | Persist tasks, links, dates, reminders and history in private storage. |

Keep old and new code apart so the Python reference stays runnable until the owner retires it.

| Location | Contents |
| --- | --- |
| `horizon/` | The existing Python package and tests, unchanged by v1 |
| `go.mod`, `cmd/` and `internal/` | The Go service. Planning rules take the clock and time zone as inputs and stay independent of HTTP and SQLite code. |
| `web/` | The React and TypeScript client. It displays rule results from the service and does not reimplement planning rules. |

Write build output to ignored folders, never into `horizon/`. Use a default port other than the Python API's 8765 and a data directory other than its `~/.horizon`, so a test run cannot reach the existing planner. Give the Go settings their own environment variable names, since the Python setup exports `HORIZON_DATA_DIR`. Refuse to start on a directory that holds the Python store.

Use the Python code and tests as a behavioral reference during the rebuild. The agreed v1 rules take precedence where behavior differs. For example, replace the old deadline move with the two thresholds and explicit scheduling exception. The finished app runs without Python.

A proposed deployment is a Go executable containing the built PWA assets. Keep personal files separate. Packaging, frontend tooling and the API format remain implementation choices. Keep host settings and data paths configurable for a later VPS move. A future native iPhone client can reuse the API. Defer native packaging, VPS deployment, automatic messages and shared workspaces.

Keep all personal data, including task history, the SQLite database, configuration, rendered lists, logs, exports and backups in private storage outside the repository. Use only fictional content in examples, tests, screenshots and plan records.

### Migration and recovery

Build and verify v1 with disposable data in its own private directory. The implementation includes migration tooling and a rehearsal. It does not authorize an agent to switch the owner’s live data or retire the Python interfaces. Since 2026-12-29 the owner keeps real tasks in Horizon, and has decided that it replaces the Python planner. Removing `horizon/` is not part of this plan.

1. Inventory the CLI, HTTP routes, rendered Markdown and scheduled readers. Record known consumers and any unknowns. Before switching, settle how to transition each active consumer with the owner. Keep the old deployment intact until then. Never let both writers use the same store.
2. Take a consistent [SQLite snapshot](https://www.sqlite.org/backup.html) and preserve the matching configuration. The Python store uses a [write-ahead log](https://www.sqlite.org/wal.html) that can hold committed changes outside the main file. Use the same snapshot safeguards for daily, on-demand and pre-migration backups.
3. Import into a separate destination. Reconcile by ID and record type before activating it. Stop on unaccounted records or ambiguous mappings and show a private report. A retry against a populated destination must never silently duplicate or replace work.
4. Rehearse recovery to a separate location. Validate the restored copy before replacing anything. For a future switch, pause legacy writes before the final snapshot and check the migrated data before accepting new writes. If checks fail, keep the original authoritative. Preserve any newer writes separately before reverting a live switch.

| Source | Reconciliation check |
| --- | --- |
| `items` and list definitions in `horizon/config.py` and `config.example.yaml` | Account for IDs, text, status, order, marks, groups, timestamps and deadlines including times. Map relative lists using the chosen migration date in the planning zone. Do not derive intended dates from deadlines. |
| Ad hoc lists and completed items | Preserve known project labels, completion dates and recorded source lists. Ask for placement when an active project has no intended period. Never invent missing project history or prior rollovers. |
| Registries | Preserve month and day separately from task deadlines, contact flags and configured reminder windows. The Markdown importer leaves a birthday written as `@MM-DD` in the item text with no due date. Detect these and map them to the birthday date. Report other incomplete dates without guessing them. |
| List headers and extra sections in `list_meta` | Account for them in the private migration report and retain the original material for recovery. |
| Derived files and `horizon.log` | Exclude them from task import and behavioral history. Keep legacy files private and disclose their separate retention. |

## Implementation plan

- [x] Record the consumer inventory and run the Python baseline. Mark which examples v1 keeps or replaces. Build fictional SQLite fixtures from code at test time, since `*.db` files are ignored. Prepare a controllable clock.
- [x] Update `.gitignore` for Go and frontend build output and dependencies. Name source folders to avoid the ignored names, or narrow those rules while still protecting private data at the repository root. Confirm with `git status --ignored` that no source file is ignored.
- [x] Set up the Go module, private data paths, schema versions, consistent snapshots and recovery tests. Verify failure leaves the original store usable.
- [x] Build the first end-to-end flow with Go, SQLite and a React and TypeScript client. Capture, list, edit, complete and undo on Today. Verify ordered history, duplicate requests, stale edits and transaction rollback over HTTP.
- [x] Bind the service to loopback only. Reject unexpected hosts and cross-origin writes, and keep personal responses out of browser caches. Test each over HTTP.
- [x] Implement the other cards, project labels, moves, former-card notes and past cards with Reopen. Add manual order, numbering, circles and deadline rules including overrides.
- [x] Implement planning-zone rollover, review choices, optional period reviews and catch-up after missed boundaries. Verify that simultaneous requests cannot repeat a transition.
- [x] Add task links, delays, external conditions, check-ins and late releases. Cover blocking, cancellation, removal and reopening. Finish the phone walkthrough with menu, keyboard and drag controls.
- [x] Add annual birthdays and separate contact follow-ups. Test the year boundary, leap days and contact confirmation.
- [x] Complete archive, restoration, permanent erasure, history inspection, clearing and export. Implement backup scheduling, expiry and confirmed restore. Verify privacy and recovery with populated records.
- [x] Rehearse the migration and rollback above. Compare the source and destination, including failed and repeated runs.
- [x] Finish the installable client with manifest, icons, standalone launch, draft recovery and connection warnings. Test the built app in two browser sessions, one at iPhone size. Then prepare the owner's steps listed under Validation.
- [x] Document setup, daily use, recovery and any remaining consumer checks. Record evidence for the validation scenarios without personal data.
- [x] Flatten the lists, replace circles and numbers with a highlight, show one card at a time on both devices, list the week's later days on This Week, and move tasks by dragging them to a tab.
- [x] Test upgrading a filled-in database made before the `contacted_before` column existed.
- [x] Document starting Horizon at login in `README.md`, including where its Tailscale name goes.

## Validation

Use disposable private directories and fictional records. Before replacing the existing behavior, set up the Python 3.11 environment and dependencies in `README.md`, then run the baseline in that environment.

```sh
python -m unittest discover -s horizon/tests -t .
```

| Existing evidence in `horizon/tests/` | Use during the rebuild |
| --- | --- |
| `test_crud.py`, `test_rules.py` | Preserve identity through edits and moves. Check v1 completion, removal and deadline rules explicitly where Python differs. |
| `test_reminders.py` | Preserve registry behavior and add the leap-year cases below. |
| `test_migrate.py`, `test_cli.py`, `fixtures.py` | Exercise original list shapes, metadata and snapshot recovery. Add SQLite records with timed deadlines, flagged contacts and annual dates. |
| `test_api.py` | Carry forward validation and persistence checks through real HTTP requests against Go. |

Once the Go module exists, run its tests from the module root. Compare clock-driven rules with continuous operation and with restarts. Exercise writes against real disposable SQLite databases.

```sh
go test ./...
```

Add and document repeatable frontend type-check, test, build and browser commands when choosing the tooling. Run them against the built app with two independent sessions and semantic controls. Verify keyboard alternatives, the phone layout and the web app manifest there. Record the owner's results separately from browser automation.

CI runs the Python, Go, frontend and browser checks through `scripts/check.sh`, and repeats the browser tests in WebKit, the engine Safari uses. WebKit is not iPhone Safari; the real iPhone is checked in p7r4m2qd.

An agent can complete everything except these checks, which need the owner. List each one under `## Not tested` with exact steps and the expected result.

| Owner check | Why an agent cannot do it |
| --- | --- |
| Install the app on the desktop and open it from its icon | Adds an app to the owner's own browser and Mac |
| Restart the Mac and confirm that Horizon comes back | Closes the owner's work, and only they can log in |
| Confirm the planner is comfortable for daily use | Needs human judgment |

Port 8790 on the owner's Mac serves their real, private tasks. Every check by an agent uses another port, a new data directory and made-up data.

### Cards, dates and review

| Scenario | Expected result |
| --- | --- |
| Start the rebuilt app without Python and use both clients against one service | Both show the same saved tasks after refresh. A single rollover produces one history event per eligible task. |
| Move an undated task from Month to Week to Tomorrow | One active task, the same ID and no deadline. Earlier cards show only move notes. |
| Let Tomorrow become Today at midnight | Same task and date, no move note, no rollover count and no extra history event. |
| Complete a weekly task with a project label | It stays on that week’s card with the completed work. Undo restores it with the same ID and label. |
| Highlight two of five items and rearrange them | Highlighted work comes first in its own order and stays highlighted across rollover. |
| Highlight a task, drag another in among the highlighted ones, then drag the first below the rest | The second gains the highlight and the first loses it. Both keep their place after a refresh. |
| Let a task with a timed deadline come within 12 hours | It is highlighted and goes first without an action. Dragging it below ordinary work is not offered. |
| Drag a task from Today onto each other tab, with a mouse and by touch | A copy follows, the tab lights up, the task moves once and Undo returns it. |
| Drop a task due soon on Someday, choose Remove deadline, then Undo | It returns to its old place on Today with its deadline and any review question. Neither card shows a move note. |
| Press Escape during a drag | Nothing moves and no history event is recorded. |
| Open This Week with tasks on tomorrow and a later day | Both are listed with their day and counted. Today's tasks are not. Completing one there completes it on its own card. |
| Step back to past cards and reopen tasks completed on last Tuesday’s, last week’s and last month’s cards | They return to Today, This Week and This Month, each once, with the same ID and a carryover count of zero. |
| Complete in the phone-size session and undo in the desktop session | The struck-through item sits at the bottom of the card. Undo restores it once. |
| Choose a future Friday and leave another item on Someday | Friday’s card holds one task. The undated item stays on Someday through month end without prompting. |
| Cross three weekly and three monthly boundaries with unfinished work | Each card rolls silently twice, then prompts once. Optional reviews remain accessible. |
| Advance a monthly task through seven days, two days, due date and overdue | It moves to Week, then Today, with reasons. Due and overdue warnings appear without duplication. |
| Explicitly schedule Thursday for a Friday deadline | No early move on Wednesday. An unfinished task is due on Friday with its priority marks intact. |
| Leave Monday’s task unfinished through Thursday | Tuesday and Wednesday are silent. Thursday gives one review, even with both devices open. |
| Try each review action on separate tasks | Keep retains Today, Defer moves once. Choose another card leaves one active task on the selected card. Remove archives. Keep and Defer each start a fresh count. |
| Carry a task over twice on Today, move it to This Week, then cross three weekly boundaries | The first two weekly carryovers are silent. The prompt appears at the third, with no earlier prompt from the daily count. |
| Carry a monthly task over twice, then let a deadline rule move it to This Week | The next weekly carryover is silent. |
| Review a weekly and a monthly task at their third carryover | The weekly task offers Keep this week and Defer to This Month. The monthly task offers Keep this month and Defer to Someday. A monthly task whose deadline is within seven days asks before going to Someday. |
| Ignore Thursday’s prompt through Sunday, then return after ten days | That task remains available with one quiet review indicator and no repeated prompt. Other eligible tasks show one consolidated review based on elapsed periods, with one entry each. |
| Move a task due tomorrow from Today to This Week, then refresh | The task stays on Week with one linked warning on Today. |
| Open both devices in different time zones across Sunday night | Both roll over together at Monday midnight in the planning zone. |
| Move a task past its deadline, or to Someday when it is due in five days | It asks first. Cancel leaves both dates intact. Override keeps the deadline, the task stays there and Today warns. Only explicit deadline editing changes the deadline. |
| Put a task due in 20 days on Someday | No question, and nothing on Today. It moves to This Week seven days ahead and to Today two days ahead. |

### Dependencies and availability

| Scenario | Expected result |
| --- | --- |
| Cross a daylight saving change with a calendar delay and a 24-hour delay | The calendar rule uses the target local date. The hourly rule unlocks after exactly 24 hours. |
| Reopen and complete a prerequisite during a delay | The earlier timer cannot unlock the dependent. The new delay runs in full. |
| Release Tuesday’s task on Thursday and ignore the scheduling prompt | Newly available keeps one link until scheduling. Choosing Friday leaves one active task there. |
| Cross midnight with a running server, then simulate several days asleep | Both devices agree on the date, with no duplicate rollover or review. Completed tasks stay behind. |
| Run the same ten days continuously and after a pause with a delay expiring midweek | Both runs agree on the release date, eligible carryovers and pending review. Reopening both clients causes no extra events. |
| Create a dependent inline and link another by drag or phone menu | Both wait for the same prerequisite and unlock once on completion. A circular link fails without changing either task. |
| Block a task across three days and approach its deadline | It stays on the original card behind its prerequisite. Today shows the warning. The actionable count excludes it and no rollover accrues. |
| Complete one of two requirements and wait 24 hours | The other requirement still blocks the task. Release only after both and the full delay, even across a server restart. |
| Open the queue of a task that others wait for, directly and indirectly, on several cards | Every waiting task is listed once, nearest first. |
| Reach Friday’s external check-in and later mark the estimate received | The reminder leaves the task blocked. Manual resolution clears only that condition. |
| Unlock current, future and undated work | Current work becomes actionable, future dates stay put and undated work offers scheduling. |
| Reopen a prerequisite with finished and unfinished dependents | Only unfinished dependents block again. |
| Cancel removal, then try release, remove and replace separately | Cancel preserves all links. Each confirmed choice affects only the selected work and retains unrelated conditions. |

### History, migration and recovery

| Scenario | Expected result |
| --- | --- |
| Inspect Monday’s task after two silent moves, Thursday review and deferral | The history separates automatic moves from the owner’s single deferral and preserves the sequence after restart. |
| Interrupt a change that releases two dependents before commit | No task or event changes. A retry completes the prerequisite and releases both once. |
| Lose a successful reply, restart the service and manually retry | The retry acknowledges the original action despite its earlier revision. One change and its history survive. Back up after commit and verify the same result on restore. |
| Open a filled-in database made before the `contacted_before` column existed | It is backed up, then upgraded with every task, person and history event intact. |
| Clear history after a lost reply, then retry the original action | Neither the change nor cleared events reappear as new work. |
| Retry creation after permanent erasure | No task, text, history or former-card note returns. |
| Migrate a fictional database and test rollback | Original tasks, IDs and reminders remain recoverable. History starts with known facts. |
| Rehearse migration with a recent committed write still in the SQLite write-ahead log, then repeat the import | The destination includes that write and preserves IDs, order, marks, timed dates and registry values once. |
| Migrate a birthday whose `@MM-DD` date is only in its text | The birthday keeps its name, month and day. The migration report names the correction. |
| Include an unknown list or interrupt migration | Report the discrepancy or failure. Leave the original usable and the incomplete destination inactive. |
| Archive a task, restore it, then cancel and confirm permanent deletion | Archive stops reminders and preserves history. Restore recovers the task. Cancellation changes nothing. Confirmation clears live references and history. |
| Export fictional data, clear one history, then clear all | Export contains the original records. Clearing one leaves others intact. Clearing all preserves current tasks, counters and active delays. |
| Trigger daily, manual and pre-migration backups, then advance the clock | All three contain tasks and history. Each expires after 30 days. |
| Restore while another program has the database open, or recover into a folder with leftover database log files | It is refused with the reason, and nothing changes. |
| Inspect backups after deletion and attempt an older restore | Show expiry before erasure. Restoring requires confirmation and cancellation leaves live records intact. |

### Reminders

| Scenario | Expected result |
| --- | --- |
| Check a February 29 birthday from February 26 through March 1 in 2027 and 2028 | Remind on February 26 and 28 in 2027 and February 27 and 29 in 2028. March 1, 2028 computes the next occurrence without error. The stored birthday remains February 29. |
| Mark a January 2 birthday contacted | Before it is marked, prompts appear on December 31 and January 2 only, not on January 1. Marking it clears this occurrence. The next annual reminder survives. |
| Set the lead time to five days for a January 2 birthday | The advance reminder appears on December 28 and the contact prompt on January 2. |
| Flag a contact for follow-up | The daily reminder names the contact once and sends no message. |
| Mark a contact and a birthday as contacted, refresh, then undo both | They stay with the completed work, then return as reminders. The next birthday is unaffected. Undoing a contact that had no reminder creates none. |

### Devices and access

| Scenario | Expected result |
| --- | --- |
| Save conflicting edits on phone and desktop | The second client retains its draft and sees the first save. |
| Reorder a card on desktop, then submit an older order from the phone | No partial reorder. The phone shows the latest order and offers reconciliation. |
| Create on phone, edit on desktop and complete on phone | After refresh, both devices show the edit and one completion. |
| Use both clients with no AI credentials or model service | Capture, scheduling, waiting, review, reminders and history work without chat or model requests. |
| Disconnect while saving and retry after reconnecting | The draft survives while the page stays open. No automatic replay occurs. Manual retry yields one saved task. |
| Install on desktop and launch from the app icon | Horizon opens standalone and shows the same tasks as the browser. |
| Try an unexpected host and check the Mac’s listening address | The service rejects the host and listens only on loopback. No public sharing is enabled. |
| Submit a write from an unrelated website | The request fails and the original task remains unchanged. |
| Inspect browser caches after accessing tasks | No personal API response persists. |
| Start v1 with default settings while the Python API runs and `HORIZON_DATA_DIR` is set | Each uses its own port and data directory. The Python database is unchanged. |
| Point v1 at a directory holding a Python store | It refuses to start, explains why and changes nothing. |
| Inspect generated files and outbound requests during a fictional session | No session data enters the checkout or reaches an external suggestion service. |

## Documentation impact

| Document | Update |
| --- | --- |
| `README.md` setup and recovery | Distinguish the current Python setup from v1. Cover the single writer, status of legacy readers, Go and React builds and checks, reversible SQLite migration, private Mac hosting and desktop installation. Phone access is described there too, but checking those steps belongs to p7r4m2qd. |
| `README.md` daily use and privacy | Explain card controls, the planning zone, rollover, reminders, dependency delays, external check-ins, connection failures, manual retry, conflicts, history retention, erasure and backup recovery. |
| `config.example.yaml` | Keep supported settings and fictional examples in sync while YAML remains in use. Identify any settings that apply only to the original Python installation. |

## Consumer inventory

Searched the owner's project folders, LaunchAgents and user crontab for the planner's file and command names. No live list was read.

| Consumer | Uses | State |
| --- | --- | --- |
| Generated dashboard and its live refresh script | Rendered `.md` lists | Code found; the owner no longer uses it |
| Morning and evening briefing agents | Rendered lists to read, the command line to write | Described in their instructions; the owner no longer uses them |
| Other callers of the command line or HTTP API | Commands or port 8765 | None found |

V1 renders no Markdown. None of these holds up v1 or removing the Python planner.

| Python example | V1 |
| --- | --- |
| Stable identity through edits and moves; validation and persistence over HTTP | Kept |
| Completion moves an item to Today; removal deletes the row | Replaced: completion stays on the intended card, removal archives |
| One deadline window into Today | Replaced: seven days to This Week, two days to Today, with an override |
| Birthday tiers and unhandled February 29 | Replaced: two reminders, February 28 in other years |
| Contact flags, list metadata, timed deadlines | Kept; metadata is retained as original material |

## Decision Log

| Decision | Alternatives | Why |
| --- | --- | --- |
| Planning rules run on an in-memory copy of the state and the store saves the difference in one transaction | Rules as SQL updates | Rules stay independent of SQLite and test with a controlled clock. The data is small enough to load per action |
| A card's revision is a fingerprint of its visible order | A counter per card | Automatic moves and releases change it without extra bookkeeping |
| Restoring a removed task from Settings does not bring back dropped waits, and says so. Immediate Undo still brings them back | Reattach them once both tasks are back | The record does not say whether a wait was dropped with both tasks or released on purpose, so reattaching could block work the owner had freed |
| User decision, 2026-12-29: simplify the interface. A filled highlight replaces circling and also marks near deadlines, numbers and the Completed heading go, reminders use checkmarks, deadlines read relative to now, and waiting tasks open from the task they wait for instead of a Waiting section | The earlier circles, numbers and Waiting section | The owner found the screens too busy |
| User decision, 2026-12-29: This Week also lists the week's later days, except today | Only tasks placed on the week itself | The owner wants one view of the rest of the week |
| User decision, 2026-12-29: one card at a time on desktop too, with tabs | Four cards side by side | The owner wants to focus on one list at a time |
| User decision, 2026-12-29: highlighted tasks always come first | Highlight without moving | The owner asked for it. This includes tasks highlighted by a close deadline |
| Dragging a task across the edge of the highlighted group changes its highlight | Refuse the drop | Otherwise the row jumps back to where it was |
| User decision, 2026-12-29: a task can be dragged onto a tab, and looks as if it moves | Moving only from the menu | The owner asked for it. The lit tab, the message and Undo were added so a drop on a hidden card is clear |
| People marked contacted stay with Today's completed work, with Undo. This adds the `contacted_before` column to the database, so an older build cannot open an upgraded one | Remove the row | The owner reported that a ticked item vanished. The column keeps the earlier contact date that Undo restores |
| Someday holds dated work silently until a deadline rule calls for it. Moving dated work there asks only once a rule would | Warn on Today every day | The owner objected to Someday work showing on Today, 2026-12-29 |
| A task stores what its last move replaced, and Undo restores it by the move's action | Undo as a second move from the screen | A second move lost the place, the review and a removed deadline. Keeping it in the database lets Undo work after a restart |
| Undoing a removal leaves a task that waits again on the card where its deadline brought it | Also store and restore the cards of every freed task | It happens only when the deadline is close, history shows the move, and nothing is lost. A waiting task on a nearer card is easy to move back |
| User decision, 2026-12-29: Horizon replaces the Python planner, and `horizon/` can go | Run both | The owner now keeps real tasks in Horizon. When to remove the folder is not decided |
| User decision, 2026-12-29: Horizon starts when the owner logs in, on this Mac | Start it by hand | The owner asked for it. The login item runs an installed copy of the program, so a new build has to be installed before it takes effect |
| User decision, 2026-12-29: the dashboard and the morning and evening briefings are no longer used, and nothing more is expected to be needed from the Python planner | Replace them, or import first | The owner said so |
| User decision, 2026-12-29: bring this plan up to date first. Larger breaking changes go in a separate plan | Build them into v1 | It keeps a working version to return to. The owner has not yet described those changes |
| User decision, 2026-12-29: Tailscale and all access from other devices move to a separate plan, “Use Horizon from your phone over a private connection” (p7r4m2qd). Its owner checks (private access, refused devices, the real iPhone) left this plan's Not tested list | Set it up before approving v1 | The owner wants to prioritize it later |
| The code and README steps for allowing an extra address name stay in v1 | Remove them now and add them back later | They are tested and off by default, and the later plan needs them |
| A retry that a newer saved change to the same task or person followed always asks | Merge the two by field | Merging missed cases, such as a move that also sets a deadline. Asking covers every kind of change |
| No service worker | Cache the app shell | Nothing personal can persist, and offline use is a separate plan |
| Deadline rules run before rollover at midnight | Rollover first | A task moved by a deadline starts its new card without inheriting a count |
| Carried work goes above work already planned for the new day | Append it | It keeps the owner's priority order |
| Blocked tasks on ended cards appear in a collapsed list on Today | Leave them only on the past card | Otherwise no current card would show them |
| Moving dated work against the rules holds it there until it is rescheduled or its deadline changes | Hold it for one day | Matches the rule for Week, Month and Someday |
| Imported completed items sit on the card of the day they were completed | Reconstruct intended dates | Never invents history |
| The import stops for unplaced lists and incomplete records, answered with `--place` and `--accept` | Guess a card | The plan forbids guessing |
| A review prompt turns quiet the day after it was first shown | Turn quiet at the next midnight regardless | A prompt nobody saw is not used up |
| Port 8790 and `HORIZON_V1_*` names | Reuse the Python names | The two planners can run side by side |
| Browser tests for dates use a separate test server with a movable clock | A hidden clock option in the real service | The delivered program has no test control |

## Not tested

- [x] Horizon installs on the desktop. Open http://localhost:8790 in Chrome and choose Install in the address bar, or in Safari choose File, then Add to Dock. Open it from its new icon. Expected: it opens in its own window without browser controls or a login, and shows the same tasks as the browser. Needs a person: it adds an app to the owner's own browser and Mac. — Confirmed by the user 2026-12-29: "yes, it opens in its own window with the same tasks". The app was installed earlier; the owner opened it from its icon with 0929396 running.
- [x] Horizon comes back after the Mac restarts. Restart the Mac, log in and open http://localhost:8790. Expected: it opens with the same tasks, without starting anything by hand. Needs a person: restarting the Mac closes the owner's work, and only they can log in. — Run by the user 2026-12-29 at 0929396: restarted the Mac and logged in → the Mac started at 20:36, the login item started Horizon at 20:37 on its first run, and it answered at http://localhost:8790. Confirmed by the user 2026-12-29: "Yes, same tasks".
- [x] The planner is comfortable to use through a real day. The owner keeps real tasks in it, so judge from actual use. Expected: adding, checking off, dragging and reordering feel quick, text is easy to read in light and dark, and nothing needed daily is hard to find. Needs a person: it is a human judgment of feel. — Confirmed by the user 2026-12-29: "Yes, it's comfortable".

## Review

### Findings

- [x] A retried change the service refused lost its typed text — fixed (efca189)
- [x] Two questions at once: the second replaced the first and left the app busy — fixed (efca189)
- [x] Quick menu actions raised a false "Changed on another device" — fixed (efca189)
- [x] A typed check-in date saved after the first digit — fixed (efca189)
- [x] A typed "Go to date" moved to the wrong week — fixed (efca189)
- [x] Keyboard focus was lost after dialogs and after completing a task — fixed (efca189)
- [x] Pending day delays kept the old midnight after a time zone change — fixed (efca189)
- [x] Two birthday text shapes stopped the import without an explanation — fixed (efca189)
- [x] Moving the planning zone west hid that day's work until the next day — fixed (fa5b3d5)
- [x] Refusals and notices were hidden behind an open dialog — fixed (fa5b3d5)
- [x] A save that never got an answer was invisible and never timed out — fixed (fa5b3d5)
- [x] Newly available tasks did not show an overdue deadline — fixed (fa5b3d5)
- [x] A review prompt could not turn quiet twice in one open page — fixed (fa5b3d5)
- [x] A review prompt counted as seen on a hidden phone tab — fixed (fa5b3d5)
- [x] Typed text was lost when stepping to another card — fixed (fa5b3d5)
- [x] An edit was lost when another device removed the task — fixed (fa5b3d5)
- [x] Dropping a task on one on a later card did nothing — fixed (fa5b3d5)
- [x] Unsaved changes could not be retried from inside a dialog — fixed (fa5b3d5)
- [x] Keyboard focus was lost after reminders and Undo — fixed (fa5b3d5)
- [x] A failed restore recovery could replace the original with an empty database — fixed (fa5b3d5)
- [x] An accepted unreadable timestamp was stored as no time — fixed (fa5b3d5)
- [x] A dropped mark on an imported birthday was not reported — fixed (fa5b3d5)
- [x] The deletion notes left out the import report — fixed (fa5b3d5)
- [x] A late "Contacted" answer silenced next year's birthday reminder — fixed (04f75b5)
- [x] A task moved past This Week showed no warning for a deadline three to seven days away — fixed (04f75b5)
- [x] Undoing a removal moved waiting and newly available tasks to Today — fixed (04f75b5)
- [x] Today's prompts stayed hidden overnight after stepping to a later card — fixed (6a591ee)
- [x] Work that came back while blocked was offered as newly available — fixed (6a591ee)
- [x] Blocked work showed no warning for a deadline three to seven days away — fixed (6a591ee)
- [x] The Tailscale check expected an empty Funnel status — fixed (6a591ee)
- [x] Ticking a second task while the first was saving did nothing — fixed (16e1c74)
- [x] A completion without a recorded date was shown as completed today — fixed (16e1c74)
- [x] A restore while another program had the database open reported success and could leave a damaged planner — fixed (7028e80)
- [x] Undoing a drop on a tab lost a deadline removed on the way — fixed (7028e80)
- [x] Undoing a drop on a tab lost the task's place and review, and left a move note — fixed (7028e80)
- [x] Undoing a contact created a reminder that was not there before — fixed (7028e80)
- [x] Work released after its card ended was listed twice on Today, and "Keep today" scheduled nothing — fixed in review (afb4a91)
- [x] Undoing a move took back a deadline set in a review — fixed in review (afb4a91)
- [x] A wait dropped with a removed task kept its old release time — fixed in review (afb4a91)
- [x] Undoing a contact after a conflict had no test — added in review (986bab9)
- [x] Permanently deleting an imported task left its original text in the database and in exports — fixed in review (ef201ee)
- [x] A slow save closed its form and discarded what was typed since — fixed in review (217d7c6)
- [x] An import copied the source before it held the directory — fixed in review (ef201ee)
- [x] Two changed behaviors had no test: the offline warning after an old answer, and recovery holding its directory — added in review (217d7c6, ef201ee)
- [x] A form took an edit that could not be saved for saved, so discarding it lost the wording still on screen — fixed in review (0929396)
- [x] Retrying an unsaved edit put old wording back over a newer saved one — fixed in review (0929396) only where the newer edit covered every field; the rest is below
- [x] Saving a task discarded a date or wait typed in the same dialog — fixed in review (0929396)
- [x] Retrying an unsaved edit still puts back an old value when a newer saved edit covers only some of its fields (`web/src/replaces.ts`) — fixed in review (43fdcd9, 07bae13)
- [x] Retrying "Remind me" for a contact undoes a rename saved since, because the switch also sends the name (`web/src/People.tsx`) — fixed in review (43fdcd9)
- [x] Retrying an unsaved check-in date or wait puts it back over a newer saved one (`web/src/replaces.ts`) — fixed in review (43fdcd9)
- [x] The task form says a date or wait is not saved when it was only opened, or was changed back (`web/src/TaskDetails.tsx`) — fixed in review (43fdcd9, 07bae13)
- [x] A retried deadline or move could undo a deadline that a newer move or edit had set — fixed in review (07bae13): any retry that a newer saved change followed now asks first
- [x] An unsaved birthday date left the list when only the name was saved after it — fixed in review (07bae13)
- [x] A conflict over a check-in date showed neither date — fixed in review (07bae13)

### Verification

- Validation pass 1 at 6b71a2a (fresh-context subagent): 1 blocking, 7 actionable, 6 notes. All were fixed, notes included.
- Validation pass 2 at efca189 (fresh-context subagent): 4 blocking, 11 actionable, 5 notes. All were fixed, notes included.
- Validation pass 3 at fa5b3d5 (fresh-context subagent): 1 blocking, 2 actionable, 4 notes. All were fixed, notes included.
- Validation pass 4 at 04f75b5 (fresh-context subagent): 0 blocking, 4 actionable, 4 notes. All were fixed, notes included.
- Validation pass 5 at 6a591ee (fresh-context subagent): 0 blocking, 2 actionable, 4 notes. All were addressed, notes included.
- `scripts/check.sh` at 1bde908, with the interface audit, added tests and CI workflow merged in: Python 85 tests, Go vet and tests, 4 unit tests and 64 browser tests passed.
- `scripts/check.sh` at 06776de: Python 85 tests, Go vet and tests, 8 unit tests and 81 browser tests passed. The new upgrade test was also seen to fail when the upgrade dropped links.
- GitHub CI at a070408, with the redesign: `scripts/check.sh` and the browser tests in WebKit both passed.
- GitHub CI at 06776de: `scripts/check.sh` and the browser tests in WebKit both passed.
- Validation pass 6 at 06776de (fresh-context subagent): 1 blocking, 3 actionable, 4 notes. All were fixed, notes included. Each new test was seen to fail with the old behavior put back.
- `scripts/check.sh` at 7028e80: Python 85 tests, Go vet and tests, 8 unit tests and 82 browser tests passed.
- GitHub CI at 7028e80: `scripts/check.sh` and the browser tests in WebKit both passed.
- Validation: clean on pass 7 at 7028e80 (fresh-context subagent), with 0 blocking, 0 actionable and 3 notes. It also ran 250 randomized sequences of about 90 steps against the real rules and storage, killed a running service after 564 confirmed writes and found all of them, and imported databases made by the Python planner.
- Two notes were fixed at 8261cf9, after the clean pass, so no validation pass covered them: recovery now refuses a folder that holds only the original an interrupted restore set aside, and Undo no longer repeats a conflict that was already answered. The new browser test failed without its fix. The third note is a Decision Log entry.
- `scripts/check.sh` at 8261cf9: Python 85 tests, Go vet and tests, 8 unit tests and 83 browser tests passed.
- GitHub CI at 8261cf9: `scripts/check.sh` and the browser tests in WebKit both passed.
- Validation pass 8 at 8261cf9 (fresh-context subagent): 0 blocking, 1 actionable, 3 notes. All were fixed, notes included.
- GitHub CI at 986bab9: `scripts/check.sh` and the browser tests in WebKit both passed.
- Validation pass 9 at 986bab9 (fresh-context subagent): 1 blocking, 1 actionable, 2 notes. All were fixed, notes included. The blocking one came from a fix made in this review. Each new test was seen to fail with the old behavior put back.
- GitHub CI at 217d7c6: `scripts/check.sh` and the browser tests in WebKit both passed.
- Validation pass 10 at 217d7c6 (fresh-context subagent): 0 blocking, 1 actionable, 2 notes. All were fixed at 0929396, notes included. With 0 blocking after pass 8, the soft pass limit ended the loop here, so no validation pass covered those last fixes. All 103 browser tests and 11 unit tests passed on them.
- GitHub CI at 0929396: `scripts/check.sh` and the browser tests in WebKit both passed.
- At the owner's request on 2026-12-29, the copy they use every day was updated from 8261cf9 to 0929396, so the owner's checks under Not tested run on the reviewed version. A backup was taken first. Every stored table was identical before and after the restart (17 tasks, 31 history entries). The earlier program is kept as `~/.local/bin/horizon.8261cf9`.
- Validation pass 11 at 0929396 (fresh-context subagent), run because the scope changed and the last fixes had no pass: 2 blocking, 2 actionable, 5 notes. All were fixed at 43fdcd9, notes included.
- GitHub CI at 43fdcd9: `scripts/check.sh` and the browser tests in WebKit both passed.
- Validation pass 12 at 43fdcd9 (fresh-context subagent): 2 blocking, 3 actionable, 2 notes. All were fixed at 07bae13, notes included. Pass 12 is the hard limit, so the loop ended here and no validation pass covered those last fixes. All 114 browser tests and 15 unit tests passed on them, and the six browser tests for them were seen to fail at 43fdcd9.
- GitHub CI at 07bae13: `scripts/check.sh` and the browser tests in WebKit both passed.
- The owner's checks under Not tested ran on 0929396. The later fixes change only what happens after a failed save, the conflict dialog and connection messages, so they were not repeated.
- Approval: asked on 2026-12-29 whether they approve this plan at commit 07bae13, having been told that no independent review covered the last fixes, the owner answered "I approve it".

### Result

- Status: complete
- Reviewed implementation commit: 07bae1323e12182d7ed4f2b4a2af2cd3cd305545
- Base commit: 98fe5704b8b6c0b8a882dd5c7699f1176238a13d

### Approval
- Decision: approved
- Reviewed implementation commit: 07bae1323e12182d7ed4f2b4a2af2cd3cd305545
- Confirmed by: human

## Completion summary

Closed on 2026-12-29. Horizon v1 is in `main` through pull request #1: a private planner that runs on the owner's Mac, with cards for days, weeks, months and Someday, deadlines, carryover reviews, tasks that wait for others, birthdays and contacts, a private history, backups, and an import from the Python planner. It works without AI.

Left out on purpose: opening Horizon from a phone (p7r4m2qd), working offline, and removing the Python planner in `horizon/`, for which no date is set.

## Verification

- Approved commit: 07bae1323e12182d7ed4f2b4a2af2cd3cd305545. The approval was still fresh at close, with no later commits on the branch.
- Absorbing commit: 5621427914ee32de12352631a6dece180617cb6e
- The merged files are identical to the approved ones (`git diff 07bae13 5621427` is empty), and `horizon/` is unchanged from before v1.
- Tests: GitHub CI run 52661749348 on the absorbing commit passed both jobs, `scripts/check.sh` (Python, Go, client and Chromium browser tests) and the browser tests in WebKit.
- Review at close: the fixes in 07bae13, which no earlier validation pass covered, were read together with the retry code they change and their tests. No findings. The session that closed the plan did this, so it is not an independent review. The rest of the code was covered by the 12 validation passes under Review and was not read line by line again.
- Docs of record: `README.md` and the header of `config.example.yaml` were read against this plan, and the README's options, access rules and conflict messages against the merged code. No drift found. The Tailscale steps were not run; they belong to p7r4m2qd.
- Not verified: the owner's daily copy still runs 0929396, so the last fixes have been exercised by automated tests only, not in daily use.

## Follow-up discussion after using v1

Return here only once the owner has used Horizon through a real day. Start with friction observed in that workflow. Everything below is undecided. None of it is required for v1 acceptance, architecture or delivery.

| Topic | Questions for the later iteration |
| --- | --- |
| Conversation | Would natural-language capture, conditional planning, recall or bulk rescheduling save time? Should chat open over a card, beside it or on its own screen? |
| Initiative | Respond only when asked, volunteer suggestions or reorganize within agreed limits? Consider optional morning, daytime, evening and weekly reviews. |
| Proactive prompts | Would warnings about overloaded days, neglected tasks, blocked deadlines, tasks that unlock others, grouped errands or forgotten contacts help? How often should Horizon challenge a plan? |
| Adaptive suggestions | Can completion counts, postponements, highlighted tasks, weekday patterns, deadline habits and suggestion feedback support useful advice? What evidence is enough? Duration estimates would need additional data. |
| Authority | Which reads, summaries and explicit single-task requests could run immediately? Which priority changes, bulk moves, removals and permanent deletions need previews, confirmation or restrictions? |
| Personal memory | Should Horizon remember preferences such as free Sundays separately from task history? How would the owner inspect, correct or erase them? |
| Model and privacy | Compare local, hosted and hybrid processing for hardware, cost and data exposure. Decide what may leave the Mac, if anything. |
| Voice | Would iPhone dictation help with capture and conditions? Is spoken output useful? |

### Possible scenarios for evaluating a later assistant

| Example request | Behavior to consider |
| --- | --- |
| “Move everything nonurgent out of tomorrow.” | Preview the exact tasks and explain exclusions. Cancellation would leave the cards unchanged. |
| “When the estimate arrives, remind me to compare quotes. Check on Friday if it hasn’t arrived.” | Propose an external condition and a separate check-in using the planner’s existing rules. |
| “When did I last contact Alex?” | Distinguish a recorded contact from a reminder. Ask which Alex if ambiguous. |
| “Why do you think tomorrow is overloaded?” | Cite observed history and uncertainty. Let the owner dismiss the suggestion without hiding deadlines. |

If the owner chooses to explore this, discuss using the same task operations as the cards, logging assistant actions, offering undo where possible and distinguishing observations from guesses. Decide separately whether to retain conversations, accepted suggestions or dismissals.
