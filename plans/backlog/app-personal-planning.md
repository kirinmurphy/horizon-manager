---
id: 6259697e
next_action: Walk through the third carryover on an iPhone card, decide how keeping or removing a task affects its history, and record the decisions with /plan-write.
blocked_by: []
depends_on: []
related: []
reviewed_commit: 98fe5704b8b6c0b8a882dd5c7699f1176238a13d
worktree:
---

# Horizon v1 on phone and desktop

## Summary

Horizon replaces a running paper list with private digital notecards. Plan at a desk, check things off on an iPhone and carry unfinished work forward without rewriting the list. A built-in assistant helps explain what needs attention. A private history of task decisions makes later personalization possible.

## Goals

- Organize work by when the owner intends to do it. Capture a task with just its text and the current card.
- Keep daily use quick with one hand. Support the same actions on desktop.
- Preserve manual priorities, dependencies, deadlines and reminders across devices.
- Record behavior from the first use, even before any predictive features exist.

## Agreed product direction

| Area | Decision |
| --- | --- |
| Cards | Use dated daily cards including Today and Tomorrow, plus weekly and monthly cards. Each open task lives on one card. |
| Moving work | Move the same task between cards. A former card can show where it went, without another checkbox. |
| Priority | Reorder freely, number near-term priorities and circle must-do items. Keep the intended day separate from a deadline that can raise urgency. |
| Projects | Entirely optional. Neither capture nor planning requires a project. |
| Unfinished work | Carry forward automatically twice. At the third carryover, ask whether the task is still a priority and offer deferral or removal. |
| Dependencies | Create a follow-up from a task or drag an existing task onto its prerequisite. |
| People | Keep a birthday list with advance reminders and prompts to contact people on the day. Support separate follow-ups. |
| Intelligence | Offer in-app conversation without Telegram or WhatsApp. Keep a private record of how plans change. |
| Access | Install one progressive web app (PWA) on desktop and iPhone. Host on the Mac over Tailscale with no separate Horizon login. |
| Portability | Use private SQLite storage outside the repository. Preserve the option of a future VPS deployment and native iPhone client. |

## Current state

The Python core owns writes to SQLite and renders Markdown for readers. The command line and HTTP API expose task operations. The API in `horizon/api.py` defaults to localhost and has no built-in authentication.

| Existing behavior | Consequence for v1 |
| --- | --- |
| `horizon/rules.py` moves approaching deadlines into Today, skipping registries such as birthdays. | A dated project task can leave its project list. |
| `horizon/crud.py` records the current list on completion and keeps the task ID. | A previous move can obscure the original project. |
| `horizon/reminders.py` computes birthday and contact reminders from private records. | Reuse these rules for the daily view. |
| `horizon/db.py` keeps current task fields and list metadata. `horizon/store.py` writes a separate operation log. | The app needs a durable, ordered history of each task’s changes. |
| The store captures the date at initialization. The API reuses the store. | A running server must recognize a new day without a restart. |

The API supports basic task edits. The core can move tasks, but the HTTP routes lack move and reorder actions. The repository has no PWA. Preserve tested behavior where it fits the card rules.

## Proposed design

The examples below illustrate the agreed behavior. Layout, gestures and defaults remain proposals until the owner reviews them.

### A running list on two screens

| Action | iPhone | Desktop |
| --- | --- | --- |
| Review | Open Today, switch cards with tabs | Compare Today, Tomorrow, This Week and This Month side by side |
| Capture | Type into a bottom input | Add directly to a card with the keyboard |
| Complete | Tap a large checkbox, with Undo | Click or use the keyboard |
| Prioritize | Drag to reorder, tap a menu to number or circle | Drag or use keyboard controls |
| Move or link | Choose a destination or prerequisite from a menu | Drag to a card to move, onto a task to link |
| Ask Horizon | Open a sheet over the card | Open conversation beside the cards |

Keep basic actions available without chat or precise gestures. Renumber ranked items when their order changes. Let a circled item keep its rank. Cross off completed work and keep it in the day’s history when Tomorrow becomes Today.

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

### Carryover and review

| Morning | Example for “Research a laptop” |
| --- | --- |
| Monday | Add it to Today. |
| Tuesday | Carry it forward once, silently. |
| Wednesday | Carry it forward a second time, silently. |
| Thursday | Show it once on Today with “Is this still a priority?” |

Offer **Keep today**, **Defer to This Week**, **Choose another card** and **Remove**. By default, leave it on Today if the prompt is ignored. Require an explicit choice before removing anything. Preserve relative order, marks and deadlines through rollover. Never roll completed tasks forward.

Use the owner’s local planning date. Process each eligible transition once, including when both devices open together. On waking after several missed days, show at most one outstanding review per task. Decide how to count missed days before coding.

### Conditional work

“Measure the office” must finish before “Order a desk” and “Order shelves.” Creating a dependent from the measurement task and dropping an existing order onto it create the same relationship. Preview “Order a desk waits for Measure the office” to make the direction clear.

Show blocked work under Waiting on its intended card. By default, unlock it when all prerequisites are complete. Prevent self-links and cycles. Alert the owner if a blocked task approaches its deadline. Removing a prerequisite must never silently complete or erase its dependents.

