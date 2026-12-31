---
id: t4k9w2zb
next_action: Pull request 5 is merged and the owner approved it. Run /plan-close, which updates the installed Horizon and converts the real tasks after a backup; the owner then checks them once there.
blocked_by: []
depends_on: [6259697e]
related: [1y5gy448, xk8h19n5, p7r4m2qd]
reviewed_commit: 5621427914ee32de12352631a6dece180617cb6e
worktree: priority-lists-and-topics
case_study: write
---

# Plan by priority and topic instead of by day

## Summary

Horizon asks the owner to decide which day, week or month each task belongs to, and moves unfinished tasks along as time passes. The owner does not plan that way. Their lists hold what they want done sooner or later, and moving tasks between dates is work without value.

This plan replaces the dated cards with three lists named for priority: **Next**, **Soon** and **Eventually**. It adds topics for goals with many tasks, such as a trip, and a fourth list, **Annually**, for birthdays and other yearly dates. Deadlines stay. Horizon uses them, and the order tasks depend on each other in, to show in Next what must be started. Any task can also hold a note with recognizable links.

## Goals

- A task stays where the owner put it until the owner moves it.
- Next shows everything pressing, including tasks that live in another list.
- A topic gathers all the tasks for one goal and shows which can be started.
- A task that waits for another cannot be put in Next before its turn.
- When a waiting task has a deadline, the tasks before it show when they are needed.
- A task can hold a description or link, with an icon for the kind of link.
- Every existing task, link, birthday, contact and history entry survives the change.

## Out of scope

- Planning a task for a particular day.
- Repeats other than yearly.
- Subtopics, a deadline for a whole topic, and notes on topics or yearly dates.
- Previews, titles or pictures fetched from linked pages. Horizon contacts no outside service.
- The Python planner in `horizon/`.

## Terms

| Term | Meaning |
| --- | --- |
| List | Next, Soon or Eventually |
| Topic | A named group of tasks, shown as one row in Soon or Eventually |
| Home | The one place a task lives: a list or a topic |
| Waiting task | A task that cannot start because of another task |
| Wait | Time that must pass after a task is done before the next can start, such as two weeks for a visa |
| Needed-by date | The latest day to finish a task: its own deadline or one worked out from the tasks that wait for it |

## Current state

| Area | Today | Where |
| --- | --- | --- |
| Placement | Each task is on one card: a day, week, month or Someday | `Card` in `internal/planner/dates.go` |
| Time passing | Unfinished tasks carry forward. The third time, Horizon asks whether to keep them | `rollover` in `internal/planner/planner.go` |
| Deadlines | Horizon moves a task to This Week 7 days ahead and to Today 2 days ahead | `applyDeadlineRules` in `internal/planner/planner.go` |
| Dependencies | A task can wait for other tasks, with an optional delay, or for something outside Horizon. Loops are refused. A delay ends by itself | `internal/planner/links.go` |
| Waiting tasks | They can be put on any card, including Today. A waiting task's deadline does not affect the tasks before it | `move` in `internal/planner/actions.go` |
| Grouping | A task has a free-text project, shown beside its text | `Project` in `internal/planner/model.go` |
| Yearly dates | Birthdays only, in the People dialog. Reminders show only on the notice day and on the day | `internal/planner/people.go`, `web/src/People.tsx` |
| Notes | None | |

The service makes every planning decision and the web client shows the result. This plan keeps that split.

## Proposed design

### What the owner sees

```text
 Next        Soon        Eventually        Annually

 Next
   > Did “Submit visa application” come through?   Wait is over
   [ ] Return library books     Due today                            highlighted
   [ ] Find a glasses place [link icon]
   [ ] Learn 20 phrases         (Brazil)
   [ ] Measure the hallway      (1 waiting)
   [ ] Pay water bill           Due Friday (Soon)
   [ ] Get passport photos      Due Wed (Brazil)
   [x] Book the car service

 Soon                                                  New topic
   [ ] Pay water bill           Due Friday
   (o) Brazil
   [ ] Order running shoes
   [-] Order the shelves
       Waits for Measure the hallway
```

The tabs are at the top on phones and desktops, below a header that holds the logo, the Archive and Settings. The logo is a sun on the header's line, and the browser tab and home screen icons match it.

Each list is one flat list without headings, and no task is nested under another. Rows, highlighting and folding keep the rules the dated cards had.

| List | Holds |
| --- | --- |
| Next | Tasks the owner put there, plus open tasks from anywhere whose needed-by date is close |
| Soon, Eventually | Single tasks and topics, in one order |
| Annually | Yearly dates, next one first |

Next also reminds of yearly dates that are close. A finished wait or a held-up task is one folded line, which opens to show its answers.

Each list and topic ends with the tasks completed there today. A topic also keeps its earlier completed tasks, folded. The Archive, a popup opened from the header, has a list of all completed tasks by date, because earlier day cards no longer exist to show them.

### What a row shows

| Part | Shown when | Pressing it |
| --- | --- | --- |
| Checkbox | Always. Dashed and off while the task waits | Completes the task |
| Link or note icon, beside the name | The note has links, or is a note without any | Nothing of its own; the row opens the task |
| Date, such as “Due Friday” | The task has a deadline or a worked-out date. The year is given only when it is a year or more away | Nothing of its own |
| “2 waiting” | Other tasks wait for it and it has no topic | Opens the linked tasks |
| Topic badge | The task is shown outside its topic | Opens the topic |
| List badge, such as “Soon” | The task is shown outside its list | Nothing of its own |
| “Waits for Measure the hallway” or “Can start 2 weeks after Submit visa application” | The task waits | Nothing of its own |

The count and topic badges are gray, and list badges have the color of their list. When there is no room beside the name, these go below it, dates first.

**Linked tasks** is a popup that looks like a topic. It shows every task tied to the one pressed, directly or through others, in either direction and from any list: open ones in the order they can be done, then completed ones. It makes no topic.

**A task's details** show its topic or list, and what it waits for, once each and as links. **Move** is beside the first, **Change** and **Unlink** beside the second.

### Where a task lives

A task has one home. A topic task can also be **in Next** while its home stays the topic. It is one task shown twice, so completing it in either place completes it.

| Action | Single task | Topic task |
| --- | --- | --- |
| Put in Next | Its home becomes Next | It stays in the topic and also shows in Next |
| Take out of Next | The owner picks Soon, Eventually or a topic | It shows only in the topic |
| Move to Soon or Eventually | Its home changes | It leaves the topic, and any place in Next |
| Move to a topic | Its home becomes the topic. If it was in Next, it stays there too | Its topic changes |

Tasks can be dragged to the Next, Soon and Eventually tabs and onto a topic row. The task menu offers the same moves, plus **New topic…**. Every move offers Undo.

### Topics

- Soon and Eventually each have a **New topic** button, so a topic can start empty. It can be renamed later.
- A topic is in Soon or Eventually. Moving it takes its tasks along. Topics and tasks share one order in a list, and either can be dragged between the others. Highlighted tasks stay first.
- A topic cannot be put in Next. Only its tasks can.
- Where a task has its checkbox, a topic has a ring: black for what is left, green for what is done, and all green once every task is done. In dark mode, the part left uses a gray of the dark theme.
- Opening a topic row shows its tasks in a popup. Dialogs opened from it return to it. The tabs are behind it, so its tasks move to a list by their menu.
- Waiting tasks are rows after the ones that can start, in the order they can be done, as in every list. Each says what it waits for. A worked-out date that a set wait decides says so, such as “Due Jan 7, 2 weeks before Book flights”.
- A task that was waiting and no longer is shows **Ready**.

When every task in a topic is done, the topic offers to archive itself. Archiving a topic that still has open tasks asks first:

