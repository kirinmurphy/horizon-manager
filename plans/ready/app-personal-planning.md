---
id: 6259697e
next_action: Run /plan-execute to record the existing planner’s behavior with fictional data, then build the online phone and desktop app.
blocked_by: []
depends_on: []
related: [xk8h19n5]
reviewed_commit: 98fe5704b8b6c0b8a882dd5c7699f1176238a13d
worktree:
case_study: write
---

# Horizon v1 on phone and desktop

## Summary

Horizon replaces a running paper list with private digital notecards. Plan at a desk and check things off on an iPhone. The first release must work end to end without AI. Fixed rules handle dates, priorities, dependencies and reminders. Revisit intelligence only after the owner has used the working planner.

## Goals

- Organize work by when the owner intends to do it. Capture a task with just its text and the current card.
- Keep daily use quick with one hand. Support the same actions on desktop.
- Preserve manual priorities, dependencies, deadlines and reminders across devices.
- Record behavior from the first use, even before any predictive features exist.

## Agreed product direction

| Area | Decision |
| --- | --- |
| Cards | Today, Tomorrow, any future date, weekly and monthly cards, and a permanent Someday list. Each open task lives on one card. |
| Moving work | Move the same task between cards. A former card can show where it went, without another checkbox. |
| Priority | Reorder freely, number near-term priorities and circle must-do items. Keep the intended day separate from a deadline that can raise urgency. |
| Projects | Entirely optional. Neither capture nor planning requires a project. |
| Unfinished work | Carry forward automatically twice. At the third carryover, ask whether the task is still a priority and offer deferral or removal. |
| Dependencies | Create a follow-up from a task or drag an existing task onto its prerequisite. |
| People | Keep a birthday list with advance reminders and prompts to contact people on the day. Support separate follow-ups. |
| Privacy | Keep a private history of task decisions from first use. All v1 workflows work without a model, provider account, Telegram or WhatsApp. |
| Architecture | Rebuild from scratch with a Go backend, a React and TypeScript interface, and private SQLite storage. |
| Access | Install one progressive web app (PWA) on desktop and iPhone. Host on the Mac over Tailscale with no separate Horizon login. |
| Portability | Use private SQLite storage outside the repository. Preserve the option of a future virtual private server (VPS) deployment and native iPhone client. |

## Current state

The Python core owns writes to SQLite and renders Markdown for readers. The command line and HTTP API expose task operations. The API in `horizon/api.py` defaults to localhost and has no built-in authentication.

| Existing behavior | Consequence for v1 |
| --- | --- |
| `horizon/rules.py` moves approaching deadlines into Today, skipping registries such as birthdays. | A dated project task can leave its project list. |
| `horizon/crud.py` records the current list on completion and keeps the task ID. | A previous move can obscure the original project. |
| `horizon/reminders.py` computes birthday and contact reminders from private records. | Preserve reminder behavior while fixing February 29 handling. On February 27, 2027 the Python function skips that birthday. On March 1, 2028 it raises a date error when looking ahead. |
| `horizon/db.py` keeps current task fields and list metadata. `horizon/store.py` writes a separate operation log. | The app needs a durable, ordered history of each task’s changes. |
| The store captures the date at initialization. The API reuses the store. | A running server must recognize a new day without a restart. |

The command line in `horizon/cli.py` supports moving tasks. The HTTP routes allow basic edits but lack move and reorder actions. This checkout has no Go module, frontend or phone walkthrough. Use the scenario below as the walkthrough.

| Existing contract | What the rebuild must account for |
| --- | --- |
| `horizon/repo.py` commits individual changes before the store finishes its rules, Markdown rendering and audit. | Go must save the effects of one action together, including automatic changes to other tasks. |
| `horizon/crud.py` moves completed items to Today and deletes removed rows. | V1 shows completion on the intended card and archives ordinary removals. Preserve the original ID in both cases. |
| `horizon/migrate.py` imports Markdown with fresh IDs. The CLI exports items grouped by configured list, omitting `list_meta`. | Neither path supplies a complete migration snapshot. Read a consistent copy of the original SQLite database with the matching list configuration. |
| `README.md` and `horizon/render.py` describe external readers of rendered lists. | The tracked code does not establish which are still in use. Inventory them before any switch. |

