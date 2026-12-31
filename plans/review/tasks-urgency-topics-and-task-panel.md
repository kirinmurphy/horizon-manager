---
id: 6becwqjo
next_action: The work is approved and merged. Check the installed Horizon and close the plan with /plan-close on this plan
blocked_by: []
depends_on: []
related: [t4k9w2zb, p7r4m2qd]
reviewed_commit: 7258a602ee060205e6cdcc5636ee1f0c1f9881f1
worktree: tasks-urgency-topics-and-task-panel
case_study: skip
---

# Two urgency levels, topics in Next, and one compact task panel

## Summary

Horizon's lists should show what is urgent, hold topics wherever the owner wants them, and keep everything about a
task in one place. This plan:

- replaces the single highlight with two levels, **Priority** and **Urgent**;
- makes yearly events ordinary rows of Next, which rise as their day comes;
- lets topics live in Next, and puts the button that creates one beside **Add**;
- merges a task's expanded view and its ⋯ menu into one compact panel;
- makes Enter submit every form and Escape close every popup.

## Goals

- The owner can tell “do this today” from “this matters” at a glance.
- A yearly event is ordered and completed like a task, and only its checkbox completes it.
- Everything a task can do is in one place, with the most used actions first.

## Non-goals

- Highlighting topics. They have no level today, and still have none.
- Reminders outside Horizon.
- Redesigning the ⋯ menu of a topic. It only gains Next as a place to move to. Pressing a topic opens its tasks, so its
  menu does not repeat anything.

## Terms

| Term | Meaning |
| --- | --- |
| Level | None, Priority or Urgent |
| Owner's level | The level the owner set by hand. Stored |
| Date's level | The level a date gives. Worked out, never stored |
| Shown level | The higher of the two. It decides color and sorting |
| Yearly event | An entry of the Annually list. The code calls it `Annual` |
| Notice | How many days before its day a yearly event appears in Next |
| Order | The owner's own arrangement of a list, which the service stores as positions |

## Current state

The Go service (`internal/planner`) makes every planning decision, and the web client (`web/src`) shows the result.
The client repeats the highlight rule so that a row changes while the page is open.

| Area | Today | Where |
| --- | --- | --- |
| Highlight | On or off, stored as `Task.Circled`. A task overdue, due today or due within 12 hours is highlighted by itself | `highlighted` in `internal/planner/places.go`, `isHighlighted` in `web/src/labels.ts` |
| Sorting | Highlighted tasks first, then the rest, each in the owner's order | `shownRows` in `internal/planner/order.go`, `inShownOrder` in `web/src/order.ts` |
| Yearly events in Next | A separate block above the list, reading “Sam Birthday is tomorrow”. They have no position | `annualReminders` in `internal/planner/annual.go`, `web/src/Attention.tsx` |
| Completing a yearly event | The whole row is the checkbox's `<label>`, so a press anywhere completes it | `CheckedItem` in `web/src/Attention.tsx` |
| Topics | Only in Soon or Eventually | `checkTopicList` in `internal/planner/topics.go` |
| New topic | A button above the list, in Soon and Eventually | `web/src/ListPanel.tsx` |
| Task actions | The ⋯ menu moves, highlights, reorders, links and removes. The expanded view edits, and shows links, history and permanent changes. Both offer Move and Unlink | `web/src/TaskMenu.tsx`, `web/src/TaskDetails.tsx` |
| Enter | Submits single-line fields in a form. In the task's name and note, which are multi-line boxes, it adds a line. The task search, and the question about tasks that wait for a removed one, are not in forms | `web/src/TaskDetails.tsx`, `web/src/pickers.tsx`, `web/src/Questions.tsx` |
| Escape | The browser asks the dialog to close, and `Dialog` does so. Forms and confirmations opened inside a page or dialog do not react to it themselves | `web/src/Dialog.tsx` |

### Related plans

| Plan | State | What it means here |
| --- | --- | --- |
| Plan by priority and topic instead of by day (`t4k9w2zb`) | Completed and in `main` | This plan replaces three of its rules: one highlight, the 12-hour rule, and topics only in Soon and Eventually. The rest stays |
| Use Horizon from your phone over a private connection (`p7r4m2qd`) | Active, with nothing committed to its branch yet | Neither needs the other. It moves the owner's database to another Mac with the same build on both, so do not merge this plan in the middle of that move. Both edit `README.md`, in different sections |