| Choice | Result |
| --- | --- |
| Keep them | They become single tasks in the topic's list. Those in Next stay in Next |
| Remove them | They go to removed tasks. Tasks elsewhere that wait for them are asked about, as removal does today |

The Archive lists archived topics, to restore or delete permanently. Restoring one brings back the topic with its completed tasks. Deleting one makes the completed and removed tasks still in it single tasks whose home is Soon, and erases the topic's name.

Reopening a completed task, or restoring a removed one, whose topic is archived makes it a single task in the topic's list. Undoing the removal of a completed one puts it back in the archived topic.

### Close deadlines

An open task that is not waiting shows in Next from seven days before its needed-by date. The number of days is a setting. The task keeps its home, which the row names. It comes after Next's own tasks, by date, and has no place of its own to change there. A task already in Next keeps its place and is shown once.

Highlighting stays as it is today: highlighted tasks come first in every list and topic. Those are the ones the owner highlighted, and those overdue, due today, or due at a time within 12 hours. What a close date brings into Next is worked out each time and never stored, so it cannot be dismissed: a task leaves when it is done or its date changes.

### Tasks that wait

A waiting task cannot be in Next. The menu says which task or wait is in the way, and the service refuses the move.

**Where a task goes when it starts to wait.** The form that links two tasks says so before the owner confirms.

| The task that now waits | Goes to |
| --- | --- |
| In a topic, and also in Next | It leaves Next and shows only in its topic |
| In Next, without a topic | Soon |
| In Next or Soon, without a topic, linked to wait for an unfinished task in Eventually | Eventually, so that Soon does not fill with tasks behind one that was put off |
| Anywhere else | It stays, unless it joins a topic as below |

What it waits for keeps its place in Next, and changes home only to join a topic, as below. The waiting task does not return by itself when the wait ends; it shows **Ready** where it is. Moving either task later moves only that one.

**Unlink…** in the ⋯ menu of either task takes the link away. Its Undo puts the link back, with any answer about its wait, without moving anything.

**Linking can put tasks in one topic.** It never makes a topic unless the owner asks for one by name:

| The two tasks | Result |
| --- | --- |
| Both in topics | They stay where they are |
| One in a topic | The other joins it, with every single task linked around it |
| Neither in a topic | They stay where they are, except that the one that waits can have to leave Next or Soon, as above. The owner can choose to make a topic for them and name it. It takes the place of the first task. It is in Eventually only when all of them were, otherwise in Soon |

A task in Next that can start stays there too. Stopping a wait leaves the topic as it is. A task taken out of its topic that still waits is a row at the end of its list, with its checkbox off.

**Something needed from outside Horizon is an ordinary task**, such as “Get the estimate”. The menu's **Add a task to do first…** creates one, with an optional deadline, that the chosen task waits for.

**A wait ends only when the owner says so.** Completing “Submit visa application” starts its two-week wait. When the time is up, Next asks whether it came through. **Yes** frees the next task. **More time** sets a new date. The owner can also say yes early from the task that waits. A link with no wait frees the next task at once.

**Yes** offers Undo, which returns the wait to where it was. Changing the length of a wait after the first task is done counts again from that completion, as today, so a wait already answered can ask again.

```mermaid
stateDiagram-v2
  Waiting: Next task waits
  Counting: Wait is counting
  Asking: Next asks if it came through
  Ready: Next task is ready
  Waiting --> Ready: first task done, no wait set
  Waiting --> Counting: first task done, wait set
  Counting --> Asking: time is up
  Counting --> Ready: owner says yes early
  Asking --> Ready: owner says yes
  Asking --> Counting: owner gives more time
  Ready --> Counting: owner sets a longer wait
  Counting --> Waiting: first task reopened
  Asking --> Waiting: first task reopened
  Ready --> Waiting: first task reopened
```

### Needed-by dates

For a task A and each open task C that waits for it:

```text
needed-by(C) = the earlier of C's own deadline and any date passed back to C
date passed back to A = needed-by(C) − the larger of (wait between A and C, 3 days)
needed-by(A) = the earliest of A's own deadline and every date passed back to it
```

The three days leave room to do C and are a setting. A wait in hours counts as whole days, rounded up. Only open tasks that still hold something back count.

Example: “Book flights” is due March 20 and waits two weeks after “Submit visa application”, which waits for “Get passport photos”.

| Task | Needed by | Shows in Next from | Why |
| --- | --- | --- | --- |
| Book flights | March 20 | When the visa has come through, if March 13 has passed | It is waiting until then |
| Submit visa application | March 6 | February 27, once the photos are done | 14 days before March 20 |
| Get passport photos | March 3 | February 24 | 3 days before March 6 |

A row shows a worked-out date like a deadline, as in “Due Wednesday”. In a topic it also says where the date comes from when a set wait decides it, as in “Due March 6, 2 weeks before Book flights”, or when the task has a deadline of its own too. Outside its topic, a row shows only the earliest of its dates.

A waiting task is marked **At risk** when its date can no longer be met. This uses a second date, the **latest date**, worked out like the needed-by date but subtracting only the wait, never the three days. A task is at risk when today plus the longest remaining chain of waits before it is after its latest date. A wait that is counting adds the days left until it asks, including any **More time**. One that is asking adds none. In the example, “Book flights” is at risk from March 7 if the application is not submitted.

| Case | Result |
| --- | --- |
| Several tasks must finish first | Each one that can start gets its own needed-by date |
| One task holds up several others | The earliest date wins |
| A task has an earlier deadline of its own | Its own deadline wins |
| The date is close, and a counting wait is in the way | Next shows one line naming the waiting task, what it waits for and its date, with a button to say it arrived. It shows even while other tasks are also in the way |
| A needed-by date has passed but the waits still fit | The task shows as late, and the task after it is not at risk |
| The task that waits is done or removed, or loses its deadline | The date it passed back disappears |
| Two tasks would wait for each other | Refused, as today |
| The tasks are in different topics or lists | It works the same way |
| A prerequisite is removed | Horizon asks what to do with the tasks behind it, as today |

### Annually

Each entry has an event name, such as “Sam Birthday”, a month and day, and an optional notice period. A date within a week stands out in the list. Without one, the existing setting applies, which is two days by default.

A reminder shows in Next from the notice day until it is checked off or the day ends. Today, birthday reminders show only on two separate days, so an owner who does not open Horizon on the notice day misses it. Checking an entry off settles this year only. It then stays with the tasks completed in Next until that day ends, where clearing the checkbox undoes it. February 29 keeps showing on February 28 in other years.

Entries are not tasks: they cannot be moved, wait for anything or appear in a topic. The People dialog is removed for now. Its contacts stay stored and in the export.

### Notes and links

A note is plain text of up to 5,000 characters in the task's details. Web addresses in it become links that open in a new tab. An icon beside the task's name says that there are links, or a note without any. It is not a button; opening the task lists the links.

| Kind | Recognized by address |
| --- | --- |
| Google Maps | `maps.google.*`, `google.*/maps`, `maps.app.goo.gl`, `goo.gl/maps` |
| Apple Maps | `maps.apple.com`, `maps.apple` |
| YouTube | `youtube.com`, `youtu.be` |
| Instagram | `instagram.com` |
| Any other page | Any other `http` or `https` address |

In these patterns `*` stands only for a country ending such as `com` or `co.uk`, so `google.example.com/maps` is any other page. The client recognizes links from one table, so adding a kind is one entry. Only `http` and `https` become links. Icons ship with the app, and links use `rel="noopener noreferrer"`. History records that a note changed, never its text.

### Data

`Card{Kind, Period}` becomes `Home{Kind, TopicID}`, where the kind is `now`, `soon`, `eventually` or `topic`.