## Proposed design

The task rules below define v1. The notebook look, exact gestures and screen layout can evolve once the planner works. Defer subtasks and general recurring tasks until a concrete use case arises. Annual birthdays remain in scope.

### A running list on two screens

| Action | iPhone | Desktop |
| --- | --- | --- |
| Review | Open Today, switch cards with tabs | Compare Today, Tomorrow, This Week and This Month side by side |
| Capture | Type into a bottom input | Add directly to a card with the keyboard |
| Complete | Tap a large checkbox, with Undo | Click or use the keyboard |
| Prioritize | Drag to reorder, tap a menu to number or circle | Drag or use keyboard controls |
| Move or link | Choose a destination or prerequisite from a menu | Drag to a card to move, onto a task to link |
| Schedule | Pick any future date | Choose a date or move between cards |

Use this walkthrough on both devices with fictional records.

1. On the phone, add “Measure the office” to Today using only the text. Circle it.
2. On desktop, refresh, number the task and create “Order a desk” on Today as its follow-up.
3. On the phone, refresh and confirm only the measurement counts as actionable. Complete it to release the order.
4. On desktop, refresh and undo the completion. The order returns to Waiting. Check the history for one completion and one undo.

Keep basic actions available without precise gestures. Cross off completed work and move it to the bottom of the card, below Waiting. Preserve it in history when the period ends. Reopening returns the task to active status, subject to its prerequisites.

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

Someday holds unscheduled work indefinitely. It has no rollover or review pressure. The owner can pick a specific date directly, including dates beyond Tomorrow.

### Priority and deadlines

Number only the tasks the owner chooses. Renumber that subset after reordering. Circling is independent of numbering. Raise circled tasks to the top of actionable work, preserving their relative order. Carry circles and priority order forward until the owner changes them.

| Time remaining | Default rule for a dated task |
| --- | --- |
| Seven days | Bring longer-term work to This Week. |
| Two days | Bring it to Today. |
| Due today | Highlight the deadline. |
| Overdue | Keep a visible overdue warning until resolved. |

Apply the most urgent applicable rule without pushing an earlier plan back. Explain automatic moves and record them in history. Allow configurable thresholds. A future day explicitly chosen by the owner suppresses automatic moves through that day. For example, keep Thursday’s plan for a Friday deadline. If Thursday passes unfinished, resume the rules. Always show due and overdue warnings.

Warn before scheduling beyond the deadline or moving dated work to Someday. Show the conflicting dates and offer **Move anyway**, **Change deadline** or **Cancel**. Honor the override without changing the deadline unless the owner edits it. Keep the warning visible on Today. If the owner manually defers a task to Week, Month or Someday inside the automatic move window, keep it there until the owner reschedules or changes the deadline. Continue showing the warning on Today. Blocked work follows the Waiting rules below.

### Carryover and review

| Morning | Example for “Research a laptop” |
| --- | --- |
| Monday | Add it to Today. |
| Tuesday | Carry it forward once, silently. |
| Wednesday | Carry it forward a second time, silently. |
| Thursday | Show it once on Today with “Is this still a priority?” |

Offer **Keep today**, **Defer to This Week**, **Choose another card** and **Remove**. Preserve relative order, marks and deadlines through rollover. Never roll completed tasks forward or remove work without an explicit choice. For weekly and monthly cards, carry unfinished work forward silently twice and prompt on the third carryover. Let the owner review each week or month voluntarily without waiting for the third rollover.

Keep or Defer resets the carryover count. If the owner ignores the prompt, keep the task available with a quiet review indicator. Carry it forward without prompting again while that review is pending.