## Proposed design

### Levels

| Source | None | Priority | Urgent |
| --- | --- | --- | --- |
| The owner | Default | Set by hand | Set by hand |
| A task's own deadline | Two or more days away, or no deadline | Tomorrow | Today or overdue |
| A yearly event | Two or more days away | The day before | The day itself |

- Days are counted in the planning time zone. The 12-hour rule goes away: a deadline within 12 hours is always today
  or tomorrow. The “Due in 6h” text stays.
- Worked-out dates, which Horizon derives from tasks that wait, give no level, as today.
- What can be started sorts Urgent, then Priority, then the rest, each in the owner's order. A topic goes wherever the
  owner puts it, also above Urgent tasks. A new one starts in the rest. Tasks that Next shows only for their date sort by date within their level, after its own rows. Waiting tasks
  stay below, in the order they can be done, as today.
- Each level has its own look, and screen readers hear its name. Color is not the only difference.
- Existing highlights become Priority.
- The control in the panel shows the owner's level. When the date gives a higher one, a line beside it says so, such as
  “Urgent today because of its deadline”. The owner's level can still be changed, and counts again if the date moves.
- `c` on a task steps the owner's level: none, Priority, Urgent, none.

**Dragging between levels.** A place in a list allows every level from that of the row above to that of the row below.
The dragged task keeps its shown level when that is allowed. Otherwise it takes the nearest allowed one, as the owner's
level. The drop is refused when that is lower than its date's level. Rows without an owner's level, which are topics and
yearly events, can only move within their level. At the top of a list the row above counts as Urgent, and at the bottom
the row below counts as none. So a drop at the top never lowers a level, and one at the bottom never raises it.

| Dragged task | Dropped between | Result |
| --- | --- | --- |
| None | Two Urgent rows | Urgent |
| None | The last Urgent row and the first row with no level | Stays at none |
| None | The top of the list, above an Urgent row | Urgent |
| Priority, set by hand | Two rows with no level | None |
| Due today | Two rows with no level | Refused |

### Yearly events as rows

A yearly event is a row of Next from its notice day until it is checked off or its day ends, as now. The row has a
checkbox, the event's name, its date (“Today”, “Tomorrow” or the day) and a drag handle.

- Only the checkbox completes it. Undo, and unchecking it the same day, work as now.
- Pressing the name opens a popup with the form the Annually list uses for name, date and notice, plus Move up and
  Move down.
- It starts at the end of the rows that have an order, and before tasks shown only for their date. Several new ones sort
  by date. The owner can then move it like a task. Until the owner reorders Next, tasks added later go above it, because
  it has no place yet.
- Its place is for one occurrence. Next year it starts at the end again.
- Alt+↑ and Alt+↓ move it, as they do a task.
- It can only be reordered. It cannot be dropped on a tab or a topic, and a task dropped on the middle of its row is not
  linked to it.
- When the order changed on another device, moving it asks the same question as moving a task does, and that question
  lists yearly events by name.

The place is stored as a position and the date it belongs to. An event whose stored date is not its current occurrence
has no place yet, so nothing has to be written when its notice day arrives. Reordering Next saves the place of
every row shown there. As with tasks and topics, a new position alone does not change an event's revision, so
reordering never conflicts with an edit on another device. An event without a place counts for nothing when the service
looks for the end of the list or makes room in it.

The service sends the events with Next's own rows: their IDs are in its `order`, and the board's separate list of due
events goes away. What was checked off today is still sent separately, and shown with what was completed.

The questions and held-up tasks above the list stay there: they ask for an answer and are not things to do.

### Topics in Next

- A topic can be created in Next, moved or dragged there, and moved out. It is one row that opens its tasks, as in Soon.
- A topic's task that the owner put in Next still has its own row, and so does one whose date is close, even when the
  topic is in Next too.