```mermaid
erDiagram
  TOPIC ||--o{ TASK : "is home to"
  TASK ||--o{ LINK : "waits through"
  TOPIC {
    text name
    text list "soon or eventually"
    int position
    bool archived
    int rev
  }
  TASK {
    text home_kind
    text topic_id "set only in a topic"
    int position "order in its home"
    bool in_now "topic tasks only"
    int now_position "order in Next"
    text note
  }
  ANNUAL {
    text name
    int month
    int day
    int notice_days "empty uses the setting"
    text settled_for "the yearly date already handled"
    text settled_on "the day it was checked off"
    int rev
  }
  LINK {
    text delay "the wait"
    text ask_on "set by More time"
    bool released "set by the owner's yes, or at once with no wait"
  }
```

`ask_on` replaces the date worked out from the wait. Changing the time zone must not overwrite it. Reopening the first task or changing the wait clears it.

Needed-by and latest dates, Due soon, Ready and At risk are worked out from this data in a new file, `internal/planner/schedule.go`. None is stored.

History names a topic by its ID, never by its name, because history holds no text the owner typed. The history view looks up the current name, and says “a deleted topic” when there is none.

Removed with the dated cards: carrying forward, the “keep this?” questions, reviews of a week or month, date-based card stepping, “Moved from here” notes, automatic moves, the warning about planning past a deadline, and the project field. Their code, columns, styles and tests go too.

| Address | Change |
| --- | --- |
| `GET /api/board` | Returns Next, Soon and Eventually, their topic rows, and what needs attention |
| `GET /api/topics/{id}`, `GET /api/tasks/{id}/linked`, `GET /api/annual`, `GET /api/completed` | New |
| `GET /api/archive` | Also returns archived topics |
| `GET /api/people` | Returns contacts only |
| `GET /api/card` | Removed |
| `GET /api/export` | Carries the new records. Its format name becomes `horizon-v2` |

### Converting existing data

The next schema steps in `internal/store/schema.go` convert the owner's database when the new version first opens it. Horizon already makes a backup before any upgrade and applies the steps in one transaction.

Today each step is SQL text. The conversion needs the current time for history entries and must match project names in any alphabet, which SQLite's `lower()` cannot do. A step can therefore also be a Go function that receives the transaction and the current time. `migrate` takes that time from each caller, including `RestoreTo`, which recovers a backup without an open store. It must also accept a database with no settings and no `last_date`: every new or imported planner runs all the steps on an empty file before its settings are written. The conversion compares cards with the stored `last_date`, the latest planning day Horizon processed.

| Existing record | Becomes |
| --- | --- |
| Open task on today, tomorrow, any day of this week, this week, or an earlier card | Next |
| Open task on a later day | Soon. If it has no deadline, that day becomes its deadline, so the date is not lost |
| Open task on a later week, this month or a later month | Soon |
| Open task on Someday | Eventually |
| Open task that is waiting and would go to Next | Soon |
| Each different project name, ignoring case | A topic holding its tasks. Tasks that would go to Next are also marked in Next. The topic goes in Eventually when all its open tasks were on Someday, otherwise in Soon. With no open task, it is archived |
| Completed or removed task | The home its card would give it, with its dates unchanged |
| Wait still counting | Unchanged, but it now asks instead of ending by itself |
| Birthday | A yearly date whose name ends in “Birthday” |
| Something outside Horizon that an open task still waits for | An ordinary task before it, “Get” and the text, due on the check-in day. On a completed or removed task it becomes a line in the note. One that had arrived is dropped; the backup made before the upgrade has it |
| A single task linked to one in a topic | It joins that topic. Linked tasks with no topic stay in their lists |
| Settings | The This Week number becomes the Due soon number, and the Today number is dropped. The birthday number becomes the yearly default. The allowance between dependent tasks is written as 3 |
| Saved undo of a task's last move | Cleared, because the old card no longer exists |

Every converted task and yearly date gets a new revision, so that a page opened before the update cannot change it unseen. Every converted task also gets a history entry with its old card and new home. Old history keeps its card names, so labels for them stay in the history view only.

`internal/legacy` imports the Python planner's lists by the same mapping. `--place my-list=soon` or `=eventually` chooses where a project list's topic goes.

### Decisions

| Decision | Alternative | Reason |
| --- | --- | --- |
| User decision: close deadlines show in Next without changing the task's home | Move the task to Next, or only raise it in its own list | Nothing changes lists by itself, and Next is complete |
| User decision: topics are rows in Soon or Eventually | A top-level tab for each topic | The tabs do not grow, and a topic's list shows how soon it matters |
| User decision: Annually is a fourth list | A Birthdays topic fixed in Soon | A date ten months away is not soon, and anniversaries and renewals fit too |
| User decision: a finished wait asks before freeing the next task | End by itself, or choose for each wait | An estimate is not an arrival |
| Worked out while planning: the gap is the larger of the wait and three days | Add them together | A two-week wait before March 20 gives March 6, the date shown to the owner |
| Worked out while planning: project names become topics | Keep both | Two ways to group the same tasks would compete |
| Worked out while planning: yearly reminders stay until checked off or the day ends | Show on two days only | A 30-day notice seen on one day is easily missed |

## Implementation plan

Notes come first because they depend on nothing else. The browser tests for dated cards fail from step 2 until step 4 is finished.

### 1. Notes and links

- [x] Add the note to the task, its schema step, `edit`, the export and the conflict comparison in `web/src/Questions.tsx`.
- [x] Add link recognition in `web/src/links.ts` with icons, and show notes in the details and on rows.

### 2. Lists, topics and conversion

- [x] Replace `Card` with `Home`, add topics and their actions, and remove the dated rules from `internal/planner`.
- [x] Let a schema step be a Go function, then add the conversion. Test it with made-up records written as SQL text into a database at the current schema.
- [x] If `scripts/update-installed.test.mjs` is on `main` by then, update it (not on `main` when this was built). It makes a test program by editing the end of the step list in `internal/store/schema.go`, and adds tasks by card. Keep the `tasks` and `events` tables and the counts in `GET /api/data`, which `scripts/update-installed.mjs` reads.
- [x] Rework `TestUpgradeFromEveryOlderSchemaKeepsEverything`, which undoes each step with SQL. A conversion cannot be undone that way.
- [x] Add topics to the revision lists in `State.Revs` and `prepareRestore`, so that restoring a backup works and old pages cannot match restored topics.
- [x] Update storage, history, export and the API addresses.

### 3. Waiting and dates

- [x] Keep waiting tasks out of Next, for moves, new links, reopened and restored tasks, and undone removals.
- [x] Make waits end only on the owner's answer, with “Yes” and “More time”. This includes `rescheduleDayDelays`, which must keep a date set by “More time”, and `reattach`, which must not free a task whose wait was never answered.
- [x] Add needed-by dates, Due soon, Ready and At risk in `internal/planner/schedule.go`.

### 4. Screens

- [x] Replace the tabs and card panel with the lists, topic rows and topic view, on phone and desktop.
- [x] Update the task menu, details, dragging, attention lines and settings.
- [x] Cover topics in the conflict comparison in `web/src/Questions.tsx` and in `web/src/replaces.ts`, which drops unsaved edits that a newer one replaced.
- [x] Add completed tasks and archived topics to Settings (now in the Archive).

### 5. Yearly dates

- [x] Turn birthdays into yearly dates in the planner, storage and API, including the revision lists in `State.Revs` and `prepareRestore`.
- [x] Add the Annually tab, and leave contacts in People (since removed for now; contacts stay stored). The conflict comparison in `web/src/Questions.tsx` finds birthdays through `GET /api/people` today, so point it at `GET /api/annual`.