Use one configurable planning time zone for both devices, initially the Mac’s zone. Days start at local midnight and weeks on Monday. Traveling with the phone does not change the planning zone. Count elapsed calendar boundaries in the owner’s planning time zone, including periods the app was closed. Count only eligible periods on the relevant card. Process each transition once even when both devices open together. After ten days away, present one consolidated review of outstanding decisions with each task listed once. Skip completed and archived work and pause counting while blocked.

Go reconciles elapsed time on startup, on wake or the next request, and while the service runs. Process missed deadlines, delay expirations and period boundaries in time order using the same rules as a continuously running service. Save progress with the changes so a restart can resume safely. Recheck the planning date on screen refresh and resume.

### Conditional work

“Measure the office” must finish before “Order a desk” and “Order shelves.” Creating a dependent from the measurement task and dropping an existing order onto it create the same relationship. Preview “Order a desk waits for Measure the office” to make the direction clear.

Support several prerequisites per task and several dependents per prerequisite. Prevent self-links and cycles. A blocked task stays on its intended card in a collapsible Waiting section above completed work. Exclude it from actionable counts and pause its rollover counter. When a deadline approaches, keep the task in place and surface a linked warning on Today. Show the blocker and offer follow-up, resolution or deadline editing. The warning adds no second task and cannot bypass prerequisites.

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

Keep birthdays in an annual list. Observe February 29 birthdays on February 28 in non-leap years, preserving the original birthday. For a January 2 birthday, show an advance reminder on December 31 and a contact prompt on January 2. Marking someone contacted clears that occurrence and preserves next year’s birthday. Show flagged follow-ups separately. Start with in-app reminders and leave lock-screen details off.

### Private behavioral history

Keep the current task and a small history table in the same private SQLite database. The current task drives the cards. History answers questions such as “How often did I choose to put this off?” Distinguish automatic carryovers from deliberate deferrals.

| Record | Example or purpose |
| --- | --- |
| Stable task ID, event ID and order | Follow one task through moves and distinguish retries from new actions. |
| Time and planning date | Associate an event with the correct local day. |
| Action and source | Distinguish a deliberate owner action from a rule that ran automatically. |
| Relevant old and new values | Preserve card dates, priority, circle, deadline, dependency or status changes. |
| Review outcome | Distinguish Keep, Defer and Remove from simply seeing a prompt. |

Record creation, edits, moves, reordering, marking, linking, unlocking, rollover, explicit review choices, completion, undo and removal. Record external resolution, check-ins and delay expiry. Store only the fields needed to explain the action. Avoid duplicating task text or contact details in history. Record no inferred past actions for imported tasks.

Save the change and its history together or neither. Retrying a request must never create an extra change or event. Keep history indefinitely by default. Store current operational facts such as the rollover count and outstanding delays independently so clearing history leaves the planner working.

| Owner action | Result |
| --- | --- |
| Remove | Archive the task, stop its reminders and rollover, preserve its history and support immediate Undo or later restoration. |
| Delete permanently | Require explicit confirmation in task details. Erase the task, its history and former-card references from active storage. Resolve dependent links before deleting. |
| Inspect or export | Show a task’s full retained history and allow private data export outside the repository. |
| Clear history | Allow clearing one task’s events or all behavioral history. Show the scope before confirmation. Keep current tasks and their rules intact. |

Back up tasks and history together in private storage daily, on demand and before each database migration. Retain managed backups for 30 days. Restore only after confirmation. Disclose backup expiry before permanent erasure. Explain that older backups and separate exports can still contain removed data. Show the backup date and warn before restoring an older copy that could bring erased records back.

### Private access from phone and desktop

Start with one copy of the data on the owner's Mac. Open Horizon over [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) without a separate Horizon login. Tailscale authenticates devices and users. Limit service access to the owner's intended devices and verify the effective policy before loading personal data.