- Archiving a topic in Next and keeping its tasks makes them single tasks in Next. Those that have to wait go to Soon,
  because Next holds only tasks that can start. The service already applies that rule after every change (`settle` in
  `internal/planner/planner.go`), so archiving, restoring and reopening need tests and no new code.
- A follow-up to a finished task whose archived topic was in Next goes to Soon, as one to a task in Next does today.
  Without this, `create` in `internal/planner/actions.go` would refuse a follow-up that has to wait.
- The topic menu offers the two lists the topic is not in.
- A new topic made while moving or linking a task goes where it goes today, except that one made from a task whose topic
  is in Next goes to Soon. A task shown in Next stays there.

The **New topic** button is renamed **Add topic**. It moves from the top of the list to the right of **Add**, in Next,
Soon and Eventually, and opens the same naming popup as today. The box inside a topic does not get it, because topics
do not nest.

### One task panel

Pressing a task opens the panel. The ⋯ button on task rows goes away, and `m` opens the same panel with Move ready.

```text
┌ Task ───────────────────────────────── ✕ ┐
│ To do in Soon                             │
│ Due Friday for Book the hotel · At risk    │
│ [Move ▾] [None|Priority|Urgent] [↑][↓] [🗑]│  1 Actions
├───────────────────────────────────────────┤
│ Task      [Book the flights             ] │  2 Edit
│ Deadline  [date] [time]                   │
│ Note      [                             ] │
│ [Save]                                    │
├───────────────────────────────────────────┤
│ Waits for: Renew passport  [Change][Unlink]│  3 Links
│   [It came through] [More time]           │
│ Waiting for this: Pack      [Unlink]      │
│ [+ Follow-up] [+ Do first] [+ Wait for…]  │
├───────────────────────────────────────────┤
│ ▸ History and permanent changes           │  4 Collapsed
└───────────────────────────────────────────┘
```

- The first lines keep what the expanded view says today: where the task is, as a link that shows it there, its worked-out
  date, and whether it is at risk. Links found in the note stay under it. “It came through” and “More time” stay with the
  wait they answer.
- **Move** opens a list under the button, not a select box. It holds a text field, then Next, Soon and
  Eventually, then the topics. Typing narrows all of them. When no topic has exactly that name, a last line offers to
  create it. Nothing is chosen until the owner types or presses an arrow key. Then the first match is, with an exact name
  before others, or the line that creates the topic when nothing matches. The current place is left out. “Take out of Next” and “Keep it in Next” appear only when they apply, and so
  does the reason a waiting task cannot go in Next.
- **Up and down** appear when the panel was opened from a list where the task has an order.
- **Remove** stays with the actions, because the Archive can restore the task. It closes the panel, unless something typed
  is not saved. The panel then says that restoring the task lets the owner save it, as the expanded view does today.
- Moving closes the panel, as it closes the menu today, unless something typed is not saved. Changing the level and
  reordering keep it open. None of them loses what is typed.
- The three link buttons open their forms as popups over the task, with the same choices as now. Each is saved or
  cancelled before the owner goes on.
- **History and permanent changes** is closed at first. Open, it holds the history, “Clear this history…” and “Delete
  permanently…”, which still ask first.
- A completed task shows Reopen as its action, and a removed one Restore. A waiting task shows everything.

### Enter and Escape

| In | Enter | Escape |
| --- | --- | --- |
| Any single-line field | Submits its form | Closes the popup it is in |
| A task's name | Saves, or does nothing when nothing changed. Line breaks pasted into it become spaces | Closes the panel |
| A note | Saves. Shift+Enter adds a line. On a touch screen Enter adds a line, because phone keyboards have no Shift+Enter | Closes the panel |
| The Move list | Takes the chosen line. Does nothing when none is chosen | Closes only the list |
| The task search | Picks the first match, once something is typed | Closes only the search. Inside the question about tasks that wait for a removed one, that question stays open and is not submitted |
| A choice among radio buttons | Submits its form | Closes the popup it is in |
| A select box or a button | What the browser does | What the browser does, then the popup it is in |
| A form opened in place | Submits it | Closes only that |
| A confirmation | Presses the focused button. Cancel has the focus at first, so a second Enter never deletes anything | Closes only that |