### 6. Import and documentation

- [x] Update `internal/legacy` and the `--place` option in `cmd/horizon/main.go`.
- [x] Update `README.md`, and remove code, styles and tests that nothing uses.

### 7. Flat lists

- [x] Topics and tasks share one stored order in Soon and Eventually, also after conversion and import
- [x] A close date adds a task to the end of Next instead of a Due soon list
- [x] Lists without headings, folded reminders, topic rings, and topics in a popup
- [x] README describes the flat lists
- [x] A linked task joins the topic of the other, and outside waits are ordinary tasks, also after an upgrade

### 8. The owner's changes after trying it

- [x] Next instead of Now, tabs at the top, a header with the sun as its logo, and matching app icons
- [x] The Archive as a popup of its own, and People removed for now
- [x] Yearly dates with one event name, a shorter form, and close ones standing out
- [x] Linking makes a topic only when asked, with a name, and Unlink is in the ⋯ menu
- [x] Waiting tasks as flat rows with a dashed checkbox, in every list and topic
- [x] Shorter dates and wait text, and a task's place and what it waits for as links in its details
- [x] The count of waiting tasks opens the linked tasks, and a topic badge its topic
- [x] The link form says where a task goes when it has to wait, and it follows a task in Eventually

## Validation

All tests use made-up tasks, disposable directories and a clock they control. None contacts port 8790, which serves the owner's real tasks.

| Behavior | Checked in |
| --- | --- |
| Every row of the conversion table, including on a Sunday, and with a project spelled two ways | `internal/store` |
| Converting keeps the tasks, links, birthdays, contacts and earlier history entries | `internal/store` |
| A new planner, an imported one, and a first start that stopped before settings were written all open | `internal/store`, `internal/legacy` |
| History and the converted entries hold no topic name | `internal/store` |
| Linking puts tasks in one topic by each row of its table, and what must be done first comes first | `internal/store`, `web/e2e` |
| Outside waits become tasks or notes, and a saved task linked to one in a topic joins it | `internal/store` |
| A task lists everything it is linked to, in either direction | `internal/store` |
| The count of waiting tasks opens the linked tasks, and a topic badge its topic | `web/e2e` |
| A task linked to wait for one in Eventually goes there from Next and Soon, a finished one moves nothing, and neither does putting a link back | `internal/store` |
| The link form says where the task goes, and says otherwise once a topic is chosen | `web/e2e` |
| A failed conversion leaves the old database usable, and restoring an older backup converts it | `internal/store` |
| Nothing changes home when days, weeks and months pass | `internal/store` |
| The March example gives the dates in its table and is at risk from March 7, not March 6 | `internal/planner` |
| Every row of the needed-by case table | `internal/planner` |
| For A → B → C with no waits and C due March 20, nothing is at risk on March 18 | `internal/planner` |
| A waiting task cannot reach Next through a move, a drag, a new task, an undo, a restored task or a reopened prerequisite | `internal/store` |
| A wait asks when its time is up, after the Mac was off, and never ends by itself, also after a time zone change or an undone removal. A date set by “More time” survives both. Undoing “Yes” and changing an answered wait make the task wait again | `internal/store` |
| Deleting a topic, and reopening or restoring a task from an archived one | `internal/store` |
| A topic goes between two tasks and a task between two topics, and a stale order of either is refused | `internal/store` |
| A task in Next with a close date keeps its place, and one from another list comes after Next's own | `internal/store` |
| Lists have no headings, a topic's ring shows its share done, and a topic opens in a popup that dialogs return to | `web/e2e` |
| Archiving a topic with open tasks, both choices, including a task elsewhere that waits for one of them | `internal/store` |
| Yearly reminders: notice period, checked off and shown as done only that day, undone, missed, across New Year, February 29 | `internal/store` |
| Each link kind, lookalikes such as `notyoutube.com` and `google.example.com/maps`, `javascript:` text, and punctuation after an address | `web/src/links.test.ts` |
| Use on a phone and a desktop: add, put in Next from a topic, complete in either place, drag to a tab and to a topic, and undo | `web/e2e` |
| A stale edit to a topic or note on a second device is shown before it is saved over | `web/e2e` |
| Rows fit a phone, with controls large enough to tap and readable in light and dark | `web/e2e` |
| Opening the app and a task with links sends nothing outside Horizon | `web/e2e/private-app.spec.ts` |

- [x] `scripts/check.sh` and both GitHub checks pass.
- [x] A search finds no remaining use of the removed rules, columns, styles or addresses.

## Not tested

- [x] The conversion of the owner's real tasks looks right before merging. The owner runs these with the program built from the branch, on a copy, while the installed Horizon keeps running: `./bin/horizon restore --backup <newest file in the data directory's backups folder> --to <new folder outside this repository>`, then `./bin/horizon serve --data-dir <that folder> --port 8791`, and opens `http://localhost:8791`. Expected: tasks from today and this week are in Next, project names are topics, linked tasks are still linked, anything you waited for outside Horizon is a task starting with “Get”, and birthdays are in Annually. Delete that folder afterwards, because it holds real tasks. Needs a person: agents must not read the owner's real tasks, and only the owner can recognize them. — Confirmed by the user 2026-12-30: "It looks right"

## Post-merge checks

- [x] The owner's real tasks were converted. Open `http://localhost:8790` after the installed copy is updated. Expected: tasks from today and this week are in Next, project names are topics, birthdays are in Annually, and Settings lists a backup made before the upgrade. Needs the merge: the installed copy is built only from merged code. Needs a person: only the owner can recognize their real tasks. — Confirmed by the user 2026-12-30: "Yes, it looks right", after the changes they had made in the trial copy were brought in (see Verification)

## Documentation impact

`README.md` is the only reader-facing document.

| Section | Change |
| --- | --- |
| Use it every day | Rewritten for lists, topics, Annually, waits, needed-by dates and notes |
| Privacy | Says notes are stored like task text, and that opening a link contacts that site |
| Move from the Python planner | New list mapping and `--place` values |
| Develop v1 | No change expected. Recheck the commands |

## Risks

| Risk | Response |
| --- | --- |
| The conversion runs on real tasks without the owner present, if “Update the installed Horizon automatically after a merge” (1y5gy448) lands first. That is likely: its script is written, and it runs when a merged change is closed | The owner tries the conversion on a copy before merging (see Not tested). The backup, the single transaction and conversion tests on records in the current format. That plan also restores the data when an update fails |
| The conversion puts some tasks in the wrong list | Nothing is deleted, the old card is in each task's history, and moving a task is one action |
| Next fills up, because all of this week goes there | The owner sorts it once. Nothing is added later except by the owner or a close date |
| A page left open during the update still runs the old client | It is likely to stop working at its next refresh, within 30 seconds, and needs a reload. Until then, new revisions refuse its changes to converted tasks |
| Going back to the old version | It refuses the new database. The backup made before the upgrade must be restored with it, within the 30 days Horizon keeps it |

## Related plans

| Plan | Relationship |
| --- | --- |
| Horizon v1 on phone and desktop (6259697e) | Completed. This plan replaces its dated cards |
| Update the installed Horizon automatically after a merge (1y5gy448) | In progress: its script and tests are on a branch, not on `main`. Neither waits for the other. Both edit the README's Privacy section, and its tests edit the schema steps this plan changes. See step 2 and Risks |
| Add and complete tasks offline on iPhone (xk8h19n5) | Not started. Its questions about cards and midnight need rechecking after this plan |
| Use Horizon from your phone over a private connection (p7r4m2qd) | Not started. Neither waits for the other. Its iPhone walkthrough uses Today and the Week tab, so those steps need rewording after this plan |

## Decision Log