### Birthdays and follow-ups

Keep birthdays in an annual list. For a January 2 birthday, show an advance reminder on December 31 and a contact prompt on January 2. Marking someone contacted clears that occurrence and preserves next year’s birthday. Show flagged follow-ups separately. Start with in-app reminders and leave lock-screen details off.

### Conversation and intelligence

Use local rules for rollover, deadlines and reminders. Offer an optional morning review, evening deferrals and weekly suggestions. Explain suggestions with observed facts. Dismissing one for the day leaves the deadline visible. Keep manual reordering under the owner's control.

On Wednesday, the owner opens a circled Garden task, “Reserve tools,” due Friday.

| Owner | Proposed assistant response |
| --- | --- |
| Why this one? | “You circled it and it’s due Friday.” |
| Could I do it tomorrow? | “Plan it for Thursday and keep the Friday deadline?” |
| Yes | “Planned for Thursday.” Show this only after the save succeeds. |

Use the same API and task rules for conversation and card controls. Ask for clarification when several tasks match. Leave task state unchanged on cancellation. Start with a small set of local exchanges. Keep external model calls out of the initial scope. Later options include natural-language planning with a local model and suggestions based on recurring patterns. Training a model and autonomously changing plans are outside this baseline.

### Private behavioral history

Keep the current task and a small history table in the same private SQLite database. The current task drives the cards. History answers questions such as “How often did I choose to put this off?” Distinguish automatic carryovers from deliberate deferrals.

| Record | Example or purpose |
| --- | --- |
| Stable task ID, event ID and order | Follow one task through moves and distinguish retries from new actions. |
| Time and planning date | Associate an event with the correct local day. |
| Action and source | Distinguish owner actions, automatic rules and confirmed assistant changes. |
| Relevant old and new values | Preserve card dates, priority, circle, deadline, dependency or status changes. |
| Review outcome | Distinguish Keep, Defer and Remove from simply seeing a prompt. |

Record creation, edits, moves, reordering, marking, linking, unlocking, rollover, explicit review choices, completion, undo and removal. Record accepted and dismissed suggestions. Store only the fields needed to explain the action. Avoid duplicating task text, contact details or conversation transcripts in history. Record no inferred past actions for imported tasks.

Save the change and its history together or neither. Retrying a request must never create an extra change or event. Include history in private backups and restore it alongside tasks. Decide retention and erasure before loading real data.

### Private access from phone and desktop

Start with one copy of the data on the owner's Mac. Open Horizon over [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) without a separate Horizon login. Tailscale authenticates devices and users. Limit service access to the owner's intended devices and verify the effective policy before loading personal data.

```mermaid
flowchart LR
  P[iPhone PWA] -->|Requests private HTTPS| T[Tailscale Serve]
  D[Desktop PWA] -->|Requests private HTTPS| T
  T -->|Proxies app and API on localhost| H[Horizon on Mac]
  H -->|Reads and writes| S[Private SQLite database]
```

Serve the app and API from one origin. Keep the server bound to loopback. Reject unexpected hosts and cross-origin writes. Keep public sharing and Tailscale Funnel off. Anyone with access to the service can read and change all records, including local processes that can reach the API. Use a trusted single-user host. Revisit authentication before widening access.

The phone needs Tailscale and a reachable Mac. If the Mac sleeps, show a connection warning on the next failed request. Hold unsaved text in memory while the page stays open. Keep personal API responses out of persistent browser caches.

### Architecture and scope

Keep one service responsible for shared task rules and database writes. The PWA calls its API, which a future native client can reuse. Keep host settings and data paths configurable for a later move to a virtual private server (VPS). Defer native packaging, VPS deployment, automatic messages and shared workspaces.

Python remains provisional. No rewrite has been approved. Compare the following paths before implementation.

| Option | Benefit | Cost |
| --- | --- | --- |
| Python core and FastAPI with TypeScript UI | Reuse existing rules and tests | Maintain two languages and their API contract |
| Full TypeScript with Node.js and Fastify | Share types and validation across the app | Port useful Python behavior and prove parity |
| Go service with TypeScript UI | Package the server as a binary | Rewrite the core and maintain two languages |

The proposed web stack is React, TypeScript, Vite and Tailwind CSS. The TypeScript server option could use Drizzle for SQLite and Zod for validation. Compare migration effort against the value of shared types. Preserve existing data, stable IDs and relevant tests whichever path wins. Decide whether to retain the command line and Markdown exports after checking their consumers. A later Python analysis component can use the existing history without owning task writes.

Keep all personal data, including any conversation history, the SQLite database, configuration, rendered lists, logs, exports and backups in private storage outside the repository. Use only fictional content in examples, tests, screenshots and plan records.

## Open questions

