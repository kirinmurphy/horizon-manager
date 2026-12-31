---
id: 6becwqjo
next_action: Run /plan-promote to check this plan against the current code and make it ready to build
blocked_by: []
depends_on: []
related: [t4k9w2zb]
reviewed_commit:
worktree:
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
- Every list sorts Urgent, then Priority, then the rest, each in the owner's order. Topics are always in the rest.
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

The place is stored as a position and the date it belongs to. An event whose stored date is not its current occurrence
has no place yet, so nothing has to be written when its notice day arrives. Reordering Next saves the place of
every row shown there. As with tasks and topics, a new position alone does not change an event's revision, so
reordering never conflicts with an edit on another device.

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
- **Remove** stays with the actions, because the Archive can restore the task. It closes the panel.
- Moving closes the panel, as it closes the menu today, unless something typed is not saved. Changing the level and
  reordering keep it open. None of them loses what is typed.
- The three link buttons open their forms in place, with the same choices as now.
- **History and permanent changes** is closed at first. Open, it holds the history, “Clear this history…” and “Delete
  permanently…”, which still ask first.
- A completed task shows Reopen as its action, and a removed one Restore. A waiting task shows everything.

### Enter and Escape

| In | Enter | Escape |
| --- | --- | --- |
| Any single-line field | Submits its form | Closes the popup it is in |
| A task's name | Saves. Line breaks pasted into it become spaces | Closes the panel |
| A note | Saves. Shift+Enter adds a line. On a touch screen Enter adds a line, because phone keyboards have no Shift+Enter | Closes the panel |
| The Move list | Takes the chosen line. Does nothing when none is chosen | Closes only the list |
| The task search | Picks the first match | Closes only the search. Inside the question about tasks that wait for a removed one, that question stays open and is not submitted |
| A choice among radio buttons | Submits its form | Closes the popup it is in |
| A select box or a button | What the browser does | What the browser does, then the popup it is in |
| A form opened in place | Submits it | Closes only that |
| A confirmation | Presses the focused button. Cancel has the focus at first, so a second Enter never deletes anything | Closes only that |

- Escape closes one layer at a time, innermost first. It does the same as that layer's close or cancel button, so what
  was typed and not saved is dropped as it is today.
- Enter that finishes a word in an input method, such as for Japanese, does not submit.
- During a drag, Escape still ends only the drag.

### What is stored

One schema step, appended to `migrations` in `internal/store/schema.go`:

| Table | Change |
| --- | --- |
| `tasks` | `circled` (0 or 1) becomes `level` (0 none, 1 Priority, 2 Urgent). The values carry over |
| `annual` | Adds `now_position` and `placed_for`, both empty at first |

Topics need no change: their list is stored as text. In the API, `circled` becomes `level`. In the export, `Circled` becomes `Level`, and
the format is named `horizon-v3`. A page left
open during the update has its highlight requests refused rather than misread, and the page already offers to reload.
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

- [ ] Add a store test that converts highlighted tasks and yearly events from the current schema, and see it fail.
- [ ] Add the schema step, and load, save and export the new fields. Leave an event's position out of what changes its
      revision.
- [ ] Replace `Circled` with the level in the planner, commands, API and `internal/legacy/import.go`. An imported
      high-priority task becomes Priority.
- [ ] Work out the shown level from the owner's level and the date, in Go and in `web/src/labels.ts`, and sort by it.
      Give both the same table of cases.
- [ ] Include yearly events in the rows, order and list revision of Next, and in reordering.
- [ ] Apply the drag rule in `web/src/order.ts`, and refuse in the service a level that does not fit.
- [ ] Show both levels, and yearly events as rows with a popup to edit them. Remove `CheckedItem` and the block above
      the list.

### 2. Topics in Next and the Add row

- [ ] Allow Next as a topic's list, and keep new topics made from a task out of Next. Make
      `followUpHome` give Soon for an archived topic that was in Next. Test every way a task falls back to
      its topic's list: archiving, restoring, reopening and adding a follow-up.
- [ ] Offer Next in the topic menu, and accept a topic dropped on the Next tab.
- [ ] Rename the New topic button to “Add topic”, and move it into the add form's row, in Next, Soon and
      Eventually. Remove the empty space above the list.

### 3. Task panel, Enter and Escape

- [ ] Build the panel in place of `TaskMenu` and `TaskDetails`, and point every way of opening either at it.
- [ ] Build the Move list, usable by keyboard and by touch.
- [ ] Remove the ⋯ button from task rows, and the menu steps and styles that nothing uses any more.
- [ ] Submit the task search and the question about waiting tasks with Enter. The search appears inside that question, and
      one form cannot hold another, so the search handles its own Enter there. Also give Cancel the focus in confirmations.
- [ ] Try Enter in every form and Escape in every popup, and fix what differs from the table above.

The pull request adds one entry to `internal/version/CHANGES.md`. Its level is Breaking: the ⋯ button that the owner
uses to reach every task action goes away. `AGENTS.md` has the rule, and the owner can overrule the level before merging.

## Documentation impact

| Document | Update |
| --- | --- |
| `README.md`, “Use it every day” | The table of actions no longer mentions a task's ⋯ menu. New text for levels, yearly events in Next, topics in Next, the panel, and Enter and Escape. The 12-hour rule goes |
| `internal/version/CHANGES.md` | One entry |

## Validation

| Behavior | Check |
| --- | --- |
| Highlights and yearly events survive the update, and a backup is made first | `internal/store/convert_test.go`, `internal/store/recovery_test.go` |
| Levels by date, including midnight in the planning time zone and February 29 | Table tests in `internal/planner` and `web/src/labels.test.ts` |
| Dragging between levels, including each row of the table above | `web/src/order.test.ts` |
| An event starts last, can be moved, keeps its place until its day ends, and starts last again next year | `internal/store/annual_test.go` |
| Pressing an event's name does not complete it. Its checkbox does | `web/e2e/now.spec.ts` |
| Topics in Next: create, move, drag, archive and keep tasks, with one that waits | `internal/store/lists_test.go`, `web/e2e/topics.spec.ts` |
| Every action of today's ⋯ menu and expanded view works from the panel, by phone and by keyboard | `web/e2e/planning.spec.ts`, `web/e2e/quick-use.spec.ts` |
| Typed text survives a move, level change or reorder in the panel | `web/e2e/late-answers.spec.ts` |
| Enter and Escape, for each row of their table | `web/e2e/quick-use.spec.ts` |

Run `scripts/check.sh` once before opening the pull request, because stored data changes, and `node scripts/check-version.mjs`.
Test by hand only on another port with made-up data: port 8790 serves the owner's real tasks.

## Risks

| Risk | What limits it |
| --- | --- |
| An older version refuses the converted database, so going back needs a restore | Horizon makes a backup before converting. Test the conversion from the current schema |
| The Go and browser rules for levels drift apart, so a row jumps after a refresh | Both are tested with the same cases |
| Removing ⋯ hides an action the owner relies on | The checks cover every action the old menu had |
| The panel is too tall on a phone | Look at it at 375 pixels wide. Links and history take one line each when there is nothing in them |

## Post-merge checks

- [ ] The installed Horizon was updated and kept its data. Run `node scripts/update-installed.mjs --check`, then open
      Settings. Expected: the copy is current, and the newest backup “Before an update” dates from the update. Needs the
      merge: the installed copy is built from `main`.
- [ ] The owner's earlier highlights show as Priority. Expected: the same tasks stand out as before, except that
      those due today or overdue are Urgent, and those due tomorrow are now Priority too. Needs the merge: the installed copy is built from `main`. Needs a person: the
      real tasks are private.