- Escape closes one layer at a time, innermost first. It does the same as that layer's close or cancel button, so what
  was typed and not saved is dropped as it is today.
- Enter that finishes a word in an input method, such as for Japanese, does not submit.
- During a drag, Escape still ends only the drag. A layer inside a dialog does what the drag does in
  `web/src/useDrag.ts`: it handles the key itself and stops the browser from also closing the dialog.

### What is stored

One schema step, appended to `migrations` in `internal/store/schema.go`:

| Table | Change |
| --- | --- |
| `tasks` | `circled` (0 or 1) becomes `level` (0 none, 1 Priority, 2 Urgent). The values carry over |
| `annual` | Adds `now_position` and `placed_for`, both empty at first |

`topics` gains `level`, 0 at first, in the same step. It only places a topic among the levels, and is never shown. A
topic's list is stored as text, so Next needs no change. In the API, `circled` becomes `level`, with the same three numbers, and the service refuses any other. In the export, `Circled` becomes `Level`, and
the format is named `horizon-v3`. A page left
open during the update has its highlight requests refused rather than misread, because the service refuses fields it does not know, and the page already offers to reload.
History keeps its old entries. Old and new ones read “Changed the highlight” instead of “Changed marks”.

### Decisions

| Decision | Alternative | Reason |
| --- | --- | --- |
| User decision: a task's deadline sets the level by the same rule as a yearly event | Keep one automatic highlight | One rule to remember |
| User decision: existing highlights become Priority | Urgent | Urgent then means today, or chosen since |
| User decision: a topic in Next is one row; tasks put in Next keep theirs | Hide those tasks inside the topic | Putting a task in Next would otherwise hide it |
| User decision: remove the ⋯ button from tasks | Keep it as a second way in | It would open the same panel, and takes room on a phone |
| User decision: pressing a yearly event opens its editing form | Do nothing | Same gesture as a task |
| User decision: Remove is a main action, and Delete permanently is collapsed | Both collapsed | Only one of them can be undone |
| User decision: the button reads “Add topic” and sits beside Add in every list that holds topics | Keep “New topic”; only in Next | The same place everywhere |
| A yearly event's place lasts one occurrence | Keep it for next year | The list around it is different by then |
| In a note, Enter saves with a keyboard and adds a line on a touch screen | Save everywhere | A note on a phone could never have a second line |

## Implementation plan

One pull request, with at least one commit for each of three steps, in this order. The panel comes last because it needs both the levels and topics in Next.

### 1. Levels and yearly events

- [x] Add a store test that converts highlighted tasks and yearly events from the current schema, and see it fail.
- [x] Make `TestOutsideWaitsBecomeTasksAndLinkedTasksJoinATopic` in `internal/store/convert_test.go` start from a database
      of the version before the step it tests. It now marks a current database as one version old, which works only while
      that step is the last.
- [x] Add the schema step, and load, save and export the new fields. Leave an event's position out of what changes its
      revision.
- [x] Replace `Circled` with the level in the planner, commands, API and `internal/legacy/import.go`. An imported
      high-priority task becomes Priority.
- [x] Work out the shown level from the owner's level and the date, in Go and in `web/src/labels.ts`, and sort by it.
      Give both the same table of cases.
- [x] Include yearly events in the rows, order and list revision of Next, and in reordering, with a command of their own
      as topics have. A yearly event is a third kind of `row` in `internal/planner/order.go` and of `Row` in
      `web/src/order.ts`. Everything that now takes a row that is not a task for a topic has to know it: `useDrag.ts`,
      the dragged copy in `App.tsx`, and `CurrentOrder` and the choice of question in `Questions.tsx`.
- [x] Apply the drag rule in `web/src/order.ts`, and refuse in the service a level that does not fit.
- [x] Show both levels, and yearly events as rows with a popup to edit them. Remove `CheckedItem` and the block above
      the list.

### 2. Topics in Next and the Add row

- [x] Allow Next as a topic's list, in the service and in the client's `TopicList` type. Keep new topics made from a task
      out of Next: `listFor` gives Soon when the task's topic is in Next. Make
      `followUpHome` give Soon for an archived topic that was in Next. Test every way a task falls back to
      its topic's list: archiving, restoring, reopening and adding a follow-up.