Made while building. Each could be changed later without converting data again, except where noted.

| Decision | Alternatives | Why |
| --- | --- | --- |
| Undoing a move puts the task back in its place and list only | Also undo deadline edits made since | A later edit is a separate choice |
| Now has one order, shared by its own tasks and those from topics | A separate order for each kind | The owner sees one list and drags within it |
| Two topics can have the same name | Refuse the second | Nothing depends on the name, and refusing would block a rename |
| Moving a task can create its topic in the same action | Create the topic first, then move | One Undo, and no empty topic left behind by a lost answer |
| A task that only its date brings into Now cannot be reordered there | Allow it | Their order is their date |
| A completed task that Now showed only for its date also shows in Now's completed list | Show it in its own list only | It would vanish from the page it was checked off on |
| A finished wait has its own line, and is not repeated as held up | Show both | One question for each task |
| Deleting a topic for good also erases it from history by its ID | Keep the ID | Matches how tasks are deleted |
| Moving the time zone west does not process a day twice | Go back a day | Nothing dated moves any more, so there is nothing to redo |
| The importer keeps the longer of 7 days and the old deadline window | Always 7 | The owner may have chosen a longer one |
| Imported lists whose names differ only by case share a topic, which goes in Soon if either does | Two topics | The same rule as for converted projects |
| Topics can also be dragged, into order and to a tab | Menu only | Tasks can, and the menu still offers it |
| Undo after archiving a topic shows only when no open tasks left it | Always | Restoring would not bring back tasks that left |
| All links of a note are listed under its field, in the details | Make them links inside the text | The text stays plain and editable |
| In a topic, a row can show both its deadline and a worked-out date | The earlier one only | The owner's own date stays recognizable |
| A long name or address breaks across lines everywhere | Break it only on task rows | One long name made the whole phone page wider |
| User decision, 2026-12-30: no list titles, tabs at the top everywhere, and People removed for now. Contacts stay stored | Delete the contacts | The owner may want them back. This replaces what Proposed design says about People |
| User decision, 2026-12-30: a yearly date has one event name and no type | Keep both | This replaces the `kind` field. A new schema step adds the type to each saved name |
| User decision, 2026-12-30: a worked-out date also says “Due”; its topic says for which task | “Needed by” everywhere | Rows were too long. Outside its topic, a row shows only the earliest of its dates |
| User decision, 2026-12-30: tasks that wait for each other share a topic, made automatically and named after the last task | Ask for a name each time; leave them as single tasks | Nothing to type, it can be renamed, and no list needs a line of waiting tasks |
| User decision, 2026-12-30: linking makes no topic by itself; the owner is asked, and names it. This replaces the automatic topic in the row above | Keep a topic named after the last task | That name made no sense for a task that only happens to come last |
| User decision, 2026-12-30: the first list is called Next. Its stored name stays `now`, so saved data and the export do not change | Rename the stored name too | Only what the owner reads had to change |
| User decision, 2026-12-30: completed tasks, removed tasks and archived topics are in their own popup, the Archive, opened from the header. This replaces what the plan says about finding them in Settings | Keep them in Settings | They are the owner's work, not settings |
| User decision, 2026-12-30: a task linked to wait for one in Eventually moves there, and the form says so first | Keep it in Soon; refuse such links | Soon does not fill with tasks behind one that was put off, and finding out that something else comes first is normal |
| User decision, 2026-12-30: the count of waiting tasks reads “2 waiting” and opens a popup of every task linked to that one, in any list and either direction. A topic's badge opens the topic in place. This replaces the plain count below | A count that only informs | Linked tasks can be in several lists, and this shows them together without making a topic |
| User decision, 2026-12-30: only a task without a topic shows how many tasks wait for it, and links in a note are a plain icon beside the name. Neither is a button | A count on every task; a badge with the number of links | A topic shows what waits, and a badge that opens the task does what the row does |
| User decision, 2026-12-30: no task is nested under another. Every waiting task is a row at the end of its list or topic, with a dashed checkbox and what it waits for. | Keep nesting inside topics | Two looks for one thing, and deep chains read badly when nested |
| User decision, 2026-12-30: a row does not show each link in its note, and a topic row no longer says how many tasks are ready | An icon for each link; “3 ready” | Both can be seen by opening the row |
| Dates give no year. One that is a year or more away still does | Never give a year | An old completed task or a deadline set a year too late would look like a close date |
| User decision, 2026-12-30: a waiting task that its list does not show under another is a row of its own after all that can start, with its checkbox off. It cannot be dragged; its menu still moves it. This replaces the folded line of waiting tasks | Keep the folded line | It was one more thing to open |
| The count of waiting tasks stays, between the date and the topic. The owner was undecided | Drop it, and rely on the date worked out from later tasks | That date exists only when a later task has a deadline, and the count is how the waiting tasks of a task without a topic are opened |
| Replaced by the popup of linked tasks: a waiting task without a topic is shown below the task it waits for, on pressing the count | Always show it | Next stays short, and holds what can be started |
| User decision, 2026-12-30: something outside Horizon is an ordinary task, not its own kind of item | Keep check-in reminders | A checkbox and a deadline already do the same |
| User decision, 2026-12-30: each list is one flat list, without headings or a Due soon list. Topics and tasks share one order, a topic shows a ring, and it opens in a popup | Dimmed rows for waiting tasks; a restyled list | The screens were too busy. The owner approved mock-ups made from the app's own rows: rows, highlighting and folding keep the rules of the dated cards, and dark mode keeps its theme |

## Open questions

None.

## Verification

**Completed 2026-12-30.** Horizon now plans by Next, Soon and Eventually, with topics, yearly dates in Annually, waits, worked-out dates and notes. The dated cards and their rules are gone. The installed copy runs this version with the owner's real tasks.

- Absorbing commit: a63db129f6fc72580c4f8d7c6620a3ebbee03a38
- Approved commit: 6853a7aac1982c5578b3a18510a67028c108a88d. The merged code is identical to it, so the clean review pass at that commit still holds.
- Tests: GitHub's "Check" workflow passed at a63db12. No local run was needed.
- Code against this plan: the addresses, export format, schedule and conversion files, and screens it names are on `main`. A search found no remaining use of the removed cards, rules or `GET /api/card`.
- Docs of record: `README.md` was read against the merged code. Every section under Documentation impact is up to date.
- Installed copy: `node scripts/update-installed.mjs` updated it from 5eef7e5 to a63db12 and converted 18 tasks, with backups made first.
- The owner had kept working in the trial copy from Not tested until a minute before that update, so those changes were missing from the installed copy. That copy held every installed task, and the installed copy had not changed since the update. It was restored through Horizon's own restore, which backed up the current state first. All 27 tasks then matched it, with the same number of topics, yearly dates and history entries. The owner checked the result and agreed to delete the trial copy.
- Not verified: Safari on an iPhone. The browser tests run in WebKit and at phone size only.

## Review

### Findings