```mermaid
flowchart LR
  P[iPhone PWA] -->|Requests private HTTPS| T[Tailscale Serve]
  D[Desktop PWA] -->|Requests private HTTPS| T
  T -->|Proxies app and API on localhost| H[Go service on Mac]
  H -->|Reads and writes| S[Private SQLite database]
```

Serve the app and API from one origin. Keep the server bound to loopback. Reject unexpected hosts and cross-origin writes. Keep public sharing and Tailscale Funnel off. Anyone with access to the service can read and change all records, including local processes that can reach the API. Use a trusted single-user host. Revisit authentication before widening access.

In v1, saving requires Tailscale and a reachable Mac from the phone. Offline capture, completion and automatic replay are a separate follow-up. If the Mac sleeps, show a connection warning on the next failed request. Hold unsaved text in memory while the page stays open. Keep personal API responses out of persistent browser caches. Mark unconfirmed changes as unsaved and offer manual retry.

If the other device has changed a task since it was opened, reject the stale edit and preserve the draft. Show the latest version and let the owner reconcile before reapplying. Never silently overwrite newer work.

### Saving from two devices

Give each intended action a unique identifier. Keep it through a manual retry. Send the revision the owner saw for each edited task or ordered card. Go checks the following conditions inside the write transaction.

| Situation | Outcome |
| --- | --- |
| Same action already committed, even if the response was lost | Recognize it before checking revisions. Acknowledge the prior save and refresh current state without repeating the action. |
| New action against outdated information | Return a conflict without applying any part of the action. Reapplying after review is a new action against the latest revision. |
| New valid action | Commit the affected records, revisions, history and a minimal acknowledgement together. Report success only after commit. |
| Failed transaction | Roll back all effects. A retry can still succeed. |

Account for changes from automatic moves and dependency releases when checking revisions. Keep retry detection independent of clearable history. Avoid retaining personal payloads in acknowledgements. A stale retry must neither recreate erased data nor reveal its previous contents.

**Related work.** “Add and complete tasks offline on iPhone” is a backlog follow-up that depends on this release. V1 provides safe manual retries while the page is open. Durable phone storage, automatic replay and decisions about offline dates belong to that follow-up.

### Architecture and scope

Build Horizon anew in this repository. Go owns planning rules, scheduled work and writes to SQLite. Both devices use the same React and TypeScript PWA. A single service keeps behavior consistent across devices and simplifies hosting on the Mac. The tradeoff is maintaining an API contract across two languages.

| Component | Responsibility |
| --- | --- |
| React and TypeScript | Display cards, collect input and show pending, saved and failed actions. Refresh from the service after changes. |
| Go | Validate requests, apply planning rules, reconcile missed time boundaries and save each change with its history. |
| SQLite | Persist tasks, links, dates, reminders and history in private storage. |

Use the Python code and tests as a behavioral reference during the rebuild. The agreed v1 rules take precedence where behavior differs. For example, replace the old deadline move with the two thresholds and explicit scheduling exception. The finished app runs without Python.

A proposed deployment is a Go executable containing the built PWA assets. Keep personal files separate. Packaging, frontend tooling and the API format remain implementation choices. Keep host settings and data paths configurable for a later VPS move. A future native iPhone client can reuse the API. Defer native packaging, VPS deployment, automatic messages and shared workspaces.

Keep all personal data, including task history, the SQLite database, configuration, rendered lists, logs, exports and backups in private storage outside the repository. Use only fictional content in examples, tests, screenshots and plan records.

### Migration and recovery

Build and verify v1 with disposable data in its own private directory. The implementation includes migration tooling and a rehearsal. It does not authorize switching the owner’s live data or retiring the Python interfaces.