- [x] Offer Next in the topic menu, and accept a topic dropped on the Next tab.
- [x] Rename the New topic button to “Add topic”, and move it into the add form's row, in Next, Soon and
      Eventually. Remove the empty space above the list.

### 3. Task panel, Enter and Escape

- [x] Build the panel in place of `TaskMenu` and `TaskDetails`, and point every way of opening either at it. Give it the
      list it was opened from, kept up to date as `CurrentTaskMenu` in `App.tsx` does, for Up and Down. Keep what others
      use from those files: `LinkForm`, which dropping a task on another opens, and `Confirm`, which the Archive, Settings
      and Annually use.
- [x] Count every form opened in the panel as unsaved while it holds something typed, as `web/src/openDrafts.ts` does for
      waits, so that moving and removing know when to keep the panel open.
- [x] Point the browser tests' shared `menu` helper in `web/e2e/horizon.ts` at the panel. Many tests reach a task's
      actions through it.
- [x] Build the Move list, usable by keyboard and by touch.
- [x] Remove the ⋯ button from task rows, and the menu steps and styles that nothing uses any more.
- [x] Submit the task search and the question about waiting tasks with Enter. The search appears inside that question, and
      one form cannot hold another, so the search handles its own Enter there. Also give Cancel the focus in confirmations.
- [x] Try Enter in every form and Escape in every popup, and fix what differs from the table above.

The pull request adds one entry to `internal/version/CHANGES.md`. Its level is Breaking: the ⋯ button that the owner
uses to reach every task action goes away. `AGENTS.md` has the rule, and the owner can overrule the level before merging.

## Documentation impact

| Document | Update |
| --- | --- |
| `README.md`, “Use it every day” | The table of actions no longer mentions a task's ⋯ menu. New text for levels, yearly events in Next, topics in Next, the panel, and Enter and Escape. The 12-hour rule goes. The paragraphs on topics and waiting also mention a task's ⋯ menu |
| `internal/version/CHANGES.md` | One entry |

## Validation

| Behavior | Check |
| --- | --- |
| Highlights and yearly events survive the update, and a backup is made first | `internal/store/convert_test.go`, `internal/store/recovery_test.go` |
| Levels by date, including a deadline less than 12 hours away but tomorrow, midnight in the planning time zone and February 29 | Table tests in `internal/planner` and `web/src/labels.test.ts` |
| Dragging between levels, including each row of the table above | `web/src/order.test.ts`. The service's refusal of a level that does not fit: `internal/store/lists_test.go` |
| An event starts last, can be moved, keeps its place until its day ends, and starts last again next year | `internal/store/annual_test.go` |
| Moving an event does not change its revision, and moving it in an order that changed elsewhere asks first | `internal/store/annual_test.go`, `web/e2e/two-devices.spec.ts` |
| Pressing an event's name does not complete it. Its checkbox does | `web/e2e/now.spec.ts` |
| Topics in Next: create, move, drag, archive and keep tasks, with one that waits | `internal/store/lists_test.go`, `web/e2e/topics.spec.ts` |
| Every action of today's ⋯ menu and expanded view works from the panel, by phone and by keyboard | `web/e2e/planning.spec.ts`, `web/e2e/quick-use.spec.ts` |
| Typed text survives a move, removal, level change or reorder in the panel, and can still be saved after a level change | `web/e2e/late-answers.spec.ts` |
| Enter and Escape, for each row of their table | `web/e2e/quick-use.spec.ts` |

Run `scripts/check.sh` once before opening the pull request, because stored data changes, and `node scripts/check-version.mjs`.
Test by hand only on another port with made-up data: port 8790 serves the owner's real tasks.

## Risks

| Risk | What limits it |
| --- | --- |
| An older version refuses the converted database, so going back needs a restore | Horizon makes a backup before converting. Test the conversion from the current schema |
| The Go and browser rules for levels drift apart, so a row jumps after a refresh | Both are tested with the same cases |
| An older conversion step breaks because of the renamed column | Released steps name their own columns and run before the new one. The conversion tests cover them |
| Removing ⋯ hides an action the owner relies on | The checks cover every action the old menu had |
| The panel is too tall on a phone | Look at it at 375 pixels wide. Links and history take one line each when there is nothing in them |