- [x] An address right after a label or dash in a note is not a link — fixed (6b36ea6)
- [x] README says imported tasks can wait; the importer never makes one — fixed (6b36ea6)
- [x] The Add button breaks its word over two lines — fixed (8f9b5e6)
- [x] Keyboard focus is lost after creating, archiving or moving an open topic — fixed (8f9b5e6)
- [x] Keyboard focus is lost after giving a wait more time — fixed (8f9b5e6)
- [x] Undo after moving or archiving a topic puts it last in its list — fixed (700e165)
- [x] Deleting a topic does not say that records kept from an import, and exports, may still hold its name — fixed (700e165)
- [x] On a slow connection, moving a task twice in an open topic is refused as another device's change — fixed (929dd5c)
- [x] A chain whose first task is itself waiting is listed flat instead of each task under the one it waits for — fixed (79c11f4)
- [x] Archiving a topic with "Remove them" also removes tasks added on another device after the question was asked — fixed (ee164d2)
- [x] A "More time" date is dropped when the task is saved, and is saved over a newer date from another device — fixed (ee164d2)
- [x] "More time" suggests an earlier day than a wait that still counts would ask on, so accepting it shortens the wait — fixed (75a33ee)
- [x] A task completed from Now leaves its completed list once the task after it is completed the same day — fixed (75a33ee)
- [x] On a phone, a long task or topic name squeezes the Close button of its menu until the word breaks — fixed (6970e57)
- [x] Owner: the “Your list” and “Completed today” headings make a list busy; remove them — fixed (f129825)
- [x] Owner: tasks with a close date should not be a separate list; show the date on the row, and highlight and put first what is urgent — fixed (f129825)
- [x] Owner: it is not clear what “Any news on …?” is for, and it takes more room than a task — fixed (f129825)
- [x] Owner: topics and tasks should share one order in Soon and Eventually; a topic shows a ring, black for what is left and green for what is done, closed when all its tasks are done — fixed (f129825)
- [x] Owner: a topic should open in a popup instead of inside the tab — fixed (f129825)
- [x] In a long topic, the Tab key puts keyboard focus on tasks hidden behind the popup's title or its add box — fixed (31b5470)
- [x] The folded line of a held-up task takes up to three lines and cuts off the task's name — fixed (cce8af5)
- [x] No test covers that imported topics and tasks share one order — fixed (cce8af5)
- [x] Keyboard focus is lost after answering one of several things that hold a task up — fixed (51cd0f5)
- [x] Undo or Dismiss in a dialog over an open topic loses keyboard focus — fixed (fdcf4be)
- [x] Keyboard focus is lost in a task's details after "It came through" — fixed (fdcf4be)
- [x] In WebKit, Undo or Dismiss in a dialog moves keyboard focus behind it, and the WebKit check fails — fixed (506177c)
- [x] A keyboard test presses a button while the change before it is still saving, and fails on GitHub — fixed (12b9b3e)
- [x] Owner: a list's title repeats its tab; remove it, and keep the tabs at the top on a phone too — fixed (cbff786)
- [x] Owner: on a desktop, a row's date is too close to its ⋯ menu — fixed (cbff786)
- [x] Owner: “Needed by Monday for Submit visa application” is too long; say “Due Monday”, and name the other task only in the topic — fixed (cbff786)
- [x] Owner: “2 waiting” should open the topic instead of unfolding — fixed (cbff786)
- [x] Owner: show the app's icon instead of the word Horizon — fixed (cbff786)
- [x] Owner: a popup's Close button should be an X — fixed (cbff786)
- [x] Owner: a topic's row is wordy; show only “3 ready” after its name — fixed (cbff786)
- [x] Owner: remove People for now. The saved contacts stay in the data and the export, and no longer show in Now — fixed (cbff786)
- [x] Owner: Settings should be a gear — fixed (cbff786)
- [x] Owner: Annually: remove its subtitle, use small edit and bin icons, make dates within a week stand out, leave out the year and the notice, and set the form apart — fixed (cbff786)
- [x] Owner: Annually: one event name, such as “Sam Birthday”, instead of a name and a type. Saved entries get their type added to their name — fixed (cbff786)
- [x] Owner: “Any news on …?” should not be its own kind of item; something outside Horizon should be an ordinary task — fixed (7d9e966)
- [x] Owner: “1 waiting on something else” is confusing; tasks that depend on each other should be a topic — fixed (7d9e966)
- [x] Changing a link that had no wait to a number of days saved no wait — fixed (7d9e966)
- [x] Owner: give the header a border, and use it as the horizon of a larger logo made of the sun and the lines of text — fixed (107d099)
- [x] Owner: a count of waiting tasks needs no caret, and shows an hourglass icon instead of the word; the egg timer emoji becomes an icon in one color — fixed (107d099)
- [x] Owner: rows, their borders and highlights should reach the edges of their list and popup, with more space before a topic badge — fixed (107d099)
- [x] Owner: remove the counts from the tabs, and rename Now to Next — fixed (107d099)
- [x] Owner: “3 ready” on a topic row should be plain text; New topic should be a normal, smaller button; Next gets the same header row — fixed (107d099)
- [x] Owner: a topic popup should be 90% as wide as the list — fixed (107d099)
- [x] Owner: dependent tasks should start under the checkbox of the task above — fixed (107d099)
- [x] Owner: there should be a way to unlink tasks from the ⋯ menu — fixed (107d099)
- [x] Owner: linking should not make a topic named after the dependent task; ask instead — fixed (107d099)
- [x] Owner: when a row wraps, dates and counts go below first and the topic stays beside the name; on a phone all of them go below, dates first — fixed (107d099)
- [x] Owner: the form for a yearly date needs short month names, “Days Notice”, small number boxes and a wide name, on one row or two — fixed (107d099)
- [x] Owner: the hourglass should be as tall as a capital letter — fixed (f9f93a4)
- [x] Owner: topic badges need a background that sets them apart from the row — fixed (f9f93a4)
- [x] Owner: the count of waiting tasks should be a badge too, right after the name of the task — fixed (f9f93a4)
- [x] Owner: the empty row at the top of Next should be half as high — fixed (f9f93a4)
- [x] Owner: a little space between the line under the header and the tabs — fixed (f9f93a4)
- [x] Owner: the logo should be only the sun, a bit bigger, in a lower header — fixed (f9f93a4)
- [x] Owner: completed tasks, removed tasks and archived topics should be in a separate Archive popup, behind a file cabinet icon — fixed (f9f93a4)
- [x] Owner: the browser tab and home screen icons should match the new logo — fixed (4912bbf)
- [x] Owner: the count of waiting tasks should stand between the date and the topic — fixed (4912bbf)
- [x] Owner: waiting tasks should be rows at the end of Soon, not a folded line, with a disabled checkbox that says what blocks them, and no dragging — fixed (4912bbf)
- [x] Owner: a row should show one badge with the number of links, not an icon for each — fixed (10c0899)
- [x] Owner: a topic row should not say how many tasks are ready — fixed (10c0899)
- [x] Owner: dates should not give the year — fixed (10c0899)
- [x] Owner: in the details, the topic and the task it waits for should each be shown once, as links; Move sits beside the topic; the buttons say Change and Unlink — fixed (10c0899)
- [x] Owner: the wait between two tasks should be said once, on the earlier one, such as “Due Jan 7, 2 weeks before Book flights” — fixed (10c0899)
- [x] Owner: waiting tasks should look the same everywhere: flat rows with a dashed checkbox, no nesting — fixed (10c0899)
- [x] Owner: the link badge does what the row does; use a plain link icon beside the name instead — fixed (468e9f0)
- [x] Owner: tasks in a topic should not show how many tasks wait for them — fixed (468e9f0)
- [x] Owner: the count should read “2 waiting” and open the full set of linked tasks in a popup, as a topic does — fixed (60b3a9d)
- [x] Owner: a topic's badge should open the topic, as its row does — fixed (60b3a9d)
- [x] Owner: linking a task in Next to one that must come first moves it without saying so — fixed (60b3a9d): the form says where it goes
- [x] Owner: a task linked to wait for one in Eventually should move there, and the form should say so — fixed (dee04b3)
- [x] Owner: more space between the header's line and the tabs — fixed (4dc178e)
- [x] Owner: the count of waiting tasks should be gray, not green — fixed (4dc178e)
- [x] On a phone, a yearly date with a name of a few words puts its buttons on a line of their own — fixed in review (bc7a852, ae55dc5)
- [x] Undo of Unlink asks again about a wait already answered, and drops a "More time" date — fixed in review (87ef1fa)
- [x] Undoing a removal leaves tasks in the topic they joined to wait for the replacement — fixed in review (87ef1fa)
- [x] The badge of an archived topic is a button that does nothing, and its topic opens by itself once restored — fixed in review (ec12815)
- [x] Keyboard focus jumps to the heading when a task starts to wait — fixed in review (ec12815)
- [x] A refused Undo says that removed tasks are in Settings; they are in the Archive — fixed in review (87ef1fa)
- [x] A comment in the styles describes a rule that is gone — fixed in review (ec12815)
- [x] Undoing a removal can put tasks back above others that never moved — fixed in review (ae55dc5)
- [x] A task that was unlinked counts as changed on another device when its former first task is completed — fixed in review (ae55dc5)
- [x] Undoing the removal of a completed task whose topic is archived takes it out of that topic and out of Next. No menu offers this removal, so only a direct request could cause it — fixed in review (6853a7a)
- [x] A task that starts to wait for completed work of a topic being archived joins the topic and is in no list. It takes a second device or a direct request — fixed in review (6853a7a)