1. Inventory the CLI, HTTP routes, rendered Markdown and scheduled readers. Record known consumers and any unknowns. Before switching, settle how to transition each active consumer with the owner. Keep the old deployment intact until then. Never let both writers use the same store.
2. Take a consistent [SQLite snapshot](https://www.sqlite.org/backup.html) and preserve the matching configuration. The Python store uses a [write-ahead log](https://www.sqlite.org/wal.html) that can hold committed changes outside the main file. Use the same snapshot safeguards for daily, on-demand and pre-migration backups.
3. Import into a separate destination. Reconcile by ID and record type before activating it. Stop on unaccounted records or ambiguous mappings and show a private report. A retry against a populated destination must never silently duplicate or replace work.
4. Rehearse recovery to a separate location. Validate the restored copy before replacing anything. For a future switch, pause legacy writes before the final snapshot and check the migrated data before accepting new writes. If checks fail, keep the original authoritative. Preserve any newer writes separately before reverting a live switch.

| Source | Reconciliation check |
| --- | --- |
| `items` and list definitions in `horizon/config.py` and `config.example.yaml` | Account for IDs, text, status, order, marks, groups, timestamps and deadlines including times. Map relative lists using the chosen migration date in the planning zone. Do not derive intended dates from deadlines. |
| Ad hoc lists and completed items | Preserve known project labels, completion dates and recorded source lists. Ask for placement when an active project has no intended period. Never invent missing project history or prior rollovers. |
| Registries | Preserve month and day separately from task deadlines, contact flags and configured reminder windows. Report incomplete dates without guessing them. |
| List headers and extra sections in `list_meta` | Account for them in the private migration report and retain the original material for recovery. |
| Derived files and `horizon.log` | Exclude them from task import and behavioral history. Keep legacy files private and disclose their separate retention. |

## Implementation plan

- [ ] Record the consumer inventory and run the Python baseline. Mark which examples v1 keeps or replaces. Prepare fictional SQLite fixtures and a controllable clock.
- [ ] Set up the Go module, private data paths, schema versions, consistent snapshots and recovery tests. Verify failure leaves the original store usable.
- [ ] Build the first end-to-end flow with Go, SQLite and a React and TypeScript client. Capture, list, edit, complete and undo on Today. Verify ordered history, duplicate requests, stale edits and transaction rollback over HTTP.
- [ ] Implement the other cards, project labels, moves and former-card notes. Add manual order, numbering, circles and deadline rules including overrides.
- [ ] Implement planning-zone rollover, review choices, optional period reviews and catch-up after missed boundaries. Verify that simultaneous requests cannot repeat a transition.
- [ ] Add task links, delays, external conditions, check-ins and late releases. Cover blocking, cancellation, removal and reopening. Finish the phone walkthrough with menu, keyboard and drag controls.
- [ ] Add annual birthdays and separate contact follow-ups. Test the year boundary, leap days and contact confirmation.
- [ ] Complete archive, restoration, permanent erasure, history inspection, clearing and export. Implement backup scheduling, expiry and confirmed restore. Verify privacy and recovery with populated records.
- [ ] Rehearse the migration and rollback above. Compare the source and destination, including failed and repeated runs.
- [ ] Finish the installable client with manifest, icons, standalone launch, draft recovery and connection warnings. Test the built app in two browser sessions, then on desktop and a physical iPhone with restricted private access.
- [ ] Document setup, daily use, recovery and any remaining consumer checks. Record evidence for the validation scenarios without personal data.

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

Add and document repeatable frontend type-check, test, build and browser commands when choosing the tooling. Run them against the built app with two independent sessions and semantic controls. Verify installation, one-handed use, keyboard alternatives and effective [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) access on the intended devices with fictional data. Record the devices and results separately from browser automation.

### Cards, dates and review

| Scenario | Expected result |
| --- | --- |
| Start the rebuilt app without Python and use both clients against one service | Both show the same saved tasks after refresh. A single rollover produces one history event per eligible task. |
| Move an undated task from Month to Week to Tomorrow | One active task, the same ID and no deadline. Earlier cards show only move notes. |
| Let Tomorrow become Today at midnight | Same task and date, no move note, no rollover count and no extra history event. |
| Complete a weekly task with a project label | It stays on that week’s card below Waiting. Undo restores it with the same ID and label. |
| Number two of five items, rearrange and circle two | Only ranked items renumber. Circled work rises in relative order and stays circled across rollover. |
| Complete on iPhone and undo on desktop | The struck-through item sits below Waiting. Undo restores it once. |
| Choose a future Friday and leave another item on Someday | Friday’s card holds one task. The undated item stays on Someday through month end without prompting. |
| Cross three weekly and three monthly boundaries with unfinished work | Each card rolls silently twice, then prompts once. Optional reviews remain accessible. |
| Advance a monthly task through seven days, two days, due date and overdue | It moves to Week, then Today, with reasons. Due and overdue warnings appear without duplication. |
| Explicitly schedule Thursday for a Friday deadline | No early move on Wednesday. An unfinished task is due on Friday with its priority marks intact. |
| Leave Monday’s task unfinished through Thursday | Tuesday and Wednesday are silent. Thursday gives one review, even with both devices open. |
| Try each review action on separate tasks | Keep retains Today, Defer moves once. Choose another card leaves one active task on the selected card. Remove archives. Keep and Defer each start a fresh count. |
| Ignore Thursday’s prompt through Sunday, then return after ten days | That task remains available with one quiet review indicator and no repeated prompt. Other eligible tasks show one consolidated review based on elapsed periods, with one entry each. |
| Move a task due tomorrow from Today to This Week, then refresh | The task stays on Week with one linked warning on Today. |
| Open both devices in different time zones across Sunday night | Both roll over together at Monday midnight in the planning zone. |
| Move dated work to Someday or past its deadline | Cancel leaves both dates intact. Override preserves the deadline and warning. Only explicit deadline editing changes it. |

### Dependencies and availability

| Scenario | Expected result |
| --- | --- |
| Cross a daylight saving change with a calendar delay and a 24-hour delay | The calendar rule uses the target local date. The hourly rule unlocks after exactly 24 hours. |
| Reopen and complete a prerequisite during a delay | The earlier timer cannot unlock the dependent. The new delay runs in full. |
| Release Tuesday’s task on Thursday and ignore the scheduling prompt | Newly available keeps one link until scheduling. Choosing Friday leaves one active task there. |
| Cross midnight with a running server, then simulate several days asleep | Both devices agree on the date, with no duplicate rollover or review. Completed tasks stay behind. |
| Run the same ten days continuously and after a pause with a delay expiring midweek | Both runs agree on the release date, eligible carryovers and pending review. Reopening both clients causes no extra events. |
| Create a dependent inline and link another by drag or phone menu | Both wait for the same prerequisite and unlock once on completion. A circular link fails without changing either task. |
| Block a task across three days and approach its deadline | It stays in Waiting on the original card. Today shows the warning. The actionable count excludes it and no rollover accrues. |
| Complete one of two requirements and wait 24 hours | The other requirement still blocks the task. Release only after both and the full delay, even across a server restart. |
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
| Clear history after a lost reply, then retry the original action | Neither the change nor cleared events reappear as new work. |
| Retry creation after permanent erasure | No task, text, history or former-card note returns. |
| Migrate a fictional database and test rollback | Original tasks, IDs and reminders remain recoverable. History starts with known facts. |
| Rehearse migration with a recent committed write still in the SQLite write-ahead log, then repeat the import | The destination includes that write and preserves IDs, order, marks, timed dates and registry values once. |
| Include an unknown list or interrupt migration | Report the discrepancy or failure. Leave the original usable and the incomplete destination inactive. |
| Archive a task, restore it, then cancel and confirm permanent deletion | Archive stops reminders and preserves history. Restore recovers the task. Cancellation changes nothing. Confirmation clears live references and history. |
| Export fictional data, clear one history, then clear all | Export contains the original records. Clearing one leaves others intact. Clearing all preserves current tasks, counters and active delays. |
| Trigger daily, manual and pre-migration backups, then advance the clock | All three contain tasks and history. Each expires after 30 days. |
| Inspect backups after deletion and attempt an older restore | Show expiry before erasure. Restoring requires confirmation and cancellation leaves live records intact. |

### Reminders

| Scenario | Expected result |
| --- | --- |
| Check a February 29 birthday from February 26 through March 1 in 2027 and 2028 | Remind on February 26 and 28 in 2027 and February 27 and 29 in 2028. March 1, 2028 computes the next occurrence without error. The stored birthday remains February 29. |
| Mark a January 2 birthday contacted | December 31 and January 2 prompts appear as scheduled. The next annual reminder survives. |
| Check in late December for an early January birthday within the reminder window | The configured window includes the next occurrence across the year boundary. |
| Flag a contact for follow-up | The daily reminder names the contact once and sends no message. |

### Devices and access

| Scenario | Expected result |
| --- | --- |
| Save conflicting edits on phone and desktop | The second client retains its draft and sees the first save. |
| Reorder a card on desktop, then submit an older order from the phone | No partial reorder. The phone shows the latest order and offers reconciliation. |
| Create on phone, edit on desktop and complete on phone | After refresh, both devices show the edit and one completion. |
| Use both clients with no AI credentials or model service | Capture, scheduling, waiting, review, reminders and history work without chat or model requests. |
| Disconnect while saving and retry after reconnecting | The draft survives while the page stays open. No automatic replay occurs. Manual retry yields one saved task. |
| Install on desktop and launch from the app icon | Horizon opens standalone and shows the same tasks as the iPhone. |
| Install from Safari and reopen from the Home Screen | Horizon opens standalone over Tailscale without another login. |
| Try both the app and API from outside Tailscale and from a device denied by policy | Neither device can read or change records. |
| Try an unexpected host and check the Mac’s listening address | The service rejects the host and listens only on loopback. No public sharing is enabled. |
| Submit a write from an unrelated website on an allowed device | The request fails and the original task remains unchanged. |
| Inspect browser caches after accessing tasks | No personal API response persists. |
| Inspect generated files and outbound requests during a fictional session | No session data enters the checkout or reaches an external suggestion service. |

## Documentation impact

| Document | Update |
| --- | --- |
| `README.md` setup and recovery | Distinguish the current Python setup from v1. Cover the single writer, status of legacy readers, Go and React builds and checks, reversible SQLite migration, private Mac hosting, Tailscale policy checks and installation on both devices. |
| `README.md` daily use and privacy | Explain card controls, the planning zone, rollover, reminders, dependency delays, external check-ins, connection failures, manual retry, conflicts, history retention, erasure and backup recovery. |
| `config.example.yaml` | Keep supported settings and fictional examples in sync while YAML remains in use. Identify any settings that apply only to the original Python installation. |

## Follow-up discussion after using v1

Return here only once the owner can plan on desktop and use the iPhone throughout a real day. Start with friction observed in that workflow. Everything below is undecided. None of it is required for v1 acceptance, architecture or delivery.

| Topic | Questions for the later iteration |
| --- | --- |
| Conversation | Would natural-language capture, conditional planning, recall or bulk rescheduling save time? Should chat open over a card, beside it or on its own screen? |
| Initiative | Respond only when asked, volunteer suggestions or reorganize within agreed limits? Consider optional morning, daytime, evening and weekly reviews. |
| Proactive prompts | Would warnings about overloaded days, neglected tasks, blocked deadlines, tasks that unlock others, grouped errands or forgotten contacts help? How often should Horizon challenge a plan? |
| Adaptive suggestions | Can completion counts, postponements, circled tasks, weekday patterns, deadline habits and suggestion feedback support useful advice? What evidence is enough? Duration estimates would need additional data. |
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