## Decision Log

| Decision | Alternative | Reason |
| --- | --- | --- |
| Next's view carries each yearly event whole | Send only its name and date | Its popup opens without another request |
| Reordering stores the place of every row shown | Store only what moved | Yearly events have no place until then, and must get one |
| Alt+arrows, and Up and Down, stay within a level. Only dragging changes it | Let a step cross levels | A single key press should not change a level unseen |
| An Urgent row has a “!” and a wider bar as well as its color. Priority has its own color and a thinner bar | Color alone | Levels must not depend on color |
| Submitting a link form in the panel closes only the form; the new link then shows in the panel | Close the panel, as the menu did | The owner sees the result, and nothing else typed there is lost |
| Topic names are compared without regard to capitals when offering to create one | Exact capitals | “garden” beside “Garden” is a mistake more often than a wish |
| Text in the Move field and in the task search does not count as unsaved | Count it | It is a search, not something to save |
| On touch screens the Move field does not take the focus by itself | Focus it everywhere | The keyboard would cover the places |
| Escape on the page itself closes a form opened there only when the focus is in it or nowhere | Always close it | Escape in the add box has nothing to do with it |
| Closing the search in the question about waiting tasks, without a pick, clears that answer | Keep it chosen, with nothing picked | The question could not be submitted, without saying why |
| Keeping the tasks of a topic in Next says beforehand that those that wait go to Soon | Say nothing | They leave the list the owner is looking at |
| In Move, the name of a list the task is already in offers no new topic and chooses nothing | Offer it, as for any name no topic has | Enter would make a stray topic called “Soon” |
| After Reopen, the focus goes to Move, which takes its place | The link to its list | It is the nearest action |
| **User decision, during implementation.** Muted level colors that suit the blue-gray theme: Priority is a blue-green, Urgent a soft red | The brighter green and orange first built | The owner asked for it |
| **User decision, during implementation.** An empty topic shows a thick plus where its ring would be, and no longer says “No tasks yet” | The ring and the label | The owner asked for it. Pressing it opens the topic with the focus in its add box |
| **User decision, during implementation.** The panel's order is: where the task is, with Move beside it; the level and arrows, labelled Priority; the linked tasks; the form; the history; then **Delete Task**, with the bin. This replaces the order in the design above | The order in the design: Remove among the actions at the top, and links below the form | The owner asked for it. Delete Task does what Remove did: the task goes to the Archive, and can be restored |
| **User decision, during implementation.** Linked tasks are ordinary task rows with Unlink at their end. Below them are three links, one per line at the right: “Add a follow up task”, “Add a task to do first” and “Link to a task to do first” | The names in the design: “+ Follow-up”, “+ Do first” and “+ Wait for…” | The owner asked for it: the short names were ambiguous |
| The rows in “Waits for” are ordinary ones too, not only those in “Waiting for this”. The wait after one, and what changes it, go below its row | Change only “Waiting for this” | Two kinds of rows in one section would look like a mistake |
| A task that waits for the open one has a dashed checkbox that cannot be checked, as in every list | Let it be checked there | It cannot be done before the task it waits for |
| **User decision, during implementation.** Topics can be put above tasks of any level. One put at the very top stays there, even above what becomes Urgent later | Topics always below the levels, as first designed | The owner asked for it. A topic stores a level that only places it, in the schema step this plan already adds |
| A topic cannot be dropped between two tasks of one level that Next shows only for their date | Give those tasks a stored place in Next | They have no order of their own there. Move up and Move down step over them |
| A task dropped just under such a task of its own level lands just above that group | Refuse the drop | It is the nearest place there is, and no other row moves |
| **User decision, during implementation.** The plus of an empty topic is white and smaller. In light mode it has the text's color | The green, larger plus first built | The owner asked for it. White does not show on a light background |
| **User decision, during implementation.** The three link forms are popups, and their links stand closer together. This replaces forms opened in the panel, several at once | Forms opened in place | The owner asked for it: finish or cancel one before going on. The form for a wait that already exists stays in place, because the owner named only those three |
| **User decision, during implementation.** What a wait means is behind an info icon to the right of its fields | Text always shown | The owner asked for it. It shows on pointing, on a tap and with the keyboard |
| **User decision, during implementation.** More space between a label and its field, in every form | The space first built | The owner asked for it |
| **User decision, during implementation.** Every badge that names a list or a topic leads there. An archived topic's badge stays text | Only topic badges | The owner's words were “wherever there is a badge for another view … we should do it”. This reading was told to the owner |
| **User decision, during review (2026-12-31).** The check of the panel on a real iPhone moves to the plan “Use Horizon from your phone over a private connection” (`p7r4m2qd`) | Keep it here and wait; use the iOS Simulator | The owner is not testing over Tailscale yet, and that plan already has checks on a real iPhone |