| Decision | Starting proposal | Alternative |
| --- | --- | --- |
| Third review | Keep resets the count. Remove archives with Undo. | Ask again next day or offer permanent deletion. |
| Time boundaries | Count elapsed local days and review unfinished weeks or months separately. | Count only days the app opens and roll longer cards automatically. |
| Waiting tasks | Pause the count while blocked. Ask before unlinking a removed prerequisite. | Count all unfinished tasks and require manual unlinking first. |
| Urgency | Highlight deadlines and suggest a move without changing rank. | Automatically move urgent tasks to Today. |
| Card layout | Try numbered priorities and circles inline, with an optional Someday card. | Separate Must Do and Priorities sections, keeping This Month as the longest horizon. |
| Assistant | Open beside Today or over it. Preview and confirm each change. | Give conversation its own screen and limit it to advice. |
| History | Keep minimal events until explicit erasure, with a way to purge a task’s history. | Set an automatic retention window. |
| Stack | Keep Python during design and compare the two leading paths against the same scenarios. | Commit to a TypeScript port once migration costs are understood. |

## Implementation plan

- [ ] Review a phone walkthrough and desktop layout with the owner. Settle the open choices before implementation.
- [ ] Choose the stack, inventory existing consumers and capture regression tests for behavior worth keeping.
- [ ] Test migration and rollback on a fictional copy. Preserve IDs, dates, completion records and reminders.
- [ ] Add dated cards and private transactional history to SQLite. Verify storage paths, backups, restore and erasure.
- [ ] Expose capture, edit, ordering, marking, moves, completion, dependencies and rollover through shared operations.
- [ ] Build the installable PWA with a manifest, icons, standalone launch and accessible touch and keyboard controls.
- [ ] Add birthday and contact reminders, suggestions and the agreed conversation controls.
- [ ] Verify private access, disconnection and cross-device behavior with fictional records before personal use.
- [ ] Document setup, daily behavior, privacy controls and recovery.

## Validation

Use disposable private directories, fictional records and a controllable clock. Exercise both a real desktop browser and an iPhone. Confirm proposed defaults with the owner before treating them as acceptance criteria. Run the current Python suite as a baseline and preserve relevant scenarios if changing languages.

```sh
python -m unittest discover -s horizon/tests -t .
```

| Scenario | Expected result |
| --- | --- |
| Move an undated task from Month to Week to Tomorrow | One active task, the same ID and no deadline. Earlier cards show only move notes. |
| Rank, circle and reorder on desktop, then check off on iPhone | Order and circle survive refresh. Completion appears once. Undo restores the task. |
| Leave Monday’s task unfinished through Thursday | Tuesday and Wednesday are silent. Thursday gives one review, even with both devices open. |
| Try each review action on separate tasks | Keep retains Today, Defer moves once, Remove follows the agreed removal policy. Ignoring the prompt loses nothing. |
| Cross midnight with a running server, then simulate several days asleep | Both devices agree on the date, with no duplicate rollover or review. Completed tasks stay behind. |
| Create a dependent inline and link another by drag or phone menu | Both wait for the same prerequisite and unlock once on completion. A circular link fails without changing either task. |
| Defer a blocked task near its deadline | The warning remains visible and the dependency still applies. |
| Inspect Monday’s task after two silent moves, Thursday review and deferral | The history separates automatic moves from the owner’s single deferral and preserves the sequence after restart. |
| Interrupt a save, retry the same request and restore a backup | No partial changes. One committed change and matching history survive recovery. |
| Migrate a fictional database and test rollback | Original tasks, IDs and reminders remain recoverable. History starts with known facts. |
| Apply the agreed erasure policy | Retained and erased events match the policy, including documented backup behavior. |
| Mark a January 2 birthday contacted | December 31 and January 2 prompts appear as scheduled. The next annual reminder survives. |
| Create on phone, edit on desktop and complete on phone | After refresh, both devices show the edit and one completion. |
| Dismiss a suggestion on one device and refresh the other that day | It stays dismissed after refresh. Its due date remains visible. |
| Check in late December for an early January birthday within the reminder window | The configured window includes the next occurrence across the year boundary. |
| Flag a contact for follow-up | The daily reminder names the contact once and sends no message. |
| Disconnect while saving and retry after reconnecting | While the page stays open the draft survives and the task appears once. |
| Ask to plan the garden task for Thursday, cancel, then repeat and confirm | Cancellation changes nothing. After refresh both devices show Thursday and the original Friday deadline. |
| Ask to reschedule a task with two matching titles | Horizon asks which one and changes neither. |
| Install on desktop and launch from the app icon | Horizon opens standalone and shows the same tasks as the iPhone. |
| Install from Safari and reopen from the Home Screen | Horizon opens standalone over Tailscale without another login. |
| Try both the app and API from outside Tailscale and from a device denied by policy | Neither device can read or change records. |
| Submit a write from an unrelated website on an allowed device | The request fails and the original task remains unchanged. |
| Inspect browser caches after accessing tasks | No personal API response persists. |
| Inspect generated files and outbound requests during a fictional session | No session data enters the checkout or reaches an external suggestion service. |

## Documentation impact

Update `README.md` with private Mac hosting, Tailscale policy checks, installation on both devices, card controls, rollover, reminders, conversation limits and connection failures. Document migration, history retention, erasure and backup recovery. Keep `config.example.yaml` aligned with supported settings and fictional examples while YAML remains in use.