### Verification

- Validation pass 1 at 0cd98a7 (fresh-context subagent): no blocking findings, two actionable, both above. Its three notes were also fixed in 6b36ea6: a dropped link that never freed its task after converting, removed tasks offered as replacements, and a misleading name in tests.
- That pass built 60 databases with the old code from random actions and converted them. All counts, texts, deadlines and earlier history were kept.
- GitHub checks passed at 0cd98a7, including browser tests in WebKit.
- Validation pass 2 at 6b36ea6 (fresh-context subagent): no blocking findings, three actionable, all above. Its note was also fixed in 8f9b5e6: questions about a wait or check-in now show the date of the task behind them. 40 runs of 250 random actions broke none of the planning rules.
- GitHub checks passed at 6b36ea6.
- Validation pass 3 at 8f9b5e6 (fresh-context subagent): no blocking findings, two actionable, both above. Its note was also fixed in 700e165: Undo was offered after archiving a topic whose open task came from another device. It compared every table of this plan with the code and found no other difference.
- GitHub checks passed at 8f9b5e6.
- Validation pass 4 at 700e165 (fresh-context subagent): no blocking findings, one actionable, above. Its two notes were also fixed in 929dd5c: a task typed for a topic archived elsewhere was only in a short message, and a topic created late opened over what the owner went on to.
- GitHub checks passed at 700e165.
- Validation pass 5 at 929dd5c (fresh-context subagent): no blocking findings, one actionable, above. Two of its notes were also fixed in 79c11f4: no sign that an open topic could not be loaded again, and outdated help for `import --date`, which now only records the day. One was left: text typed but not added to a topic that another device archives leaves the screen until the topic is restored.
- GitHub checks passed at 929dd5c.
- Validation pass 6 at 79c11f4 (fresh-context subagent): no blocking findings, two actionable, above. Its two notes were also fixed in ee164d2: text typed for a topic was hidden when the topic moved to the other list, and the README did not say that topics can be dragged.
- GitHub checks passed at 79c11f4.
- Validation pass 7 at ee164d2 (fresh-context subagent): no blocking findings, two actionable, above. Its three notes were also fixed in 75a33ee: keyboard focus lost while editing a yearly date, an odd history line for a task that leaves Now, and no history of a deadline that the conversion made from a card's day. Left as it is: a task completed from Now also leaves that list if the task after it is removed or loses its deadline the same day; its own list still shows it.
- GitHub checks passed at ee164d2.
- Validation pass 8 at 75a33ee (fresh-context subagent): no blocking findings, one actionable, above. Its two notes were also fixed in 6970e57: an inaccurate comment, and no history of a topic's task that the conversion also put in Now. That pass converted 80 random old databases and ran 40 random action sequences with 428 undos, all correct.
- GitHub checks passed at 75a33ee.
- The validation loop ended at the soft limit of 8 passes. No pass had a blocking finding. The fixes in 6970e57 were not validated by another pass: the Close button, the two notes, and a fix for keyboard focus that was sometimes lost after saving a yearly date (4 of 60 runs before, 0 of 60 after).
- GitHub checks passed at 6970e57, the last commit: everything in `scripts/check.sh`, and the browser tests in WebKit.
- `main` was merged at 3efa513, after it gained the automatic update of the installed copy. That updater's tests now match the new lists and schema. `scripts/check.sh` passed: Python 85, Go, web 50, browser 129, updater 29.
- An update from `main`'s program to this one, run by the updater on made-up tasks, converted them into the right lists with backups made first. With a program made to fail after the conversion, the updater put the previous program and its data back.
- Merging and closing this change converts the owner's real tasks without another step, so the trial under Not tested comes before the merge.
- GitHub's checks failed once at 3efa513, on a test that could find a removed task twice on a slow machine; fixed in d4f55ee, where both checks passed.
- CodeRabbit reviewed 6970e57 with eight comments. Six were fixed in e8956e5, one of which could stop a valid import from the Python planner. Two were answered and left open: hourly waits count as whole days for At risk, as this plan says, and a completed task can still leave Now's completed list, which would need a new stored field.
- A slow screen update could give keyboard focus to a list's heading instead of the button just used; fixed in ac2011b. The new test failed 5 of 5 times before the fix and passed 20 of 20 after it.
- At e8956e5: all Go tests, 52 web unit tests, and 131 browser tests run twice, passed. No further validation pass ran on the changes since pass 8.
- GitHub: "Everything in scripts/check.sh" and "Browser tests in WebKit" both passed at e8956e5, which merges cleanly with main.
- Flat lists at f129825: Go, Python (85), web unit (52), browser (139, in Chromium) and updater (29) tests passed on the owner's Mac. The demo with made-up tasks was compared with the approved mock-ups in light and dark, on a phone and a desktop: rows, order, highlighting, rings and the popup match. The popup's box for adding a task sat too high and was fixed in the same commit.
- Flat lists, validation pass 1 at f129825 (fresh-context subagent): no blocking findings, one actionable, above. In 40 random runs with 949 reorders, 717 undone moves and 147 archived and restored topics, every order matched one worked out separately. The new test for the finding failed before the fix; all 140 browser tests passed after it.
- GitHub checks passed at 31b5470, including browser tests in WebKit.
- Flat lists, validation pass 2 at 31b5470 (fresh-context subagent): no blocking findings, two actionable, above. Its note was also fixed in cce8af5: a title of three lines still covered a little of what had keyboard focus. The new import test fails when the ordering code is switched off. All 141 browser tests passed after the fixes.
- GitHub checks passed at cce8af5, including browser tests in WebKit.
- Flat lists, validation pass 3 at cce8af5 (fresh-context subagent): no blocking findings, one actionable, above. Its note was also fixed in 51cd0f5: the README did not describe the line that Now shows for a held-up task. The new test failed before the fix; all 142 browser tests passed after it.
- GitHub checks passed at 51cd0f5, including browser tests in WebKit.
- Flat lists, validation pass 4 at 51cd0f5 (fresh-context subagent): no blocking findings, two actionable, above. Its note, a long README line, was also fixed in fdcf4be. Because lost focus kept turning up one control at a time, fdcf4be catches it for any control that goes away or is disabled. The six new tests failed before the fix. All 148 browser tests passed after it, and the 16 keyboard tests passed 15 times each.
- Flat lists, validation pass 5 at fdcf4be (fresh-context subagent): one blocking finding, above. GitHub's "Browser tests in WebKit" failed there on two tests; "Everything in scripts/check.sh" passed. The validator reproduced the cause in macOS's own WebKit. Its two notes were also fixed in 506177c: focus lost when one message replaces another, and a box that was left on purpose taking focus back. All 150 browser tests in Chromium and 52 web unit tests passed after the fixes.
- GitHub at 506177c: "Browser tests in WebKit" passed. "Everything in scripts/check.sh" failed on one browser test, above.
- Flat lists, validation pass 6 at 506177c (fresh-context subagent): no blocking findings, one actionable, above. In about 4,600 random key presses keyboard focus was never lost. Its two notes were also fixed in 12b9b3e: undoing a topic's move or archiving changed the stored place of highlighted tasks, and some browser tests read a result before it was saved. The new order test failed before the fix. All Go tests passed after it, and all 150 browser tests passed both normally and with every answer from the service delayed by 150 ms.
- Validation of the flat lists: clean on pass 7 at 12b9b3e (fresh-context subagent). Both GitHub checks passed there. `main` had nothing new to merge.
- Known limit, left as it is: undoing a topic's move or archiving puts it before the next row shown. A highlighted, waiting or finished task that came right after the topic can then stay above it, seen once that task loses its highlight, stops waiting or is reopened. Fixing it needs a new stored field.
- CodeRabbit reviewed 12b9b3e with four minor comments, all fixed in 51f8b0d: the list of an imported topic with only finished work, reordering that changed the stored place of highlighted tasks, a link question that opened after its topic was closed, and slow reading of notes full of underscores. Each new test failed before its fix. Reordering now moves only the chosen row; 13,749 random moves landed where asked and changed no other row's order. No validation pass ran on 51f8b0d. All Go tests, 53 web unit tests and 151 browser tests passed there.
- Linked topics at 7d9e966: Go, web unit (51) and browser (150, in Chromium) tests passed on the owner's Mac. No validation pass has run on the owner's tweaks yet.
- Tweaks at 107d099: Go, Python (85), web unit (51), browser (154, in Chromium) and updater (29) tests passed on the owner's Mac. All changed screens were looked at in light and dark, at 375, 560 and 1000 pixels wide. No validation pass has covered the changes since 51f8b0d.
- GitHub checks passed at 05aa3f8, including browser tests in WebKit.
- Tweaks at f9f93a4: Go, web unit (51) and browser (155, in Chromium) tests passed on the owner's Mac. Next, Soon, a topic and the Archive were looked at in light and dark. No validation pass has covered the changes since 51f8b0d.
- GitHub checks passed at f9f93a4, including browser tests in WebKit.
- Tweaks at 4912bbf: Go, web unit (51) and browser (155, in Chromium) tests passed on the owner's Mac. Next, Soon and a topic were looked at in light and dark, on a phone and a desktop. No validation pass has covered the changes since 51f8b0d.
- GitHub checks passed at 4912bbf, including browser tests in WebKit.
- Tweaks at 10c0899: Go, web unit (51) and browser (156, in Chromium) tests passed on the owner's Mac. Next, Soon, a topic and a task's details were looked at in light and dark, on a phone and a desktop. No validation pass has covered the changes since 51f8b0d.
- GitHub checks passed at 10c0899, including browser tests in WebKit.
- Tweaks at 468e9f0: web unit (51) and browser (156, in Chromium) tests passed on the owner's Mac; no Go code changed. Next, Soon, a topic and a task's details were looked at in light and dark, on a phone and a desktop. No validation pass has covered the changes since 51f8b0d.
- GitHub's WebKit run failed once at 468e9f0: the keyboard test of a long topic read the last row before it had scrolled into view. The test now waits for that (8e76f08), and still fails without the scroll rule. GitHub checks passed at 8e76f08, including browser tests in WebKit.
- Tweaks at 60b3a9d: Go, web unit (51) and browser (157, in Chromium) tests passed on the owner's Mac. Next, Soon, a topic and the linked tasks were looked at in light and dark, on a phone and a desktop. No validation pass has covered the changes since 51f8b0d.
- GitHub checks passed at 60b3a9d, including browser tests in WebKit.
- Tweaks at dee04b3: Go, web unit (51) and browser (158, in Chromium) tests passed on the owner's Mac. The link form was looked at in light and dark, on a phone and a desktop. No validation pass has covered the changes since 51f8b0d.
- GitHub checks passed at dee04b3, including browser tests in WebKit.
- Tweaks at 4dc178e: web unit (51) and browser (158, in Chromium) tests passed on the owner's Mac; no Go code changed. Next, Soon, a topic and the linked tasks were looked at in light and dark, on a phone and a desktop. This commit changes only the header's space and the count's color, but by mistake has the same message as dee04b3.
- GitHub checks passed at 4dc178e, including browser tests in WebKit.
- Review, validation pass 1 at 4dc178e (fresh-context subagent), the first to cover the owner's tweaks: no blocking findings, six actionable, above. Its note was also fixed in 87ef1fa: when the database is converted, a task linked to an archived topic and to one in use now joins the one in use. In 25 random sequences of 200 steps no waiting task reached Next and no task was lost or shown twice.
- Review: every screen was looked at with made-up tasks in light and dark, at 375 and 1000 pixels wide, which showed the first finding of this review. Nothing scrolls sideways and the pages report no errors.
- GitHub checks passed at ec12815, including browser tests in WebKit.
- Review, validation pass 2 at ec12815 (fresh-context subagent): no blocking findings, two actionable, above, both caused by 87ef1fa. Its note, yearly dates at 320 to 360 pixels, was fixed in ae55dc5. It converted 374 made-up databases from the dated format without a wrong count, place or home, and compared 1,358 undone moves and 919 undone unlinks with the state before them: all were exact.
- CodeRabbit reviewed 4dc178e with seven comments, all fixed, answered and resolved (87ef1fa, 960898f). One could make the conversion of a planner with many shared prerequisites take extremely long.
- Each new test of this review failed on the code before its fix. At ae55dc5 all Go tests, 51 web unit tests and 163 browser tests (in Chromium) passed on the owner's Mac.
- GitHub's checks failed once at ae55dc5, on the new test for yearly dates at 320 pixels: its fonts are wider. Fixed in 6dabb29, where both checks passed.
- Review, validation pass 3 at ae55dc5 (fresh-context subagent): no blocking or actionable findings. Its note is the last finding above. About 290 random sequences of up to 70 actions, with undos, restarts and time zone changes, and 86 converted databases gave no wrong place, order, link or status.
- Undone removals, which differed 8 times in 2,689 in pass 2: a repeat with 6,000 fixed seeds at 6dabb29 undid 34,912 removals, and 58 were not exact. All 58 had one cause, which was not intended: the completed task in an archived topic, above. The same seeds at the fixed code gave no difference in 34,912 removals, 7,936 moves and 5,424 unlinks.
- Review, validation pass 4 at 6853a7a (fresh-context subagent): clean, no blocking or actionable findings. Both new tests fail on the code before the fix. Refused archivings change nothing.
- Known limit, left as it is: when a removed task is replaced by one in Eventually, the task that waits for it stays in its list. Linking the two directly moves it to Eventually.
- GitHub checks passed at 6853a7a, including browser tests in WebKit.
- The owner merged pull request 5 at 6853a7a (merge commit a63db12) before approval was recorded here.
- The owner approved after the merge, on 2026-12-30 in the review session: "I approve 6853a7a".

### Result

- Status: complete
- Reviewed implementation commit: 6853a7aac1982c5578b3a18510a67028c108a88d
- Base commit: 5eef7e57d34cf90d94da60c6e9b2100d7610cab5

### Approval
- Decision: approved
- Reviewed implementation commit: 6853a7aac1982c5578b3a18510a67028c108a88d
- Confirmed by: human