## Not tested

Nothing. The check of the panel on a real iPhone moved to the plan `p7r4m2qd`, as the Decision Log says.

## Post-merge checks

- [x] The installed Horizon was updated and kept its data. Run `node scripts/update-installed.mjs --check`, then open
      Settings. Expected: the copy is current, and the newest backup “Before an update” dates from the update. Needs the
      merge: the installed copy is built from `main`. — Verified by agent 2026-12-31 at 3af87e0:
      `node scripts/update-installed.mjs --check` → “Horizon is up to date”. The update itself reported 29 tasks and 139
      history entries kept. The newest file in the backup folder is a migration backup of 22:00:01 UTC, the time of the
      update, and `web/src/Data.tsx` names that kind “Before an update”. The Settings page itself was not opened,
      because it belongs to the owner's private copy.
- [x] The owner's earlier highlights show as Priority. Expected: the same tasks stand out as before, except that
      those due today or overdue are Urgent, and those due tomorrow are now Priority too. Needs the merge: the installed copy is built from `main`. Needs a person: the
      real tasks are private. — Confirmed by the user 2026-12-31: asked whether the tasks highlighted before stand out as
      Priority, those due today or overdue as Urgent and those due tomorrow as Priority, the owner answered “Yes, all
      correct”.

## Review

### Findings

- [x] Typing the task's own list under Move, then Enter, made a topic of that name — fixed (bd95010)
- [x] A waiting task told to go to “Next” under Move chose a topic whose name holds “Next” instead — fixed (51496b7)
- [x] The links of a removed task did not show what it waited for — fixed (b2fbad7)
- [x] Opening a task showed its links late, and moved what was below them — fixed (b2fbad7)
- [x] A topic could not be put above a task that Next shows only for its date — fixed (27902d4)
- [x] Undo put a topic that was last of its level in another place — fixed (27902d4)
- [x] A topic put last in a list of topics could be pinned to the top — fixed (27902d4)
- [x] A task dropped below a topic could lift that topic above tasks shown only for their date — fixed (0a474da)
- [x] On a phone, the explanation of a wait was cut off in “Add a wait” — fixed (0a474da)
- [x] Putting a task above a topic could change the hidden order of two tasks that did not move — fixed in review (6b0af70)
- [x] Escape on the info icon of a wait closed the whole form and lost what was typed — fixed in review (afdf223)
- [x] In Next, Escape right after “More time” left its form open — fixed in review (afdf223)
- [x] A date typed under “Ask again on” was lost when its task was removed — fixed in review (009cf65)
- [x] Dragging in a long list worked out the current day again for every comparison — fixed in review (a31a875)
- [x] Escape still closed the form when the info icon was only pointed at — fixed in review (2860a20)
- [x] A wait typed for a task disappeared, or did not say why it could not be saved, once the task was removed — fixed in review (bfc14c6)

### Verification

- Pass 1 at b0f24d4 (fresh-context subagent): no blocking finding, one actionable. Its three notes were fixed too, in bd95010
- CI passed at b0f24d4: `scripts/check.sh` with the Python planner's tests, and the browser tests in WebKit
- At bd95010: 187 browser tests and 94 client unit tests passed locally
- Pass 2 at bd95010 (fresh-context subagent): no blocking finding, one actionable. Its two notes were fixed too, in 51496b7
- CI passed at bd95010
- At 6578297, with the owner's changes: 189 browser tests and 94 client unit tests passed locally
- Pass 3 at 6578297 (fresh-context subagent): no blocking finding, two actionable, fixed in b2fbad7
- CI passed at 6578297 and 2a53c7b
- Pass 4 at 2a53c7b (fresh-context subagent): one blocking finding and two actionable, fixed in 27902d4
- CI passed at 27902d4. A pass started there was stopped before it reported, because the owner's next changes replaced the code it was reading
- Pass 5 at 0edf6ec (fresh-context subagent), over everything since 2a53c7b: no blocking finding, two actionable, fixed in 0a474da. In 84 random walks through the service, every Undo of a topic's move or archiving restored the order
- CI passed at 0edf6ec
- At 0a474da: 198 browser tests and 97 client unit tests passed locally
- CI passed at 0a474da
- Pass 6 at 0a474da (fresh-context subagent), over the fixes of pass 5: clean, no blocking or actionable finding. 9,942 random moves through the service changed the order of no other row. Of its two notes, the missing test of the focus in a new topic's popup was added. The other stays: on a screen only 320 pixels wide, the unit of a wait is cut to “hou” in “Change the wait”
- Review, pass 1 at 9cf216b (fresh-context subagent), over the whole change: no finding. CI passed there. The five findings above came from the pull request's automated review, and were confirmed here first
- At the fixes: 201 browser tests, 97 client unit tests and the Go tests passed locally. 45,083 random moves kept the order of every row that was not moved; the code before the fix failed that check
- Review, pass 2 at a31a875 (fresh-context subagent), over those fixes: no blocking finding, two actionable, fixed in 2860a20 and bfc14c6. CI passed at a31a875
- At bfc14c6: 202 browser tests and 97 client unit tests passed locally
- Review, pass 3 at bfc14c6 (fresh-context subagent), over the last two fixes: clean, no blocking or actionable finding. Its one note stays: a wait typed for a task that another device completes shows a disabled button without saying why
- Known limit, left as it is: Undo of a topic's move restores the order that was shown. If the topic was first only because the tasks above it had lost their level, it stays above one that is raised again later
- CI passed at bfc14c6, with the browser tests in WebKit
- The owner approved bfc14c6 on 2026-12-31, in the /plan-review chat, in answer to the question that named that commit: “I approve”. Pull request 9 had been merged at that same commit

### Result

- Status: complete
- Reviewed implementation commit: bfc14c6e5baf3576d59f24dfb207644ceb02854c
- Base commit: 7258a602ee060205e6cdcc5636ee1f0c1f9881f1

### Approval
- Decision: approved
- Reviewed implementation commit: bfc14c6e5baf3576d59f24dfb207644ceb02854c
- Confirmed by: human

## Completion summary

Horizon 0.2.0 has all three steps of this plan: Priority and Urgent with yearly events as rows of Next, topics in Next
with **Add topic** beside **Add**, and one panel for everything a task can do, with Enter and Escape working the same way
everywhere. Pull request 9 merged it, and the owner's installed copy runs it. The changes the owner asked for along the
way are in the Decision Log.

## Verification

- Absorbing commit: 3af87e0969db701f3bfbe3faf492d9545a341987
- Approved commit: bfc14c6e5baf3576d59f24dfb207644ceb02854c. The merged commit has exactly the same files, and nothing
  was written after the approval
- Tests: the “Check” workflow on GitHub passed for the merged commit (run 53040979758). They were not run again locally
- Code: the merged code was spot-checked against the plan's main claims: the schema step, the export format, the level
  rules and their shared table of cases, topics in Next, and the removal of the old menu. The full reviews are under
  Review, and were of the same files
- Documents: `README.md` describes the levels, yearly events, topics in Next, the panel, and Enter and Escape as they now
  are. `internal/version/CHANGES.md` has the 0.2.0 entry
- Post-merge checks: both settled, one by an agent and one by the owner
- Not verified here: the panel with a real iPhone's keyboard. That check is in the plan `p7r4m2qd`
